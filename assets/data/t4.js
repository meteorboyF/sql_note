// Tier 4 — Window functions. All problems run on the shared dataset.

// ===================================================================== examples
SQ.add({
  id: 't4-rank-ties', group: 't4:ex', example: true, title: 'ROW_NUMBER vs RANK vs DENSE_RANK on tied salaries', level: 'easy',
  prompt: `<p>Rank all employees by salary, highest first, three ways side by side: <code>rn</code> (ROW_NUMBER, ties broken by name), <code>rnk</code> (RANK) and <code>dense</code> (DENSE_RANK). Order the output by salary descending, then name.</p>`,
  idea: `<p>A window function computes a value for <b>every row</b> from a set of related rows, without collapsing them like GROUP BY would. <code>OVER (ORDER BY salary DESC)</code> says "look at the rows in salary order".</p>
    <p>The three ranking functions differ only on <b>ties</b> (Dev and Eli both earn 120000, Hana and Ivan 90000): ROW_NUMBER gives every row a different number, RANK gives tied rows the same rank and then <b>skips</b> (1, 2, 2, 4), DENSE_RANK gives the same rank and does <b>not</b> skip (1, 2, 2, 3). Open the <b>Window</b> tab and switch between the three calls: tied rows are outlined.</p>`,
  sql: String.raw`
SELECT name, salary,                                           --> Every employee stays a row of its own.
       ROW_NUMBER() OVER (ORDER BY salary DESC, name) AS rn,   --> 1, 2, 3 … always distinct; name breaks ties so the result is repeatable.
       RANK()       OVER (ORDER BY salary DESC) AS rnk,        --> Ties share a rank, then the next rank skips.
       DENSE_RANK() OVER (ORDER BY salary DESC) AS dense       --> Ties share a rank, no gaps afterwards.
FROM employees                                                 --> All 12 employees.
ORDER BY salary DESC, name;                                    --> The query's ORDER BY is separate from OVER's.
`,
  expected: `name | salary | rn | rnk | dense
Ada | 250000 | 1 | 1 | 1
Ben | 180000 | 2 | 2 | 2
Cara | 150000 | 3 | 3 | 3
Gus | 130000 | 4 | 4 | 4
Dev | 120000 | 5 | 5 | 5
Eli | 120000 | 6 | 5 | 5
Fay | 95000 | 7 | 7 | 6
Hana | 90000 | 8 | 8 | 7
Ivan | 90000 | 9 | 8 | 7
Jo | 70000 | 10 | 10 | 8
Kim | 65000 | 11 | 11 | 9
Lou | 55000 | 12 | 12 | 10`,
  window: { from: `SELECT name, salary FROM employees`, calls: [
    { fn: 'RANK()', over: 'ORDER BY salary DESC', label: 'RANK()' },
    { fn: 'DENSE_RANK()', over: 'ORDER BY salary DESC', label: 'DENSE_RANK()' },
    { fn: 'ROW_NUMBER()', over: 'ORDER BY salary DESC, name', label: 'ROW_NUMBER()' }] },
  mistakes: [`<code>ROW_NUMBER() OVER (ORDER BY salary DESC)</code> without a tie-breaker numbers Dev and Eli in an <b>undefined</b> order: two runs, or two databases, can disagree. Add a unique column to the window's ORDER BY whenever the exact number matters.`,
    `The window's ORDER BY does not sort the output. Without the final ORDER BY the rows may come back in any order.`],
  dialects: [`Same three functions everywhere (MySQL since 8.0, SQLite since 3.25). SQL Server, Snowflake and BigQuery require ORDER BY inside OVER for the ranking functions; PostgreSQL allows it to be missing (then every row ties).`],
  tryit: [
    { q: 'Rank employees by salary <b>within their department</b> (DENSE_RANK, highest first), for Eng and Sales.', sql: `SELECT dept, name, salary, DENSE_RANK() OVER (PARTITION BY dept ORDER BY salary DESC) AS dept_rank FROM employees WHERE dept IN ('Eng', 'Sales') ORDER BY dept, dept_rank, name;`, expected: `dept | name | salary | dept_rank\nEng | Ben | 180000 | 1\nEng | Gus | 130000 | 2\nEng | Dev | 120000 | 3\nEng | Eli | 120000 | 3\nEng | Fay | 95000 | 4\nSales | Cara | 150000 | 1\nSales | Hana | 90000 | 2\nSales | Ivan | 90000 | 2\nSales | Jo | 70000 | 3` },
    { q: 'What does RANK give when the window has <b>no</b> ORDER BY?', sql: `SELECT name, RANK() OVER () AS rnk FROM employees WHERE dept = 'Sales' ORDER BY name;`, expected: `name | rnk\nCara | 1\nHana | 1\nIvan | 1\nJo | 1`, hint: 'Without ORDER BY every row is a peer of every other row, so they all tie for first.' },
  ],
});

SQ.add({
  id: 't4-running-total', group: 't4:ex', example: true, title: 'Running revenue in March: the default frame and ties', level: 'medium',
  prompt: `<p>For every order placed in March 2024 return <code>order_id, day, revenue</code> and the <b>running total</b> of revenue up to and including that order, in date order (two orders on the same day: lower order_id first).</p>`,
  idea: `<p><code>SUM(revenue) OVER (ORDER BY …)</code> is a running total: with ORDER BY, the default frame is <code>RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW</code>, "from the first row up to this one".</p>
    <p>The catch is the word <b>RANGE</b>: it includes every row that <b>ties</b> with the current one on the ORDER BY columns. Orders 113 and 114 were both placed on 10 March, so with <code>ORDER BY day</code> alone both get the total including <i>both</i> (run the wrong query, or pick the second call in the Window tab). Make the ordering unique (<code>ORDER BY day, order_id</code>) or write <code>ROWS</code> explicitly.</p>`,
  sql: String.raw`
WITH march AS (                                               --> Step 1: one row per March order.
  SELECT o.order_id, o.ordered_at::date AS day,               --> The order and its calendar day …
         SUM(oi.qty * oi.unit_price) AS revenue               --> … and its value.
  FROM orders o JOIN order_items oi ON oi.order_id = o.order_id  --> Orders with their lines …
  WHERE o.ordered_at >= DATE '2024-03-01'                     --> … placed in March …
    AND o.ordered_at <  DATE '2024-04-01'                     --> … (half-open range).
  GROUP BY o.order_id, day                                    --> Collapse the lines of each order.
)
SELECT order_id, day, revenue,                                --> Every March order stays a row.
       SUM(revenue) OVER (ORDER BY day, order_id) AS running  --> Sum of this row and every row before it; unique order, so no ties.
FROM march                                                    --> Read the CTE.
ORDER BY day, order_id;                                       --> Output in the same order.
`,
  expected: `order_id | day | revenue | running
108 | 2024-03-01 | 1525.00 | 1525.00
110 | 2024-03-02 | 25.00 | 1550.00
111 | 2024-03-03 | 20.00 | 1570.00
112 | 2024-03-04 | 150.00 | 1720.00
113 | 2024-03-10 | 600.00 | 2320.00
114 | 2024-03-10 | 10.00 | 2330.00
116 | 2024-03-22 | 300.00 | 2630.00`,
  window: { from: `SELECT o.order_id, o.ordered_at::date AS day, SUM(oi.qty * oi.unit_price) AS revenue FROM orders o JOIN order_items oi ON oi.order_id = o.order_id WHERE o.ordered_at >= DATE '2024-03-01' AND o.ordered_at < DATE '2024-04-01' GROUP BY o.order_id, day`, calls: [
    { fn: 'SUM(revenue)', over: 'ORDER BY day, order_id', label: 'ORDER BY day, order_id' },
    { fn: 'SUM(revenue)', over: 'ORDER BY day', label: 'ORDER BY day (ties)' }] },
  wrong: [{ sql: `WITH march AS (SELECT o.order_id, o.ordered_at::date AS day, SUM(oi.qty * oi.unit_price) AS revenue FROM orders o JOIN order_items oi ON oi.order_id = o.order_id WHERE o.ordered_at >= DATE '2024-03-01' AND o.ordered_at < DATE '2024-04-01' GROUP BY o.order_id, day)\nSELECT order_id, day, revenue, SUM(revenue) OVER (ORDER BY day) AS running FROM march ORDER BY day, order_id;`, why: 'With <code>ORDER BY day</code> the default RANGE frame treats both 10 March orders as peers: order 113 already includes order 114\'s 10.00.', expected: `order_id | day | revenue | running\n108 | 2024-03-01 | 1525.00 | 1525.00\n110 | 2024-03-02 | 25.00 | 1550.00\n111 | 2024-03-03 | 20.00 | 1570.00\n112 | 2024-03-04 | 150.00 | 1720.00\n113 | 2024-03-10 | 600.00 | 2330.00\n114 | 2024-03-10 | 10.00 | 2330.00\n116 | 2024-03-22 | 300.00 | 2630.00` }],
  mistakes: [`"Running total" questions almost always want <code>ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW</code> or a unique ORDER BY. RANGE is right only when tied rows really should share a value (a running total <i>per day</i>).`,
    `A running total that restarts per customer needs <code>PARTITION BY customer_id</code>. Without it, it runs across everyone.`],
  dialects: [`Default frames are the same in the standard, PostgreSQL, SQL Server, MySQL, Oracle and Snowflake. SQL Server's RANGE supports only UNBOUNDED and CURRENT ROW (no offsets); BigQuery and Snowflake support RANGE offsets on numeric/date columns with restrictions.`],
  tryit: [
    { q: 'Write the frame explicitly with <code>ROWS</code>.', sql: `WITH march AS (SELECT o.order_id, o.ordered_at::date AS day, SUM(oi.qty * oi.unit_price) AS revenue FROM orders o JOIN order_items oi ON oi.order_id = o.order_id WHERE o.ordered_at >= DATE '2024-03-01' AND o.ordered_at < DATE '2024-04-01' GROUP BY o.order_id, day)\nSELECT order_id, day, revenue, SUM(revenue) OVER (ORDER BY day, order_id ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS running FROM march ORDER BY day, order_id;`, expected: `order_id | day | revenue | running\n108 | 2024-03-01 | 1525.00 | 1525.00\n110 | 2024-03-02 | 25.00 | 1550.00\n111 | 2024-03-03 | 20.00 | 1570.00\n112 | 2024-03-04 | 150.00 | 1720.00\n113 | 2024-03-10 | 600.00 | 2320.00\n114 | 2024-03-10 | 10.00 | 2330.00\n116 | 2024-03-22 | 300.00 | 2630.00` },
    { q: 'Running total <b>per customer</b> over all their orders (customers 1 and 3).', sql: `WITH ot AS (SELECT o.customer_id, o.order_id, o.ordered_at, SUM(oi.qty * oi.unit_price) AS revenue FROM orders o JOIN order_items oi ON oi.order_id = o.order_id WHERE o.customer_id IN (1, 3) GROUP BY o.customer_id, o.order_id, o.ordered_at)\nSELECT customer_id, order_id, revenue, SUM(revenue) OVER (PARTITION BY customer_id ORDER BY ordered_at) AS running FROM ot ORDER BY customer_id, ordered_at;`, expected: `customer_id | order_id | revenue | running\n1 | 101 | 1150.00 | 1150.00\n1 | 103 | 300.00 | 1450.00\n1 | 105 | 1200.00 | 2650.00\n1 | 120 | 320.00 | 2970.00\n3 | 104 | 600.00 | 600.00\n3 | 110 | 25.00 | 625.00\n3 | 111 | 20.00 | 645.00\n3 | 112 | 150.00 | 795.00\n3 | 114 | 10.00 | 805.00` },
  ],
  perf: `A window aggregate needs its input sorted by PARTITION BY + ORDER BY. PostgreSQL sorts once per distinct window and computes running frames incrementally, so a running total costs one sort plus one pass. An index on the ordering columns can remove the sort.`,
});

// ===================================================================== ranking
SQ.add({
  id: 't4-dense-rank', group: 't4:rank', title: 'Rank products by price (DENSE_RANK, NULLs last)', level: 'medium',
  links: { lc: { n: 178, slug: 'rank-scores', label: 'same pattern' } },
  prompt: `<p>Rank the products by price, most expensive first, with no gaps after ties, as <code>price_rank</code>. A product without a price ranks last. Order by price_rank, then name.</p>`,
  idea: `<p>"No gaps after ties" is DENSE_RANK: Desk and Monitor (300.00) share rank 3 and Chair is 4. The trap is the Lamp's NULL price: in PostgreSQL, <b>NULLs sort as the largest value</b>, so <code>ORDER BY price DESC</code> puts the Lamp <b>first</b>. Say where NULLs go with <code>NULLS LAST</code>, inside the window's ORDER BY.</p>`,
  sql: String.raw`
SELECT name, price,                                                    --> Every product …
       DENSE_RANK() OVER (ORDER BY price DESC NULLS LAST) AS price_rank  --> … ranked by price, ties share a rank, NULL price last.
FROM products                                                          --> All 8 products.
ORDER BY price_rank, name;                                             --> Output by rank, ties by name.
`,
  expected: `name | price | price_rank
Laptop | 1200.00 | 1
Desk | 300.00 | 2
Monitor | 300.00 | 2
Chair | 150.00 | 3
Mouse | 25.00 | 4
Notebook | 5.00 | 5
Pen | 2.00 | 6
Lamp | NULL | 7`,
  window: { from: `SELECT name, price FROM products`, calls: [{ fn: 'DENSE_RANK()', over: 'ORDER BY price DESC NULLS LAST' }, { fn: 'DENSE_RANK()', over: 'ORDER BY price DESC', label: 'without NULLS LAST' }] },
  wrong: [{ sql: `SELECT name, price, DENSE_RANK() OVER (ORDER BY price DESC) AS price_rank FROM products ORDER BY price_rank, name;`, why: 'NULL sorts above every price in descending order, so the Lamp, which has no price, is ranked the most expensive product.', expected: `name | price | price_rank\nLamp | NULL | 1\nLaptop | 1200.00 | 2\nDesk | 300.00 | 3\nMonitor | 300.00 | 3\nChair | 150.00 | 4\nMouse | 25.00 | 5\nNotebook | 5.00 | 6\nPen | 2.00 | 7` }],
  mistakes: [`NULL ordering differs by database: PostgreSQL and Oracle treat NULL as largest (first in DESC); MySQL, SQL Server and SQLite treat it as smallest (last in DESC). <code>NULLS FIRST/LAST</code> makes the intent explicit (not available in MySQL or SQL Server: use <code>ORDER BY price IS NULL, price DESC</code>).`],
  tryit: [{ q: 'Leave unpriced products out entirely instead.', sql: `SELECT name, price, DENSE_RANK() OVER (ORDER BY price DESC) AS price_rank FROM products WHERE price IS NOT NULL ORDER BY price_rank, name;`, expected: `name | price | price_rank\nLaptop | 1200.00 | 1\nDesk | 300.00 | 2\nMonitor | 300.00 | 2\nChair | 150.00 | 3\nMouse | 25.00 | 4\nNotebook | 5.00 | 5\nPen | 2.00 | 6`, hint: 'WHERE runs before the window function, so the Lamp never enters the window at all.' }],
});

SQ.add({
  id: 't4-top2-dept', group: 't4:rank', title: 'Top two salaries in each department (DENSE_RANK per partition)', level: 'hard',
  links: { lc: { n: 185, slug: 'department-top-three-salaries', label: 'same pattern' } },
  prompt: `<p>Return the employees who earn one of the <b>two highest distinct salaries</b> of their department: <code>dept, name, salary</code>, ordered by department (no department last), salary descending, name.</p>`,
  idea: `<p>"Top N per group" = rank inside each partition, then filter. <code>PARTITION BY dept</code> restarts the ranking for every department; DENSE_RANK makes "two highest <i>distinct</i> salaries" exact: in Sales, Hana and Ivan tie on 90000 and are <b>both</b> rank 2.</p>
    <p>The window function runs in the SELECT stage, after WHERE, so the filter on the rank must happen one level up (a subquery or CTE). Kim has no department: PARTITION BY puts NULLs together, so she is the top of her own partition.</p>`,
  sql: String.raw`
SELECT dept, name, salary                          --> Final columns.
FROM (                                             --> Inner query first: every employee with a rank.
  SELECT dept, name, salary,                       --> The employee …
         DENSE_RANK() OVER (PARTITION BY dept      --> … ranked within their department …
                            ORDER BY salary DESC) AS rnk  --> … highest salary = 1, ties share a rank.
  FROM employees                                   --> All employees.
) ranked                                           --> Now rnk is a plain column …
WHERE rnk <= 2                                     --> … so WHERE can filter on it.
ORDER BY dept NULLS LAST, salary DESC, name;       --> Departments in order, Kim's NULL last.
`,
  expected: `dept | name | salary
Eng | Ben | 180000
Eng | Gus | 130000
Exec | Ada | 250000
Sales | Cara | 150000
Sales | Hana | 90000
Sales | Ivan | 90000
Support | Lou | 55000
NULL | Kim | 65000`,
  window: { from: `SELECT dept, name, salary FROM employees`, calls: [{ fn: 'DENSE_RANK()', over: 'PARTITION BY dept ORDER BY salary DESC' }] },
  mistakes: [`<code>ROW_NUMBER() … &lt;= 2</code> keeps exactly two rows per department and drops either Hana or Ivan, <b>which one is undefined</b>. Use it only when the question says "exactly N rows" and give it a tie-breaker.`,
    `RANK vs DENSE_RANK matters for N ≥ 3: in Sales RANK goes 1, 2, 2, 4, so "top 3" by RANK leaves Jo out (try it).`],
  dialects: [`Snowflake, BigQuery, DuckDB and Databricks can filter directly with <code>QUALIFY DENSE_RANK() OVER (…) &lt;= 2</code>. Elsewhere use the subquery.`],
  tryit: [{ q: 'Sales only: top 3 by RANK vs DENSE_RANK. Who is in one list but not the other?', sql: `SELECT name, salary, RANK() OVER (ORDER BY salary DESC) AS rnk, DENSE_RANK() OVER (ORDER BY salary DESC) AS dense FROM employees WHERE dept = 'Sales' ORDER BY salary DESC, name;`, expected: `name | salary | rnk | dense\nCara | 150000 | 1 | 1\nHana | 90000 | 2 | 2\nIvan | 90000 | 2 | 2\nJo | 70000 | 4 | 3`, hint: 'Jo is rank 4 but dense rank 3.' }],
  perf: `Each partition must be sorted by salary. With an index on <code>(dept, salary DESC)</code> PostgreSQL can read rows already in window order. For "top 1–3 of a few groups" a LATERAL subquery with LIMIT (Tier 2) can be faster because it stops early.`,
});

SQ.add({
  id: 't4-ntile', group: 't4:rank', title: 'Customer revenue quartiles (NTILE, PERCENT_RANK)', level: 'medium',
  prompt: `<p>Split the customers who ordered into four groups by total revenue, best first (<code>quartile</code> 1 = top). Return <code>customer_id, revenue, quartile</code>, highest revenue first.</p>`,
  idea: `<p><code>NTILE(4)</code> deals the ordered rows into 4 buckets of (almost) equal <b>size</b>: 9 customers become buckets of 3, 2, 2, 2 (the extra row goes to the first bucket). It splits by row count, not by value, so two customers with the same revenue can land in different buckets.</p>`,
  sql: String.raw`
WITH rev AS (                                                 --> Step 1: revenue per customer.
  SELECT o.customer_id, SUM(oi.qty * oi.unit_price) AS revenue  --> Customer and the value of all their lines …
  FROM orders o JOIN order_items oi ON oi.order_id = o.order_id  --> … from orders and their lines …
  WHERE o.customer_id IS NOT NULL                             --> … without the guest order …
  GROUP BY o.customer_id                                      --> … one row per customer.
)
SELECT customer_id, revenue,                                  --> Every customer with orders …
       NTILE(4) OVER (ORDER BY revenue DESC) AS quartile      --> … dealt into 4 equal-sized buckets, best first.
FROM rev                                                      --> Read the CTE.
ORDER BY revenue DESC;                                        --> Highest revenue first.
`,
  expected: `customer_id | revenue | quartile
1 | 2970.00 | 1
5 | 1800.00 | 1
4 | 1525.00 | 1
3 | 805.00 | 2
6 | 600.00 | 2
7 | 450.00 | 3
2 | 115.00 | 3
9 | 50.00 | 4
10 | 25.00 | 4`,
  window: { from: `SELECT o.customer_id, SUM(oi.qty * oi.unit_price) AS revenue FROM orders o JOIN order_items oi ON oi.order_id = o.order_id WHERE o.customer_id IS NOT NULL GROUP BY o.customer_id`, calls: [{ fn: 'NTILE(4)', over: 'ORDER BY revenue DESC' }] },
  mistakes: [`NTILE is not a percentile of the <i>values</i>. "Customers above the 75th percentile of revenue" is <code>revenue &gt; PERCENTILE_CONT(0.75) WITHIN GROUP (ORDER BY revenue)</code> (Tier 5), which can select a different set.`],
  tryit: [{ q: 'Relative position with <code>PERCENT_RANK</code> (0 to 1) and <code>CUME_DIST</code> (share of rows at or below), both rounded to 2.', sql: `WITH rev AS (SELECT o.customer_id, SUM(oi.qty * oi.unit_price) AS revenue FROM orders o JOIN order_items oi ON oi.order_id = o.order_id WHERE o.customer_id IS NOT NULL GROUP BY o.customer_id)\nSELECT customer_id, revenue, ROUND(PERCENT_RANK() OVER (ORDER BY revenue)::numeric, 2) AS pct_rank, ROUND(CUME_DIST() OVER (ORDER BY revenue)::numeric, 2) AS cume FROM rev ORDER BY revenue;`, expected: `customer_id | revenue | pct_rank | cume\n10 | 25.00 | 0.00 | 0.11\n9 | 50.00 | 0.13 | 0.22\n2 | 115.00 | 0.25 | 0.33\n7 | 450.00 | 0.38 | 0.44\n6 | 600.00 | 0.50 | 0.56\n3 | 805.00 | 0.63 | 0.67\n4 | 1525.00 | 0.75 | 0.78\n5 | 1800.00 | 0.88 | 0.89\n1 | 2970.00 | 1.00 | 1.00`, hint: 'PERCENT_RANK = (rank − 1) / (rows − 1); CUME_DIST = rows at or before this one ÷ all rows.' }],
});

// ===================================================================== LAG / LEAD
SQ.add({
  id: 't4-days-between', group: 't4:offset', title: 'Days since the customer\'s previous order (LAG)', level: 'easy',
  prompt: `<p>For customers 1 and 3, list every order with its day and the number of days since that customer's <b>previous</b> order (<code>gap_days</code>, NULL for their first order), ordered by customer and time.</p>`,
  idea: `<p><code>LAG(x)</code> returns x from the <b>previous row</b> of the same partition, in the window's ORDER BY order (<code>LEAD</code> looks forward). PARTITION BY customer_id makes "previous" mean "this customer's previous order"; the first order of each customer has no previous row and gets NULL.</p>
    <p>Subtracting two dates in PostgreSQL gives an integer number of days.</p>`,
  sql: String.raw`
SELECT customer_id, order_id,                                --> Each order …
       ordered_at::date AS day,                              --> … its calendar day …
       ordered_at::date - LAG(ordered_at::date)              --> … minus the day of the previous row …
         OVER (PARTITION BY customer_id ORDER BY ordered_at) AS gap_days  --> … of the same customer, in time order.
FROM orders                                                  --> All orders …
WHERE customer_id IN (1, 3)                                  --> … of customers 1 and 3.
ORDER BY customer_id, ordered_at;                            --> Output in window order.
`,
  expected: `customer_id | order_id | day | gap_days
1 | 101 | 2024-01-05 | NULL
1 | 103 | 2024-01-28 | 23
1 | 105 | 2024-02-10 | 13
1 | 120 | 2024-06-02 | 113
3 | 104 | 2024-02-03 | NULL
3 | 110 | 2024-03-02 | 28
3 | 111 | 2024-03-03 | 1
3 | 112 | 2024-03-04 | 1
3 | 114 | 2024-03-10 | 6`,
  window: { from: `SELECT customer_id, order_id, ordered_at FROM orders WHERE customer_id IN (1, 3)`, calls: [{ fn: 'LAG(ordered_at::date)', over: 'PARTITION BY customer_id ORDER BY ordered_at' }] },
  mistakes: [`Forgetting PARTITION BY: customer 3's first order would be compared with customer 1's last order.`,
    `LAG reads the previous <b>row</b>, not the previous day or month. If periods can be missing, build a calendar first (Tier 3) or compare the dates.`],
  tryit: [
    { q: 'Days until the <b>next</b> order instead (<code>LEAD</code>).', sql: `SELECT customer_id, order_id, LEAD(ordered_at::date) OVER (PARTITION BY customer_id ORDER BY ordered_at) - ordered_at::date AS days_to_next FROM orders WHERE customer_id IN (1, 3) ORDER BY customer_id, ordered_at;`, expected: `customer_id | order_id | days_to_next\n1 | 101 | 23\n1 | 103 | 13\n1 | 105 | 113\n1 | 120 | NULL\n3 | 104 | 28\n3 | 110 | 1\n3 | 111 | 1\n3 | 112 | 6\n3 | 114 | NULL` },
    { q: 'LAG with an offset and a default: the order <b>two</b> before, or 0 if there is none.', sql: `SELECT customer_id, order_id, LAG(order_id, 2, 0) OVER (PARTITION BY customer_id ORDER BY ordered_at) AS two_before FROM orders WHERE customer_id IN (1, 3) ORDER BY customer_id, ordered_at;`, expected: `customer_id | order_id | two_before\n1 | 101 | 0\n1 | 103 | 0\n1 | 105 | 101\n1 | 120 | 103\n3 | 104 | 0\n3 | 110 | 0\n3 | 111 | 104\n3 | 112 | 110\n3 | 114 | 111` },
  ],
});

SQ.add({
  id: 't4-next-event', group: 't4:offset', title: 'What happened after each cart? (LEAD, and why WHERE changes the window)', level: 'medium',
  prompt: `<p>For every <code>cart</code> event, return <code>customer_id, event_time</code> and the type of that customer's <b>next</b> event (<code>next_event</code>, NULL if there was none), ordered by event_time.</p>`,
  idea: `<p>LEAD over the customer's events in time order gives the next event. The subtle part is <b>where to filter</b>: WHERE runs <b>before</b> the window function, so <code>WHERE event_type = 'cart'</code> in the same query removes every non-cart row from the window's input, and LEAD then returns the next <i>cart</i>. Compute LEAD over all events first, filter one level up.</p>`,
  sql: String.raw`
SELECT customer_id, event_time, next_event            --> Final columns.
FROM (                                                --> Inner query: every event with its successor.
  SELECT customer_id, event_time, event_type,         --> The event …
         LEAD(event_type) OVER (PARTITION BY customer_id  --> … and the type of the next event …
                                ORDER BY event_time) AS next_event  --> … of the same customer, in time order.
  FROM events                                         --> ALL events go into the window …
  WHERE customer_id IS NOT NULL                       --> … except the anonymous one.
) e                                                   --> next_event is now a plain column.
WHERE event_type = 'cart'                             --> Filter AFTER the window was computed.
ORDER BY event_time;                                  --> Chronological.
`,
  expected: `customer_id | event_time | next_event
1 | 2024-01-05 10:05:00 | purchase
2 | 2024-01-16 08:55:00 | purchase
4 | 2024-02-05 19:20:00 | NULL
1 | 2024-02-10 08:20:00 | purchase`,
  window: { from: `SELECT customer_id, event_time, event_type FROM events WHERE customer_id IS NOT NULL`, calls: [{ fn: 'LEAD(event_type)', over: 'PARTITION BY customer_id ORDER BY event_time' }] },
  wrong: [{ sql: `SELECT customer_id, event_time, LEAD(event_type) OVER (PARTITION BY customer_id ORDER BY event_time) AS next_event FROM events WHERE event_type = 'cart' ORDER BY event_time;`, why: 'WHERE kept only the cart rows, so LEAD looks for the next <i>cart</i>: customer 1\'s January cart now "leads to" another cart a month later.', expected: `customer_id | event_time | next_event\n1 | 2024-01-05 10:05:00 | cart\n2 | 2024-01-16 08:55:00 | NULL\n4 | 2024-02-05 19:20:00 | NULL\n1 | 2024-02-10 08:20:00 | NULL` }],
  mistakes: [`Ties in the ORDER BY make LEAD ambiguous: customer 2's view was logged twice at 08:45, so which of the two is "next" after the visit is undefined. Add a tie-breaker (<code>ORDER BY event_time, event_id</code>) when it matters.`],
  tryit: [{ q: 'How many minutes after the cart did the next event happen?', sql: `SELECT customer_id, event_time, next_event, EXTRACT(EPOCH FROM next_time - event_time) / 60 AS minutes FROM (SELECT customer_id, event_time, event_type, LEAD(event_type) OVER (PARTITION BY customer_id ORDER BY event_time) AS next_event, LEAD(event_time) OVER (PARTITION BY customer_id ORDER BY event_time) AS next_time FROM events WHERE customer_id IS NOT NULL) e WHERE event_type = 'cart' ORDER BY event_time;`, expected: `customer_id | event_time | next_event | minutes\n1 | 2024-01-05 10:05:00 | purchase | 10.0000000000000000\n2 | 2024-01-16 08:55:00 | purchase | 5.0000000000000000\n4 | 2024-02-05 19:20:00 | NULL | NULL\n1 | 2024-02-10 08:20:00 | purchase | 10.0000000000000000` }],
});

// ===================================================================== aggregates over windows
SQ.add({
  id: 't4-pct-of-dept', group: 't4:agg', title: 'Each salary as a share of the department payroll (SUM OVER PARTITION BY)', level: 'easy',
  prompt: `<p>For every employee return <code>name, dept, salary</code>, the department's total payroll (<code>dept_total</code>) and their share of it in percent rounded to 1 decimal (<code>pct</code>). Order by department (no department last), salary descending, name.</p>`,
  idea: `<p>An aggregate with <code>OVER (PARTITION BY dept)</code> and <b>no ORDER BY</b> is computed over the whole partition and attached to every row: the department total sits next to each salary, ready for arithmetic. That is the window version of "join each row to its group's aggregate" (Tier 3).</p>
    <p>Adding ORDER BY inside OVER changes the frame to "up to the current row", turning the total into a running total (wrong query).</p>`,
  sql: String.raw`
SELECT name, dept, salary,                                       --> Every employee stays a row.
       SUM(salary) OVER (PARTITION BY dept) AS dept_total,       --> The whole department's payroll on every row.
       ROUND(100.0 * salary / SUM(salary) OVER (PARTITION BY dept), 1) AS pct  --> Window results can be used in expressions.
FROM employees                                                   --> All employees.
ORDER BY dept NULLS LAST, salary DESC, name;                     --> Grouped by department in the output.
`,
  expected: `name | dept | salary | dept_total | pct
Ben | Eng | 180000 | 645000 | 27.9
Gus | Eng | 130000 | 645000 | 20.2
Dev | Eng | 120000 | 645000 | 18.6
Eli | Eng | 120000 | 645000 | 18.6
Fay | Eng | 95000 | 645000 | 14.7
Ada | Exec | 250000 | 250000 | 100.0
Cara | Sales | 150000 | 400000 | 37.5
Hana | Sales | 90000 | 400000 | 22.5
Ivan | Sales | 90000 | 400000 | 22.5
Jo | Sales | 70000 | 400000 | 17.5
Lou | Support | 55000 | 55000 | 100.0
Kim | NULL | 65000 | 65000 | 100.0`,
  window: { from: `SELECT name, dept, salary FROM employees`, calls: [{ fn: 'SUM(salary)', over: 'PARTITION BY dept' }, { fn: 'SUM(salary)', over: 'PARTITION BY dept ORDER BY salary DESC', label: 'with ORDER BY (wrong)' }] },
  wrong: [{ sql: `SELECT name, dept, salary, SUM(salary) OVER (PARTITION BY dept ORDER BY salary DESC) AS dept_total FROM employees ORDER BY dept NULLS LAST, salary DESC, name;`, why: 'ORDER BY inside OVER makes the frame "first row up to this one (and its ties)", so dept_total grows row by row instead of being the department total.', expected: `name | dept | salary | dept_total\nBen | Eng | 180000 | 180000\nGus | Eng | 130000 | 310000\nDev | Eng | 120000 | 550000\nEli | Eng | 120000 | 550000\nFay | Eng | 95000 | 645000\nAda | Exec | 250000 | 250000\nCara | Sales | 150000 | 150000\nHana | Sales | 90000 | 330000\nIvan | Sales | 90000 | 330000\nJo | Sales | 70000 | 400000\nLou | Support | 55000 | 55000\nKim | NULL | 65000 | 65000` }],
  mistakes: [`<code>SUM(salary) OVER ()</code> (empty OVER) is the total of the <b>whole result</b>: the company payroll on every row.`],
  tryit: [{ q: 'Share of the <b>company</b> payroll instead, for the four best-paid employees.', sql: `SELECT name, salary, ROUND(100.0 * salary / SUM(salary) OVER (), 1) AS pct_of_company FROM employees ORDER BY salary DESC, name LIMIT 4;`, expected: `name | salary | pct_of_company\nAda | 250000 | 17.7\nBen | 180000 | 12.7\nCara | 150000 | 10.6\nGus | 130000 | 9.2`, hint: 'LIMIT runs after the window function, so the total still covers all 12 employees.' }],
});

SQ.add({
  id: 't4-moving-sum', group: 't4:agg', title: '7-day moving revenue: RANGE with an interval vs ROWS', level: 'hard',
  links: { lc: { n: 1321, slug: 'restaurant-growth', label: 'same pattern' } },
  prompt: `<p>For every day with orders, return the day's revenue and the revenue of the <b>last 7 calendar days</b> including that day (<code>last_7_days</code>), in date order.</p>`,
  idea: `<p>A moving window needs an explicit frame. "The last 7 <b>calendar days</b>" is a frame defined by <b>values</b>: <code>RANGE BETWEEN INTERVAL '6 days' PRECEDING AND CURRENT ROW</code> takes every row whose day is within 6 days before the current one, however many rows that is.</p>
    <p><code>ROWS BETWEEN 6 PRECEDING AND CURRENT ROW</code> counts <b>rows</b>: the last 7 days <i>that had orders</i>, which here can stretch over months (wrong query). Open the Window tab and compare the two frames on 10 March.</p>`,
  sql: String.raw`
WITH daily AS (                                                --> Step 1: one row per day with orders.
  SELECT o.ordered_at::date AS day,                            --> The calendar day …
         SUM(oi.qty * oi.unit_price) AS revenue                --> … and that day's revenue …
  FROM orders o JOIN order_items oi ON oi.order_id = o.order_id  --> … from every order line …
  GROUP BY 1                                                   --> … grouped by day.
)
SELECT day, revenue,                                           --> Every day stays a row.
       SUM(revenue) OVER (ORDER BY day                         --> Sum over the rows whose day …
         RANGE BETWEEN INTERVAL '6 days' PRECEDING AND CURRENT ROW) AS last_7_days  --> … lies in [day − 6, day].
FROM daily                                                     --> Read the CTE.
ORDER BY day;                                                  --> Chronological.
`,
  expected: `day | revenue | last_7_days
2024-01-05 | 1150.00 | 1150.00
2024-01-16 | 90.00 | 90.00
2024-01-28 | 300.00 | 300.00
2024-02-03 | 600.00 | 900.00
2024-02-10 | 1200.00 | 1200.00
2024-02-15 | 600.00 | 1800.00
2024-02-20 | 25.00 | 625.00
2024-03-01 | 1525.00 | 1525.00
2024-03-02 | 25.00 | 1550.00
2024-03-03 | 20.00 | 1570.00
2024-03-04 | 150.00 | 1720.00
2024-03-10 | 610.00 | 760.00
2024-03-22 | 300.00 | 300.00
2024-04-02 | 50.00 | 50.00
2024-04-11 | 1200.00 | 1200.00
2024-04-15 | 25.00 | 1225.00
2024-06-02 | 320.00 | 320.00
2024-06-05 | 150.00 | 470.00
2024-06-07 | 25.00 | 495.00`,
  window: { from: `SELECT o.ordered_at::date AS day, SUM(oi.qty * oi.unit_price) AS revenue FROM orders o JOIN order_items oi ON oi.order_id = o.order_id GROUP BY 1`, calls: [
    { fn: 'SUM(revenue)', over: `ORDER BY day RANGE BETWEEN INTERVAL '6 days' PRECEDING AND CURRENT ROW`, label: 'RANGE 6 days' },
    { fn: 'SUM(revenue)', over: 'ORDER BY day ROWS BETWEEN 6 PRECEDING AND CURRENT ROW', label: 'ROWS 6 (wrong)' }] },
  wrong: [{ sql: `WITH daily AS (SELECT o.ordered_at::date AS day, SUM(oi.qty * oi.unit_price) AS revenue FROM orders o JOIN order_items oi ON oi.order_id = o.order_id GROUP BY 1)\nSELECT day, revenue, SUM(revenue) OVER (ORDER BY day ROWS BETWEEN 6 PRECEDING AND CURRENT ROW) AS last_7_days FROM daily ORDER BY day;`, why: 'ROWS counts the 7 most recent <i>rows</i>. Days without orders have no row, so the "last 7 days" of 10 March reach back to 15 February.', expected: `day | revenue | last_7_days\n2024-01-05 | 1150.00 | 1150.00\n2024-01-16 | 90.00 | 1240.00\n2024-01-28 | 300.00 | 1540.00\n2024-02-03 | 600.00 | 2140.00\n2024-02-10 | 1200.00 | 3340.00\n2024-02-15 | 600.00 | 3940.00\n2024-02-20 | 25.00 | 3965.00\n2024-03-01 | 1525.00 | 4340.00\n2024-03-02 | 25.00 | 4275.00\n2024-03-03 | 20.00 | 3995.00\n2024-03-04 | 150.00 | 3545.00\n2024-03-10 | 610.00 | 2955.00\n2024-03-22 | 300.00 | 2655.00\n2024-04-02 | 50.00 | 2680.00\n2024-04-11 | 1200.00 | 2355.00\n2024-04-15 | 25.00 | 2355.00\n2024-06-02 | 320.00 | 2655.00\n2024-06-05 | 150.00 | 2655.00\n2024-06-07 | 25.00 | 2070.00` }],
  mistakes: [`LeetCode 1321 also wants the first 6 days left out (no full week yet). Filter one level up: <code>WHERE day &gt;= (SELECT MIN(day) FROM daily) + 6</code>.`,
    `With a dense calendar (a row for every day, zeros included, Tier 3's spine) ROWS 6 PRECEDING and RANGE 6 days give the same answer; on sparse data only RANGE is right.`],
  dialects: [`RANGE with an interval offset: PostgreSQL 11+, Oracle, MySQL 8, Snowflake and BigQuery (numeric only: use <code>UNIX_DATE(day)</code>). <b>SQL Server does not support RANGE offsets</b>: densify with a calendar and use ROWS.`],
  tryit: [{ q: 'A 7-day moving <b>average per calendar day</b>: divide the RANGE sum by 7 (days without orders count as 0).', sql: `WITH daily AS (SELECT o.ordered_at::date AS day, SUM(oi.qty * oi.unit_price) AS revenue FROM orders o JOIN order_items oi ON oi.order_id = o.order_id GROUP BY 1)\nSELECT day, ROUND(SUM(revenue) OVER (ORDER BY day RANGE BETWEEN INTERVAL '6 days' PRECEDING AND CURRENT ROW) / 7, 2) AS avg_per_day FROM daily ORDER BY day;`, expected: `day | avg_per_day\n2024-01-05 | 164.29\n2024-01-16 | 12.86\n2024-01-28 | 42.86\n2024-02-03 | 128.57\n2024-02-10 | 171.43\n2024-02-15 | 257.14\n2024-02-20 | 89.29\n2024-03-01 | 217.86\n2024-03-02 | 221.43\n2024-03-03 | 224.29\n2024-03-04 | 245.71\n2024-03-10 | 108.57\n2024-03-22 | 42.86\n2024-04-02 | 7.14\n2024-04-11 | 171.43\n2024-04-15 | 175.00\n2024-06-02 | 45.71\n2024-06-05 | 67.14\n2024-06-07 | 70.71`, hint: 'AVG() over the frame would divide by the number of rows (order days), not by 7 calendar days.' }],
});

// ===================================================================== frames
SQ.add({
  id: 't4-frames', group: 't4:frames', title: 'ROWS vs RANGE vs GROUPS on tied days', level: 'medium',
  prompt: `<p>For every March order, count the orders in three frames that all mean "the previous one and this one": by <b>rows</b>, by a <b>range</b> of 1 day, and by <b>groups</b> of tied days. Return <code>order_id, day, rows_n, range_n, groups_n</code>.</p>`,
  idea: `<ul><li><b>ROWS</b> counts physical rows: 1 PRECEDING is the row just before, whatever its day.</li>
    <li><b>RANGE</b> works on the ORDER BY <b>value</b>: <code>INTERVAL '1 day' PRECEDING</code> means "days from yesterday to today", including every row that ties with today.</li>
    <li><b>GROUPS</b> counts <b>peer groups</b> (sets of tied rows): 1 PRECEDING is the previous distinct day, with all its rows.</li></ul>
    <p>The orders on 1–4 March are on consecutive days, then two orders share 10 March and the next is on 22 March. Pick each call in the Window tab to see the three frames for the same row.</p>`,
  sql: String.raw`
WITH march AS (                                                  --> Step 1: March orders and their day.
  SELECT order_id, ordered_at::date AS day                       --> One row per order …
  FROM orders                                                    --> … from orders …
  WHERE ordered_at >= DATE '2024-03-01' AND ordered_at < DATE '2024-04-01'  --> … placed in March.
)
SELECT order_id, day,                                            --> Every order stays a row.
       COUNT(*) OVER (ORDER BY day ROWS BETWEEN 1 PRECEDING AND CURRENT ROW) AS rows_n,  --> This row and the row before.
       COUNT(*) OVER (ORDER BY day RANGE BETWEEN INTERVAL '1 day' PRECEDING AND CURRENT ROW) AS range_n,  --> Rows dated yesterday or today.
       COUNT(*) OVER (ORDER BY day GROUPS BETWEEN 1 PRECEDING AND CURRENT ROW) AS groups_n  --> Today's tied rows and the previous day's.
FROM march                                                       --> Read the CTE.
ORDER BY day, order_id;                                          --> Chronological.
`,
  expected: `order_id | day | rows_n | range_n | groups_n
108 | 2024-03-01 | 1 | 1 | 1
110 | 2024-03-02 | 2 | 2 | 2
111 | 2024-03-03 | 2 | 2 | 2
112 | 2024-03-04 | 2 | 2 | 2
113 | 2024-03-10 | 2 | 2 | 3
114 | 2024-03-10 | 2 | 2 | 3
116 | 2024-03-22 | 2 | 1 | 3`,
  window: { from: `SELECT order_id, ordered_at::date AS day FROM orders WHERE ordered_at >= DATE '2024-03-01' AND ordered_at < DATE '2024-04-01'`, calls: [
    { fn: 'COUNT(*)', over: 'ORDER BY day ROWS BETWEEN 1 PRECEDING AND CURRENT ROW', label: 'ROWS' },
    { fn: 'COUNT(*)', over: `ORDER BY day RANGE BETWEEN INTERVAL '1 day' PRECEDING AND CURRENT ROW`, label: 'RANGE 1 day' },
    { fn: 'COUNT(*)', over: 'ORDER BY day GROUPS BETWEEN 1 PRECEDING AND CURRENT ROW', label: 'GROUPS' }] },
  mistakes: [`With ROWS and tied ORDER BY values, which tied row comes "before" the other is undefined. The counts here happen not to depend on it, but sums or LAST_VALUE would.`,
    `RANGE with an offset needs exactly one ORDER BY column of a type you can add the offset to (numbers, dates, timestamps).`],
  dialects: [`GROUPS frames and the EXCLUDE clause exist in PostgreSQL 11+, SQLite and DuckDB. Not in MySQL, SQL Server, Snowflake or BigQuery.`],
  tryit: [{ q: '<code>EXCLUDE CURRENT ROW</code>: how many <b>other</b> orders were placed within a day before each order?', sql: `SELECT order_id, ordered_at::date AS day, COUNT(*) OVER (ORDER BY ordered_at::date RANGE BETWEEN INTERVAL '1 day' PRECEDING AND CURRENT ROW EXCLUDE CURRENT ROW) AS others FROM orders WHERE ordered_at >= DATE '2024-03-01' AND ordered_at < DATE '2024-04-01' ORDER BY day, order_id;`, expected: `order_id | day | others\n108 | 2024-03-01 | 0\n110 | 2024-03-02 | 1\n111 | 2024-03-03 | 1\n112 | 2024-03-04 | 1\n113 | 2024-03-10 | 1\n114 | 2024-03-10 | 1\n116 | 2024-03-22 | 0` }],
});

// ===================================================================== FIRST_VALUE / LAST_VALUE
SQ.add({
  id: 't4-first-last', group: 't4:value', title: 'Highest- and lowest-paid colleague (FIRST_VALUE, and the LAST_VALUE trap)', level: 'medium',
  prompt: `<p>For every employee in Eng and Sales, return <code>name, dept, salary</code>, the name of the <b>highest</b>-paid person in their department (<code>top_paid</code>) and of the <b>lowest</b>-paid (<code>lowest_paid</code>). Order by department, salary descending, name.</p>`,
  idea: `<p><code>FIRST_VALUE(name)</code> over the department in descending salary order is the top earner: the first row of the frame is always the partition's first row. <code>LAST_VALUE</code> is the trap: with ORDER BY, the default frame <b>ends at the current row</b>, so LAST_VALUE returns the current row (or its last tie). Extend the frame to the whole partition: <code>ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING</code>.</p>`,
  sql: String.raw`
SELECT name, dept, salary,                                   --> Every employee stays a row.
       FIRST_VALUE(name) OVER (PARTITION BY dept ORDER BY salary DESC, name) AS top_paid,  --> First row of the department = highest salary.
       LAST_VALUE(name) OVER (PARTITION BY dept ORDER BY salary DESC, name  --> Last row of the frame …
         ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING) AS lowest_paid  --> … and the frame is the whole department.
FROM employees                                               --> All employees …
WHERE dept IN ('Eng', 'Sales')                               --> … of the two big departments.
ORDER BY dept, salary DESC, name;                            --> Output order.
`,
  expected: `name | dept | salary | top_paid | lowest_paid
Ben | Eng | 180000 | Ben | Fay
Gus | Eng | 130000 | Ben | Fay
Dev | Eng | 120000 | Ben | Fay
Eli | Eng | 120000 | Ben | Fay
Fay | Eng | 95000 | Ben | Fay
Cara | Sales | 150000 | Cara | Jo
Hana | Sales | 90000 | Cara | Jo
Ivan | Sales | 90000 | Cara | Jo
Jo | Sales | 70000 | Cara | Jo`,
  window: { from: `SELECT name, dept, salary FROM employees WHERE dept IN ('Eng', 'Sales')`, calls: [
    { fn: 'FIRST_VALUE(name)', over: 'PARTITION BY dept ORDER BY salary DESC, name', label: 'FIRST_VALUE' },
    { fn: 'LAST_VALUE(name)', over: 'PARTITION BY dept ORDER BY salary DESC, name ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING', label: 'LAST_VALUE, full frame' },
    { fn: 'LAST_VALUE(name)', over: 'PARTITION BY dept ORDER BY salary DESC, name', label: 'LAST_VALUE, default frame (wrong)' }] },
  wrong: [{ sql: `SELECT name, dept, salary, LAST_VALUE(name) OVER (PARTITION BY dept ORDER BY salary DESC, name) AS lowest_paid FROM employees WHERE dept IN ('Eng', 'Sales') ORDER BY dept, salary DESC, name;`, why: 'The default frame ends at the current row, so the "last value" is each employee\'s own name.', expected: `name | dept | salary | lowest_paid\nBen | Eng | 180000 | Ben\nGus | Eng | 130000 | Gus\nDev | Eng | 120000 | Dev\nEli | Eng | 120000 | Eli\nFay | Eng | 95000 | Fay\nCara | Sales | 150000 | Cara\nHana | Sales | 90000 | Hana\nIvan | Sales | 90000 | Ivan\nJo | Sales | 70000 | Jo` }],
  mistakes: [`Easier than fixing LAST_VALUE: flip the order and use FIRST_VALUE (<code>ORDER BY salary ASC</code>), or <code>MIN</code>/<code>MAX</code> over the partition if you need the value rather than the name.`],
  tryit: [{ q: 'The <b>second</b>-highest-paid name per department with <code>NTH_VALUE</code> (full frame).', sql: `SELECT DISTINCT dept, NTH_VALUE(name, 2) OVER (PARTITION BY dept ORDER BY salary DESC, name ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING) AS second_paid FROM employees WHERE dept IN ('Eng', 'Sales') ORDER BY dept;`, expected: `dept | second_paid\nEng | Gus\nSales | Hana` }],
});

// ===================================================================== filtering on window results
SQ.add({
  id: 't4-second-order', group: 't4:filter', title: 'Each customer\'s second order (filter a window result one level up)', level: 'easy',
  prompt: `<p>Return the <b>second</b> order of every customer who has at least two: <code>customer_id, order_id, ordered_at</code>, ordered by customer_id.</p>`,
  idea: `<p>Number each customer's orders in time order with ROW_NUMBER, then keep number 2. The window function is computed in the SELECT stage, so the filter has to be in an <b>outer</b> query (subquery or CTE). Customers with a single order have no row 2 and simply drop out.</p>`,
  sql: String.raw`
SELECT customer_id, order_id, ordered_at              --> Final columns.
FROM (                                                --> Inner query: number every order.
  SELECT customer_id, order_id, ordered_at,           --> The order …
         ROW_NUMBER() OVER (PARTITION BY customer_id  --> … numbered within its customer …
                            ORDER BY ordered_at) AS rn  --> … oldest = 1.
  FROM orders                                         --> All orders …
  WHERE customer_id IS NOT NULL                       --> … except the guest order.
) numbered                                            --> rn is now a plain column.
WHERE rn = 2                                          --> Keep each customer's second order.
ORDER BY customer_id;                                 --> Required order.
`,
  expected: `customer_id | order_id | ordered_at
1 | 103 | 2024-01-28 18:40:00
2 | 107 | 2024-02-20 14:10:00
3 | 110 | 2024-03-02 16:45:00
5 | 118 | 2024-04-11 17:25:00
7 | 121 | 2024-06-05 21:10:00`,
  window: { from: `SELECT customer_id, order_id, ordered_at FROM orders WHERE customer_id IS NOT NULL`, calls: [{ fn: 'ROW_NUMBER()', over: 'PARTITION BY customer_id ORDER BY ordered_at' }] },
  wrong: [{ sql: `SELECT customer_id, order_id, ordered_at FROM orders WHERE ROW_NUMBER() OVER (PARTITION BY customer_id ORDER BY ordered_at) = 2;`, why: 'Window functions do not exist yet when WHERE runs.', error: 'window functions are not allowed in WHERE' }],
  dialects: [`With <code>QUALIFY</code> (Snowflake, BigQuery, DuckDB, Databricks): <code>SELECT … FROM orders QUALIFY ROW_NUMBER() OVER (PARTITION BY customer_id ORDER BY ordered_at) = 2</code>. MySQL, SQL Server and PostgreSQL need the subquery.`],
  tryit: [{ q: 'Without a window function: orders that have exactly one earlier order of the same customer (correlated subquery).', sql: `SELECT o.customer_id, o.order_id, o.ordered_at FROM orders o WHERE o.customer_id IS NOT NULL AND (SELECT COUNT(*) FROM orders p WHERE p.customer_id = o.customer_id AND p.ordered_at < o.ordered_at) = 1 ORDER BY o.customer_id;`, expected: `customer_id | order_id | ordered_at\n1 | 103 | 2024-01-28 18:40:00\n2 | 107 | 2024-02-20 14:10:00\n3 | 110 | 2024-03-02 16:45:00\n5 | 118 | 2024-04-11 17:25:00\n7 | 121 | 2024-06-05 21:10:00`, hint: 'Same result here; with two orders at the same timestamp the two methods would disagree.' }],
});
