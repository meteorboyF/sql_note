// Tier 9 — One problem, many solutions. Each problem lists several correct approaches. tools/verify.js
// checks that every approach returns the solution's answer on the shop data AND on a generated
// copy about 270x bigger (schema "scale", see SQC.SCALE_SQL), and that an approach marked "best"
// does no more plan work there than any approach marked "avoid". Verdicts were written after
// reading the measured numbers (SHOW_BENCH=1 node tools/verify.js t9-).
const T9 = { pipeline: false, join: false, window: false };

// ===================================================================== existence
SQ.add({ ...T9,
  id: 't9-never-ordered', group: 't9:ex', example: true, title: 'Customers who never ordered: four anti-joins', level: 'easy',
  bench: {"pg":"19.0","rows":[{"work":13370,"cost":212.33,"ms":6,"types":["Sort","Hash Join (Anti)","Seq Scan on customers c","Hash","Seq Scan on orders o"]},{"work":13370,"cost":212.33,"ms":4,"types":["Sort","Hash Join (Anti)","Seq Scan on customers c","Hash","Seq Scan on orders o"]},{"work":13370,"cost":211.96,"ms":3,"types":["Sort","Hash Join (Anti)","Seq Scan on customers c","Hash","Seq Scan on orders o"]},{"work":15770,"cost":284.18,"ms":5,"types":["Sort","SetOp","Seq Scan on customers","Hash Join","Seq Scan on orders o","Hash","Seq Scan on customers c"]}],"end":1},
  links: { lc: { n: 183, slug: 'customers-who-never-order', label: 'same pattern' } },
  prompt: `<p>List the customers who have never placed an order: <code>customer_id, name</code>, by id.</p>`,
  idea: `<p>"Rows of A with no match in B" is an <b>anti-join</b>. SQL has four common spellings. They return the same rows <i>here</i>, but they differ in NULL safety, in what the planner can do with them, and in how clearly they say what you mean.</p>`,
  sql: String.raw`
SELECT c.customer_id, c.name                 --> Each customer …
FROM customers c                             --> … from the customer table …
WHERE NOT EXISTS (                           --> … for whom there is no …
  SELECT 1 FROM orders o                     --> … order …
  WHERE o.customer_id = c.customer_id        --> … belonging to them.
)
ORDER BY c.customer_id;                      --> By id.
`,
  expected: `customer_id | name
8 | Hugo Lima
11 | Kai Mori
12 | Lena Vogt`,
  approaches: [
    { name: 'NOT EXISTS', verdict: 'best', why: `<p>Says exactly what is meant, is <b>NULL-safe</b> (a guest order with a NULL customer cannot break it), and PostgreSQL turns it into a <b>Hash Anti Join</b>: one pass over each table.</p>` },
    { name: 'LEFT JOIN … IS NULL', verdict: 'good', sql: `SELECT c.customer_id, c.name FROM customers c LEFT JOIN orders o ON o.customer_id = c.customer_id WHERE o.order_id IS NULL ORDER BY c.customer_id;`,
      why: `<p>PostgreSQL recognises this shape and produces the <b>same Hash Anti Join</b>, so the work is identical. It is a little less direct to read, and you must test a column that is never NULL in a real match (the primary key <code>o.order_id</code>), not any column of <code>o</code>.</p>` },
    { name: 'NOT IN (with IS NOT NULL)', verdict: 'situational', sql: `SELECT c.customer_id, c.name FROM customers c WHERE c.customer_id NOT IN (SELECT o.customer_id FROM orders o WHERE o.customer_id IS NOT NULL) ORDER BY c.customer_id;`,
      why: `<p>Correct <b>only</b> because of the <code>IS NOT NULL</code>: without it, one guest order makes the whole result empty (see the wrong query). The <code>IS NOT NULL</code> also helps the planner: PostgreSQL 19 (the version running here) can then prove no NULLs reach the NOT IN and plans the same Hash Anti Join, so the work is identical. Without it, and in older versions, it falls back to a hashed subplan, which turns into a row-by-row scan if the subquery's rows don't fit in memory. Other databases differ, so the habit is still: don't use NOT IN on nullable columns.</p>` },
    { name: 'EXCEPT', verdict: 'good', sql: `SELECT customer_id, name FROM customers EXCEPT SELECT c.customer_id, c.name FROM customers c JOIN orders o ON o.customer_id = c.customer_id ORDER BY customer_id;`,
      why: `<p>Set thinking: all customers minus those with orders. It must compare <b>every output column</b>, removes duplicates, and here needs an extra join to rebuild <code>name</code> on the right side, so it does more work. Handy when comparing two whole queries.</p>` },
  ],
  verdict: `<p>Default to <b>NOT EXISTS</b>. LEFT JOIN … IS NULL is equally fast in PostgreSQL (and the habit of many MySQL users). Avoid NOT IN on nullable columns. Use EXCEPT for "rows in query A but not in query B" comparisons.</p>`,
  wrong: [{ sql: `SELECT customer_id, name FROM customers WHERE customer_id NOT IN (SELECT customer_id FROM orders) ORDER BY customer_id;`, why: 'Order 122 is a guest order with a NULL customer_id. <code>x NOT IN (…, NULL)</code> is never TRUE, so no customer survives.', expected: `customer_id | name` }],
  tryit: [{ q: 'Products never sold, written with NOT EXISTS.', sql: `SELECT p.product_id, p.name FROM products p WHERE NOT EXISTS (SELECT 1 FROM order_items oi WHERE oi.product_id = p.product_id) ORDER BY p.product_id;`, expected: `product_id | name\n8 | Lamp` }],
});

SQ.add({ ...T9,
  id: 't9-signup-week', group: 't9:exist', title: 'Customers who ordered within 7 days of signing up', level: 'easy',
  bench: {"pg":"19.0","rows":[{"work":14241,"cost":173.66,"ms":4,"types":["Sort","Hash Join (Right Semi)","Seq Scan on orders o","Hash","Seq Scan on customers c"]},{"work":14590,"cost":194.06,"ms":3,"types":["Unique","Sort","Hash Join","Seq Scan on orders o","Hash","Seq Scan on customers c"]},{"work":7202508,"cost":196870.28,"ms":755,"types":["Index Scan on customers c using customers_pkey","Aggregate","Seq Scan on orders o"]}],"end":1},
  prompt: `<p>Which customers placed an order within 7 days of signing up (on the signup day or the 6 days after)? Return <code>customer_id, name</code>, by id.</p>`,
  idea: `<p>A <b>semi-join</b>: keep a customer if at least one matching order exists. The trap is producing duplicates (a customer with two early orders) or counting everything when one match is enough.</p>`,
  sql: String.raw`
SELECT c.customer_id, c.name                            --> Each customer …
FROM customers c                                        --> … from customers …
WHERE EXISTS (                                          --> … if at least one …
  SELECT 1 FROM orders o                                --> … order …
  WHERE o.customer_id = c.customer_id                   --> … of theirs …
    AND o.ordered_at >= c.signup_date                   --> … placed on or after signup …
    AND o.ordered_at <  c.signup_date + 7               --> … and before day 7 (half-open range).
)
ORDER BY c.customer_id;                                 --> By id.
`,
  expected: `customer_id | name
1 | Ana Silva
2 | Ben Okafor
5 | Eve Martin
9 | eve martin
10 | Jon Park`,
  approaches: [
    { name: 'EXISTS', verdict: 'best', why: `<p>Can stop at the <b>first</b> matching order and never duplicates a customer. PostgreSQL plans it as a Hash Semi Join with the date test as a join filter.</p>` },
    { name: 'JOIN + DISTINCT', verdict: 'good', sql: `SELECT DISTINCT c.customer_id, c.name FROM customers c JOIN orders o ON o.customer_id = c.customer_id AND o.ordered_at >= c.signup_date AND o.ordered_at < c.signup_date + 7 ORDER BY c.customer_id;`,
      why: `<p>Produces one row per matching <i>order</i>, then removes duplicates afterwards. Correct, but the DISTINCT hides the fan-out instead of avoiding it; on wide rows the de-duplication is real extra work.</p>` },
    { name: 'COUNT(*) > 0', verdict: 'avoid', sql: `SELECT c.customer_id, c.name FROM customers c WHERE (SELECT COUNT(*) FROM orders o WHERE o.customer_id = c.customer_id AND o.ordered_at >= c.signup_date AND o.ordered_at < c.signup_date + 7) > 0 ORDER BY c.customer_id;`,
      why: `<p>Counts <b>all</b> matches when one is enough, and a scalar subquery cannot be turned into a join: it runs once per customer. Without an index on <code>orders(customer_id)</code> that is a full scan of orders per customer.</p>` },
  ],
  verdict: `<p><b>EXISTS</b> for "has at least one". Reach for JOIN only when you need columns from the matching rows.</p>`,
  tryit: [{ q: 'Customers with at least one <i>cancelled</i> order (EXISTS).', sql: `SELECT c.customer_id, c.name FROM customers c WHERE EXISTS (SELECT 1 FROM orders o WHERE o.customer_id = c.customer_id AND o.status = 'cancelled') ORDER BY c.customer_id;`, expected: `customer_id | name\n1 | Ana Silva\n7 | Gia Rossi` }],
});

SQ.add({ ...T9,
  id: 't9-both-months', group: 't9:exist', title: 'Customers who ordered in both January and February', level: 'medium',
  bench: {"pg":"19.0","rows":[{"work":12190,"cost":289.69,"ms":3,"types":["Sort","SetOp","Seq Scan on orders","Seq Scan on orders orders_1"]},{"work":7877,"cost":201.25,"ms":4,"types":["GroupAggregate","Sort","Seq Scan on orders"]},{"work":15576,"cost":329.24,"ms":3,"types":["Sort","Hash Join (Semi)","Hash Join (Right Semi)","Seq Scan on orders o_1","Hash","Seq Scan on customers c","Hash","Seq Scan on orders o"]}],"end":1},
  prompt: `<p>Return the <code>customer_id</code> of every customer with at least one order in January 2024 <b>and</b> at least one in February 2024, by id.</p>`,
  idea: `<p>A retention question in disguise. You can intersect two sets, group and count distinct months, or test two EXISTS conditions. Watch the guest orders: set operations treat NULLs as equal, so a NULL customer_id could show up as a "customer".</p>`,
  sql: String.raw`
SELECT customer_id FROM orders                                    --> Customers with a January order …
WHERE customer_id IS NOT NULL                                     --> … ignoring guest orders …
  AND ordered_at >= '2024-01-01' AND ordered_at < '2024-02-01'    --> … in January …
INTERSECT                                                         --> … that are also …
SELECT customer_id FROM orders                                    --> … customers with an order …
WHERE customer_id IS NOT NULL                                     --> … (again no guests) …
  AND ordered_at >= '2024-02-01' AND ordered_at < '2024-03-01'    --> … in February.
ORDER BY customer_id;                                             --> By id.
`,
  expected: `customer_id
1
2`,
  approaches: [
    { name: 'INTERSECT', verdict: 'good', why: `<p>Reads like the question. Each side is a scan of orders; INTERSECT then de-duplicates and matches the two sets. Remember the <code>IS NOT NULL</code>: INTERSECT considers NULL equal to NULL.</p>` },
    { name: 'GROUP BY + HAVING', verdict: 'best', sql: `SELECT customer_id FROM orders WHERE customer_id IS NOT NULL AND ordered_at >= '2024-01-01' AND ordered_at < '2024-03-01' GROUP BY customer_id HAVING COUNT(DISTINCT date_trunc('month', ordered_at)) = 2 ORDER BY customer_id;`,
      why: `<p>One pass over orders, grouped by customer. Scales to "ordered in each of the last 6 months" by changing two numbers, where INTERSECT would need six branches.</p>` },
    { name: 'Two EXISTS', verdict: 'good', sql: `SELECT c.customer_id FROM customers c WHERE EXISTS (SELECT 1 FROM orders o WHERE o.customer_id = c.customer_id AND o.ordered_at >= '2024-01-01' AND o.ordered_at < '2024-02-01') AND EXISTS (SELECT 1 FROM orders o WHERE o.customer_id = c.customer_id AND o.ordered_at >= '2024-02-01' AND o.ordered_at < '2024-03-01') ORDER BY c.customer_id;`,
      why: `<p>Starts from customers, so it is naturally NULL-safe, and each EXISTS becomes a semi-join. Good when you also need customer columns.</p>` },
  ],
  verdict: `<p>For "in all of these periods" prefer <b>GROUP BY … HAVING COUNT(DISTINCT period) = n</b>: one scan, and it generalises. INTERSECT is a fine, readable answer for exactly two sets.</p>`,
  tryit: [{ q: 'Customers who ordered in February but <i>not</i> in March (EXCEPT).', sql: `SELECT customer_id FROM orders WHERE customer_id IS NOT NULL AND ordered_at >= '2024-02-01' AND ordered_at < '2024-03-01' EXCEPT SELECT customer_id FROM orders WHERE ordered_at >= '2024-03-01' AND ordered_at < '2024-04-01' ORDER BY customer_id;`, expected: `customer_id\n1\n2\n5` }],
});

// ===================================================================== top-N and latest
SQ.add({ ...T9,
  id: 't9-second-salary', group: 't9:topn', title: 'Second-highest salary: four ways', level: 'easy',
  bench: {"pg":"19.0","rows":[{"work":1202,"cost":25.52,"ms":2,"types":["Aggregate","Aggregate","Seq Scan on employees employees_1","Seq Scan on employees"]},{"work":631,"cost":56.74,"ms":2,"types":["Result","Unique","Sort","Subquery Scan","WindowAgg","Sort","Seq Scan on employees"]},{"work":754,"cost":15.51,"ms":1,"types":["Result","Limit","Sort","HashAggregate","Seq Scan on employees"]},{"work":540001,"cost":12704.83,"ms":85,"types":["Aggregate","Seq Scan on employees e","Aggregate","Sort","Seq Scan on employees e2"]}],"end":1},
  links: { lc: { n: 176, slug: 'second-highest-salary', label: 'same pattern' } },
  prompt: `<p>Return the second-highest <b>distinct</b> salary as <code>second_salary</code> (one row; NULL if there is none).</p>`,
  idea: `<p>Two details decide this one: <b>distinct</b> (a tie for first place must not count as second), and <b>one row even when the answer doesn't exist</b>. Wrapping a query in a scalar subquery, or using an aggregate, guarantees a single row with NULL.</p>`,
  sql: String.raw`
SELECT MAX(salary) AS second_salary                          --> The largest salary …
FROM employees                                               --> … among employees …
WHERE salary < (SELECT MAX(salary) FROM employees);          --> … below the top salary.
`,
  expected: `second_salary
180000`,
  approaches: [
    { name: 'MAX below MAX', verdict: 'good', why: `<p>The simplest correct answer: two linear scans (or two index lookups with an index on salary), NULL when there is no second value, and ties at the top handled. It only answers "second", though.</p>` },
    { name: 'DENSE_RANK', verdict: 'best', sql: `SELECT (SELECT DISTINCT salary FROM (SELECT salary, DENSE_RANK() OVER (ORDER BY salary DESC) AS dr FROM employees) r WHERE dr = 2) AS second_salary;`,
      why: `<p>Generalises to the <b>N-th</b> salary and to "per department" (add PARTITION BY), which is the follow-up interviewers usually ask. It also measured the least row work: PostgreSQL sees the filter on the rank and adds a <b>Run Condition</b> that stops the window after rank 2. (The sort still reads every salary, which "rows of work" counts only once.)</p>` },
    { name: 'ORDER BY … OFFSET 1', verdict: 'good', sql: `SELECT (SELECT DISTINCT salary FROM employees ORDER BY salary DESC LIMIT 1 OFFSET 1) AS second_salary;`,
      why: `<p>Short and fast with an index. The <code>DISTINCT</code> handles ties and the outer <code>SELECT ( … )</code> turns "no row" into NULL; forget either and it is wrong.</p>` },
    { name: 'Correlated COUNT', verdict: 'avoid', sql: `SELECT MAX(salary) AS second_salary FROM employees e WHERE (SELECT COUNT(DISTINCT e2.salary) FROM employees e2 WHERE e2.salary > e.salary) = 1;`,
      why: `<p>The textbook "N-1 salaries are higher" trick. For every employee it scans all employees again: work grows with the <b>square</b> of the table size.</p>` },
  ],
  verdict: `<p><b>DENSE_RANK</b>: it answers this and every follow-up (N-th, per department, with ties) and does little work. <b>MAX below MAX</b> is a fine, simplest-possible answer for exactly the second. On a real table, never the correlated count: its work grows with the square of the row count.</p>`,
  tryit: [{ q: 'Third-highest distinct salary (NULL if none), with DENSE_RANK.', sql: `SELECT (SELECT DISTINCT salary FROM (SELECT salary, DENSE_RANK() OVER (ORDER BY salary DESC) AS dr FROM employees) r WHERE dr = 3) AS third_salary;`, expected: `third_salary\n150000` }],
});

SQ.add({ ...T9,
  id: 't9-latest-order', group: 't9:topn', title: 'Latest order per customer: five ways, and what an index changes', level: 'medium',
  bench: {"pg":"19.0","rows":[{"work":13070,"cost":508.27,"ms":4,"types":["Unique","Sort","Seq Scan on orders"]},{"work":14170,"cost":672.45,"ms":5,"types":["Subquery Scan","WindowAgg","Sort","Seq Scan on orders o"]},{"work":36015860,"cost":714254.81,"ms":3051,"types":["Sort","Seq Scan on orders o","Aggregate","Seq Scan on orders o2"]},{"work":7204472,"cost":142883.28,"ms":602,"types":["Nested Loop","Index Only Scan on customers c using customers_pkey","Limit","Sort","Seq Scan on orders o"]},{"work":4508,"cost":6170.27,"ms":8,"types":["Nested Loop","Index Only Scan on customers c using customers_pkey","Limit","Index Scan on orders o using orders_customer_id_ordered_at_idx"]}],"end":1},
  prompt: `<p>For every customer with orders, return their most recent order: <code>customer_id, order_id, ordered_at</code>, by customer.</p>`,
  idea: `<p>The most common "top-1 per group" question. The fastest answer depends on whether an index on <code>(customer_id, ordered_at)</code> exists: compare the two LATERAL rows in the comparison table, which are the same query.</p>`,
  sql: String.raw`
SELECT DISTINCT ON (customer_id)              --> Keep the first row of each customer …
       customer_id, order_id, ordered_at      --> … with these columns …
FROM orders                                   --> … from orders …
WHERE customer_id IS NOT NULL                 --> … ignoring guest orders …
ORDER BY customer_id, ordered_at DESC;        --> … where "first" = newest within the customer.
`,
  expected: `customer_id | order_id | ordered_at
1 | 120 | 2024-06-02 09:45:00
2 | 107 | 2024-02-20 14:10:00
3 | 114 | 2024-03-10 19:00:00
4 | 108 | 2024-03-01 11:00:00
5 | 118 | 2024-04-11 17:25:00
6 | 113 | 2024-03-10 13:30:00
7 | 121 | 2024-06-05 21:10:00
9 | 117 | 2024-04-02 10:00:00
10 | 119 | 2024-04-15 12:40:00`,
  approaches: [
    { name: 'DISTINCT ON', verdict: 'best', why: `<p>One sort (or an index walk), keeping the first row per customer. Shortest to write. PostgreSQL-only (DuckDB has it too).</p>` },
    { name: 'ROW_NUMBER()', verdict: 'good', sql: `SELECT customer_id, order_id, ordered_at FROM (SELECT o.*, ROW_NUMBER() OVER (PARTITION BY customer_id ORDER BY ordered_at DESC) AS rn FROM orders o WHERE customer_id IS NOT NULL) x WHERE rn = 1 ORDER BY customer_id;`,
      why: `<p>The portable version: works in every database. One sort plus a window pass, nearly the same work as DISTINCT ON. Switch to RANK() to keep ties.</p>` },
    { name: 'Correlated MAX', verdict: 'avoid', sql: `SELECT customer_id, order_id, ordered_at FROM orders o WHERE ordered_at = (SELECT MAX(o2.ordered_at) FROM orders o2 WHERE o2.customer_id = o.customer_id) ORDER BY customer_id;`,
      why: `<p>For <b>each order</b>, scans orders again to find the customer's maximum: quadratic. Also returns two rows if a customer has two orders at the same timestamp.</p>` },
    { name: 'LATERAL, no index', verdict: 'avoid', sql: `SELECT c.customer_id, l.order_id, l.ordered_at FROM customers c CROSS JOIN LATERAL (SELECT order_id, ordered_at FROM orders o WHERE o.customer_id = c.customer_id ORDER BY ordered_at DESC LIMIT 1) l ORDER BY c.customer_id;`,
      why: `<p>"For each customer, fetch the newest order." Without an index every customer triggers a full scan of orders plus a sort.</p>` },
    { name: 'LATERAL + index', verdict: 'situational', before: `CREATE INDEX ON orders (customer_id, ordered_at DESC);`, sql: `SELECT c.customer_id, l.order_id, l.ordered_at FROM customers c CROSS JOIN LATERAL (SELECT order_id, ordered_at FROM orders o WHERE o.customer_id = c.customer_id ORDER BY ordered_at DESC LIMIT 1) l ORDER BY c.customer_id;`,
      why: `<p>The same query with the index: each customer becomes one short index descent that stops after one row. It does the least row work in the table below, yet over repeated runs it only <b>ties</b> with DISTINCT ON here: with about 5 orders per customer, 1,200 separate index descents cost as much as one sort. With many orders per customer (millions of orders, thousands of customers) it should win, because it never reads the older orders.</p>` },
  ],
  verdict: `<p>In PostgreSQL write <b>DISTINCT ON</b>; elsewhere <b>ROW_NUMBER()</b>. If the table is huge and has (or can get) an index on (group key, sort key), <b>LATERAL … LIMIT 1</b> is usually the fastest. The correlated MAX is the version to recognise and replace.</p>`,
  tryit: [{ q: 'Each customer\'s <i>first</i> order with ROW_NUMBER().', sql: `SELECT customer_id, order_id, ordered_at FROM (SELECT o.*, ROW_NUMBER() OVER (PARTITION BY customer_id ORDER BY ordered_at) AS rn FROM orders o WHERE customer_id IS NOT NULL) x WHERE rn = 1 ORDER BY customer_id;`, expected: `customer_id | order_id | ordered_at\n1 | 101 | 2024-01-05 10:15:00\n2 | 102 | 2024-01-16 09:00:00\n3 | 104 | 2024-02-03 12:00:00\n4 | 108 | 2024-03-01 11:00:00\n5 | 106 | 2024-02-15 20:05:00\n6 | 113 | 2024-03-10 13:30:00\n7 | 116 | 2024-03-22 15:00:00\n9 | 117 | 2024-04-02 10:00:00\n10 | 119 | 2024-04-15 12:40:00` }],
});

SQ.add({ ...T9,
  id: 't9-top2-category', group: 't9:topn', title: 'Top 2 products by revenue in each category (with ties)', level: 'medium',
  bench: {"pg":"19.0","rows":[{"work":10710,"cost":282.33,"ms":15,"types":["Incremental Sort","Subquery Scan","WindowAgg","Sort","Subquery Scan","HashAggregate","Hash Join","HashAggregate","Seq Scan on order_items oi","Hash","Seq Scan on products p"]},{"work":68170,"cost":1704.97,"ms":29,"types":["Sort","HashAggregate","Hash Join","HashAggregate","Seq Scan on order_items oi","Hash","Seq Scan on products p","CTE Scan on product_rev","Aggregate","CTE Scan on product_rev"]},{"work":11930,"cost":1363.33,"ms":9,"types":["Incremental Sort","HashAggregate","Hash Join","HashAggregate","Seq Scan on order_items oi","Hash","Seq Scan on products p","Nested Loop","Unique","Sort","CTE Scan on product_rev","Limit","Sort","CTE Scan on product_rev"]}],"end":1},
  prompt: `<p>For each category, return the products with the two highest revenues, <b>including ties</b>: <code>category, name, revenue</code>, by category, then revenue (highest first), then name.</p>`,
  idea: `<p>"Including ties" means RANK semantics: a product is in if fewer than 2 products of its category earn strictly more.</p>`,
  sql: String.raw`
WITH product_rev AS (                                          --> Revenue per product:
  SELECT p.category, p.name, SUM(oi.qty * oi.unit_price) AS revenue  --> category, name, total …
  FROM products p JOIN order_items oi ON oi.product_id = p.product_id --> … from its order lines …
  GROUP BY p.product_id, p.category, p.name                    --> … one row per product.
), ranked AS (                                                 --> Then rank inside each category:
  SELECT *, RANK() OVER (PARTITION BY category ORDER BY revenue DESC) AS rnk  --> ties share a rank.
  FROM product_rev                                             --> From the totals.
)
SELECT category, name, revenue FROM ranked                     --> Keep …
WHERE rnk <= 2                                                 --> … ranks 1 and 2 (ties included).
ORDER BY category, revenue DESC, name;                         --> Sorted.
`,
  expected: `category | name | revenue
Electronics | Laptop | 4700.00
Electronics | Monitor | 1200.00
Furniture | Chair | 1200.00
Furniture | Desk | 920.00
Stationery | Notebook | 100.00
Stationery | Pen | 70.00`,
  approaches: [
    { name: 'RANK() window', verdict: 'best', why: `<p>One sort by (category, revenue) and one window pass. Change RANK to ROW_NUMBER for "exactly 2", or DENSE_RANK for "the top 2 revenue values".</p>` },
    { name: 'Correlated COUNT', verdict: 'avoid', sql: `WITH product_rev AS (SELECT p.category, p.name, SUM(oi.qty * oi.unit_price) AS revenue FROM products p JOIN order_items oi ON oi.product_id = p.product_id GROUP BY p.product_id, p.category, p.name) SELECT category, name, revenue FROM product_rev r WHERE (SELECT COUNT(*) FROM product_rev r2 WHERE r2.category = r.category AND r2.revenue > r.revenue) < 2 ORDER BY category, revenue DESC, name;`,
      why: `<p>The pre-window-function classic (and how MySQL 5.7 users had to do it). Compares every product with every product of its category.</p>` },
    { name: 'LATERAL … WITH TIES', verdict: 'good', sql: `WITH product_rev AS (SELECT p.category, p.name, SUM(oi.qty * oi.unit_price) AS revenue FROM products p JOIN order_items oi ON oi.product_id = p.product_id GROUP BY p.product_id, p.category, p.name) SELECT c.category, t.name, t.revenue FROM (SELECT DISTINCT category FROM product_rev) c CROSS JOIN LATERAL (SELECT name, revenue FROM product_rev r WHERE r.category = c.category ORDER BY revenue DESC FETCH FIRST 2 ROWS WITH TIES) t ORDER BY category, revenue DESC, name;`,
      why: `<p><code>FETCH FIRST n ROWS WITH TIES</code> (PostgreSQL 13+, SQL standard) keeps rows tied with the last one. Per group it re-scans the totals, so it shines with few groups over an indexed table, not on a CTE.</p>` },
  ],
  verdict: `<p><b>RANK() / ROW_NUMBER() / DENSE_RANK()</b> in a CTE, picking the ranking function from the tie rule. Say the tie rule out loud in an interview.</p>`,
  tryit: [{ q: 'The single best-selling product per category by units (qty), ties included.', sql: `WITH u AS (SELECT p.category, p.name, SUM(oi.qty) AS units FROM products p JOIN order_items oi ON oi.product_id = p.product_id GROUP BY p.product_id, p.category, p.name) SELECT category, name, units FROM (SELECT *, RANK() OVER (PARTITION BY category ORDER BY units DESC) AS r FROM u) x WHERE r = 1 ORDER BY category, name;`, expected: `category | name | units\nElectronics | Mouse | 7\nFurniture | Chair | 8\nStationery | Pen | 35` }],
});

// ===================================================================== aggregation
SQ.add({ ...T9,
  id: 't9-orders-per-customer', group: 't9:agg', title: 'Order count per customer, zeros included', level: 'easy',
  bench: {"pg":"19.0","rows":[{"work":16870,"cost":264.18,"ms":7,"types":["Sort","HashAggregate","Hash Join (Right)","Seq Scan on orders o","Hash","Seq Scan on customers c"]},{"work":12902,"cost":260.28,"ms":4,"types":["Sort","Hash Join (Left)","Seq Scan on customers c","Hash","Subquery Scan","HashAggregate","Seq Scan on orders"]},{"work":7202364,"cost":142865.28,"ms":612,"types":["Index Only Scan on customers c using customers_pkey","Aggregate","Seq Scan on orders o"]},{"work":8364,"cost":5309.28,"ms":6,"types":["Index Only Scan on customers c using customers_pkey","Aggregate","Index Only Scan on orders o using orders_customer_id_idx"]}],"end":1},
  prompt: `<p>Return every customer with their number of orders, <b>0</b> for customers without orders: <code>customer_id, orders</code>, by id.</p>`,
  idea: `<p>Start from customers so nobody is lost, and count a column from the orders side, so the NULL row a LEFT JOIN adds for a customer without orders counts as 0.</p>`,
  sql: String.raw`
SELECT c.customer_id, COUNT(o.order_id) AS orders     --> Count real orders only (NULLs are skipped) …
FROM customers c                                      --> … for every customer …
LEFT JOIN orders o ON o.customer_id = c.customer_id   --> … with their orders, if any …
GROUP BY c.customer_id                                --> … one row per customer.
ORDER BY c.customer_id;                               --> By id.
`,
  expected: `customer_id | orders
1 | 4
2 | 2
3 | 5
4 | 1
5 | 2
6 | 1
7 | 2
8 | 0
9 | 1
10 | 1
11 | 0
12 | 0`,
  approaches: [
    { name: 'LEFT JOIN + GROUP BY', verdict: 'good', why: `<p>One hash join and one aggregation, and every reader recognises it. It joins all 6,000 orders first and groups afterwards.</p>` },
    { name: 'Aggregate first, then join', verdict: 'best', sql: `SELECT c.customer_id, COALESCE(o.n, 0) AS orders FROM customers c LEFT JOIN (SELECT customer_id, COUNT(*) AS n FROM orders GROUP BY customer_id) o ON o.customer_id = c.customer_id ORDER BY c.customer_id;`,
      why: `<p>Shrinks orders to one row per customer <i>before</i> joining, so the join handles 1,100 rows instead of 6,000: measurably less work. The bigger reason to learn it: with several child tables (orders <i>and</i> events), joining them first multiplies rows (fan-out) and inflates every count; aggregating each one first cannot.</p>` },
    { name: 'Correlated COUNT', verdict: 'avoid', sql: `SELECT c.customer_id, (SELECT COUNT(*) FROM orders o WHERE o.customer_id = c.customer_id) AS orders FROM customers c ORDER BY c.customer_id;`,
      why: `<p>Runs the count once per customer: without an index, a full scan of orders each time.</p>` },
    { name: 'Correlated + index', verdict: 'situational', before: `CREATE INDEX ON orders (customer_id);`, sql: `SELECT c.customer_id, (SELECT COUNT(*) FROM orders o WHERE o.customer_id = c.customer_id) AS orders FROM customers c ORDER BY c.customer_id;`,
      why: `<p>With an index each count is a short index scan, so the same query becomes reasonable: it touches the fewest rows in the table below and runs about as fast as the join, at a much higher planner cost (one index descent per customer). It is the natural choice for a page of 20 customers, where the join would still read every order.</p>` },
  ],
  verdict: `<p><b>Aggregate first, then join</b>: the least work without needing an extra index, and immune to fan-out. <b>LEFT JOIN + GROUP BY</b> is a perfectly good answer for one child table. A correlated subquery is acceptable for a handful of outer rows with an index behind it.</p>`,
  wrong: [{ sql: `SELECT c.customer_id, COUNT(*) AS orders FROM customers c LEFT JOIN orders o ON o.customer_id = c.customer_id GROUP BY c.customer_id ORDER BY c.customer_id;`, why: 'COUNT(*) counts the NULL-padded row the LEFT JOIN creates, so customers without orders get 1.', expected: `customer_id | orders\n1 | 4\n2 | 2\n3 | 5\n4 | 1\n5 | 2\n6 | 1\n7 | 2\n8 | 1\n9 | 1\n10 | 1\n11 | 1\n12 | 1` }],
  tryit: [{ q: 'Number of order lines per product, zeros included (aggregate first, then join).', sql: `SELECT p.product_id, COALESCE(x.n, 0) AS lines FROM products p LEFT JOIN (SELECT product_id, COUNT(*) AS n FROM order_items GROUP BY product_id) x ON x.product_id = p.product_id ORDER BY p.product_id;`, expected: `product_id | lines\n1 | 4\n2 | 5\n3 | 3\n4 | 4\n5 | 4\n6 | 3\n7 | 3\n8 | 0` }],
});

SQ.add({ ...T9,
  id: 't9-status-pivot', group: 't9:agg', title: 'Pivot: orders per status per month', level: 'easy',
  bench: {"pg":"19.0","rows":[{"work":12012,"cost":750.52,"ms":5,"types":["GroupAggregate","Sort","Seq Scan on orders"]},{"work":12012,"cost":750.52,"ms":5,"types":["GroupAggregate","Sort","Seq Scan on orders"]},{"work":300072,"cost":3937230.52,"ms":48,"types":["Subquery Scan","Unique","Sort","Seq Scan on orders","Aggregate","Seq Scan on orders o","Aggregate","Seq Scan on orders o_1","Aggregate","Seq Scan on orders o_2","Aggregate","Seq Scan on orders o_3"]}],"end":1},
  prompt: `<p>One row per month with the number of orders in each status: <code>month, delivered, shipped, cancelled, returned</code>.</p>`,
  idea: `<p>Conditional aggregation: one GROUP BY, several counts that each look only at the rows matching their condition.</p>`,
  sql: String.raw`
SELECT date_trunc('month', ordered_at)::date AS month,         --> The month …
       COUNT(*) FILTER (WHERE status = 'delivered') AS delivered, --> … and one count per status:
       COUNT(*) FILTER (WHERE status = 'shipped')   AS shipped,   --> … shipped …
       COUNT(*) FILTER (WHERE status = 'cancelled') AS cancelled, --> … cancelled …
       COUNT(*) FILTER (WHERE status = 'returned')  AS returned   --> … returned.
FROM orders                                                    --> From orders …
GROUP BY 1                                                     --> … per month …
ORDER BY 1;                                                    --> … in order.
`,
  expected: `month | delivered | shipped | cancelled | returned
2024-01-01 | 3 | 0 | 0 | 0
2024-02-01 | 2 | 0 | 1 | 1
2024-03-01 | 5 | 1 | 1 | 0
2024-04-01 | 3 | 0 | 0 | 0
2024-06-01 | 2 | 1 | 0 | 0`,
  approaches: [
    { name: 'COUNT(*) FILTER', verdict: 'best', why: `<p>One scan, one aggregation, and the intent is explicit. Standard SQL, supported by PostgreSQL and SQLite; not by MySQL or SQL Server.</p>` },
    { name: 'SUM(CASE …)', verdict: 'good', sql: `SELECT date_trunc('month', ordered_at)::date AS month, SUM(CASE WHEN status = 'delivered' THEN 1 ELSE 0 END) AS delivered, SUM(CASE WHEN status = 'shipped' THEN 1 ELSE 0 END) AS shipped, SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled, SUM(CASE WHEN status = 'returned' THEN 1 ELSE 0 END) AS returned FROM orders GROUP BY 1 ORDER BY 1;`,
      why: `<p>Exactly the same plan and work; works in every database. The version to write when the dialect is unknown.</p>` },
    { name: 'A subquery per cell', verdict: 'avoid', sql: `WITH m AS (SELECT DISTINCT date_trunc('month', ordered_at)::date AS month FROM orders) SELECT month, (SELECT COUNT(*) FROM orders o WHERE date_trunc('month', o.ordered_at)::date = m.month AND o.status = 'delivered') AS delivered, (SELECT COUNT(*) FROM orders o WHERE date_trunc('month', o.ordered_at)::date = m.month AND o.status = 'shipped') AS shipped, (SELECT COUNT(*) FROM orders o WHERE date_trunc('month', o.ordered_at)::date = m.month AND o.status = 'cancelled') AS cancelled, (SELECT COUNT(*) FROM orders o WHERE date_trunc('month', o.ordered_at)::date = m.month AND o.status = 'returned') AS returned FROM m ORDER BY month;`,
      why: `<p>Four scans of orders <b>per month</b>: rows × columns full scans. Easy to write by copy-paste, painful to run.</p>` },
  ],
  verdict: `<p>Conditional aggregation: <b>FILTER</b> where supported, <b>SUM(CASE …)</b> otherwise. They are the same thing to the planner.</p>`,
  tryit: [{ q: 'Per month: total orders and the share cancelled or returned, in percent (1 decimal).', sql: `SELECT date_trunc('month', ordered_at)::date AS month, COUNT(*) AS orders, ROUND(100.0 * COUNT(*) FILTER (WHERE status IN ('cancelled', 'returned')) / COUNT(*), 1) AS bad_pct FROM orders GROUP BY 1 ORDER BY 1;`, expected: `month | orders | bad_pct\n2024-01-01 | 3 | 0.0\n2024-02-01 | 4 | 50.0\n2024-03-01 | 7 | 14.3\n2024-04-01 | 3 | 0.0\n2024-06-01 | 3 | 0.0` }],
});

SQ.add({ ...T9,
  id: 't9-dup-emails', group: 't9:agg', title: 'Customers sharing an email (ignoring case)', level: 'medium',
  bench: {"pg":"19.0","rows":[{"work":2412,"cost":187.05,"ms":4,"types":["Sort","Subquery Scan","WindowAgg","Sort","Seq Scan on customers"]},{"work":3600,"cost":145.73,"ms":4,"types":["Sort","Hash Join","Seq Scan on customers","Hash","HashAggregate","Seq Scan on customers customers_1"]},{"work":4770,"cost":142.91,"ms":7,"types":["Sort","Hash Join (Semi)","Seq Scan on customers c","Hash","Seq Scan on customers d"]}],"end":1},
  links: { lc: { n: 182, slug: 'duplicate-emails', label: 'similar' } },
  prompt: `<p>List every customer whose email (compared case-insensitively) is also used by another customer: <code>customer_id, email</code>, ordered by lower-case email, then id. Customers without an email are not duplicates.</p>`,
  idea: `<p>Group on the <b>normalised</b> key, <code>lower(email)</code>. Exclude NULL emails explicitly: GROUP BY and PARTITION BY put all NULLs into one group, which would make every email-less customer a "duplicate".</p>`,
  sql: String.raw`
SELECT customer_id, email FROM (                               --> Keep the customers …
  SELECT customer_id, email,                                   --> … each with …
         COUNT(*) OVER (PARTITION BY lower(email)) AS n        --> … how many customers share their email …
  FROM customers WHERE email IS NOT NULL                       --> … (customers with an email only) …
) x                                                            --> (the inner query, named x) …
WHERE n > 1                                                    --> … if that is more than one.
ORDER BY lower(email), customer_id;                            --> Grouped together, then by id.
`,
  expected: `customer_id | email
5 | eve@mail.com
9 | Eve@Mail.com`,
  approaches: [
    { name: 'COUNT(*) OVER', verdict: 'best', why: `<p>One pass: sort by the key, count each group, keep the big groups. Returns the full rows without a second look at the table.</p>` },
    { name: 'IN (GROUP BY … HAVING)', verdict: 'good', sql: `SELECT customer_id, email FROM customers WHERE lower(email) IN (SELECT lower(email) FROM customers WHERE email IS NOT NULL GROUP BY lower(email) HAVING COUNT(*) > 1) ORDER BY lower(email), customer_id;`,
      why: `<p>Find the duplicated keys, then fetch their rows: two scans of the table, still linear. The most common answer, and the one that works in any database.</p>` },
    { name: 'EXISTS self-join', verdict: 'good', sql: `SELECT c.customer_id, c.email FROM customers c WHERE EXISTS (SELECT 1 FROM customers d WHERE lower(d.email) = lower(c.email) AND d.customer_id <> c.customer_id) ORDER BY lower(c.email), c.customer_id;`,
      why: `<p>"Another customer with my email exists." PostgreSQL hashes on <code>lower(email)</code>, so it stays linear here (the equality on NULL is never true, so NULLs drop out by themselves). With a non-equality condition it would turn quadratic.</p>` },
  ],
  verdict: `<p>Use the <b>window count</b> when you need the duplicate rows themselves, and <b>GROUP BY … HAVING</b> when you only need the duplicated values. To <i>prevent</i> duplicates, add a unique index on <code>lower(email)</code>.</p>`,
  tryit: [{ q: 'Only the duplicated values, with how many customers use each.', sql: `SELECT lower(email) AS email, COUNT(*) AS customers FROM customers WHERE email IS NOT NULL GROUP BY lower(email) HAVING COUNT(*) > 1 ORDER BY 1;`, expected: `email | customers\neve@mail.com | 2` }],
});

SQ.add({ ...T9,
  id: 't9-all-categories', group: 't9:agg', title: 'Customers who bought from every category (relational division)', level: 'hard',
  bench: {"pg":"19.0","rows":[{"work":49851,"cost":1065.43,"ms":21,"types":["GroupAggregate","Aggregate","Sort","Seq Scan on products","Sort","Hash Join","Hash Join","Seq Scan on order_items oi","Hash","Seq Scan on orders o","Hash","Seq Scan on products p"]},{"work":51205,"cost":285023.56,"ms":13,"types":["Nested Loop (Anti)","Index Only Scan on customers c using customers_pkey","Materialize","HashAggregate","Seq Scan on products","Hash Join","Hash Join","Seq Scan on order_items oi","Hash","Seq Scan on orders o","Hash","Seq Scan on products p"]},{"work":49851,"cost":1068.18,"ms":14,"types":["GroupAggregate","Aggregate","Sort","Seq Scan on products","Sort","Hash Join","Hash Join","Seq Scan on order_items oi","Hash","Seq Scan on orders o","Hash","Seq Scan on products p"]}],"end":1},
  links: { lc: { n: 1045, slug: 'customers-who-bought-all-products', label: 'same pattern' } },
  prompt: `<p>Return the customers who have bought at least one product from <b>every</b> category in <code>products</code>: <code>customer_id</code>, by id.</p>`,
  idea: `<p>"For all" questions are <b>relational division</b>. Either count (the customer's distinct categories equal the total number of categories) or use a double negative (there is no category the customer has not bought from).</p>`,
  sql: String.raw`
SELECT o.customer_id                                                  --> Customers …
FROM orders o                                                         --> … from their orders …
JOIN order_items oi ON oi.order_id = o.order_id                       --> … the order lines …
JOIN products p ON p.product_id = oi.product_id                       --> … and each line's category …
WHERE o.customer_id IS NOT NULL                                       --> … (no guest orders) …
GROUP BY o.customer_id                                                --> … per customer …
HAVING COUNT(DISTINCT p.category) = (SELECT COUNT(DISTINCT category) FROM products)  --> … covering every category.
ORDER BY o.customer_id;                                               --> By id.
`,
  expected: `customer_id
3`,
  approaches: [
    { name: 'COUNT DISTINCT = total', verdict: 'best', why: `<p>One join pipeline and one aggregation. Easy to adapt: "at least 2 categories", or "all categories of a given list" (compare with the list's size).</p>` },
    { name: 'Double NOT EXISTS', verdict: 'good', sql: `SELECT c.customer_id FROM customers c WHERE NOT EXISTS (SELECT 1 FROM (SELECT DISTINCT category FROM products) k WHERE NOT EXISTS (SELECT 1 FROM orders o JOIN order_items oi ON oi.order_id = o.order_id JOIN products p ON p.product_id = oi.product_id WHERE o.customer_id = c.customer_id AND p.category = k.category)) ORDER BY c.customer_id;`,
      why: `<p>The textbook formulation: "there is no category this customer has not bought from". Correct even with duplicates. You might expect it to re-run the inner join for every customer and category, but PostgreSQL builds that join <b>once</b> into a hash table and probes it per pair (<code>EXPLAIN</code> prints it as a <code>hashed SubPlan</code>), so the work is about the same. The planner's cost estimate is far higher, it is harder to read, and other databases may really execute it row by row.</p>` },
    { name: 'Array containment', verdict: 'good', sql: `SELECT o.customer_id FROM orders o JOIN order_items oi ON oi.order_id = o.order_id JOIN products p ON p.product_id = oi.product_id WHERE o.customer_id IS NOT NULL GROUP BY o.customer_id HAVING array_agg(DISTINCT p.category) @> (SELECT array_agg(DISTINCT category) FROM products) ORDER BY o.customer_id;`,
      why: `<p>PostgreSQL arrays: "the customer's categories contain all categories". The same work as the count, and it also tells you <i>which</i> are missing if you subtract the arrays. PostgreSQL-specific.</p>` },
  ],
  verdict: `<p>Write the <b>count</b> version: clearest, and never worse. Mention the double NOT EXISTS to show you know relational division by name.</p>`,
  tryit: [{ q: 'Customers who bought from at least 2 categories, with the count.', sql: `SELECT o.customer_id, COUNT(DISTINCT p.category) AS categories FROM orders o JOIN order_items oi ON oi.order_id = o.order_id JOIN products p ON p.product_id = oi.product_id WHERE o.customer_id IS NOT NULL GROUP BY o.customer_id HAVING COUNT(DISTINCT p.category) >= 2 ORDER BY o.customer_id;`, expected: `customer_id | categories\n1 | 2\n2 | 2\n3 | 3\n5 | 2\n7 | 2` }],
});

// ===================================================================== windows vs self-joins
SQ.add({ ...T9,
  id: 't9-running-total', group: 't9:win', title: 'Daily revenue with a running total', level: 'medium',
  bench: {"pg":"19.0","rows":[{"work":31095,"cost":1034.67,"ms":11,"types":["WindowAgg","Sort","HashAggregate","Hash Join","Seq Scan on order_items oi","Hash","Seq Scan on orders o"]},{"work":164685,"cost":841139.67,"ms":36,"types":["Sort","HashAggregate","Hash Join","Seq Scan on order_items oi","Hash","Seq Scan on orders o","CTE Scan on daily","Aggregate","CTE Scan on daily"]},{"work":297910,"cost":901199.67,"ms":65,"types":["Sort","HashAggregate","Hash Join","Seq Scan on order_items oi","Hash","Seq Scan on orders o","HashAggregate","Nested Loop","CTE Scan on daily","CTE Scan on daily"]}],"end":1},
  links: { lc: { n: 1321, slug: 'restaurant-growth', label: 'similar' } },
  prompt: `<p>For every day with orders: <code>day, revenue, running_total</code> (revenue from the first day up to and including that day), by day.</p>`,
  idea: `<p>Aggregate to one row per day first, then accumulate. Accumulating is what window frames are for; the older answers join the table to itself.</p>`,
  sql: String.raw`
WITH daily AS (                                                    --> One row per day:
  SELECT o.ordered_at::date AS day, SUM(oi.qty * oi.unit_price) AS revenue  --> day and revenue …
  FROM orders o JOIN order_items oi ON oi.order_id = o.order_id    --> … from order lines …
  GROUP BY 1                                                       --> … per day.
)
SELECT day, revenue,                                               --> Each day …
       SUM(revenue) OVER (ORDER BY day) AS running_total           --> … plus the sum of all days up to it.
FROM daily                                                         --> From the daily totals …
ORDER BY day;                                                      --> … in date order.
`,
  expected: `day | revenue | running_total
2024-01-05 | 1150.00 | 1150.00
2024-01-16 | 90.00 | 1240.00
2024-01-28 | 300.00 | 1540.00
2024-02-03 | 600.00 | 2140.00
2024-02-10 | 1200.00 | 3340.00
2024-02-15 | 600.00 | 3940.00
2024-02-20 | 25.00 | 3965.00
2024-03-01 | 1525.00 | 5490.00
2024-03-02 | 25.00 | 5515.00
2024-03-03 | 20.00 | 5535.00
2024-03-04 | 150.00 | 5685.00
2024-03-10 | 610.00 | 6295.00
2024-03-22 | 300.00 | 6595.00
2024-04-02 | 50.00 | 6645.00
2024-04-11 | 1200.00 | 7845.00
2024-04-15 | 25.00 | 7870.00
2024-06-02 | 320.00 | 8190.00
2024-06-05 | 150.00 | 8340.00
2024-06-07 | 25.00 | 8365.00`,
  approaches: [
    { name: 'SUM() OVER (ORDER BY)', verdict: 'best', why: `<p>One sort and one pass that keeps a running sum. Linear.</p>` },
    { name: 'Correlated subquery', verdict: 'avoid', sql: `WITH daily AS (SELECT o.ordered_at::date AS day, SUM(oi.qty * oi.unit_price) AS revenue FROM orders o JOIN order_items oi ON oi.order_id = o.order_id GROUP BY 1) SELECT d.day, d.revenue, (SELECT SUM(d2.revenue) FROM daily d2 WHERE d2.day <= d.day) AS running_total FROM daily d ORDER BY d.day;`,
      why: `<p>Re-adds all earlier days for each day: n²/2 additions. With 366 days that is still tolerable; with per-customer daily rows it is not.</p>` },
    { name: 'Self-join + GROUP BY', verdict: 'avoid', sql: `WITH daily AS (SELECT o.ordered_at::date AS day, SUM(oi.qty * oi.unit_price) AS revenue FROM orders o JOIN order_items oi ON oi.order_id = o.order_id GROUP BY 1) SELECT d.day, d.revenue, SUM(d2.revenue) AS running_total FROM daily d JOIN daily d2 ON d2.day <= d.day GROUP BY d.day, d.revenue ORDER BY d.day;`,
      why: `<p>The same quadratic work, materialised: the join produces n²/2 rows before grouping them back down.</p>` },
  ],
  verdict: `<p>Always the <b>window</b>. Add <code>ROWS BETWEEN 6 PRECEDING AND CURRENT ROW</code> for a 7-row moving sum.</p>`,
  mistakes: [`With duplicate ORDER BY values the default frame (RANGE) adds all peers at once. Days are unique here; for non-unique keys use <code>ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW</code> or add a tie-breaker.`],
  tryit: [{ q: 'Running count of orders by day.', sql: `SELECT ordered_at::date AS day, COUNT(*) AS orders, SUM(COUNT(*)) OVER (ORDER BY ordered_at::date) AS running_orders FROM orders GROUP BY 1 ORDER BY 1;`, expected: `day | orders | running_orders\n2024-01-05 | 1 | 1\n2024-01-16 | 1 | 2\n2024-01-28 | 1 | 3\n2024-02-03 | 1 | 4\n2024-02-10 | 1 | 5\n2024-02-15 | 1 | 6\n2024-02-20 | 1 | 7\n2024-03-01 | 1 | 8\n2024-03-02 | 1 | 9\n2024-03-03 | 1 | 10\n2024-03-04 | 1 | 11\n2024-03-10 | 2 | 13\n2024-03-22 | 1 | 14\n2024-04-02 | 1 | 15\n2024-04-11 | 1 | 16\n2024-04-15 | 1 | 17\n2024-06-02 | 1 | 18\n2024-06-05 | 1 | 19\n2024-06-07 | 1 | 20` }],
});

SQ.add({ ...T9,
  id: 't9-mom-growth', group: 't9:win', title: 'Month-over-month revenue growth, and the missing-month trap', level: 'medium',
  bench: {"pg":"19.0","rows":[{"work":30048,"cost":1177.17,"ms":12,"types":["Subquery Scan","WindowAgg","Sort","HashAggregate","Hash Join","Seq Scan on order_items oi","Hash","Seq Scan on orders o"]},{"work":30084,"cost":2185.21,"ms":12,"types":["Sort","HashAggregate","Hash Join","Seq Scan on order_items oi","Hash","Seq Scan on orders o","Merge Join (Left)","Sort","CTE Scan on monthly","Sort","CTE Scan on monthly"]},{"work":30322,"cost":1801162.17,"ms":11,"types":["Sort","HashAggregate","Hash Join","Seq Scan on order_items oi","Hash","Seq Scan on orders o","CTE Scan on monthly","CTE Scan on monthly","CTE Scan on monthly"]}],"end":1},
  prompt: `<p>For each month with revenue: <code>month, revenue, growth_pct</code>, the change versus the <b>previous calendar month</b> in percent (1 decimal), NULL when the previous month had no revenue.</p>`,
  idea: `<p>LAG looks at the previous <b>row</b>, not the previous month. The shop had no orders in May, so a plain LAG compares June with April (see the wrong query). Either check that the previous row is really one month earlier, or join on the calendar month.</p>`,
  sql: String.raw`
WITH monthly AS (                                                       --> Revenue per month:
  SELECT date_trunc('month', o.ordered_at)::date AS month, SUM(oi.qty * oi.unit_price) AS revenue  --> month, total …
  FROM orders o JOIN order_items oi ON oi.order_id = o.order_id         --> … from order lines …
  GROUP BY 1                                                            --> … per month.
), prev AS (                                                            --> Then find the previous month's revenue:
  SELECT month, revenue,                                                --> each month …
         CASE WHEN LAG(month) OVER (ORDER BY month) = month - INTERVAL '1 month'  --> … if the previous row is last month …
              THEN LAG(revenue) OVER (ORDER BY month) END AS prev_revenue          --> … take its revenue, else NULL.
  FROM monthly                                                          --> From the monthly totals.
)
SELECT month, revenue,                                                  --> Each month …
       ROUND(100.0 * (revenue - prev_revenue) / prev_revenue, 1) AS growth_pct  --> … and its growth.
FROM prev                                                               --> From the above …
ORDER BY month;                                                         --> … in order.
`,
  expected: `month | revenue | growth_pct
2024-01-01 | 1540.00 | NULL
2024-02-01 | 2425.00 | 57.5
2024-03-01 | 2630.00 | 8.5
2024-04-01 | 1275.00 | -51.5
2024-06-01 | 495.00 | NULL`,
  approaches: [
    { name: 'LAG with a month check', verdict: 'best', why: `<p>One sort, one window pass, and the CASE makes the calendar rule explicit.</p>` },
    { name: 'Self-join on month − 1', verdict: 'good', sql: `WITH monthly AS (SELECT date_trunc('month', o.ordered_at)::date AS month, SUM(oi.qty * oi.unit_price) AS revenue FROM orders o JOIN order_items oi ON oi.order_id = o.order_id GROUP BY 1) SELECT m.month, m.revenue, ROUND(100.0 * (m.revenue - p.revenue) / p.revenue, 1) AS growth_pct FROM monthly m LEFT JOIN monthly p ON p.month = m.month - INTERVAL '1 month' ORDER BY m.month;`,
      why: `<p>States the calendar rule in the join condition and is correct by construction. With 12 monthly rows the extra join costs nothing; it is a perfectly good answer.</p>` },
    { name: 'Scalar subquery', verdict: 'good', sql: `WITH monthly AS (SELECT date_trunc('month', o.ordered_at)::date AS month, SUM(oi.qty * oi.unit_price) AS revenue FROM orders o JOIN order_items oi ON oi.order_id = o.order_id GROUP BY 1) SELECT month, revenue, ROUND(100.0 * (revenue - (SELECT p.revenue FROM monthly p WHERE p.month = m.month - INTERVAL '1 month')) / (SELECT p.revenue FROM monthly p WHERE p.month = m.month - INTERVAL '1 month'), 1) AS growth_pct FROM monthly m ORDER BY month;`,
      why: `<p>Correct, but repeats the lookup and reads worse. Shown so you recognise it; on large inputs it is a nested loop per row.</p>` },
  ],
  verdict: `<p>Use <b>LAG</b> after building a complete month list (generate_series) <i>or</i> with a month check; the <b>self-join</b> is equally correct. All three are instant on monthly data, so choose for correctness and clarity.</p>`,
  wrong: [{ sql: `WITH monthly AS (SELECT date_trunc('month', o.ordered_at)::date AS month, SUM(oi.qty * oi.unit_price) AS revenue FROM orders o JOIN order_items oi ON oi.order_id = o.order_id GROUP BY 1) SELECT month, revenue, ROUND(100.0 * (revenue - LAG(revenue) OVER (ORDER BY month)) / LAG(revenue) OVER (ORDER BY month), 1) AS growth_pct FROM monthly ORDER BY month;`, why: 'Plain LAG: June is compared with April, because May has no row.', expected: `month | revenue | growth_pct\n2024-01-01 | 1540.00 | NULL\n2024-02-01 | 2425.00 | 57.5\n2024-03-01 | 2630.00 | 8.5\n2024-04-01 | 1275.00 | -51.5\n2024-06-01 | 495.00 | -61.2` }],
  tryit: [{ q: 'Build the full month list January–June with generate_series and show revenue 0 for empty months.', sql: `SELECT m::date AS month, COALESCE(SUM(oi.qty * oi.unit_price), 0) AS revenue FROM generate_series(DATE '2024-01-01', DATE '2024-06-01', INTERVAL '1 month') AS m LEFT JOIN orders o ON date_trunc('month', o.ordered_at) = m LEFT JOIN order_items oi ON oi.order_id = o.order_id GROUP BY m ORDER BY m;`, expected: `month | revenue\n2024-01-01 | 1540.00\n2024-02-01 | 2425.00\n2024-03-01 | 2630.00\n2024-04-01 | 1275.00\n2024-05-01 | 0\n2024-06-01 | 495.00` }],
});

SQ.add({ ...T9,
  id: 't9-streak', group: 't9:win', title: 'Longest streak of active days per customer (gaps and islands)', level: 'hard',
  bench: {"pg":"19.0","rows":[{"work":60720,"cost":1600.25,"ms":34,"types":["Sort","HashAggregate","HashAggregate","WindowAgg","Unique","Sort","Seq Scan on events"]},{"work":72320,"cost":1803.25,"ms":62,"types":["Sort","HashAggregate","HashAggregate","WindowAgg","WindowAgg","Unique","Sort","Seq Scan on events"]}],"end":1},
  prompt: `<p>For each customer with events, the longest run of <b>consecutive days</b> on which they had at least one event: <code>customer_id, longest_streak</code>, by customer.</p>`,
  idea: `<p>Classic gaps and islands. Within one streak, <code>day − row_number</code> is constant, so it can serve as a group key. The alternative marks where a new streak starts (the gap to the previous day is not 1) and numbers the streaks with a running sum.</p>`,
  sql: String.raw`
WITH days AS (                                                       --> One row per customer per active day.
  SELECT DISTINCT customer_id, event_time::date AS day               --> Distinct days …
  FROM events WHERE customer_id IS NOT NULL                          --> … of known customers.
), islands AS (                                                      --> Label each streak:
  SELECT customer_id, day,                                           --> the day …
         day - (ROW_NUMBER() OVER (PARTITION BY customer_id ORDER BY day))::int AS island  --> … minus its position = streak key.
  FROM days                                                          --> From the active days.
), runs AS (                                                         --> Length of each streak:
  SELECT customer_id, island, COUNT(*) AS len                        --> days per streak …
  FROM islands GROUP BY customer_id, island                          --> … per customer.
)
SELECT customer_id, MAX(len) AS longest_streak                       --> The longest per customer …
FROM runs GROUP BY customer_id                                       --> … from the streaks …
ORDER BY customer_id;                                                --> … by customer.
`,
  expected: `customer_id | longest_streak
1 | 1
2 | 1
3 | 1
4 | 1
5 | 1
6 | 1
7 | 1
9 | 1`,
  approaches: [
    { name: 'day − ROW_NUMBER()', verdict: 'best', why: `<p>One window pass and two aggregations. Short once you know the trick, and it is the trick interviewers look for.</p>` },
    { name: 'LAG + running SUM', verdict: 'good', sql: `WITH days AS (SELECT DISTINCT customer_id, event_time::date AS day FROM events WHERE customer_id IS NOT NULL), flagged AS (SELECT customer_id, day, CASE WHEN day - LAG(day) OVER (PARTITION BY customer_id ORDER BY day) = 1 THEN 0 ELSE 1 END AS new_run FROM days), numbered AS (SELECT customer_id, day, SUM(new_run) OVER (PARTITION BY customer_id ORDER BY day) AS run_id FROM flagged), runs AS (SELECT customer_id, run_id, COUNT(*) AS len FROM numbered GROUP BY customer_id, run_id) SELECT customer_id, MAX(len) AS longest_streak FROM runs GROUP BY customer_id ORDER BY customer_id;`,
      why: `<p>Two window passes instead of one, but it generalises: change <code>= 1</code> to <code>&lt;= 30</code> (minutes, days, …) and you have <b>sessionisation</b> with any gap rule. The difference trick only handles "exactly consecutive".</p>` },
  ],
  verdict: `<p><b>day − ROW_NUMBER()</b> for strictly consecutive values; <b>LAG + running SUM</b> whenever the "same island" rule is a threshold.</p>`,
  tryit: [{ q: 'Sessions: number each customer\'s events into sessions, where a gap over 30 minutes starts a new session. Return customer_id, event_id, session.', sql: `SELECT customer_id, event_id, SUM(CASE WHEN event_time - prev > INTERVAL '30 minutes' OR prev IS NULL THEN 1 ELSE 0 END) OVER (PARTITION BY customer_id ORDER BY event_time, event_id) AS session FROM (SELECT customer_id, event_id, event_time, LAG(event_time) OVER (PARTITION BY customer_id ORDER BY event_time, event_id) AS prev FROM events WHERE customer_id IS NOT NULL) x ORDER BY customer_id, event_id;`, expected: `customer_id | event_id | session\n1 | 1 | 1\n1 | 2 | 1\n1 | 3 | 1\n1 | 4 | 1\n1 | 5 | 2\n1 | 20 | 3\n1 | 21 | 3\n1 | 22 | 3\n2 | 6 | 1\n2 | 7 | 1\n2 | 8 | 1\n2 | 9 | 1\n2 | 10 | 1\n3 | 11 | 1\n3 | 12 | 1\n3 | 13 | 1\n4 | 14 | 1\n4 | 15 | 1\n4 | 16 | 1\n5 | 17 | 1\n5 | 18 | 1\n6 | 29 | 1\n6 | 30 | 1\n7 | 23 | 1\n7 | 24 | 1\n7 | 25 | 1\n7 | 26 | 2\n9 | 27 | 1\n9 | 28 | 1` }],
});

SQ.add({ ...T9,
  id: 't9-median', group: 't9:win', title: 'Median order value: built-in, window, and the self-join', level: 'medium',
  bench: {"pg":"19.0","rows":[{"work":15001,"cost":403.02,"ms":21,"types":["Aggregate","HashAggregate","Seq Scan on order_items"]},{"work":45001,"cost":1079.69,"ms":18,"types":["Aggregate","Subquery Scan","WindowAgg","WindowAgg","Sort","Subquery Scan","HashAggregate","Seq Scan on order_items"]},{"work":54084680,"cost":1680977.66,"ms":14322,"types":["Aggregate","HashAggregate","Seq Scan on order_items","Aggregate","CTE Scan on order_value","Aggregate","CTE Scan on order_value","Sort","CTE Scan on order_value","Aggregate","CTE Scan on order_value","Aggregate","CTE Scan on order_value"]}],"end":1},
  prompt: `<p>Return the median order value (sum of an order's lines) as <code>median</code>, rounded to 2 decimals.</p>`,
  idea: `<p>With an even count the median is the average of the two middle values. PostgreSQL has an ordered-set aggregate for it; elsewhere you number the rows and pick the middle.</p>`,
  sql: String.raw`
WITH order_value AS (                                            --> One value per order …
  SELECT order_id, SUM(qty * unit_price) AS value                --> … the sum of its lines …
  FROM order_items GROUP BY order_id                             --> … from order_items.
)
SELECT ROUND(percentile_cont(0.5) WITHIN GROUP (ORDER BY value)::numeric, 2) AS median  --> Interpolated 50th percentile.
FROM order_value;                                                --> Over all orders.
`,
  expected: `median
225.00`,
  approaches: [
    { name: 'percentile_cont', verdict: 'best', why: `<p>One sort, no tricks, and it reads as "the 50th percentile". Available in PostgreSQL, Oracle, SQL Server (as a window function), Snowflake, BigQuery (<code>PERCENTILE_CONT(x, 0.5) OVER ()</code>); not in MySQL.</p>` },
    { name: 'ROW_NUMBER + COUNT', verdict: 'good', sql: `WITH order_value AS (SELECT order_id, SUM(qty * unit_price) AS value FROM order_items GROUP BY order_id), r AS (SELECT value, ROW_NUMBER() OVER (ORDER BY value) AS rn, COUNT(*) OVER () AS n FROM order_value) SELECT ROUND(AVG(value), 2) AS median FROM r WHERE rn IN ((n + 1) / 2, (n + 2) / 2);`,
      why: `<p>Works everywhere window functions exist. <code>(n+1)/2</code> and <code>(n+2)/2</code> (integer division) are the same row for odd n and the two middle rows for even n.</p>` },
    { name: 'Self-join counting', verdict: 'avoid', sql: `WITH order_value AS (SELECT order_id, SUM(qty * unit_price) AS value FROM order_items GROUP BY order_id) SELECT ROUND(AVG(DISTINCT value), 2) AS median FROM order_value a WHERE (SELECT COUNT(*) FROM order_value b WHERE b.value < a.value) <= (SELECT COUNT(*) FROM order_value) / 2.0 AND (SELECT COUNT(*) FROM order_value b WHERE b.value > a.value) <= (SELECT COUNT(*) FROM order_value) / 2.0;`,
      why: `<p>"At most half are below and at most half are above." It needs <code>AVG(DISTINCT …)</code> to survive duplicate values, and it compares every order with every order: quadratic.</p>` },
  ],
  verdict: `<p><b>percentile_cont</b> where it exists; <b>ROW_NUMBER + COUNT</b> otherwise. Per group: add PARTITION BY (window version) or GROUP BY (aggregate version).</p>`,
  tryit: [{ q: 'Median salary per department (NULL department included as its own group).', sql: `SELECT dept, percentile_cont(0.5) WITHIN GROUP (ORDER BY salary) AS median_salary FROM employees GROUP BY dept ORDER BY dept NULLS LAST;`, expected: `dept | median_salary\nEng | 120000\nExec | 250000\nSales | 90000\nSupport | 55000\nNULL | 65000` }],
});

SQ.add({ ...T9,
  id: 't9-above-manager', group: 't9:win', title: 'Employees who earn more than their manager', level: 'easy',
  bench: {"pg":"19.0","rows":[{"work":2694,"cost":39.22,"ms":2,"types":["Sort","Hash Join","Seq Scan on employees e","Hash","Seq Scan on employees m"]},{"work":1788,"cost":6654.64,"ms":3,"types":["Sort","Seq Scan on employees e","Index Scan on employees m using employees_pkey","Index Scan on employees m_1 using employees_pkey"]}],"end":1},
  links: { lc: { n: 181, slug: 'employees-earning-more-than-their-managers', label: 'same pattern' } },
  prompt: `<p>Return <code>name, salary, manager_salary</code> for employees paid more than their manager, by name.</p>`,
  idea: `<p>A self-join: the same table twice, once as the employee and once as the manager.</p>`,
  sql: String.raw`
SELECT e.name, e.salary, m.salary AS manager_salary    --> Employee and manager pay …
FROM employees e                                       --> … for each employee …
JOIN employees m ON m.emp_id = e.manager_id            --> … joined to their manager's row …
WHERE e.salary > m.salary                              --> … when the employee earns more.
ORDER BY e.name;                                       --> By name.
`,
  expected: `name | salary | manager_salary
Gus | 130000 | 120000`,
  approaches: [
    { name: 'Self-join', verdict: 'best', why: `<p>One hash join of the table with itself, and the manager's other columns are right there if you need them.</p>` },
    { name: 'Scalar subqueries', verdict: 'good', sql: `SELECT e.name, e.salary, (SELECT m.salary FROM employees m WHERE m.emp_id = e.manager_id) AS manager_salary FROM employees e WHERE e.salary > (SELECT m.salary FROM employees m WHERE m.emp_id = e.manager_id) ORDER BY e.name;`,
      why: `<p>Two primary-key lookups per employee. It actually measures <i>fewer</i> rows of work (each lookup touches a single row), but that means one or two separate index descents for every employee, which is why its planner cost is about 170 times the join's. Not a disaster, because <code>emp_id</code> is indexed; just slower and repetitive.</p>` },
  ],
  verdict: `<p>The <b>self-join</b>. Correlated lookups on a primary key are acceptable but never better.</p>`,
  tryit: [{ q: 'Each manager with the number of direct reports earning more than they do (only managers with at least one).', sql: `SELECT m.name, COUNT(*) AS richer_reports FROM employees e JOIN employees m ON m.emp_id = e.manager_id WHERE e.salary > m.salary GROUP BY m.emp_id, m.name ORDER BY m.name;`, expected: `name | richer_reports\nDev | 1` }],
});
