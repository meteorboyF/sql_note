// Tier 1 — Core mechanics & execution traps. All problems run on the shared dataset.

// ===================================================================== execution order
SQ.add({
  id: 't1-exec-order', group: 't1:ex', example: true, title: 'Why WHERE cannot see your alias', level: 'easy',
  prompt: `<p>Each <code>order_items</code> row has a <code>qty</code> and the <code>unit_price</code> charged. Return <code>order_id, product_id</code> and the <code>line_total</code> (qty × unit_price) of every line worth <b>more than 500</b>, largest first, ties by order_id.</p>`,
  idea: `<p>Step through the Pipeline: <b>WHERE runs before SELECT</b>, so when WHERE runs, the alias <code>line_total</code> does not exist yet. Either repeat the expression in WHERE (shown here), or compute it in a subquery/CTE and filter outside. ORDER BY runs <b>after</b> SELECT, so it may use the alias.</p>`,
  sql: String.raw`
SELECT order_id, product_id,                --> Runs 3rd (SELECT stage).
       qty * unit_price AS line_total       --> The alias line_total is born here, after WHERE.
FROM order_items                            --> Runs 1st.
WHERE qty * unit_price > 500                --> Runs 2nd: the alias does not exist yet, so repeat the expression.
ORDER BY line_total DESC, order_id;         --> Runs 4th, after SELECT: the alias is visible now.
`,
  expected: `order_id | product_id | line_total
105 | 1 | 1200.00
108 | 1 | 1200.00
118 | 1 | 1200.00
101 | 1 | 1100.00
104 | 7 | 600.00
106 | 4 | 600.00`,
  wrong: [{ sql: `SELECT order_id, product_id, qty * unit_price AS line_total FROM order_items WHERE line_total > 500 ORDER BY line_total DESC;`, why: 'WHERE is evaluated before SELECT, so the alias is unknown there.', error: 'column "line_total" does not exist' }],
  mistakes: [`Without the tie-breaker <code>order_id</code>, the three 1200.00 lines may come back in any order, and two runs can disagree.`,
    `Repeating the expression does not cost a second computation in practice, but writing it once in a CTE is easier to maintain.`],
  dialects: [`MySQL lets <b>HAVING</b> use SELECT aliases, and PostgreSQL/MySQL let <b>GROUP BY</b> use them; SQL Server allows neither. Snowflake, BigQuery and DuckDB do resolve some SELECT aliases in WHERE, but don't rely on that in interviews.`],
  tryit: [{ q: 'Write it with a CTE so the expression appears only once.', sql: `WITH lines AS (SELECT order_id, product_id, qty * unit_price AS line_total FROM order_items)\nSELECT order_id, product_id, line_total FROM lines WHERE line_total > 500 ORDER BY line_total DESC, order_id;`, expected: `order_id | product_id | line_total\n105 | 1 | 1200.00\n108 | 1 | 1200.00\n118 | 1 | 1200.00\n101 | 1 | 1100.00\n104 | 7 | 600.00\n106 | 4 | 600.00` }],
});

SQ.add({
  id: 't1-latest-event', group: 't1:order', title: 'Each customer\'s latest event: why the window function cannot go in WHERE', level: 'medium',
  prompt: `<p>For every known customer, return their <b>most recent</b> event: <code>customer_id, event_time, event_type</code>, ordered by customer_id. Solve it with <code>ROW_NUMBER()</code>.</p>`,
  idea: `<p>Window functions are computed in the <b>SELECT stage</b>, after WHERE has finished. So <code>WHERE ROW_NUMBER() OVER (…) = 1</code> is impossible: the number does not exist yet. Compute it in a subquery, then filter in the outer query. The subquery's SELECT stage happens before the outer WHERE.</p>
    <p><code>MAX(event_time) … GROUP BY customer_id</code> finds the latest <i>time</i>, but not the <i>type</i> of that event: there is no "event_type of the max row" aggregate. That is when ROW_NUMBER is the tool (Tier 5, top-N per group).</p>`,
  sql: String.raw`
SELECT customer_id, event_time, event_type          --> Outer query: return the original columns.
FROM (                                              --> The FROM is a subquery; it runs completely first.
  SELECT customer_id, event_time, event_type,       --> Inside: keep the columns …
         ROW_NUMBER() OVER (PARTITION BY customer_id   --> … and number each customer's events (restart per customer) …
                            ORDER BY event_time DESC) AS rn  --> … newest = 1.
  FROM events                                       --> All events …
  WHERE customer_id IS NOT NULL                     --> … of known customers.
) AS ranked                                         --> A subquery in FROM needs an alias.
WHERE rn = 1                                        --> Now rn is an ordinary column, so WHERE can use it.
ORDER BY customer_id;                               --> Final order.
`,
  expected: `customer_id | event_time | event_type
1 | 2024-02-10 08:30:00 | purchase
2 | 2024-01-16 09:00:00 | purchase
3 | 2024-02-03 12:00:00 | purchase
4 | 2024-02-05 19:20:00 | cart
5 | 2024-02-15 20:05:00 | purchase
6 | 2024-03-10 13:30:00 | purchase
7 | 2024-03-22 16:10:00 | visit
9 | 2024-04-02 10:00:00 | purchase`,
  window: { from: `SELECT customer_id, event_time, event_type FROM events WHERE customer_id IS NOT NULL`, calls: [{ fn: 'ROW_NUMBER()', over: 'PARTITION BY customer_id ORDER BY event_time DESC' }] },
  wrong: [{ sql: `SELECT customer_id, event_time, event_type FROM events WHERE ROW_NUMBER() OVER (PARTITION BY customer_id ORDER BY event_time DESC) = 1;`, why: 'Window functions only exist from the SELECT stage on.', error: 'window functions are not allowed in WHERE' }],
  mistakes: [`Ordering by <code>event_id</code> instead of <code>event_time</code>: ids are not in time order in this table (event 20 happened after event 5). "Latest" means the time column.`],
  dialects: [`Snowflake, BigQuery, DuckDB and Databricks have <code>QUALIFY</code>, a filter that runs <b>after</b> window functions: <code>… QUALIFY ROW_NUMBER() OVER (…) = 1</code>. PostgreSQL, MySQL and SQL Server need the subquery. PostgreSQL also has <code>DISTINCT ON</code>.`],
  tryit: [
    { q: 'With <code>GROUP BY</code> and <code>MAX</code>: you get the time, but how would you get the type?', sql: `SELECT customer_id, MAX(event_time) AS event_time FROM events WHERE customer_id IS NOT NULL GROUP BY customer_id ORDER BY customer_id;`, expected: `customer_id | event_time\n1 | 2024-02-10 08:30:00\n2 | 2024-01-16 09:00:00\n3 | 2024-02-03 12:00:00\n4 | 2024-02-05 19:20:00\n5 | 2024-02-15 20:05:00\n6 | 2024-03-10 13:30:00\n7 | 2024-03-22 16:10:00\n9 | 2024-04-02 10:00:00`, hint: 'You would have to join back to events on (customer_id, event_time), which breaks if two events share the latest time.' },
    { q: 'Solve it with PostgreSQL\'s <code>DISTINCT ON</code>.', sql: `SELECT DISTINCT ON (customer_id) customer_id, event_time, event_type FROM events WHERE customer_id IS NOT NULL ORDER BY customer_id, event_time DESC;`, expected: `customer_id | event_time | event_type\n1 | 2024-02-10 08:30:00 | purchase\n2 | 2024-01-16 09:00:00 | purchase\n3 | 2024-02-03 12:00:00 | purchase\n4 | 2024-02-05 19:20:00 | cart\n5 | 2024-02-15 20:05:00 | purchase\n6 | 2024-03-10 13:30:00 | purchase\n7 | 2024-03-22 16:10:00 | visit\n9 | 2024-04-02 10:00:00 | purchase` },
  ],
});

// ===================================================================== NULLs
SQ.add({
  id: 't1-never-ordered', group: 't1:ex', example: true, title: 'Customers who never ordered: NOT IN vs NOT EXISTS', level: 'easy',
  links: { lc: { n: 183, slug: 'customers-who-never-order', label: 'same pattern' } },
  prompt: `<p>Return the names of customers who never placed an order, as a column <code>customers</code>. Note that guest checkouts store <code>orders.customer_id</code> as NULL (order 122).</p>`,
  idea: `<p><code>x NOT IN (list)</code> means <code>x &lt;&gt; a AND x &lt;&gt; b AND …</code>. If the list contains a NULL, one of those comparisons is <code>x &lt;&gt; NULL</code> = NULL, and <code>… AND NULL</code> can never be TRUE. So <b>one NULL in the subquery makes NOT IN return nothing</b>. Open the <b>NULLs</b> tab: every customer gets FALSE or NULL, never TRUE.</p>
    <p><code>NOT EXISTS</code> asks a different question, "is there a matching row?", which is always TRUE or FALSE. Make it your default for anti-joins.</p>`,
  sql: String.raw`
SELECT c.name AS customers           --> Output column named as asked.
FROM customers c                     --> Every customer.
WHERE NOT EXISTS (                   --> Keep the customer if the subquery finds NO row …
  SELECT 1                           --> (what it selects does not matter, only whether a row exists)
  FROM orders o                      --> … among the orders …
  WHERE o.customer_id = c.customer_id  --> … belonging to this customer. The guest order's NULL never matches.
);                                   --> Correlated: re-evaluated for every customer.
`,
  expected: `customers
Hugo Lima
Kai Mori
Lena Vogt`,
  nulls: { from: 'customers', show: 'customer_id, name', exprs: ['customer_id NOT IN (SELECT customer_id FROM orders)', 'NOT EXISTS (SELECT 1 FROM orders o WHERE o.customer_id = customers.customer_id)', 'customer_id NOT IN (SELECT customer_id FROM orders WHERE customer_id IS NOT NULL)'],
    note: 'Hugo (id 8): <code>8 NOT IN (1, 2, …, 10, NULL)</code> = TRUE AND … AND <code>8 &lt;&gt; NULL</code> = TRUE AND NULL = <b>NULL</b>.' },
  wrong: [{ sql: `SELECT name AS customers FROM customers WHERE customer_id NOT IN (SELECT customer_id FROM orders);`, why: 'The guest order\'s NULL customer_id makes every NOT IN test FALSE or NULL, so the query returns <b>zero rows</b>, silently.', expected: `customers` }],
  mistakes: [`"Fixing" it by adding <code>WHERE customer_id IS NOT NULL</code> inside the subquery works, but you have to remember it every time. NOT EXISTS cannot fall into this trap.`,
    `<code>IN</code> (without NOT) is safe: <code>3 IN (3, NULL)</code> is TRUE. Only the negated form breaks.`],
  dialects: [`Same behaviour in every database: it is the SQL standard's three-valued logic.`],
  tryit: [{ q: 'Write the anti-join as <code>LEFT JOIN … WHERE o.order_id IS NULL</code>.', sql: `SELECT c.name AS customers FROM customers c LEFT JOIN orders o ON o.customer_id = c.customer_id WHERE o.order_id IS NULL;`, expected: `customers\nHugo Lima\nKai Mori\nLena Vogt`, hint: 'Test a column of orders that is never NULL in a real match: its primary key.' }],
  perf: `PostgreSQL plans NOT EXISTS (and LEFT JOIN … IS NULL) as a <b>hash anti-join</b>. A <code>NOT IN (subquery)</code> cannot be turned into an anti-join because of the NULL rule, so on large tables it can be dramatically slower as well as wrong.`,
});

SQ.add({
  id: 't1-count-variants', group: 't1:nulls', title: 'COUNT(*) vs COUNT(col) vs COUNT(DISTINCT), and AVG with NULLs', level: 'easy',
  prompt: `<p>In one row, describe <code>products</code>: all rows, rows with a price, distinct prices, distinct categories, the average price ignoring missing prices, the average if a missing price counts as 0 (both rounded to 2), and the sum of prices above 2000.</p>`,
  idea: `<ul><li><code>COUNT(*)</code> counts rows. <code>COUNT(col)</code> counts rows where col is <b>not NULL</b>. <code>COUNT(DISTINCT col)</code> counts different non-NULL values (Desk and Monitor share 300.00).</li>
    <li>Every aggregate except COUNT(*) <b>ignores NULLs</b>. So <code>AVG(price)</code> divides by 7 (the priced products), not 8. If a missing price should count as 0, say so with <code>COALESCE</code>.</li>
    <li>An aggregate over <b>no</b> rows gives NULL (SUM, AVG, MAX, …), but COUNT gives 0.</li></ul>`,
  sql: String.raw`
SELECT COUNT(*)                          AS all_rows,          --> 8: every row, NULLs or not.
       COUNT(price)                      AS priced,            --> 7: rows where price is not NULL.
       COUNT(DISTINCT price)             AS distinct_prices,   --> 6: the two 300.00s count once.
       COUNT(DISTINCT category)          AS categories,        --> 3.
       ROUND(AVG(price), 2)              AS avg_skip_nulls,    --> 1982 / 7: the Lamp is left out.
       ROUND(AVG(COALESCE(price, 0)), 2) AS avg_null_as_zero,  --> 1982 / 8: NULL turned into 0 first.
       SUM(price) FILTER (WHERE price > 2000) AS sum_over_2000 --> No row qualifies → SUM of nothing is NULL, not 0.
FROM products;                                                 --> No GROUP BY: the whole table is one group.
`,
  expected: `all_rows | priced | distinct_prices | categories | avg_skip_nulls | avg_null_as_zero | sum_over_2000
8 | 7 | 6 | 3 | 283.14 | 247.75 | NULL`,
  mistakes: [`<code>COUNT(DISTINCT a, b)</code> works only in MySQL. PostgreSQL: <code>COUNT(DISTINCT (a, b))</code>; portable: count from a <code>SELECT DISTINCT a, b</code> subquery.`,
    `<code>COUNT(col)</code> in a LEFT JOIN is the standard way to get 0 for parents with no children; <code>COUNT(*)</code> would count the NULL-filled row as 1 (Tier 2).`],
  tryit: [
    { q: 'How many <b>distinct cities</b> do customers live in? (Does Finn\'s NULL count?)', sql: `SELECT COUNT(DISTINCT city) AS cities FROM customers;`, expected: `cities\n8` },
    { q: 'Per category: number of products and number without a price.', sql: `SELECT category, COUNT(*) AS products, COUNT(*) - COUNT(price) AS unpriced FROM products GROUP BY category ORDER BY category;`, expected: `category | products | unpriced\nElectronics | 3 | 0\nFurniture | 3 | 1\nStationery | 2 | 0` },
  ],
});

SQ.add({
  id: 't1-browse-ratio', group: 't1:nulls', title: 'Browse-to-buy ratio with NULLIF (divide-by-zero safe)', level: 'medium',
  links: { lc: { n: 1322, slug: 'ads-performance', label: 'same pattern' } },
  prompt: `<p>For each known customer: ratio = purchase events ÷ (view events + cart events) × 100, rounded to 2 decimals. Customers who bought without viewing or carting anything have no ratio (NULL). Return <code>customer_id, ratio</code>, highest first with NULLs last, ties by id.</p>`,
  idea: `<p>Count the kinds of rows with conditional aggregates (<code>COUNT(*) FILTER (WHERE …)</code>). The denominator can be 0 (customer 5 only visited and bought), and dividing by 0 is an <b>error</b> in PostgreSQL. <code>NULLIF(denominator, 0)</code> turns 0 into NULL, and the division then gives NULL instead of failing.</p>`,
  sql: String.raw`
SELECT customer_id,                                                     --> One row per customer.
       ROUND(100.0 * COUNT(*) FILTER (WHERE event_type = 'purchase')   --> purchases × 100.0 (decimal from the start) …
             / NULLIF(COUNT(*) FILTER (WHERE event_type IN ('view', 'cart')), 0), 2)  --> … ÷ (views + carts); 0 → NULL, no error.
         AS ratio                                                       --> Name the metric.
FROM events                                                             --> All events …
WHERE customer_id IS NOT NULL                                           --> … of known customers.
GROUP BY customer_id                                                    --> Aggregate per customer.
ORDER BY ratio DESC NULLS LAST, customer_id;                            --> Best first; undefined ratios last.
`,
  expected: `customer_id | ratio
3 | 100.00
7 | 100.00
1 | 66.67
2 | 33.33
4 | 0.00
5 | NULL
6 | NULL
9 | NULL`,
  wrong: [{ sql: `SELECT customer_id, ROUND(100.0 * COUNT(*) FILTER (WHERE event_type = 'purchase') / COUNT(*) FILTER (WHERE event_type IN ('view', 'cart')), 2) AS ratio FROM events WHERE customer_id IS NOT NULL GROUP BY customer_id;`, why: 'Customer 5 has no views and no carts, so the denominator is 0.', error: 'division by zero' }],
  mistakes: [`Customer 2's view was logged twice (events 7 and 8), which lowers their ratio. Deduplicate the events first (Tier 0) if the numbers matter.`,
    `If the question wants 0 instead of NULL, wrap the result: <code>COALESCE(…, 0.00)</code>. Write <code>0.00</code>, not <code>0</code>, if output checkers compare text.`],
  dialects: [`<code>FILTER (WHERE …)</code> is standard SQL, supported by PostgreSQL and SQLite. MySQL, SQL Server, Snowflake, BigQuery: use <code>SUM(CASE WHEN … THEN 1 ELSE 0 END)</code> (or <code>COUNTIF</code> in BigQuery, <code>COUNT_IF</code> in Snowflake). BigQuery <code>SAFE_DIVIDE(a, b)</code> and Snowflake <code>DIV0NULL(a, b)</code> replace the NULLIF trick.`],
  tryit: [{ q: 'Rewrite it with <code>SUM(CASE …)</code> instead of FILTER, and show 0.00 instead of NULL.', sql: `SELECT customer_id, COALESCE(ROUND(100.0 * SUM(CASE WHEN event_type = 'purchase' THEN 1 ELSE 0 END) / NULLIF(SUM(CASE WHEN event_type IN ('view', 'cart') THEN 1 ELSE 0 END), 0), 2), 0.00) AS ratio FROM events WHERE customer_id IS NOT NULL GROUP BY customer_id ORDER BY ratio DESC, customer_id;`, expected: `customer_id | ratio\n3 | 100.00\n7 | 100.00\n1 | 66.67\n2 | 33.33\n4 | 0.00\n5 | 0.00\n6 | 0.00\n9 | 0.00` }],
});

SQ.add({
  id: 't1-biggest-single', group: 't1:nulls', title: 'Largest quantity that appears once (aggregate over an empty set)', level: 'easy',
  links: { lc: { n: 619, slug: 'biggest-single-number', label: 'same pattern' } },
  prompt: `<p>Return the largest <code>qty</code> that appears on <b>exactly one</b> order line, as <code>qty</code>. If there is none, return a single row containing NULL.</p>`,
  idea: `<p>First find the singles (<code>GROUP BY qty HAVING COUNT(*) = 1</code>), then take <code>MAX</code> over them. The outer MAX has no GROUP BY, so it always returns <b>exactly one row</b>: NULL when the inner query is empty. That is precisely the "return NULL" requirement.</p>
    <p>The tempting <code>… ORDER BY qty DESC LIMIT 1</code> returns <b>zero rows</b> when there is no single, not a NULL row (verified below on data with the singles deleted).</p>`,
  sql: String.raw`
SELECT MAX(qty) AS qty             --> One row always: the largest single, or NULL if there is none.
FROM (                             --> Inner query first:
  SELECT qty                       --> each distinct quantity …
  FROM order_items                 --> … from the order lines …
  GROUP BY qty                     --> … grouped by value …
  HAVING COUNT(*) = 1              --> … keeping only values that occur once.
) AS singles;                      --> Derived table alias.
`,
  expected: `qty
20`,
  checks: [
    { label: 'no singles → one NULL row', before: `DELETE FROM order_items WHERE qty IN (3, 4, 20);`, sql: `SELECT MAX(qty) AS qty FROM (SELECT qty FROM order_items GROUP BY qty HAVING COUNT(*) = 1) AS singles;`, expected: `qty\nNULL` },
    { label: 'no singles → LIMIT version returns no row', before: `DELETE FROM order_items WHERE qty IN (3, 4, 20);`, sql: `SELECT qty FROM order_items GROUP BY qty HAVING COUNT(*) = 1 ORDER BY qty DESC LIMIT 1;`, expected: `qty` },
  ],
  mistakes: [`<code>SELECT qty … ORDER BY qty DESC LIMIT 1</code>: correct when a single exists, but returns an <b>empty result</b> (not NULL) otherwise.`],
  tryit: [{ q: 'Return <b>all</b> quantities that appear exactly once, largest first.', sql: `SELECT qty FROM order_items GROUP BY qty HAVING COUNT(*) = 1 ORDER BY qty DESC;`, expected: `qty\n20\n4\n3` }],
});

// ===================================================================== WHERE vs HAVING
SQ.add({
  id: 't1-duplicate-emails', group: 't1:having', title: 'Duplicate e-mails (GROUP BY … HAVING)', level: 'easy',
  links: { lc: { n: 182, slug: 'duplicate-emails', label: 'same pattern' } },
  prompt: `<p>Return every e-mail address used by more than one customer, compared <b>case-insensitively</b>, with how many customers use it.</p>`,
  idea: `<p>"More than once" is a property of a <b>group</b>, not of a row, so it belongs in HAVING. WHERE runs before grouping and cannot use <code>COUNT(*)</code>. Watch the bands in the GROUP BY stage: each band becomes one row in HAVING.</p>
    <p>E-mail addresses are case-insensitive in practice: <code>eve@mail.com</code> and <code>Eve@Mail.com</code> are the same mailbox. Group by <code>LOWER(email)</code>.</p>`,
  sql: String.raw`
SELECT LOWER(email) AS email,      --> The normalised address …
       COUNT(*) AS n               --> … and how many customers have it.
FROM customers                     --> Every customer.
WHERE email IS NOT NULL            --> A missing e-mail is not a duplicate of anything.
GROUP BY LOWER(email)              --> One group per address, ignoring case.
HAVING COUNT(*) > 1;               --> Keep groups with 2+ rows.
`,
  expected: `email | n
eve@mail.com | 2`,
  wrong: [{ sql: `SELECT email FROM customers WHERE COUNT(*) > 1 GROUP BY email;`, why: 'WHERE filters single rows before groups exist; aggregates are not allowed there.', error: 'aggregate functions are not allowed in WHERE' },
    { sql: `SELECT email, COUNT(*) AS n FROM customers GROUP BY email HAVING COUNT(*) > 1;`, why: 'Exact comparison: <code>eve@mail.com</code> and <code>Eve@Mail.com</code> fall into different groups, so no duplicate is found.', expected: `email | n` }],
  mistakes: [`In PostgreSQL the <code>citext</code> type compares case-insensitively automatically. A unique index on <code>LOWER(email)</code> stops new duplicates from being created.`],
  tryit: [{ q: 'Return each duplicated address with the list of customer ids using it.', sql: `SELECT LOWER(email) AS email, STRING_AGG(customer_id::text, ',' ORDER BY customer_id) AS ids FROM customers WHERE email IS NOT NULL GROUP BY LOWER(email) HAVING COUNT(*) > 1;`, expected: `email | ids\neve@mail.com | 5,9` }],
});

SQ.add({
  id: 't1-count-distinct-having', group: 't1:having', title: 'Event types used by at least 6 customers (COUNT DISTINCT in HAVING)', level: 'easy',
  links: { lc: { n: 596, slug: 'classes-with-at-least-5-students', label: 'same pattern' } },
  prompt: `<p>Return the event types that at least <b>six different customers</b> produced.</p>`,
  idea: `<p>Group by event type and count <b>distinct</b> customers. <code>COUNT(*)</code> counts rows: customer 2's duplicated view and customers who repeat an action inflate it. <code>COUNT(DISTINCT customer_id)</code> also skips the anonymous NULL visitor.</p>`,
  sql: String.raw`
SELECT event_type                           --> One row per qualifying type.
FROM events                                 --> All events.
GROUP BY event_type                         --> One group per type.
HAVING COUNT(DISTINCT customer_id) >= 6;    --> Different customers; repeats and the NULL visitor don't count.
`,
  expected: `event_type
visit
purchase`,
  wrong: [{ sql: `SELECT event_type FROM events GROUP BY event_type HAVING COUNT(*) >= 6;`, why: 'Counts rows: views have 6 rows but only 5 customers, because customer 2\'s view was logged twice.', expected: `event_type\nvisit\nview\npurchase` }],
  tryit: [{ q: 'Show rows and distinct customers side by side for every type.', sql: `SELECT event_type, COUNT(*) AS events, COUNT(DISTINCT customer_id) AS customers FROM events GROUP BY event_type ORDER BY event_type;`, expected: `event_type | events | customers\ncart | 4 | 3\npurchase | 8 | 7\nview | 6 | 5\nvisit | 12 | 8` }],
});

SQ.add({
  id: 't1-sold-only-q1', group: 't1:having', title: 'Products sold only in Q1 (HAVING MIN/MAX)', level: 'medium',
  links: { lc: { n: 1084, slug: 'sales-analysis-iii', label: 'same pattern' } },
  prompt: `<p>Return the products that were ordered <b>only</b> between 2024-01-01 and 2024-03-31: at least one order in that range and none outside it. Output <code>product_id, name</code>.</p>`,
  idea: `<p>"Only in the range" is about <b>all</b> of a product's orders, so it is a group condition. The trick: all dates are inside the range exactly when the <b>earliest</b> is ≥ the start and the <b>latest</b> is before the end: <code>HAVING MIN(d) &gt;= start AND MAX(d) &lt; end</code>.</p>
    <p>Filtering with WHERE instead removes the out-of-range orders <b>before</b> grouping, so a laptop ordered in January and April still looks like a Q1-only product. (The join brings each order line's date in; Tier 2 covers joins.)</p>`,
  sql: String.raw`
SELECT p.product_id, p.name                       --> Output columns.
FROM products p                                   --> Start from products …
JOIN order_items oi ON oi.product_id = p.product_id  --> … joined to every line they appear on (the never-sold Lamp drops out) …
JOIN orders o ON o.order_id = oi.order_id         --> … and to the order, for its date.
GROUP BY p.product_id, p.name                     --> One group per product, holding all its orders.
HAVING MIN(o.ordered_at) >= DATE '2024-01-01'     --> Earliest order is not before Q1 …
   AND MAX(o.ordered_at) <  DATE '2024-04-01';    --> … and latest order is before April.
`,
  expected: `product_id | name
7 | Monitor`,
  wrong: [{ sql: `SELECT DISTINCT p.product_id, p.name FROM products p JOIN order_items oi ON oi.product_id = p.product_id JOIN orders o ON o.order_id = oi.order_id WHERE o.ordered_at >= DATE '2024-01-01' AND o.ordered_at < DATE '2024-04-01';`, why: 'Answers "ordered at least once in Q1". Every product sold in Q1, but WHERE threw the later orders away before anyone looked.', expected: `product_id | name\n1 | Laptop\n2 | Mouse\n3 | Desk\n4 | Chair\n5 | Notebook\n6 | Pen\n7 | Monitor` }],
  mistakes: [`In PostgreSQL you could write <code>GROUP BY p.product_id</code> alone: name depends on the primary key, so it is allowed (functional dependency). MySQL with ONLY_FULL_GROUP_BY also accepts it; SQL Server does not.`],
  tryit: [{ q: 'Same idea with a boolean aggregate: <code>BOOL_AND</code> is TRUE when the condition holds for every row of the group.', sql: `SELECT p.product_id, p.name FROM products p JOIN order_items oi ON oi.product_id = p.product_id JOIN orders o ON o.order_id = oi.order_id GROUP BY p.product_id, p.name HAVING BOOL_AND(o.ordered_at < DATE '2024-04-01');`, expected: `product_id | name\n7 | Monitor` }],
});

SQ.add({
  id: 't1-having-no-group', group: 't1:having', title: 'HAVING without GROUP BY: one row or none', level: 'medium',
  prompt: `<p>Return the total value of all order lines as one row named <code>revenue</code>, but only if at least <b>5 lines are worth more than 500</b>. Otherwise return <b>no rows at all</b>.</p>`,
  idea: `<p>With aggregates and no GROUP BY, the whole table is one group, so the query returns exactly one row. HAVING then decides whether that single group survives: the result is <b>one row or zero rows</b>. It is the only way to make a pure-aggregate query return nothing.</p>
    <p>The condition counts a subset of rows with <code>COUNT(*) FILTER (WHERE …)</code>, while SUM still adds up every line.</p>`,
  sql: String.raw`
SELECT SUM(qty * unit_price) AS revenue                    --> Total of ALL lines (the single group).
FROM order_items                                           --> Every order line.
HAVING COUNT(*) FILTER (WHERE qty * unit_price > 500) >= 5;  --> Keep the one group only if 5+ lines exceed 500.
`,
  expected: `revenue
8365.00`,
  checks: [{ label: 'threshold 7 → zero rows', sql: `SELECT SUM(qty * unit_price) AS revenue FROM order_items HAVING COUNT(*) FILTER (WHERE qty * unit_price > 500) >= 7;`, expected: `revenue` }],
  mistakes: [`Moving the condition to WHERE (<code>WHERE qty * unit_price &gt; 500</code>) changes the meaning: SUM would add only the big lines.`],
  tryit: [{ q: 'Compare: does <code>SELECT SUM(qty) FROM order_items WHERE qty &gt; 100</code> return zero rows or one row?', sql: `SELECT SUM(qty) AS units FROM order_items WHERE qty > 100;`, expected: `units\nNULL`, hint: 'No GROUP BY + an aggregate = always exactly one row, even when WHERE removed everything.' }],
});

// ===================================================================== conditional aggregation / pivot
SQ.add({
  id: 't1-monthly-orders', group: 't1:pivot', title: 'Monthly orders and revenue (conditional aggregation)', level: 'medium',
  links: { lc: { n: 1193, slug: 'monthly-transactions-i', label: 'same pattern' } },
  prompt: `<p>For each month (<code>YYYY-MM</code>) return the number of orders, the number of <b>cancelled</b> orders, the revenue of all order lines and the revenue of cancelled orders: <code>month, orders, cancelled, revenue, cancelled_revenue</code>, ordered by month.</p>`,
  idea: `<p>Conditional aggregation: one pass over the rows, several aggregates, each looking only at the rows it cares about: <code>COUNT(…) FILTER (WHERE status = 'cancelled')</code> or <code>SUM(CASE WHEN … THEN x ELSE 0 END)</code>.</p>
    <p>Three traps: a month with no cancelled orders gives <code>SUM(…) FILTER</code> = <b>NULL</b>, so wrap it in COALESCE. Revenue lives in order_items, so the join repeats each order once per line, which means orders must be counted with <code>COUNT(DISTINCT o.order_id)</code> (run the wrong query). And May has no orders, so it has no row at all (Tier 3 builds a calendar to fill such gaps).</p>`,
  sql: String.raw`
SELECT TO_CHAR(o.ordered_at, 'YYYY-MM') AS month,                         --> Format the timestamp as year-month.
       COUNT(DISTINCT o.order_id) AS orders,                              --> Orders, not lines: the join repeats each order per line.
       COUNT(DISTINCT o.order_id) FILTER (WHERE o.status = 'cancelled') AS cancelled,  --> Only cancelled orders.
       SUM(oi.qty * oi.unit_price) AS revenue,                            --> Value of every line in the month.
       COALESCE(SUM(oi.qty * oi.unit_price)                               --> Value of cancelled lines; NULL if none …
                FILTER (WHERE o.status = 'cancelled'), 0) AS cancelled_revenue  --> … turned into 0.
FROM orders o                                                             --> Every order …
JOIN order_items oi ON oi.order_id = o.order_id                           --> … with its lines.
GROUP BY month                                                            --> PostgreSQL lets GROUP BY use the SELECT alias.
ORDER BY month;                                                           --> Chronological ('YYYY-MM' sorts correctly as text).
`,
  expected: `month | orders | cancelled | revenue | cancelled_revenue
2024-01 | 3 | 0 | 1540.00 | 0
2024-02 | 4 | 1 | 2425.00 | 1200.00
2024-03 | 7 | 1 | 2630.00 | 300.00
2024-04 | 3 | 0 | 1275.00 | 0
2024-06 | 3 | 0 | 495.00 | 0`,
  wrong: [{ sql: `SELECT TO_CHAR(o.ordered_at, 'YYYY-MM') AS month, COUNT(*) AS orders FROM orders o JOIN order_items oi ON oi.order_id = o.order_id GROUP BY month ORDER BY month;`, why: '<code>COUNT(*)</code> counts joined rows, which here means order <b>lines</b>: January has 3 orders but 5 lines.', expected: `month | orders\n2024-01 | 5\n2024-02 | 4\n2024-03 | 10\n2024-04 | 4\n2024-06 | 3` }],
  mistakes: [`<code>GROUP BY month</code> (an alias) works in PostgreSQL and MySQL but not SQL Server. There, repeat the expression.`,
    `Filtering <code>WHERE status = 'cancelled'</code> would make the other columns wrong. Conditional aggregation exists precisely so you do not need WHERE for one column.`],
  dialects: [`Month bucketing: PostgreSQL <code>TO_CHAR(d, 'YYYY-MM')</code> or <code>DATE_TRUNC('month', d)</code>; MySQL <code>DATE_FORMAT(d, '%Y-%m')</code>; SQL Server <code>FORMAT(d, 'yyyy-MM')</code> (slow) or <code>DATEFROMPARTS(YEAR(d), MONTH(d), 1)</code>; BigQuery <code>FORMAT_DATE('%Y-%m', d)</code>; Snowflake <code>TO_CHAR(d, 'YYYY-MM')</code>.`],
  tryit: [{ q: 'Without the join: per month, the number of orders in each status as columns (delivered, shipped, other).', sql: `SELECT TO_CHAR(ordered_at, 'YYYY-MM') AS month, COUNT(*) FILTER (WHERE status = 'delivered') AS delivered, COUNT(*) FILTER (WHERE status = 'shipped') AS shipped, COUNT(*) FILTER (WHERE status NOT IN ('delivered', 'shipped')) AS other FROM orders GROUP BY month ORDER BY month;`, expected: `month | delivered | shipped | other\n2024-01 | 3 | 0 | 0\n2024-02 | 2 | 0 | 2\n2024-03 | 5 | 1 | 1\n2024-04 | 3 | 0 | 0\n2024-06 | 2 | 1 | 0` }],
});

SQ.add({
  id: 't1-pivot-funnel', group: 't1:pivot', title: 'Pivot events into one row per customer', level: 'easy',
  links: { lc: { n: 1179, slug: 'reformat-department-table', label: 'same pattern' } },
  prompt: `<p>Turn <code>events</code> into one row per known customer with the time of their <b>first</b> visit, view, cart and purchase in separate columns (NULL when they never did that step), ordered by customer_id.</p>`,
  idea: `<p>A <b>pivot</b> is GROUP BY the row key plus one conditional aggregate per output column: <code>MIN(event_time) FILTER (WHERE event_type = 'view') AS first_view</code>. Without a matching row the aggregate gets no input and returns NULL, which is exactly the "never did it" signal a funnel analysis needs (Tier 5).</p>`,
  sql: String.raw`
SELECT customer_id,                                                        --> Row key: one output row per customer.
       MIN(event_time) FILTER (WHERE event_type = 'visit')    AS first_visit,     --> Only visit rows feed this column.
       MIN(event_time) FILTER (WHERE event_type = 'view')     AS first_view,      --> Only views; none → NULL.
       MIN(event_time) FILTER (WHERE event_type = 'cart')     AS first_cart,      --> Only carts.
       MIN(event_time) FILTER (WHERE event_type = 'purchase') AS first_purchase   --> Only purchases.
FROM events                                                                --> All events …
WHERE customer_id IS NOT NULL                                              --> … of known customers.
GROUP BY customer_id                                                       --> Collapse each customer to one row.
ORDER BY customer_id;                                                      --> Tidy output.
`,
  expected: `customer_id | first_visit | first_view | first_cart | first_purchase
1 | 2024-01-05 09:50:00 | 2024-01-05 09:58:00 | 2024-01-05 10:05:00 | 2024-01-05 10:15:00
2 | 2024-01-16 08:40:00 | 2024-01-16 08:45:00 | 2024-01-16 08:55:00 | 2024-01-16 09:00:00
3 | 2024-02-03 11:30:00 | 2024-02-03 11:40:00 | NULL | 2024-02-03 12:00:00
4 | 2024-02-05 19:00:00 | 2024-02-05 19:10:00 | 2024-02-05 19:20:00 | NULL
5 | 2024-02-15 19:50:00 | NULL | NULL | 2024-02-15 20:05:00
6 | 2024-03-10 13:00:00 | NULL | NULL | 2024-03-10 13:30:00
7 | 2024-03-22 14:30:00 | 2024-03-22 14:50:00 | NULL | 2024-03-22 15:00:00
9 | 2024-04-02 09:30:00 | NULL | NULL | 2024-04-02 10:00:00`,
  mistakes: [`Counting instead (<code>COUNT(*) FILTER (…)</code>) gives 0, not NULL, for a missing step. Both are valid; pick what the question asks.`,
    `A pivot needs the output columns written out. If the categories are not known in advance, that is dynamic SQL.`],
  dialects: [`SQL Server, Oracle, Snowflake and BigQuery have a <code>PIVOT</code> operator (syntax varies). PostgreSQL has <code>crosstab()</code> in the tablefunc extension. Conditional aggregation works everywhere and is what interviewers expect.`],
  tryit: [{ q: 'Count each event type per customer instead (0 when none) for customers 1–4.', sql: `SELECT customer_id, COUNT(*) FILTER (WHERE event_type = 'visit') AS visits, COUNT(*) FILTER (WHERE event_type = 'view') AS views, COUNT(*) FILTER (WHERE event_type = 'cart') AS carts, COUNT(*) FILTER (WHERE event_type = 'purchase') AS purchases FROM events WHERE customer_id <= 4 GROUP BY customer_id ORDER BY customer_id;`, expected: `customer_id | visits | views | carts | purchases\n1 | 3 | 1 | 2 | 2\n2 | 1 | 2 | 1 | 1\n3 | 1 | 1 | 0 | 1\n4 | 1 | 1 | 1 | 0` }],
});

SQ.add({
  id: 't1-time-to-buy', group: 't1:pivot', title: 'Average time from first visit to first purchase (pivot, then average)', level: 'medium',
  links: { lc: { n: 1661, slug: 'average-time-of-process-per-machine', label: 'same pattern' } },
  prompt: `<p>For customers who bought, how long did it take from their first visit to their first purchase? Return the number of such customers (<code>buyers</code>) and the average time in minutes rounded to 1 decimal (<code>avg_minutes</code>).</p>`,
  idea: `<p>Two levels of aggregation. First <b>pivot</b> each customer into one row with <code>first_visit</code> and <code>first_purchase</code>; then average the differences. Customer 4 never bought, so their difference is NULL and AVG skips them, which is what we want.</p>
    <p>Subtracting timestamps gives an <code>interval</code>; <code>EXTRACT(EPOCH FROM interval)</code> turns it into seconds.</p>`,
  sql: String.raw`
SELECT COUNT(first_purchase) AS buyers,                         --> Customers with a purchase (NULLs not counted).
       ROUND(AVG(EXTRACT(EPOCH FROM first_purchase - first_visit)) / 60, 1)  --> Average seconds ÷ 60 = minutes …
         AS avg_minutes                                         --> … rounded to one decimal.
FROM (                                                          --> Step 1 (runs first): one row per customer.
  SELECT customer_id,                                           --> The customer …
         MIN(event_time) FILTER (WHERE event_type = 'visit')    AS first_visit,     --> … first visit …
         MIN(event_time) FILTER (WHERE event_type = 'purchase') AS first_purchase   --> … and first purchase, side by side.
  FROM events                                                   --> All events …
  WHERE customer_id IS NOT NULL                                 --> … of known customers.
  GROUP BY customer_id                                          --> Collapse each customer to one row.
) AS f;                                                         --> Step 2: aggregate the pivoted rows.
`,
  expected: `buyers | avg_minutes
7 | 25.7`,
  mistakes: [`Using <code>MAX(event_time) - MIN(event_time)</code> per customer measures the whole span of their activity (customer 1 came back weeks later), not the time to the first purchase.`,
    `<code>COUNT(*)</code> would say 8 buyers: the never-buying customer 4 still has a row in the pivot.`],
  tryit: [{ q: 'Show the minutes per customer, quickest first.', sql: `SELECT customer_id, EXTRACT(EPOCH FROM MIN(event_time) FILTER (WHERE event_type = 'purchase') - MIN(event_time) FILTER (WHERE event_type = 'visit')) / 60 AS minutes FROM events WHERE customer_id IS NOT NULL GROUP BY customer_id HAVING COUNT(*) FILTER (WHERE event_type = 'purchase') > 0 ORDER BY minutes, customer_id;`, expected: `customer_id | minutes\n5 | 15.0000000000000000\n2 | 20.0000000000000000\n1 | 25.0000000000000000\n3 | 30.0000000000000000\n6 | 30.0000000000000000\n7 | 30.0000000000000000\n9 | 30.0000000000000000`, hint: 'EXTRACT returns numeric, so dividing keeps many decimals; wrap it in ROUND for display.' }],
  perf: `The self-join version (events a JOIN events b ON same customer AND a is a visit AND b is a purchase) reads the table twice and multiplies rows for repeat visitors; the pivot reads it once.`,
});

SQ.add({
  id: 't1-units-per-line', group: 't1:pivot', title: 'Average units per line and bulk percentage (two division traps)', level: 'easy',
  links: { lc: { n: 1211, slug: 'queries-quality-and-percentage', label: 'same pattern' } },
  prompt: `<p>For each product that was ordered: the average number of units per order line (<code>avg_units</code>) and the percentage of its lines with 5 or more units (<code>pct_bulk</code>), both rounded to 2 decimals, ordered by product_id.</p>`,
  idea: `<p>Two traps in one query: <code>SUM(qty) / COUNT(*)</code> is <b>integer division</b> (cast first, or use <code>AVG</code>), and a percentage is "conditional count ÷ count × 100", so write the <code>100.0</code> first.</p>`,
  sql: String.raw`
SELECT product_id,                                                     --> Group key.
       ROUND(SUM(qty)::numeric / COUNT(*), 2) AS avg_units,            --> Cast first: 7 units / 5 lines must be 1.40, not 1.
       ROUND(100.0 * COUNT(*) FILTER (WHERE qty >= 5) / COUNT(*), 2)   --> Bulk lines × 100.0 ÷ all lines.
         AS pct_bulk                                                   --> Name the second metric.
FROM order_items                                                       --> All order lines.
GROUP BY product_id                                                    --> One row per product.
ORDER BY product_id;                                                   --> Stable order.
`,
  expected: `product_id | avg_units | pct_bulk
1 | 1.00 | 0.00
2 | 1.40 | 0.00
3 | 1.00 | 0.00
4 | 2.00 | 0.00
5 | 5.00 | 50.00
6 | 11.67 | 100.00
7 | 1.33 | 0.00`,
  wrong: [{ sql: `SELECT product_id, ROUND(SUM(qty) / COUNT(*), 2) AS avg_units FROM order_items GROUP BY product_id ORDER BY product_id;`, why: 'bigint ÷ bigint is integer division: the Mouse\'s 1.40 becomes 1 and the Pen\'s 11.67 becomes 11, before ROUND ever sees them.', expected: `product_id | avg_units\n1 | 1.00\n2 | 1.00\n3 | 1.00\n4 | 2.00\n5 | 5.00\n6 | 11.00\n7 | 1.00` }],
  tryit: [{ q: 'Compute both with <code>AVG</code>: of qty, and of a 0/1 flag <code>(qty &gt;= 5)::int</code>.', sql: `SELECT product_id, ROUND(AVG(qty), 2) AS avg_units, ROUND(100 * AVG((qty >= 5)::int), 2) AS pct_bulk FROM order_items GROUP BY product_id ORDER BY product_id;`, expected: `product_id | avg_units | pct_bulk\n1 | 1.00 | 0.00\n2 | 1.40 | 0.00\n3 | 1.00 | 0.00\n4 | 2.00 | 0.00\n5 | 5.00 | 50.00\n6 | 11.67 | 100.00\n7 | 1.33 | 0.00`, hint: 'AVG of an integer column returns numeric in PostgreSQL, so no cast is needed.' }],
});

// ===================================================================== GROUPING SETS / ROLLUP / CUBE
SQ.add({
  id: 't1-rollup', group: 't1:rollup', title: 'Subtotals and grand total with ROLLUP and GROUPING()', level: 'medium',
  prompt: `<p>Return revenue per category and product, plus a <b>subtotal per category</b> and a <b>grand total</b>, labelled <code>'All products'</code> / <code>'All categories'</code>, with each category's subtotal right after its products and the grand total last.</p>`,
  idea: `<p><code>GROUP BY ROLLUP (category, product)</code> = the groupings <code>(category, product)</code>, <code>(category)</code> and <code>()</code>, UNION-ed. In the subtotal rows the rolled-up column is NULL. <code>GROUPING(col)</code> returns 1 when the NULL means "all values" (a subtotal) and 0 when it is a real value. That is how you label rows safely even when the data itself contains NULLs (run the wrong query on employees, where Kim's department is NULL).</p>
    <p>Sorting: <code>ORDER BY GROUPING(category), category, GROUPING(product), product</code> puts detail rows before their subtotal and the grand total last.</p>`,
  sql: String.raw`
SELECT CASE WHEN GROUPING(p.category) = 1 THEN 'All categories' ELSE p.category END AS category,  --> 1 = this row sums over all categories.
       CASE WHEN GROUPING(p.name) = 1 THEN 'All products' ELSE p.name END AS product,           --> 1 = subtotal over products.
       SUM(oi.qty * oi.unit_price) AS revenue                                                   --> Sum for whichever grouping this row is.
FROM order_items oi                                                                             --> Every order line …
JOIN products p ON p.product_id = oi.product_id                                                 --> … with its product's category and name.
GROUP BY ROLLUP (p.category, p.name)                                                            --> (category, product) + (category) + ().
ORDER BY GROUPING(p.category), p.category, GROUPING(p.name), p.name;                            --> Details, then subtotal, grand total last.
`,
  expected: `category | product | revenue
Electronics | Laptop | 4700.00
Electronics | Monitor | 1200.00
Electronics | Mouse | 175.00
Electronics | All products | 6075.00
Furniture | Chair | 1200.00
Furniture | Desk | 920.00
Furniture | All products | 2120.00
Stationery | Notebook | 100.00
Stationery | Pen | 70.00
Stationery | All products | 170.00
All categories | All products | 8365.00`,
  wrong: [{ sql: `SELECT COALESCE(dept, 'All departments') AS dept, SUM(salary) AS total FROM employees GROUP BY ROLLUP (dept);`, why: 'Labelling with COALESCE: Kim\'s real NULL department (65000) is labelled as a total too, so two rows claim to be "All departments".', expected: `dept | total\nEng | 645000\nExec | 250000\nSales | 400000\nSupport | 55000\nAll departments | 65000\nAll departments | 1415000` }],
  mistakes: [`ROLLUP is hierarchical: <code>ROLLUP(a, b)</code> gives (a,b), (a), () but never (b) alone. For every combination use CUBE.`],
  dialects: [`MySQL: <code>GROUP BY a, b WITH ROLLUP</code> (and <code>GROUPING()</code> since 8.0; no CUBE / GROUPING SETS). SQL Server, Oracle, Snowflake, BigQuery, PostgreSQL: <code>ROLLUP</code>, <code>CUBE</code>, <code>GROUPING SETS</code>. SQLite has none of them, so UNION ALL the groupings yourself.`],
  tryit: [
    { q: 'Employees: salary total per department and overall, labelling the NULL department <code>(none)</code> and the total <code>All</code> correctly.', sql: `SELECT CASE WHEN GROUPING(dept) = 1 THEN 'All' ELSE COALESCE(dept, '(none)') END AS department, SUM(salary) AS total FROM employees GROUP BY ROLLUP (dept) ORDER BY GROUPING(dept), dept NULLS LAST;`, expected: `department | total\nEng | 645000\nExec | 250000\nSales | 400000\nSupport | 55000\n(none) | 65000\nAll | 1415000`, hint: 'The output is aliased <code>department</code> so that ORDER BY dept sorts the raw column (NULL last), not the label.' },
    { q: 'Only per-category totals and the grand total with <code>GROUPING SETS</code>.', sql: `SELECT p.category, SUM(oi.qty * oi.unit_price) AS revenue FROM order_items oi JOIN products p ON p.product_id = oi.product_id GROUP BY GROUPING SETS ((p.category), ());`, expected: `category | revenue\nElectronics | 6075.00\nFurniture | 2120.00\nStationery | 170.00\nNULL | 8365.00` },
  ],
});

// ===================================================================== set operations
SQ.add({
  id: 't1-active-days', group: 't1:setops', title: 'Days with any activity (UNION vs UNION ALL)', level: 'easy',
  prompt: `<p>List every calendar day in January and February 2024 on which the shop saw <b>an order or a website event</b>, each day once, in date order.</p>`,
  idea: `<p><code>UNION</code> = combine and remove duplicates; <code>UNION ALL</code> = combine and keep everything (faster: no sort or hash). UNION removes duplicates <b>inside each branch too</b>: 5 January has one order and five events, but appears once.</p>
    <p>Each branch is a full SELECT with its <b>own</b> WHERE. Column names come from the first branch; ORDER BY at the end sorts the whole result.</p>`,
  sql: String.raw`
SELECT ordered_at::date AS day FROM orders     --> Branch 1: the day of every order …
WHERE ordered_at < DATE '2024-03-01'           --> … in January or February (its own WHERE).
UNION                                          --> Combine and de-duplicate the whole result.
SELECT event_time::date FROM events            --> Branch 2: the day of every event …
WHERE event_time < DATE '2024-03-01'           --> … same period. The column name comes from branch 1.
ORDER BY day;                                  --> Sorts the combined result.
`,
  expected: `day
2024-01-05
2024-01-16
2024-01-28
2024-02-03
2024-02-05
2024-02-10
2024-02-15
2024-02-20`,
  stages: [
    { name: 'Branch 1', sql: `SELECT ordered_at::date AS day FROM orders WHERE ordered_at < DATE '2024-03-01' ORDER BY 1`, note: 'The first SELECT on its own: 7 order days.', lines: [1, 2] },
    { name: 'Branch 2', sql: `SELECT event_time::date AS day FROM events WHERE event_time < DATE '2024-03-01' ORDER BY 1`, note: 'The second SELECT: 22 events, many on the same days.', lines: [4, 5] },
    { name: 'UNION ALL would give', sql: `SELECT COUNT(*) AS rows FROM (SELECT ordered_at::date FROM orders WHERE ordered_at < DATE '2024-03-01' UNION ALL SELECT event_time::date FROM events WHERE event_time < DATE '2024-03-01') t`, note: 'UNION ALL just appends: 7 + 22 = 29 rows.', lines: [3, 3] },
    { name: 'UNION', sql: `SELECT ordered_at::date AS day FROM orders WHERE ordered_at < DATE '2024-03-01' UNION SELECT event_time::date FROM events WHERE event_time < DATE '2024-03-01' ORDER BY day`, note: 'UNION removes every duplicate row, across branches and inside a branch: 8 distinct days.', lines: [1, 6] },
  ],
  mistakes: [`Using UNION "to be safe" when the branches cannot overlap: you pay for a sort/hash for nothing. Use UNION ALL unless you need de-duplication.`,
    `Branches must have the same number of columns with compatible types, matched by <b>position</b>, not name.`,
    `<code>SELECT … ORDER BY x UNION SELECT …</code> is a syntax error; ORDER BY/LIMIT go at the very end (or inside parentheses around a branch).`],
  dialects: [`<code>EXCEPT</code> is called <code>MINUS</code> in Oracle (Snowflake accepts both). <code>INTERSECT ALL</code> / <code>EXCEPT ALL</code> exist in PostgreSQL, DB2 and BigQuery but not SQL Server. In BigQuery you must write <code>UNION DISTINCT</code> or <code>UNION ALL</code>.`],
  tryit: [
    { q: 'Days with <b>both</b> an order and an event.', sql: `SELECT ordered_at::date AS day FROM orders WHERE ordered_at < DATE '2024-03-01' INTERSECT SELECT event_time::date FROM events WHERE event_time < DATE '2024-03-01' ORDER BY day;`, expected: `day\n2024-01-05\n2024-01-16\n2024-02-03\n2024-02-10\n2024-02-15\n2024-02-20` },
    { q: 'Order days with <b>no</b> website event at all (whole dataset).', sql: `SELECT ordered_at::date AS day FROM orders EXCEPT SELECT event_time::date FROM events ORDER BY day;`, expected: `day\n2024-01-28\n2024-03-01\n2024-03-02\n2024-03-03\n2024-03-04\n2024-04-11\n2024-04-15\n2024-06-02\n2024-06-05\n2024-06-07` },
  ],
});

SQ.add({
  id: 't1-unpivot', group: 't1:setops', title: 'Unpivot columns into rows (UNION ALL)', level: 'easy',
  links: { lc: { n: 1795, slug: 'rearrange-products-table', label: 'same pattern' } },
  prompt: `<p>For customers 1–4, turn the <code>name</code>, <code>email</code> and <code>city</code> columns into rows of <code>customer_id, field, value</code>, skipping missing values.</p>`,
  idea: `<p>Unpivoting is the reverse of a pivot: one SELECT per column, each emitting the column name as a literal, glued with <code>UNION ALL</code> (the branches cannot overlap because the label differs, so no de-duplication is needed). Each branch drops its NULLs, which removes Dana's missing e-mail.</p>`,
  sql: String.raw`
SELECT customer_id, 'name' AS field, name AS value          --> Branch 1: the name column as rows.
FROM customers WHERE customer_id <= 4                       --> Customers 1–4 (name is never NULL).
UNION ALL                                                   --> Append.
SELECT customer_id, 'email', email                          --> Branch 2; column names come from branch 1.
FROM customers WHERE customer_id <= 4 AND email IS NOT NULL --> Skip the missing e-mail.
UNION ALL                                                   --> Append again.
SELECT customer_id, 'city', city                            --> Branch 3.
FROM customers WHERE customer_id <= 4 AND city IS NOT NULL; --> Skip missing cities.
`,
  expected: `customer_id | field | value
1 | name | Ana Silva
2 | name | Ben Okafor
3 | name | Chen Wei
4 | name | Dana Cruz
1 | email | ana@shop.io
2 | email | ben.o@mail.com
3 | email | chen@shop.io
1 | city | Lisbon
2 | city | Lagos
3 | city | Shanghai
4 | city | Lisbon`,
  stages: [
    { name: 'name branch', sql: `SELECT customer_id, 'name' AS field, name AS value FROM customers WHERE customer_id <= 4`, note: 'Every customer once, labelled name.', lines: [1, 2] },
    { name: 'email branch', sql: `SELECT customer_id, 'email' AS field, email AS value, email IS NOT NULL AS _keep FROM customers WHERE customer_id <= 4`, note: 'Dana has no e-mail and is dropped by this branch\'s WHERE.', lines: [4, 5] },
    { name: 'city branch', sql: `SELECT customer_id, 'city' AS field, city AS value, city IS NOT NULL AS _keep FROM customers WHERE customer_id <= 4`, note: 'All four have a city.', lines: [7, 8] },
    { name: 'UNION ALL', sql: `SELECT customer_id, 'name' AS field, name AS value FROM customers WHERE customer_id <= 4 UNION ALL SELECT customer_id, 'email', email FROM customers WHERE customer_id <= 4 AND email IS NOT NULL UNION ALL SELECT customer_id, 'city', city FROM customers WHERE customer_id <= 4 AND city IS NOT NULL`, note: 'The three branches appended: 11 rows. Columns are named by the first branch.', lines: [1, 8] },
  ],
  dialects: [`SQL Server, Oracle, Snowflake, BigQuery and Databricks have <code>UNPIVOT</code> (which drops NULLs by default). PostgreSQL's idiomatic way is <code>CROSS JOIN LATERAL (VALUES …)</code>, which reads the table once instead of three times.`],
  tryit: [{ q: 'Unpivot with <code>CROSS JOIN LATERAL (VALUES …)</code>.', sql: `SELECT c.customer_id, v.field, v.value FROM customers c CROSS JOIN LATERAL (VALUES ('name', c.name), ('email', c.email), ('city', c.city)) AS v(field, value) WHERE c.customer_id <= 4 AND v.value IS NOT NULL;`, expected: `customer_id | field | value\n1 | name | Ana Silva\n1 | email | ana@shop.io\n1 | city | Lisbon\n2 | name | Ben Okafor\n2 | email | ben.o@mail.com\n2 | city | Lagos\n3 | name | Chen Wei\n3 | email | chen@shop.io\n3 | city | Shanghai\n4 | name | Dana Cruz\n4 | city | Lisbon` }],
});

SQ.add({
  id: 't1-except-both', group: 't1:setops', title: 'Reporting-line audit (EXCEPT both ways, parentheses)', level: 'easy',
  links: { lc: { n: 1965, slug: 'employees-with-missing-information', label: 'same pattern' } },
  prompt: `<p>HR audit of the reporting lines. List, as one sorted column <code>id</code>, the ids that appear on <b>only one side</b>: employees who manage nobody, and manager ids that belong to no employee.</p>`,
  idea: `<p>"In A but not B" is <code>A EXCEPT B</code>. Here A = all employee ids and B = all manager ids. We need both directions, combined with UNION. <b>Parentheses matter</b>: UNION and EXCEPT have the same precedence and run left to right, so without them <code>A EXCEPT B UNION B EXCEPT A</code> means <code>((A EXCEPT B) UNION B) EXCEPT A</code>. (INTERSECT binds tighter than both.)</p>
    <p>Ada's manager_id is NULL; set operations treat NULL as a value, so filter it out or a NULL row would appear.</p>`,
  sql: String.raw`
(SELECT emp_id FROM employees                  --> Every employee id …
 EXCEPT                                        --> … minus …
 SELECT manager_id FROM employees)             --> … every manager id → people who manage nobody.
UNION                                          --> Combine both lists.
(SELECT manager_id FROM employees              --> Every manager id …
 WHERE manager_id IS NOT NULL                  --> … (Ada's NULL is not an id) …
 EXCEPT                                        --> … minus …
 SELECT emp_id FROM employees)                 --> … every employee id → managers who do not exist.
ORDER BY 1;                                    --> Sort the combined result (column 1).
`,
  expected: `emp_id
5
6
7
8
9
10
11
12
99`,
  stages: [
    { name: 'Manage nobody', sql: `SELECT emp_id, name, emp_id NOT IN (SELECT manager_id FROM employees WHERE manager_id IS NOT NULL) AS _keep FROM employees ORDER BY 1`, note: '<code>employees EXCEPT managers</code>: ids 1–4 manage someone and are removed.', lines: [1, 3] },
    { name: 'Missing managers', sql: `SELECT DISTINCT manager_id, manager_id NOT IN (SELECT emp_id FROM employees) AS _keep FROM employees WHERE manager_id IS NOT NULL ORDER BY 1`, note: '<code>managers EXCEPT employees</code>: only 99, Lou\'s manager who left.', lines: [5, 8] },
    { name: 'UNION + ORDER BY', sql: `(SELECT emp_id FROM employees EXCEPT SELECT manager_id FROM employees) UNION (SELECT manager_id FROM employees WHERE manager_id IS NOT NULL EXCEPT SELECT emp_id FROM employees) ORDER BY 1`, note: 'Both lists combined and sorted.', lines: [4, 9] },
  ],
  wrong: [{ sql: `SELECT emp_id FROM employees EXCEPT SELECT manager_id FROM employees UNION SELECT manager_id FROM employees WHERE manager_id IS NOT NULL EXCEPT SELECT emp_id FROM employees ORDER BY 1;`, why: 'Without parentheses this is <code>((E EXCEPT M) UNION M) EXCEPT E</code>: the final EXCEPT removes every employee id again.', expected: `emp_id\n99` }],
  mistakes: [`The output column is called <code>emp_id</code> (named by the first branch), even though 99 came from manager_id.`],
  tryit: [{ q: 'The first half with <code>NOT EXISTS</code>: employees nobody reports to.', sql: `SELECT e.emp_id FROM employees e WHERE NOT EXISTS (SELECT 1 FROM employees r WHERE r.manager_id = e.emp_id) ORDER BY e.emp_id;`, expected: `emp_id\n5\n6\n7\n8\n9\n10\n11\n12` }],
});
