// Tier 6 — Performance. The shared tables are too small for plans to mean anything (everything is a
// Seq Scan of one page), so every problem here also builds two generated "big" tables. The data is
// computed from generate_series without random(), so every run and every reader gets the same rows,
// statistics and plans. Tables stay under 30 000 rows, so ANALYZE reads every row (no sampling).
const BIG = String.raw`
CREATE TABLE orders_big (
  order_id    int PRIMARY KEY,
  customer_id int NOT NULL,             -- 2000 customers, 10 orders each
  ordered_at  timestamp NOT NULL,       -- spread over 2024
  status      text NOT NULL,            -- mostly delivered; 2% cancelled
  amount      numeric(8,2) NOT NULL
);
INSERT INTO orders_big
SELECT g,
       1 + (g * 7919) % 2000,
       TIMESTAMP '2024-01-01' + (g * 1571 % 525600) * INTERVAL '1 minute',
       CASE WHEN g % 50 = 0 THEN 'cancelled' WHEN g % 20 = 0 THEN 'returned'
            WHEN g % 7 = 0 THEN 'shipped' ELSE 'delivered' END,
       5 + (g * 37 % 50000) / 100.0
FROM generate_series(1, 20000) AS g;
CREATE TABLE customers_big (
  customer_id int PRIMARY KEY,
  email       text NOT NULL,            -- mixed case: 'User42@Mail.com'
  country     text NOT NULL,            -- 8 countries, 250 customers each
  tags        text[] NOT NULL           -- 80 'vip' (10 per country), newsletter for many
);
INSERT INTO customers_big
SELECT g,
       'User' || g || '@Mail.com',
       (ARRAY['PT','FR','DE','JP','US','BR','KR','IT'])[1 + g % 8],
       CASE WHEN g % 25 = 0 THEN ARRAY['vip','newsletter']
            WHEN g % 3 = 0 THEN ARRAY['newsletter'] ELSE ARRAY[]::text[] END
FROM generate_series(1, 2000) AS g;
VACUUM ANALYZE orders_big;
VACUUM ANALYZE customers_big;`;

// orders_big again, split into one partition per month.
const PART = String.raw`
CREATE TABLE orders_part (LIKE orders_big) PARTITION BY RANGE (ordered_at);
DO $$ BEGIN
  FOR m IN 1..12 LOOP
    EXECUTE format('CREATE TABLE orders_part_%s PARTITION OF orders_part FOR VALUES FROM (%L) TO (%L)',
                   lpad(m::text, 2, '0'), make_date(2024, m, 1), make_date(2024, m, 1) + INTERVAL '1 month');
  END LOOP;
END $$;
INSERT INTO orders_part SELECT * FROM orders_big;
ANALYZE orders_part;`;

const T6 = { pipeline: false, join: false, extra: BIG };

// ===================================================================== reading plans
SQ.add({ ...T6,
  id: 't6-read-plan', group: 't6:ex', example: true, title: 'Read an EXPLAIN ANALYZE plan: revenue per country', level: 'easy',
  prompt: `<p>Return revenue (sum of <code>amount</code>) and number of <b>delivered</b> orders per customer country, highest revenue first. Then read the plan PostgreSQL used.</p>`,
  idea: `<p><code>EXPLAIN</code> shows the plan the optimizer picked; <code>EXPLAIN ANALYZE</code> also <b>runs</b> it and reports what really happened. A plan is a tree: each node pulls rows from its children. Read it <b>bottom-up</b>: the leaves read tables, the root returns the result.</p>
    <p>For every node compare <b>est.</b> (what the planner believed) with <b>actual</b> rows: big gaps mean the planner decided on wrong numbers. <b>Cost</b> is an abstract estimate (about one sequential page read = 1), only useful for comparing plans of the same query. Open the <b>Plan</b> tab and step through the nodes in the order they run.</p>`,
  sql: String.raw`
SELECT c.country,                                       --> Group key.
       COUNT(*) AS orders, SUM(o.amount) AS revenue     --> Per-country totals.
FROM orders_big o                                       --> 20 000 orders …
JOIN customers_big c ON c.customer_id = o.customer_id   --> … each with its customer.
WHERE o.status = 'delivered'                            --> Only delivered orders.
GROUP BY c.country                                      --> One row per country.
ORDER BY revenue DESC;                                  --> Best country first.
`,
  expected: `country | orders | revenue
US | 2143 | 540692.99
KR | 2143 | 540493.73
PT | 2143 | 540294.47
DE | 2142 | 539987.62
JP | 2058 | 519100.12
IT | 2057 | 518641.10
BR | 1714 | 432822.16
FR | 1714 | 431801.44`,
  plans: [{ label: 'Plan', expect: ['Seq Scan', 'Hash', 'Hash Join', 'Aggregate', 'Sort'], note: 'Both tables are read in full (most orders are delivered, so an index would not help). The smaller table, customers, is loaded into a hash table; orders stream past and probe it; a HashAggregate sums per country; only 8 rows reach the Sort.' }],
  mistakes: [`Reading the plan top-down. The top node runs last; the deepest, first-listed leaf usually starts first.`,
    `Comparing cost numbers across different queries or databases. They are estimates in arbitrary units; actual rows (and, on a real server, actual time) are the facts.`,
    `Running <code>EXPLAIN ANALYZE</code> on an UPDATE or DELETE executes it. Wrap it: <code>BEGIN; EXPLAIN ANALYZE …; ROLLBACK;</code>.`],
  dialects: [`MySQL 8: <code>EXPLAIN ANALYZE</code> (tree format) or <code>EXPLAIN FORMAT=JSON</code>. SQL Server: "Include Actual Execution Plan" / <code>SET STATISTICS PROFILE ON</code>. Oracle: <code>EXPLAIN PLAN FOR …</code> + <code>DBMS_XPLAN</code>. Snowflake/BigQuery: the query profile / execution graph in the UI.`],
  tryit: [{ q: 'Same totals for <b>all</b> statuses, cancelled excluded with FILTER instead of WHERE.', sql: `SELECT c.country, COUNT(*) FILTER (WHERE o.status <> 'cancelled') AS orders FROM orders_big o JOIN customers_big c ON c.customer_id = o.customer_id GROUP BY c.country ORDER BY c.country;`, expected: `country | orders\nBR | 2400\nDE | 2500\nFR | 2400\nIT | 2400\nJP | 2400\nKR | 2500\nPT | 2500\nUS | 2500` }],
});

// ===================================================================== scans and index types
SQ.add({ ...T6,
  id: 't6-index-lookup', group: 't6:scan', title: 'One customer\'s orders: Seq Scan → index → index-only scan', level: 'medium',
  prompt: `<p>List customer 7's orders, newest first: <code>order_id, ordered_at</code>. Compare the plan with no index, with a plain index, and with a <b>covering</b> index.</p>`,
  idea: `<ul><li><b>No index</b>: Seq Scan reads all 20 000 rows and throws away 19 990.</li>
    <li><b>B-tree on customer_id</b>: the tree jumps to the 10 entries for customer 7; the table pages are then fetched (here as a Bitmap Heap Scan), and a Sort orders them.</li>
    <li><b>Covering index</b> <code>(customer_id, ordered_at DESC) INCLUDE (order_id)</code>: the entries for customer 7 are already in the order the query wants and hold every column it needs, so an <b>Index Only Scan</b> answers without touching the table <b>and</b> without sorting.</li></ul>
    <p>The <b>Index</b> tab shows the idea on the small shared <code>orders</code> table: one descent of the tree, then a short walk along the leaves.</p>`,
  sql: String.raw`
SELECT order_id, ordered_at        --> Two columns.
FROM orders_big                    --> The big table.
WHERE customer_id = 7              --> 10 of 20 000 rows.
ORDER BY ordered_at DESC;          --> Newest first.
`,
  expected: `order_id | ordered_at
74 | 2024-03-21 17:34:00
2074 | 2024-03-13 16:14:00
4074 | 2024-03-05 14:54:00
6074 | 2024-02-26 13:34:00
8074 | 2024-02-18 12:14:00
10074 | 2024-02-10 10:54:00
12074 | 2024-02-02 09:34:00
14074 | 2024-01-25 08:14:00
16074 | 2024-01-17 06:54:00
18074 | 2024-01-09 05:34:00`,
  plans: [
    { label: 'No index', expect: ['Seq Scan', 'Sort'], note: 'Every row is read and tested: look at "Rows Removed by Filter".' },
    { label: 'Index on customer_id', before: `CREATE INDEX ON orders_big (customer_id);`, expect: ['Bitmap Index Scan', 'Bitmap Heap Scan', 'Sort'], note: 'The index finds the 10 rows; the table is still visited to get order_id and ordered_at, and the result still needs a Sort.' },
    { label: 'Covering index', before: `CREATE INDEX ON orders_big (customer_id, ordered_at DESC) INCLUDE (order_id);`, expect: ['Index Only Scan'], absent: ['Sort', 'Seq Scan'], note: 'Index Only Scan, no Sort: the index entries are already ordered by ordered_at within customer 7, and INCLUDE stores order_id in the leaf. "Heap Fetches: 0" means the table was never read.' }],
  index: { table: 'orders', cols: ['customer_id'], lookups: [{ label: 'customer_id = 3', where: 'customer_id = 3', seek: 'customer_id = 3' }] },
  mistakes: [`An index on a column with few distinct values (status, a boolean) rarely helps a query that matches a large share of rows: reading most of the table through an index is slower than a Seq Scan.`,
    `Index-only scans need the table's visibility map to be up to date (VACUUM). On a freshly loaded, never-vacuumed table you will see many Heap Fetches.`],
  dialects: [`<b>Clustered vs non-clustered</b>: in SQL Server and MySQL InnoDB the table <i>is</i> the primary-key B-tree (clustered); secondary indexes store the primary key and look rows up through it. PostgreSQL tables are heaps: every index (including the primary key) points to row locations, and <code>CLUSTER</code> only reorders the table once. <code>INCLUDE</code> exists in PostgreSQL 11+ and SQL Server; MySQL has no INCLUDE, so add the column to the key.`],
  tryit: [{ q: 'How many orders does customer 7 have per status?', sql: `SELECT status, COUNT(*) AS orders FROM orders_big WHERE customer_id = 7 GROUP BY status ORDER BY status;`, expected: `status | orders\ndelivered | 8\nshipped | 2` }],
  perf: `B-tree lookup cost grows with log(rows): 3–4 page reads find one key among millions. Every extra index also has to be updated on every INSERT, on UPDATEs of its columns, and on DELETE (write amplification), and takes disk and cache space.`,
});

SQ.add({ ...T6,
  id: 't6-partial-index', group: 't6:scan', title: 'A small partial index for the rare rows you query', level: 'medium',
  prompt: `<p>The support team keeps asking for the <b>five most recent cancelled orders</b> (highest order_id): <code>order_id, customer_id, amount</code>. Make it fast with an index that only covers cancelled orders.</p>`,
  idea: `<p>A <b>partial index</b> indexes only the rows matching its WHERE clause: <code>CREATE INDEX … ON orders_big (order_id) WHERE status = 'cancelled'</code> holds 400 entries instead of 20 000. It is smaller, cheaper to maintain, and the planner uses it whenever the query's WHERE implies the index's WHERE.</p>
    <p>Here the index is read <b>backwards</b> (highest order_id first) and the Limit stops after 5 rows: no Sort, no scan of the other 19 600 orders.</p>`,
  sql: String.raw`
SELECT order_id, customer_id, amount   --> The columns asked for.
FROM orders_big                        --> The big table …
WHERE status = 'cancelled'             --> … only cancelled orders (2%).
ORDER BY order_id DESC                 --> Most recent first …
LIMIT 5;                               --> … five of them.
`,
  expected: `order_id | customer_id | amount
20000 | 1 | 405.00
19950 | 51 | 386.50
19900 | 101 | 368.00
19850 | 151 | 349.50
19800 | 201 | 331.00`,
  plans: [
    { label: 'No extra index', expect: ['Index Scan', 'Limit'], match: ['orders_big_pkey', 'Rows Removed by Filter: 196'], note: 'Without a dedicated index PostgreSQL walks the primary key backwards and filters: 201 entries read for 5 rows. That is cheap here only because cancelled orders are spread evenly (every 50th id). If the latest cancellation were months old, this would read most of the table.' },
    { label: 'Partial index', before: `CREATE INDEX cancelled_idx ON orders_big (order_id) WHERE status = 'cancelled';`, expect: ['Index Scan', 'Limit'], absent: ['Seq Scan', 'Sort'], match: ['cancelled_idx'], note: 'Index Scan Backward on the 400-entry partial index: every entry read is a hit, no rows removed by a filter, and the Limit stops it after 5 rows, however old the cancellations are.' },
    { label: 'Partial index, other status', before: `CREATE INDEX cancelled_idx ON orders_big (order_id) WHERE status = 'cancelled';`, sql: `SELECT order_id, customer_id, amount FROM orders_big WHERE status = 'returned' ORDER BY order_id DESC LIMIT 5`, expect: ['Index Scan'], match: ['orders_big_pkey'], note: 'The query asks for returned orders; the partial index only contains cancelled ones, so it cannot be used, and the plan falls back to the primary key plus a filter.' }],
  mistakes: [`The query must imply the index predicate in a form the planner can prove: <code>WHERE status = 'cancelled'</code> works; <code>WHERE status = $1</code> with a parameter usually does not (the planner cannot know the value when the plan is generic).`],
  dialects: [`SQL Server: "filtered indexes" (<code>CREATE INDEX … WHERE …</code>). SQLite: partial indexes. MySQL and Oracle have none (Oracle emulates it with a function-based index returning NULL for the other rows).`],
  tryit: [{ q: 'Total amount of cancelled orders per month of 2024 (first three months).', sql: `SELECT date_trunc('month', ordered_at)::date AS month, SUM(amount) AS cancelled_amount FROM orders_big WHERE status = 'cancelled' GROUP BY 1 ORDER BY 1 LIMIT 3;`, expected: `month | cancelled_amount\n2024-01-01 | 9306.00\n2024-02-01 | 9115.00\n2024-03-01 | 9694.50` }],
});

SQ.add({ ...T6,
  id: 't6-gin', group: 't6:scan', title: 'Array containment with a GIN index (index types)', level: 'medium',
  prompt: `<p>Count the customers tagged <code>vip</code> in each country: <code>country, vips</code>, ordered by country.</p>`,
  idea: `<p>A B-tree orders whole values, so it cannot answer "does this array <b>contain</b> 'vip'?". A <b>GIN</b> (generalized inverted) index stores, for each element, the list of rows containing it, like the index at the back of a book. It serves <code>@&gt;</code>, <code>&amp;&amp;</code> on arrays, JSONB containment and full-text search.</p>`,
  sql: String.raw`
SELECT country, COUNT(*) AS vips          --> One row per country.
FROM customers_big                        --> 2000 customers …
WHERE tags @> ARRAY['vip']                --> … whose tags contain 'vip'.
GROUP BY country                          --> Count per country.
ORDER BY country;                         --> Alphabetical.
`,
  expected: `country | vips
BR | 10
DE | 10
FR | 10
IT | 10
JP | 10
KR | 10
PT | 10
US | 10`,
  plans: [
    { label: 'No index', expect: ['Seq Scan'], note: 'Each of the 2000 arrays is checked.' },
    { label: 'GIN index', before: `CREATE INDEX ON customers_big USING gin (tags);`, expect: ['Bitmap Index Scan', 'Bitmap Heap Scan'], absent: ['Seq Scan'], note: 'The GIN index returns the 80 rows whose arrays contain vip; only their pages are read.' }],
  mistakes: [`<code>WHERE 'vip' = ANY (tags)</code> means the same thing but <b>cannot</b> use the GIN index. Write <code>tags @&gt; ARRAY['vip']</code>.`],
  dialects: [`Index types in PostgreSQL: <b>B-tree</b> (default: =, &lt;, ranges, ORDER BY, LIKE 'abc%'), <b>Hash</b> (= only), <b>GIN</b> (arrays, JSONB, full text), <b>GiST</b> (geometry, ranges, nearest-neighbour, exclusion constraints), <b>BRIN</b> (tiny block-range summaries for huge tables whose physical order follows a column, like append-only timestamps). MySQL: B-tree, FULLTEXT, spatial; JSON arrays through multi-valued indexes.`],
  tryit: [{ q: 'Customers with <b>both</b> tags vip and newsletter, in Portugal.', sql: `SELECT COUNT(*) AS both_tags FROM customers_big WHERE tags @> ARRAY['vip', 'newsletter'] AND country = 'PT';`, expected: `both_tags\n10` }],
});

// ===================================================================== composite indexes
SQ.add({ ...T6,
  id: 't6-composite', group: 't6:composite', title: 'Composite indexes and the leftmost-prefix rule', level: 'medium',
  prompt: `<p>With an index on <code>(customer_id, ordered_at)</code>, return customer 7's orders since 1 March 2024 in date order: <code>order_id, ordered_at</code>. Then check which other queries that index can serve.</p>`,
  idea: `<p>A composite B-tree sorts by the first column, then by the second <b>within</b> equal first values, like a phone book sorted by surname, then first name. So it can jump to:</p>
    <ul><li><code>customer_id = 7</code> (the leading column) → one contiguous range;</li>
    <li><code>customer_id = 7 AND ordered_at &gt;= …</code> (equality on the first, range on the second) → a narrower contiguous range, which is also in date order;</li>
    <li>but <b>not</b> <code>ordered_at &gt;= …</code> alone: those entries are scattered through every customer's section.</li></ul>
    <p>Rule of thumb for column order: equality columns first, then the range or sort column. Compare the cost of the first and third plans. The <b>Index</b> tab shows all three lookups on the small orders table.</p>`,
  sql: String.raw`
SELECT order_id, ordered_at                --> Columns asked for.
FROM orders_big                            --> The big table.
WHERE customer_id = 7                      --> Equality on the leading column …
  AND ordered_at >= DATE '2024-03-01'      --> … and a range on the second.
ORDER BY ordered_at;                       --> Already the index order within customer 7.
`,
  expected: `order_id | ordered_at
4074 | 2024-03-05 14:54:00
2074 | 2024-03-13 16:14:00
74 | 2024-03-21 17:34:00`,
  plans: [
    { label: 'Both columns', before: `CREATE INDEX ON orders_big (customer_id, ordered_at);`, expect: ['Bitmap Index Scan'], absent: ['Seq Scan'], note: 'Both conditions are in the Index Cond: the descent lands directly on customer 7\'s entries from 1 March on (3 rows, cost 31). For 3 rows the planner chose a bitmap scan plus a tiny in-memory sort over an ordered Index Scan; both are fine.' },
    { label: 'Second column only', before: `CREATE INDEX ON orders_big (customer_id, ordered_at);`, sql: `SELECT order_id, customer_id FROM orders_big WHERE ordered_at >= DATE '2024-12-30'`, expect: ['Seq Scan'], note: 'Only 54 rows match, but they are spread over all 2000 customers\' sections of the index. The planner reads the table instead.' },
    { label: 'Columns reversed', before: `CREATE INDEX ON orders_big (ordered_at, customer_id);`, expect: ['Bitmap Index Scan'], match: ['orders_big_ordered_at_customer_id_idx'], note: 'The index is still used, but the descent can only start at 1 March: it walks every entry from there on (about 16 700) and tests customer_id = 7 on each. Same 3 rows, cost 431 instead of 31.' }],
  index: { table: 'orders', cols: ['customer_id', 'ordered_at'], lookups: [
    { label: 'customer_id = 3 AND ordered_at ≥ 3 Mar', where: `customer_id = 3 AND ordered_at >= DATE '2024-03-03'`, seek: `customer_id = 3 AND ordered_at >= DATE '2024-03-03'` },
    { label: 'customer_id = 3', where: 'customer_id = 3', seek: 'customer_id = 3' },
    { label: 'ordered_at ≥ 1 Jun only', where: `ordered_at >= DATE '2024-06-01'`, note: 'The leading column is not constrained, so the matching entries are scattered.' }] },
  mistakes: [`Creating one single-column index per column and expecting them to combine. PostgreSQL can AND two bitmaps, but one composite index on (equality col, range col) is almost always better.`,
    `An index on (a, b) makes a separate index on (a) redundant; an index on (b) is not.`],
  dialects: [`PostgreSQL 18+ can sometimes "skip scan" a composite index when the leading column has very few distinct values; MySQL 8 and Oracle have similar skip scans. With 2000 customers it does not pay off here, and the leftmost-prefix rule is still what to say in an interview.`],
  tryit: [{ q: 'How many of customer 7\'s orders fall in each quarter?', sql: `SELECT EXTRACT(QUARTER FROM ordered_at)::int AS quarter, COUNT(*) AS orders FROM orders_big WHERE customer_id = 7 GROUP BY 1 ORDER BY 1;`, expected: `quarter | orders\n1 | 10` }],
});

// ===================================================================== SARGability
SQ.add({ ...T6,
  id: 't6-sargable', group: 't6:sarg', title: 'SARGable dates: a range instead of a function on the column', level: 'medium',
  links: { lc: { n: 1693, slug: 'daily-leads-and-partners', label: 'similar' } },
  prompt: `<p>Count the orders placed on 10 March 2024, in a way that can use an index on <code>ordered_at</code>.</p>`,
  idea: `<p>A predicate is <b>SARGable</b> (Search ARGument-able) when the indexed column stands <b>alone</b> on one side of the comparison. <code>ordered_at::date = '2024-03-10'</code> applies a function to every row's value; the index is sorted by <code>ordered_at</code>, not by <code>ordered_at::date</code>, so the planner cannot use it.</p>
    <p>Rewrite it as a <b>half-open range</b> on the raw column: <code>ordered_at &gt;= '2024-03-10' AND ordered_at &lt; '2024-03-11'</code>. Same rows, and the index can jump straight to them. (Or index the expression itself.)</p>`,
  sql: String.raw`
SELECT COUNT(*) AS orders                  --> One number.
FROM orders_big                            --> The big table.
WHERE ordered_at >= DATE '2024-03-10'      --> From midnight on the 10th …
  AND ordered_at <  DATE '2024-03-11';     --> … up to, not including, midnight on the 11th.
`,
  expected: `orders
55`,
  plans: [
    { label: 'Cast on the column', before: `CREATE INDEX ON orders_big (ordered_at);`, sql: `SELECT COUNT(*) AS orders FROM orders_big WHERE ordered_at::date = DATE '2024-03-10'`, expect: ['Seq Scan'], note: 'The index exists but is not used: every row is cast and compared. Note also the estimate (100 rows, a default guess for an expression) vs 55 actual.' },
    { label: 'Half-open range', before: `CREATE INDEX ON orders_big (ordered_at);`, expect: ['Index Only Scan'], absent: ['Seq Scan'], note: 'The same 55 rows straight from the index (an Index Only Scan: COUNT(*) needs no column from the table), and the estimate is exact because the statistics on ordered_at apply.' },
    { label: 'Expression index', before: `CREATE INDEX ON orders_big ((ordered_at::date));`, sql: `SELECT COUNT(*) AS orders FROM orders_big WHERE ordered_at::date = DATE '2024-03-10'`, expect: ['Bitmap Index Scan'], absent: ['Seq Scan'], note: 'Indexing the expression makes the cast version usable too, at the cost of another index to maintain. The query must use exactly the indexed expression.' }],
  index: { table: 'orders', cols: ['ordered_at'], lookups: [
    { label: 'range (SARGable)', where: `ordered_at >= DATE '2024-03-10' AND ordered_at < DATE '2024-03-11'`, seek: `ordered_at >= DATE '2024-03-10' AND ordered_at < DATE '2024-03-11'` },
    { label: 'ordered_at::date = … (not SARGable)', where: `ordered_at::date = DATE '2024-03-10'`, note: 'The matching entries happen to sit together, but the planner cannot know that: it would have to compute ordered_at::date for every entry to find them.' }] },
  wrong: [{ sql: `SELECT COUNT(*) AS orders FROM orders_big WHERE ordered_at BETWEEN DATE '2024-03-10' AND DATE '2024-03-11';`, why: 'SARGable, but wrong in general: BETWEEN includes both ends, so an order at exactly midnight on the 11th would be counted too (there is none in this data, so the count is still 55). Use a half-open range for time intervals.', expected: `orders\n55` }],
  mistakes: [`Other non-SARGable shapes: <code>WHERE EXTRACT(MONTH FROM d) = 3</code>, <code>WHERE price * 1.2 &gt; 100</code> (write <code>price &gt; 100 / 1.2</code>), <code>WHERE name LIKE '%son'</code> (leading wildcard), <code>WHERE COALESCE(col, 0) = 5</code>, and comparing a column with a value of another type that forces a cast on the column.`],
  tryit: [{ q: 'Orders in March 2024, SARGably (no EXTRACT).', sql: `SELECT COUNT(*) AS march_orders FROM orders_big WHERE ordered_at >= DATE '2024-03-01' AND ordered_at < DATE '2024-04-01';`, expected: `march_orders\n1704` }],
});

SQ.add({ ...T6,
  id: 't6-expression-index', group: 't6:sarg', title: 'Case-insensitive lookup with an expression index', level: 'easy',
  prompt: `<p>Users type their email in any case. Find the customer whose email is <code>user42@mail.com</code> ignoring case: <code>customer_id, email</code>.</p>`,
  idea: `<p><code>lower(email) = 'user42@mail.com'</code> is correct but not SARGable for an index on <code>email</code>. Index the expression: <code>CREATE INDEX ON customers_big (lower(email))</code>. The planner matches the query's <code>lower(email)</code> to the index's expression.</p>`,
  sql: String.raw`
SELECT customer_id, email                    --> The customer.
FROM customers_big                           --> 2000 customers.
WHERE lower(email) = 'user42@mail.com';      --> Case-insensitive match (stored as 'User42@Mail.com').
`,
  expected: `customer_id | email
42 | User42@Mail.com`,
  plans: [
    { label: 'Index on email', before: `CREATE INDEX ON customers_big (email);`, expect: ['Seq Scan'], note: 'The plain index is sorted by the stored text (with capitals); it cannot find lower(email) values.' },
    { label: 'Index on lower(email)', before: `CREATE INDEX ON customers_big (lower(email));`, expect: ['Bitmap Index Scan'], absent: ['Seq Scan'], note: 'The expression index matches the query\'s expression exactly. (Make it UNIQUE to stop two accounts differing only in case.)' }],
  mistakes: [`<code>WHERE email ILIKE 'user42@mail.com'</code> also ignores case but cannot use either B-tree index.`],
  dialects: [`PostgreSQL also has the <code>citext</code> type, or a case-insensitive ICU collation. MySQL's default collations are already case-insensitive (so <code>=</code> ignores case); MySQL 8 supports functional indexes <code>((lower(email)))</code>. SQL Server: index a computed column.`],
  tryit: [{ q: 'How many emails would collide if case were ignored? (none here)', sql: `SELECT COUNT(*) - COUNT(DISTINCT lower(email)) AS collisions FROM customers_big;`, expected: `collisions\n0` }],
});

// ===================================================================== joins
SQ.add({ ...T6,
  id: 't6-join-algos', group: 't6:join', title: 'Nested Loop, Hash Join, Merge Join: when each one wins', level: 'hard',
  prompt: `<p>Return the email and order ids of customers 7 and 8: <code>email, order_id</code>. Then compare how PostgreSQL joins the tables for this query and for a join over all customers.</p>`,
  idea: `<ul><li><b>Nested Loop</b>: for each outer row, look up matches in the inner side. Ideal here: 2 customers, each followed by an index lookup in orders (loops = 2).</li>
    <li><b>Hash Join</b>: hash the smaller side, stream the bigger one. The default for joining large sets on equality.</li>
    <li><b>Merge Join</b>: both sides sorted on the key, walked together. Wins when inputs are already sorted (indexes) or must be sorted anyway; also works for range-ish merge conditions.</li></ul>
    <p>The planner picks by estimated cost, mostly from <b>how many rows</b> each side has: one more reason row estimates matter.</p>`,
  sql: String.raw`
SELECT c.email, o.order_id                               --> Two columns.
FROM customers_big c                                     --> Outer side: customers …
JOIN orders_big o ON o.customer_id = c.customer_id       --> … with their orders.
WHERE c.customer_id IN (7, 8);                           --> Only two customers.
`,
  expected: `email | order_id
User7@Mail.com | 74
User8@Mail.com | 1753
User7@Mail.com | 2074
User8@Mail.com | 3753
User7@Mail.com | 4074
User8@Mail.com | 5753
User7@Mail.com | 6074
User8@Mail.com | 7753
User7@Mail.com | 8074
User8@Mail.com | 9753
User7@Mail.com | 10074
User8@Mail.com | 11753
User7@Mail.com | 12074
User8@Mail.com | 13753
User7@Mail.com | 14074
User8@Mail.com | 15753
User7@Mail.com | 16074
User8@Mail.com | 17753
User7@Mail.com | 18074
User8@Mail.com | 19753`,
  plans: [
    { label: 'Few rows: Nested Loop', before: `CREATE INDEX ON orders_big (customer_id);`, expect: ['Nested Loop'], note: 'Two outer rows, so the inner index lookup runs twice ("loops=2").' },
    { label: 'All rows: Hash Join', sql: `SELECT c.country, COUNT(*) AS orders FROM customers_big c JOIN orders_big o ON o.customer_id = c.customer_id GROUP BY c.country`, expect: ['Hash Join'], note: 'Every customer and every order: a nested loop would do 2000 lookups; hashing 2000 customers once is cheaper.' },
    { label: 'Hash joins disabled: Merge Join', before: `SET enable_hashjoin = off;`, sql: `SELECT c.country, COUNT(*) AS orders FROM customers_big c JOIN orders_big o ON o.customer_id = c.customer_id GROUP BY c.country`, expect: ['Merge Join'], note: 'customers comes sorted from its primary key; orders is pre-aggregated per customer and sorted. (PostgreSQL 19 pushes a partial aggregate below the join here.) enable_* settings are for experiments, never for production.' }],
  mistakes: [`A Nested Loop with a large outer side and no index on the inner join column is the classic slow plan: it is O(n × m). Usually it comes from a bad row estimate (the planner thought the outer side had 1 row).`],
  dialects: [`MySQL had only nested loops until 8.0.18 (hash join since then; no merge join). SQL Server and Oracle have all three, plus adaptive joins that choose at run time.`],
  tryit: [{ q: 'Orders per country for customers 1–100.', sql: `SELECT c.country, COUNT(*) AS orders FROM customers_big c JOIN orders_big o ON o.customer_id = c.customer_id WHERE c.customer_id <= 100 GROUP BY c.country ORDER BY c.country;`, expected: `country | orders\nBR | 120\nDE | 130\nFR | 130\nIT | 120\nJP | 130\nKR | 120\nPT | 120\nUS | 130` }],
});

SQ.add({ ...T6,
  id: 't6-n-plus-1', group: 't6:join', title: 'The N+1 query problem, and one set-based query instead', level: 'medium',
  prompt: `<p>For each customer in Portugal (PT), return <code>customer_id</code> and their number of orders, in <b>one query</b>, ordered by customer_id, first 5 rows.</p>`,
  idea: `<p>The <b>N+1 problem</b>: application code (often an ORM) runs one query to get N customers, then one more query <b>per customer</b> to get their orders: 1 + 250 round trips. Each is fast, but the network latency and per-query overhead add up, and the database never sees the whole job.</p>
    <p>The fix is to ask for everything at once: a join with GROUP BY (or the ORM's eager loading, <code>IN (…)</code> batching). Inside the database, a <b>correlated subquery</b> can behave the same way: the Plan tab's first variant runs its subplan <b>250 times</b>, each one scanning orders.</p>`,
  sql: String.raw`
SELECT c.customer_id, COUNT(o.order_id) AS orders           --> Customer and order count (0 if none).
FROM customers_big c                                        --> Customers …
LEFT JOIN orders_big o ON o.customer_id = c.customer_id     --> … with their orders, in one join.
WHERE c.country = 'PT'                                      --> The 250 Portuguese customers.
GROUP BY c.customer_id                                      --> One row per customer.
ORDER BY c.customer_id                                      --> Lowest id first …
LIMIT 5;                                                    --> … five rows shown.
`,
  expected: `customer_id | orders
8 | 10
16 | 10
24 | 10
32 | 10
40 | 10`,
  plans: [
    { label: 'Correlated subquery (N+1 inside the DB)', sql: `SELECT c.customer_id, (SELECT COUNT(*) FROM orders_big o WHERE o.customer_id = c.customer_id) AS orders FROM customers_big c WHERE c.country = 'PT' ORDER BY c.customer_id LIMIT 5`, expect: ['Seq Scan'], match: ['loops=5'], note: 'The subplan runs once per output row. With LIMIT 5 that is 5 full scans of orders; without the LIMIT it would be 250.' },
    { label: 'One join', expect: ['Hash Join'], note: 'Orders are read once, hashed against the 250 customers, and counted.' }],
  mistakes: [`Fixing N+1 with a correlated subquery just moves the loop into the database. Fine with an index on orders(customer_id) and few rows; a join is still the general answer.`],
  dialects: [`ORM fixes: Django <code>select_related</code> / <code>prefetch_related</code>, Rails <code>includes</code>, Hibernate <code>JOIN FETCH</code> / batch size, SQLAlchemy <code>selectinload</code>.`],
  tryit: [{ q: 'Without the LIMIT: how many orders did PT customers place in total?', sql: `SELECT COUNT(*) AS orders FROM customers_big c JOIN orders_big o ON o.customer_id = c.customer_id WHERE c.country = 'PT';`, expected: `orders\n2500` }],
});

// ===================================================================== memory and estimates
SQ.add({ ...T6,
  id: 't6-sort-spill', group: 't6:mem', title: 'Sorting: in memory, top-N, spilled to disk, or not at all', level: 'medium',
  prompt: `<p>Return the 10 biggest orders: <code>order_id, amount</code>, largest first. Compare the sort with and without LIMIT, with tiny <code>work_mem</code>, and with an index.</p>`,
  idea: `<p>A Sort needs memory up to <code>work_mem</code> (default 4 MB, per sort, per query). If the rows do not fit it switches to an <b>external merge</b> on disk, much slower. Under a LIMIT PostgreSQL keeps only the best N rows in a heap (<b>top-N heapsort</b>), so memory stays tiny. And an index on the sort column lets it read rows <b>already sorted</b> and stop after 10.</p>`,
  sql: String.raw`
SELECT order_id, amount        --> Columns asked for.
FROM orders_big                --> 20 000 orders.
ORDER BY amount DESC           --> Largest first …
LIMIT 10;                      --> … only ten.
`,
  expected: `order_id | amount
4054 | 504.98
8108 | 504.96
12162 | 504.94
16216 | 504.92
1351 | 504.87
5405 | 504.85
9459 | 504.83
13513 | 504.81
17567 | 504.79
2702 | 504.74`,
  plans: [
    { label: 'Full sort, work_mem 64kB', before: `SET work_mem = '64kB';`, sql: `SELECT order_id, amount FROM orders_big ORDER BY amount DESC`, expect: ['Sort'], match: ['external merge'], note: 'All 20 000 rows sorted with 64 kB of memory: "external merge  Disk".' },
    { label: 'With LIMIT 10', before: `SET work_mem = '64kB';`, expect: ['Sort', 'Limit'], match: ['top-N heapsort'], note: 'Same tiny work_mem, but only 10 rows are kept at a time: in memory.' },
    { label: 'Index on amount', before: `CREATE INDEX ON orders_big (amount);`, expect: ['Index Scan', 'Limit'], absent: ['Sort'], note: 'Index Scan Backward reads the largest amounts first and stops after 10 rows. No Sort node at all.' }],
  mistakes: [`Raising work_mem globally: it is per sort/hash node, per connection. 100 connections × several sorts × 256 MB can exhaust RAM. Raise it for one session or query (<code>SET LOCAL</code>).`],
  dialects: [`SQL Server: "sort warnings" / tempdb spills in the actual plan. MySQL: <code>sort_buffer_size</code>, "Using filesort" in EXPLAIN.`],
  tryit: [{ q: 'The 3 smallest orders.', sql: `SELECT order_id, amount FROM orders_big ORDER BY amount LIMIT 3;`, expected: `order_id | amount\n18919 | 5.03\n14865 | 5.05\n10811 | 5.07` }],
});

SQ.add({ ...T6,
  id: 't6-bad-estimate', group: 't6:mem', title: 'Stale statistics: the planner expected 12 rows and got 4010', level: 'hard',
  prompt: `<p>Count customer 7's orders. Then see what the planner believes right after a bulk load of 4000 more orders for that customer, before and after <code>ANALYZE</code>.</p>`,
  idea: `<p>The planner never counts rows while planning; it uses <b>statistics</b> (row counts, most common values, histograms) gathered by <code>ANALYZE</code> (autovacuum runs it after enough changes). After a big load and before the next ANALYZE, the statistics still describe the old data: customer 7 "has about 10 orders".</p>
    <p>Here the plan shape survives (an index scan for 4010 of 24 000 rows is still acceptable), but the misestimate (×334) is exactly what makes the planner choose a nested loop over millions of rows on a real system. Rule: after bulk loads, run <code>ANALYZE</code>.</p>`,
  sql: String.raw`
SELECT COUNT(*) AS orders     --> One number.
FROM orders_big               --> The big table …
WHERE customer_id = 7;        --> … for one customer.
`,
  expected: `orders
10`,
  plans: [
    { label: 'After bulk load, stale stats', before: `CREATE INDEX ON orders_big (customer_id);\nINSERT INTO orders_big\nSELECT 20000 + g, 7, TIMESTAMP '2024-12-31', 'delivered', 10 FROM generate_series(1, 4000) AS g;`, expect: ['Index Only Scan'], match: ['rows=12 width'], note: 'Estimated 12 rows (cost 12.5), actual 4010: the plan was costed for a different table. Heap Fetches: 4000 as well: the new rows are not marked all-visible yet (no VACUUM), so the "index-only" scan visited the table for each of them.' },
    { label: 'After ANALYZE', before: `CREATE INDEX ON orders_big (customer_id);\nINSERT INTO orders_big\nSELECT 20000 + g, 7, TIMESTAMP '2024-12-31', 'delivered', 10 FROM generate_series(1, 4000) AS g;\nANALYZE orders_big;`, expect: ['Index Only Scan'], match: ['rows=4010 width'], note: 'Fresh statistics: estimate and actual agree (4010), and the cost estimate rises to about 200.' }],
  mistakes: [`Correlated columns fool the planner even with fresh stats: it multiplies selectivities as if independent (city = 'Paris' AND country = 'FR'). <code>CREATE STATISTICS … (dependencies) ON city, country</code> teaches it the correlation.`],
  dialects: [`SQL Server: <code>UPDATE STATISTICS</code> / auto-update; MySQL: <code>ANALYZE TABLE</code> and histograms (8.0); Oracle: <code>DBMS_STATS.GATHER_TABLE_STATS</code>.`],
  tryit: [{ q: 'Which customers have the most orders? (top 3, ties by id)', sql: `SELECT customer_id, COUNT(*) AS orders FROM orders_big GROUP BY customer_id ORDER BY orders DESC, customer_id LIMIT 3;`, expected: `customer_id | orders\n1 | 10\n2 | 10\n3 | 10`, hint: 'Every customer has exactly 10 in the base data, so the lowest ids win the tie.' }],
});

// ===================================================================== pagination
SQ.add({ ...T6,
  id: 't6-keyset', group: 't6:page', title: 'Pagination: OFFSET vs keyset (seek) pagination', level: 'medium',
  prompt: `<p>Orders are listed by <code>(ordered_at, order_id)</code>, 10 per page. The last row of the previous page was ordered at <code>2024-07-01 12:00</code> with order_id 0. Return the next page: <code>order_id, ordered_at</code>.</p>`,
  idea: `<p><code>OFFSET 10000 LIMIT 10</code> makes the database produce 10 010 rows and throw 10 000 away: page 1000 is 1000× slower than page 1. Rows inserted while a user pages shift everything, so they see duplicates or skip rows.</p>
    <p><b>Keyset</b> pagination remembers the last row's sort key and asks for rows <b>after</b> it: <code>WHERE (ordered_at, order_id) &gt; (last_at, last_id) ORDER BY ordered_at, order_id LIMIT 10</code>. With an index on the same columns it is a seek plus 10 entries on every page. order_id makes the key unique, so ties on ordered_at never skip rows.</p>`,
  sql: String.raw`
SELECT order_id, ordered_at                                  --> One page of orders.
FROM orders_big                                              --> The big table.
WHERE (ordered_at, order_id) > ('2024-07-01 12:00', 0)       --> Strictly after the last row of the previous page (row comparison).
ORDER BY ordered_at, order_id                                --> Same order as the key …
LIMIT 10;                                                    --> … one page.
`,
  expected: `order_id | ordered_at
6524 | 2024-07-01 12:04:00
19572 | 2024-07-01 12:12:00
1171 | 2024-07-01 12:41:00
14219 | 2024-07-01 12:49:00
8866 | 2024-07-01 13:26:00
3513 | 2024-07-01 14:03:00
16561 | 2024-07-01 14:11:00
11208 | 2024-07-01 14:48:00
5855 | 2024-07-01 15:25:00
18903 | 2024-07-01 15:33:00`,
  plans: [
    { label: 'OFFSET 10000', before: `CREATE INDEX ON orders_big (ordered_at, order_id);`, sql: `SELECT order_id, ordered_at FROM orders_big ORDER BY ordered_at, order_id OFFSET 10000 LIMIT 10`, expect: ['Index Only Scan', 'Limit'], note: 'The index scan produces 10 010 rows ("actual rows") for a 10-row page.' },
    { label: 'Keyset', before: `CREATE INDEX ON orders_big (ordered_at, order_id);`, expect: ['Index Only Scan', 'Limit'], note: 'Index Cond on the row comparison: the scan starts right after the last row and reads exactly 10 entries.' }],
  mistakes: [`<code>WHERE ordered_at &gt; last_at OR (ordered_at = last_at AND order_id &gt; last_id)</code> is equivalent, but older planners and some databases use the index better with the row-value form (PostgreSQL) or need the expanded form (SQL Server, which has no row comparison).`,
    `Keyset cannot jump to "page 37" directly; it suits infinite scroll and "next/previous". Keep OFFSET for small, shallow page counts.`],
  tryit: [{ q: 'The page <b>before</b> that position: the 3 rows just before it, still shown in ascending order.', sql: `SELECT order_id, ordered_at FROM (SELECT order_id, ordered_at FROM orders_big WHERE (ordered_at, order_id) < ('2024-07-01 12:00', 0) ORDER BY ordered_at DESC, order_id DESC LIMIT 3) t ORDER BY ordered_at, order_id;`, expected: `order_id | ordered_at\n4182 | 2024-07-01 10:42:00\n17230 | 2024-07-01 10:50:00\n11877 | 2024-07-01 11:27:00`, hint: 'Seek backwards (reverse order, <), then flip the page back.' }],
});

// ===================================================================== partitioning
SQ.add({ ...T6, extra: BIG + '\n' + PART,
  id: 't6-partition', group: 't6:part', title: 'Range partitioning and partition pruning', level: 'medium',
  prompt: `<p><code>orders_part</code> holds the same orders as orders_big, partitioned by month. Return the number of orders and revenue for March 2024.</p>`,
  idea: `<p>A partitioned table is one logical table stored as several physical ones (here one per month). When the WHERE clause constrains the <b>partition key</b>, the planner <b>prunes</b>: partitions that cannot contain matching rows are not scanned at all. The plan shows a scan of <code>orders_part_03</code> only.</p>
    <p>A filter on another column (customer_id) gets no pruning: every partition is scanned and the results are appended. Partition for <b>data management</b> (dropping a month is instant, old months on cheap storage) and for queries that almost always filter on the key; it is not a substitute for indexes.</p>`,
  sql: String.raw`
SELECT COUNT(*) AS orders, SUM(amount) AS revenue    --> March totals.
FROM orders_part                                     --> The partitioned table …
WHERE ordered_at >= DATE '2024-03-01'                --> … filtered on the partition key …
  AND ordered_at <  DATE '2024-04-01';               --> … so only the March partition is read.
`,
  expected: `orders | revenue
1704 | 441408.49`,
  plans: [
    { label: 'Filter on the partition key', expect: ['Seq Scan'], absent: ['Append'], match: ['orders_part_03'], note: 'Only orders_part_03 appears: the other 11 partitions were pruned at planning time.' },
    { label: 'Filter on another column', sql: `SELECT COUNT(*) AS orders FROM orders_part WHERE customer_id = 7`, expect: ['Append'], note: 'Twelve scans under an Append: customer_id says nothing about which month a row is in.' }],
  mistakes: [`Wrapping the key in a function (<code>WHERE date_trunc('month', ordered_at) = …</code>) can defeat pruning, just like it defeats indexes.`,
    `Too many partitions (thousands) slow down planning. Monthly or daily partitions for event data are typical.`],
  dialects: [`PostgreSQL: RANGE, LIST and HASH partitioning (declarative since 10). MySQL: RANGE/LIST/HASH/KEY. BigQuery: partition by date/ingestion time + clustering; Snowflake: automatic micro-partitions with pruning on clustering keys. <b>Sharding</b> splits data across separate servers (Citus, Vitess, application-level); cross-shard joins and transactions are the hard part.`],
  tryit: [{ q: 'Orders per month for Q1 from the partitioned table.', sql: `SELECT date_trunc('month', ordered_at)::date AS month, COUNT(*) AS orders FROM orders_part WHERE ordered_at < DATE '2024-04-01' GROUP BY 1 ORDER BY 1;`, expected: `month | orders\n2024-01-01 | 1704\n2024-02-01 | 1595\n2024-03-01 | 1704` }],
});
