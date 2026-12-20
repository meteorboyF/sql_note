// Tier 0 — Foundations. Every problem runs on the shared dataset (assets/data/shared.js).
// Every solution line ends with "--> explanation". Problems linked to LeetCode are the same
// pattern rewritten for our tables; the link points to the original for extra practice.

// ===================================================================== SELECT / WHERE / ORDER BY
SQ.add({
  id: 't0-and-filter', group: 't0:ex', example: true, title: 'Cheap electronics (WHERE with AND)', level: 'easy',
  links: { lc: { n: 1757, slug: 'recyclable-and-low-fat-products', label: 'same pattern' } },
  prompt: `<p>Return the <code>product_id</code> and <code>name</code> of products that are in the <code>'Electronics'</code> category <b>and</b> cost less than 500.</p>`,
  idea: `<p>The simplest query shape there is: <b>FROM</b> picks the table, <b>WHERE</b> keeps the rows you want, <b>SELECT</b> picks the columns. When two conditions must both hold, join them with <code>AND</code>.</p>
    <p>Read it in execution order, not writing order: <code>FROM products</code> → <code>WHERE …</code> → <code>SELECT product_id, name</code>. Watch the Pipeline tab strike out the rows that fail the test.</p>`,
  sql: String.raw`
SELECT product_id, name             --> Runs third: from the surviving rows keep only these two columns.
FROM products                       --> Runs first: start with every row of products.
WHERE category = 'Electronics'      --> Runs second: a row survives only if it is electronics …
  AND price < 500;                  --> … AND cheaper than 500. AND needs both sides TRUE.
`,
  expected: `product_id | name
2 | Mouse
7 | Monitor`,
  mistakes: [`Writing <code>"Electronics"</code> with double quotes. In standard SQL (and PostgreSQL) double quotes mean an <b>identifier</b> (a column name), so <code>category = "Electronics"</code> looks for a column called Electronics. String literals use single quotes.`,
    `Mixing AND and OR without brackets. <code>a OR b AND c</code> means <code>a OR (b AND c)</code>, because AND binds tighter. Add brackets whenever you mix them.`,
    `String comparison is case-sensitive: <code>'electronics'</code> matches nothing.`],
  wrong: [{ sql: `SELECT product_id, name FROM products WHERE category = "Electronics" AND price < 500;`, why: 'Double quotes are identifiers in PostgreSQL, so this asks for a column named <code>Electronics</code>.', error: 'column "Electronics" does not exist' }],
  dialects: [`MySQL accepts <code>"Electronics"</code> as a string by default (unless <code>ANSI_QUOTES</code> mode is on), a habit that breaks everywhere else.`],
  tryit: [{ q: 'Products that are electronics <b>or</b> cost under 100, but not both. Why is the Lamp missing?', sql: `SELECT product_id FROM products WHERE (category = 'Electronics') <> (price < 100);`, expected: `product_id\n1\n5\n6\n7`, hint: 'Comparing two booleans with <code>&lt;&gt;</code> is XOR. The Lamp has no price, so <code>price &lt; 100</code> is NULL, the XOR is NULL, and WHERE drops the row.' }],
});

SQ.add({
  id: 't0-not-managed', group: 't0:select', title: 'Employees not managed by Ben (the NULL trap)', level: 'easy',
  links: { lc: { n: 584, slug: 'find-customer-referee', label: 'same pattern' } },
  prompt: `<p>Ben's <code>emp_id</code> is 2. Return the names of employees who are <b>not</b> managed by Ben, including employees who have no manager at all.</p>`,
  idea: `<p>This is the most famous NULL trap. <code>manager_id &lt;&gt; 2</code> is <b>NULL</b> (unknown) when <code>manager_id</code> is NULL, and WHERE keeps only TRUE rows. Ada, who has no manager, silently disappears.</p>
    <p>Fix it by asking for NULL explicitly, <code>manager_id &lt;&gt; 2 OR manager_id IS NULL</code>, or use the NULL-safe comparison <code>manager_id IS DISTINCT FROM 2</code>. Open the <b>NULLs</b> tab to see all three conditions evaluated row by row.</p>`,
  sql: String.raw`
SELECT name                          --> Output just the name.
FROM employees                       --> Look at every employee.
WHERE manager_id <> 2                --> Managed by someone other than Ben …
   OR manager_id IS NULL;            --> … or by nobody. Without this line Ada vanishes.
`,
  expected: `name
Ada
Ben
Cara
Fay
Gus
Hana
Ivan
Jo
Lou`,
  nulls: { from: 'employees', show: 'emp_id, name, manager_id', exprs: ['manager_id <> 2', 'manager_id <> 2 OR manager_id IS NULL', 'manager_id IS DISTINCT FROM 2'],
    note: 'For Ada (manager_id NULL) the first condition is NULL, not TRUE, so WHERE drops her. The other two are TRUE for her.' },
  wrong: [{ sql: `SELECT name FROM employees WHERE manager_id <> 2;`, why: 'Looks right, but Ada fails: <code>NULL &lt;&gt; 2</code> is NULL, not TRUE.', expected: `name\nBen\nCara\nFay\nGus\nHana\nIvan\nJo\nLou` },
    { sql: `SELECT name FROM employees WHERE manager_id != 2 OR manager_id = NULL;`, why: '<code>= NULL</code> is never TRUE, not even when the value is NULL. Use <code>IS NULL</code>.', expected: `name\nBen\nCara\nFay\nGus\nHana\nIvan\nJo\nLou` }],
  mistakes: [`Using <code>= NULL</code> instead of <code>IS NULL</code>. Any comparison with NULL using <code>=</code>, <code>&lt;&gt;</code>, <code>&lt;</code>, … gives NULL.`],
  dialects: [`<code>IS DISTINCT FROM</code> works in PostgreSQL, SQL Server 2022+, BigQuery, Snowflake, DuckDB and SQLite (as <code>IS NOT</code>). MySQL has the NULL-safe equals <code>&lt;=&gt;</code>: write <code>NOT (manager_id &lt;=&gt; 2)</code>.`],
  tryit: [{ q: 'Rewrite the solution with <code>COALESCE</code> instead of <code>OR … IS NULL</code>.', sql: `SELECT name FROM employees WHERE COALESCE(manager_id, 0) <> 2;`, expected: `name\nAda\nBen\nCara\nFay\nGus\nHana\nIvan\nJo\nLou`, hint: 'Replace NULL with a value that can never be a real id, such as 0 or -1.' }],
  perf: `<code>COALESCE(manager_id, 0) &lt;&gt; 2</code> wraps the column in a function, so a plain index on <code>manager_id</code> cannot be used for it (it is not SARGable). An index rarely helps a "≠" filter anyway, but remember the rule for equality and range filters (Tier 6).`,
});

SQ.add({
  id: 't0-or-filter', group: 't0:select', title: 'Lisbon or early customers (OR across two columns)', level: 'easy',
  links: { lc: { n: 595, slug: 'big-countries', label: 'same pattern' } },
  prompt: `<p>Marketing wants every customer who lives in <code>'Lisbon'</code> <b>or</b> signed up before 1 February 2024. Return <code>customer_id, name, city, signup_date</code>.</p>`,
  idea: `<p>A plain <code>OR</code> filter: one TRUE side is enough. Ana is in Lisbon <i>and</i> signed up early, and she still appears once, because WHERE tests each row once.</p>
    <p>"Before 1 February" is <code>signup_date &lt; DATE '2024-02-01'</code>. Write date literals in ISO form (<code>YYYY-MM-DD</code>), which every database reads the same way.</p>`,
  sql: String.raw`
SELECT customer_id, name, city, signup_date   --> The columns the question asks for.
FROM customers                                --> Every customer.
WHERE city = 'Lisbon'                         --> Lives in Lisbon …
   OR signup_date < DATE '2024-02-01';        --> … or joined in January. Either is enough for OR.
`,
  expected: `customer_id | name | city | signup_date
1 | Ana Silva | Lisbon | 2024-01-03
2 | Ben Okafor | Lagos | 2024-01-15
3 | Chen Wei | Shanghai | 2024-01-20
4 | Dana Cruz | Lisbon | 2024-02-02
8 | Hugo Lima | Lisbon | 2024-03-18`,
  mistakes: [`Using <code>&lt;=</code> where the question says "before". Interviewers test exactly the boundary row, so read boundaries carefully.`,
    `Finn's city is NULL: <code>city = 'Lisbon'</code> is NULL for him, but the second test decides (he joined in February, so he is out either way).`],
  perf: `With separate indexes on <code>city</code> and <code>signup_date</code>, PostgreSQL can combine them for an OR with a <b>BitmapOr</b>. Some engines (older MySQL) handle OR across columns badly; the classic workaround is two queries glued with <code>UNION</code>, so each half uses its own index.`,
  tryit: [{ q: 'Write the UNION version. Why must it be <code>UNION</code>, not <code>UNION ALL</code>?', sql: `SELECT customer_id, name, city, signup_date FROM customers WHERE city = 'Lisbon'\nUNION\nSELECT customer_id, name, city, signup_date FROM customers WHERE signup_date < DATE '2024-02-01';`, expected: `customer_id | name | city | signup_date\n1 | Ana Silva | Lisbon | 2024-01-03\n2 | Ben Okafor | Lagos | 2024-01-15\n3 | Chen Wei | Shanghai | 2024-01-20\n4 | Dana Cruz | Lisbon | 2024-02-02\n8 | Hugo Lima | Lisbon | 2024-03-18`, hint: 'Ana passes both tests; UNION ALL would list her twice.' }],
});

SQ.add({
  id: 't0-distinct', group: 't0:select', title: 'Customers who used the cart (DISTINCT)', level: 'easy',
  links: { lc: { n: 1148, slug: 'article-views-i', label: 'same pattern' } },
  prompt: `<p>Return the ids of customers who added something to their cart at least once (an <code>events</code> row with <code>event_type = 'cart'</code>), as a column named <code>id</code>, sorted ascending.</p>`,
  idea: `<p>Customer 1 used the cart twice, so filtering alone returns their id twice. <code>DISTINCT</code> removes repeated output rows. The Pipeline shows the order: WHERE → SELECT → DISTINCT → ORDER BY, which is why <code>ORDER BY id</code> can use the alias.</p>`,
  sql: String.raw`
SELECT DISTINCT customer_id AS id   --> Rename to id; DISTINCT then removes repeated ids.
FROM events                         --> Every website event.
WHERE event_type = 'cart'           --> Keep the add-to-cart events.
ORDER BY id;                        --> ORDER BY runs after SELECT, so the alias id works here.
`,
  expected: `id
1
2
4`,
  mistakes: [`Forgetting DISTINCT: customer 1 appears twice.`,
    `<code>GROUP BY customer_id</code> also works. DISTINCT is the same as grouping by every selected column with no aggregates.`,
    `<code>SELECT DISTINCT a, b</code> removes rows where the <b>pair</b> repeats, not rows where <code>a</code> alone repeats.`],
  tryit: [{ q: 'How many different customers made at least one purchase event?', sql: `SELECT COUNT(DISTINCT customer_id) AS buyers FROM events WHERE event_type = 'purchase';`, expected: `buyers\n7` }],
});

// ===================================================================== CASE
SQ.add({
  id: 't0-bonus', group: 't0:case', title: 'Bonus rules (CASE + LIKE + %)', level: 'easy',
  links: { lc: { n: 1873, slug: 'calculate-special-bonus', label: 'same pattern' } },
  prompt: `<p>An employee gets a bonus of 10% of their salary if their <code>emp_id</code> is <b>odd</b> and their name does <b>not</b> start with <code>'E'</code>; otherwise the bonus is 0. Return <code>emp_id, bonus</code> ordered by <code>emp_id</code>.</p>`,
  idea: `<p>A <b>searched CASE</b> picks a value per row: the first <code>WHEN</code> that is TRUE wins, and if none is, you get the <code>ELSE</code> (or NULL if you left ELSE out). Odd means <code>emp_id % 2 = 1</code>; "starts with E" is <code>name LIKE 'E%'</code>.</p>`,
  sql: String.raw`
SELECT emp_id,                                       --> Keep the id.
       CASE                                          --> A searched CASE: the tests are checked top to bottom.
         WHEN emp_id % 2 = 1 AND name NOT LIKE 'E%'  --> Odd id and name not starting with E …
           THEN salary / 10                          --> … then 10% (int / int: exact here, every salary ends in 0).
         ELSE 0                                      --> Everyone else gets 0 (without ELSE they would get NULL).
       END AS bonus                                  --> END closes the CASE; AS bonus names the new column.
FROM employees                                       --> Every employee.
ORDER BY emp_id;                                     --> The question asks for this order.
`,
  expected: `emp_id | bonus
1 | 25000
2 | 0
3 | 15000
4 | 0
5 | 0
6 | 0
7 | 13000
8 | 0
9 | 9000
10 | 0
11 | 6500
12 | 0`,
  mistakes: [`Leaving out ELSE: rows that match no WHEN get <b>NULL</b>, not 0.`, `<code>LIKE 'E%'</code> is case-sensitive in PostgreSQL; use <code>ILIKE</code> if "e" should count too.`,
    `Giving the branches different types (e.g. <code>THEN salary ELSE 'none'</code>): all branches must share one type.`],
  wrong: [{ sql: `SELECT emp_id, CASE WHEN emp_id % 2 = 1 AND name NOT LIKE 'E%' THEN salary / 10 ELSE 'none' END AS bonus FROM employees;`, why: 'CASE branches must have one common type; <code>int</code> and the text <code>\'none\'</code> do not mix.', error: 'invalid input syntax for type integer' }],
  dialects: [`SQL Server and MySQL also accept <code>IIF(cond, a, b)</code> / <code>IF(cond, a, b)</code>. <code>%</code> is <code>MOD(a, b)</code> in Oracle. MySQL's <code>LIKE</code> is case-insensitive with the default collations.`],
  tryit: [{ q: 'Same rules, but employees whose name starts with E get 5% instead of 0.', sql: `SELECT emp_id, CASE WHEN emp_id % 2 = 1 AND name NOT LIKE 'E%' THEN salary / 10 WHEN name LIKE 'E%' THEN salary / 20 ELSE 0 END AS bonus FROM employees ORDER BY emp_id;`, expected: `emp_id | bonus\n1 | 25000\n2 | 0\n3 | 15000\n4 | 0\n5 | 6000\n6 | 0\n7 | 13000\n8 | 0\n9 | 9000\n10 | 0\n11 | 6500\n12 | 0` }],
});

SQ.add({
  id: 't0-price-band', group: 't0:case', title: 'Price bands (CASE order and the NULL that falls into ELSE)', level: 'easy',
  links: { lc: { n: 610, slug: 'triangle-judgement', label: 'similar' } },
  prompt: `<p>Label every product by price: <code>'budget'</code> under 10, <code>'standard'</code> under 500, <code>'premium'</code> from 500 up, and <code>'unpriced'</code> when there is no price. Return <code>name, price, band</code> ordered by <code>product_id</code>.</p>`,
  idea: `<p>Two rules make CASE work for bands:</p>
    <ul><li><b>Order matters.</b> The first TRUE branch wins, so go from the narrowest test upwards: <code>&lt; 10</code> before <code>&lt; 500</code>. Then each WHEN only needs an upper bound.</li>
    <li><b>NULL fails every comparison.</b> The Lamp's NULL price is not <code>&lt; 10</code> and not <code>&lt; 500</code>, so without a branch of its own it lands in <code>ELSE 'premium'</code>. Test <code>IS NULL</code> first.</li></ul>`,
  sql: String.raw`
SELECT name, price,                         --> Product and its price.
       CASE WHEN price IS NULL THEN 'unpriced'  --> Handle NULL first: it would fail every test below.
            WHEN price < 10    THEN 'budget'    --> Narrowest band first …
            WHEN price < 500   THEN 'standard'  --> … only reached if price >= 10 …
            ELSE 'premium'                      --> … everything left is 500 or more.
       END AS band                          --> The new column.
FROM products                               --> All eight products.
ORDER BY product_id;                        --> Stable order.
`,
  expected: `name | price | band
Laptop | 1200.00 | premium
Mouse | 25.00 | standard
Desk | 300.00 | standard
Chair | 150.00 | standard
Notebook | 5.00 | budget
Pen | 2.00 | budget
Monitor | 300.00 | standard
Lamp | NULL | unpriced`,
  wrong: [
    { sql: `SELECT name, CASE WHEN price < 10 THEN 'budget' WHEN price < 500 THEN 'standard' ELSE 'premium' END AS band FROM products ORDER BY product_id;`, why: 'No NULL branch: the Lamp\'s price fails both tests and falls into ELSE, so an unpriced lamp is called premium.', expected: `name | band\nLaptop | premium\nMouse | standard\nDesk | standard\nChair | standard\nNotebook | budget\nPen | budget\nMonitor | standard\nLamp | premium` },
    { sql: `SELECT name, CASE WHEN price IS NULL THEN 'unpriced' WHEN price < 500 THEN 'standard' WHEN price < 10 THEN 'budget' ELSE 'premium' END AS band FROM products ORDER BY product_id;`, why: 'Wider test first: 5.00 and 2.00 are already &lt; 500, so the budget branch can never be reached.', expected: `name | band\nLaptop | premium\nMouse | standard\nDesk | standard\nChair | standard\nNotebook | standard\nPen | standard\nMonitor | standard\nLamp | unpriced` },
  ],
  tryit: [{ q: 'Show each product\'s price including 20% VAT, rounded to cents, with 0 for unpriced products.', sql: `SELECT name, COALESCE(ROUND(price * 1.2, 2), 0) AS gross FROM products ORDER BY product_id;`, expected: `name | gross\nLaptop | 1440.00\nMouse | 30.00\nDesk | 360.00\nChair | 180.00\nNotebook | 6.00\nPen | 2.40\nMonitor | 360.00\nLamp | 0`, hint: 'Any arithmetic with NULL is NULL; <code>COALESCE(x, 0)</code> replaces it.' }],
});

SQ.add({
  id: 't0-swap-status', group: 't0:case', title: 'Swap two values with one UPDATE', level: 'easy',
  links: { lc: { n: 627, slug: 'swap-sex-of-employees', label: 'same pattern' } },
  prompt: `<p>The warehouse mixed up two labels: every order marked <code>'shipped'</code> was really <code>'delivered'</code> and vice versa. Swap them with a <b>single UPDATE</b>, leaving other statuses alone. Then show orders 110–116.</p>`,
  idea: `<p>A CASE can be the new value in <code>SET</code>. All the right-hand sides of an UPDATE are computed from the row <b>as it was before</b> the statement, so there is no "first change shipped→delivered, then change them all back" problem.</p>
    <p><code>ELSE status</code> keeps cancelled and returned orders as they are. Without it they would get NULL (and the NOT NULL constraint refuses that: run the first wrong query).</p>`,
  sql: String.raw`
UPDATE orders                                   --> Change rows of orders in place.
SET status = CASE status                        --> A simple CASE: compare status with each WHEN value.
               WHEN 'shipped'   THEN 'delivered'  --> shipped becomes delivered …
               WHEN 'delivered' THEN 'shipped'    --> … delivered becomes shipped …
               ELSE status                      --> … anything else keeps its old value.
             END;                               --> No WHERE: every row is visited.
SELECT order_id, status FROM orders             --> Show part of the result …
WHERE order_id BETWEEN 110 AND 116              --> … orders 110 to 116 …
ORDER BY order_id;                              --> … in id order.
`,
  expected: `order_id | status
110 | shipped
111 | shipped
112 | delivered
113 | shipped
114 | shipped
116 | cancelled`,
  stages: [
    { name: 'Before', sql: `SELECT order_id, status FROM orders WHERE order_id BETWEEN 110 AND 116 ORDER BY order_id`, note: 'The rows before the UPDATE runs.', lines: [1, 1] },
    { name: 'SET computes', sql: `SELECT order_id, status, CASE status WHEN 'shipped' THEN 'delivered' WHEN 'delivered' THEN 'shipped' ELSE status END AS new_status FROM orders WHERE order_id BETWEEN 110 AND 116 ORDER BY order_id`, note: 'For every row the CASE is evaluated against the <b>old</b> status. The UPDATE then writes new_status into status for all rows at once.', lines: [2, 6] },
    { name: 'After', after: true, sql: `SELECT order_id, status FROM orders WHERE order_id BETWEEN 110 AND 116 ORDER BY order_id`, note: 'shipped and delivered have traded places; order 116 stayed cancelled. One statement, no temporary value.', lines: [7, 9], hl: ['status'] },
  ],
  wrong: [
    { sql: `UPDATE orders SET status = CASE status WHEN 'shipped' THEN 'delivered' WHEN 'delivered' THEN 'shipped' END;`, why: 'No ELSE: cancelled and returned orders would get NULL, which the NOT NULL constraint refuses, so the whole statement fails.', error: 'null value in column "status"' },
    { sql: `UPDATE orders SET status = 'delivered' WHERE status = 'shipped';\nUPDATE orders SET status = 'shipped' WHERE status = 'delivered';\nSELECT order_id, status FROM orders WHERE order_id BETWEEN 110 AND 116 ORDER BY order_id;`, why: 'Two UPDATEs: the second one also flips the rows the first one just changed, so every shipped and delivered order ends up shipped.', expected: `order_id | status\n110 | shipped\n111 | shipped\n112 | shipped\n113 | shipped\n114 | shipped\n116 | cancelled` },
  ],
  mistakes: [`An UPDATE without WHERE touches every row. In real work, run the same condition as a SELECT first.`],
  dialects: [`MySQL evaluates <code>SET a = b, b = a</code> left to right using the <b>new</b> value of <code>a</code>, so swapping two columns that way fails in MySQL but works in PostgreSQL and SQL Server.`],
  tryit: [{ q: 'Swap the labels only for orders placed in March 2024, then show orders 106, 112 and 113.', sql: `UPDATE orders SET status = CASE status WHEN 'shipped' THEN 'delivered' WHEN 'delivered' THEN 'shipped' ELSE status END WHERE ordered_at >= DATE '2024-03-01' AND ordered_at < DATE '2024-04-01';\nSELECT order_id, status FROM orders WHERE order_id IN (106, 112, 113) ORDER BY order_id;`, expected: `order_id | status\n106 | delivered\n112 | delivered\n113 | shipped`, hint: 'Order 106 is from February, so the WHERE leaves it alone.' }],
});

// ===================================================================== CAST / division / ROUND
SQ.add({
  id: 't0-int-division', group: 't0:ex', example: true, title: 'Monthly salary: the integer-division trap', level: 'easy',
  prompt: `<p><code>employees.salary</code> is a yearly integer. Return each employee's <b>monthly</b> salary rounded to 2 decimal places, as <code>monthly</code>, with <code>emp_id, name, salary</code>, ordered by <code>emp_id</code>.</p>`,
  idea: `<p>In PostgreSQL (and SQL Server, SQLite) <b>integer ÷ integer is an integer</b>: <code>5 / 2 = 2</code>, and <code>95000 / 12 = 7916</code>, truncated rather than rounded. Make at least one side a decimal <b>before</b> dividing: <code>salary::numeric / 12</code>. Casting after the division is too late, because the fraction is already gone.</p>
    <p><code>ROUND(x, 2)</code> needs a <code>numeric</code> in PostgreSQL; there is no <code>round(double precision, int)</code>. That is another reason to cast to <code>numeric</code>, not <code>float</code>.</p>`,
  sql: String.raw`
SELECT emp_id, name, salary,                  --> Who, and the yearly figure.
       ROUND(salary::numeric / 12, 2)         --> Cast first, then divide: 95000/12 = 7916.666… → 7916.67.
         AS monthly                           --> Name the computed column.
FROM employees                                --> One row per employee.
ORDER BY emp_id;                              --> The order the question asks for.
`,
  expected: `emp_id | name | salary | monthly
1 | Ada | 250000 | 20833.33
2 | Ben | 180000 | 15000.00
3 | Cara | 150000 | 12500.00
4 | Dev | 120000 | 10000.00
5 | Eli | 120000 | 10000.00
6 | Fay | 95000 | 7916.67
7 | Gus | 130000 | 10833.33
8 | Hana | 90000 | 7500.00
9 | Ivan | 90000 | 7500.00
10 | Jo | 70000 | 5833.33
11 | Kim | 65000 | 5416.67
12 | Lou | 55000 | 4583.33`,
  wrong: [
    { sql: `SELECT emp_id, salary / 12 AS monthly FROM employees ORDER BY emp_id;`, why: 'Pure integer arithmetic throws the fraction away, and it truncates rather than rounds: Fay gets 7916, not 7917.', expected: `emp_id | monthly\n1 | 20833\n2 | 15000\n3 | 12500\n4 | 10000\n5 | 10000\n6 | 7916\n7 | 10833\n8 | 7500\n9 | 7500\n10 | 5833\n11 | 5416\n12 | 4583` },
    { sql: `SELECT emp_id, ROUND(salary / 12 * 1.0, 2) AS monthly FROM employees ORDER BY emp_id;`, why: 'The decimal arrives too late. <code>salary / 12</code> is already the integer 7916 before <code>* 1.0</code> runs, so every result ends in .00.', expected: `emp_id | monthly\n1 | 20833.00\n2 | 15000.00\n3 | 12500.00\n4 | 10000.00\n5 | 10000.00\n6 | 7916.00\n7 | 10833.00\n8 | 7500.00\n9 | 7500.00\n10 | 5833.00\n11 | 5416.00\n12 | 4583.00` },
    { sql: `SELECT emp_id, ROUND(salary::float / 12, 2) AS monthly FROM employees;`, why: 'PostgreSQL has no two-argument ROUND for <code>double precision</code>.', error: 'function round\\(double precision, integer\\) does not exist' },
  ],
  mistakes: [`<code>AVG(int_column)</code> is fine, because AVG returns numeric in PostgreSQL. But <code>SUM(a) / COUNT(*)</code> is integer division! Write <code>SUM(a)::numeric / COUNT(*)</code> or <code>AVG(a)</code>.`,
    `Multiplying by 1.0 works too (<code>1.0 * salary / 12</code>), but only if the 1.0 comes <b>first</b> (left-to-right evaluation).`],
  dialects: [`<b>MySQL</b>: <code>/</code> always returns a decimal (<code>5/2 = 2.5000</code>); integer division is <code>DIV</code>. <b>SQL Server</b> and <b>SQLite</b> behave like PostgreSQL (<code>5/2 = 2</code>). <b>BigQuery</b>: <code>/</code> returns FLOAT64; use <code>DIV()</code> for integers and <code>SAFE_DIVIDE</code> to get NULL instead of an error on ÷0. <b>Oracle</b> returns a decimal.`,
    `ROUND of an exact .5: PostgreSQL's numeric rounds half away from zero (2.505 → 2.51); floats may not (2.505 is really 2.50499… in binary). SQL Server and MySQL DECIMAL also round half away from zero.`],
  tryit: [{ q: 'Show the monthly salary truncated (not rounded) to 2 decimals.', sql: `SELECT emp_id, TRUNC(salary::numeric / 12, 2) AS monthly FROM employees ORDER BY emp_id;`, expected: `emp_id | monthly\n1 | 20833.33\n2 | 15000.00\n3 | 12500.00\n4 | 10000.00\n5 | 10000.00\n6 | 7916.66\n7 | 10833.33\n8 | 7500.00\n9 | 7500.00\n10 | 5833.33\n11 | 5416.66\n12 | 4583.33` }],
});

SQ.add({
  id: 't0-dates', group: 't0:types', title: 'Orders on one day: timestamps vs dates', level: 'easy',
  prompt: `<p><code>orders.ordered_at</code> is a <code>timestamp</code> (date <b>and</b> time). Return the orders placed on <b>10 March 2024</b> with <code>order_id</code>, <code>ordered_at</code>, the calendar <code>day</code>, the <code>hour</code> and the weekday abbreviation, ordered by <code>order_id</code>.</p>`,
  idea: `<p>A date literal compared with a timestamp is turned into <b>midnight</b>: <code>ordered_at = '2024-03-10'</code> means "exactly 2024-03-10 00:00:00" and finds nothing. A day is a <b>half-open range</b>: from midnight (included) to the next midnight (excluded).</p>
    <p>Convert types with <code>::type</code> or <code>CAST(x AS type)</code>: <code>ordered_at::date</code> drops the time. <code>EXTRACT(field FROM ts)</code> pulls out one part; <code>TO_CHAR(ts, pattern)</code> formats as text.</p>`,
  sql: String.raw`
SELECT order_id, ordered_at,                     --> The order and its full timestamp.
       ordered_at::date AS day,                  --> CAST to date: the time part is dropped.
       EXTRACT(HOUR FROM ordered_at) AS hour,    --> One field of the timestamp.
       TO_CHAR(ordered_at, 'Dy') AS weekday      --> Format as text: 'Dy' = abbreviated day name.
FROM orders                                      --> Every order.
WHERE ordered_at >= DATE '2024-03-10'            --> From midnight on 10 March (included) …
  AND ordered_at <  DATE '2024-03-11'            --> … up to midnight on 11 March (excluded).
ORDER BY order_id;                               --> Stable order.
`,
  expected: `order_id | ordered_at | day | hour | weekday
113 | 2024-03-10 13:30:00 | 2024-03-10 | 13 | Sun
114 | 2024-03-10 19:00:00 | 2024-03-10 | 19 | Sun`,
  wrong: [{ sql: `SELECT order_id FROM orders WHERE ordered_at = '2024-03-10';`, why: 'The date becomes the timestamp <code>2024-03-10 00:00:00</code>, and no order was placed exactly at midnight.', expected: `order_id` }],
  mistakes: [`<code>BETWEEN '2024-03-10' AND '2024-03-11'</code> includes an order placed at exactly midnight on the 11th. Use the half-open range.`,
    `<code>WHERE ordered_at::date = '2024-03-10'</code> gives the right rows, but casting the column stops a plain index on <code>ordered_at</code> from being used (Tier 6). The range form can use it.`,
    `<code>timestamp</code> has no time zone; <code>timestamptz</code> stores an absolute moment and displays it in the session's zone. Prefer <code>timestamptz</code> for events in real systems.`],
  dialects: [`Date parts: MySQL <code>DATE(ts)</code>, <code>HOUR(ts)</code>, <code>DATE_FORMAT(ts, '%a')</code>; SQL Server <code>CAST(ts AS date)</code>, <code>DATEPART(hour, ts)</code>, <code>FORMAT(ts, 'ddd')</code>; BigQuery <code>DATE(ts)</code>, <code>EXTRACT(HOUR FROM ts)</code>, <code>FORMAT_TIMESTAMP('%a', ts)</code>; Snowflake <code>ts::date</code>, <code>HOUR(ts)</code>, <code>DAYNAME(ts)</code>.`,
    `Parsing text: PostgreSQL <code>TO_DATE('03/02/2024', 'DD/MM/YYYY')</code>, MySQL <code>STR_TO_DATE(s, '%d/%m/%Y')</code>, SQL Server <code>CONVERT(date, s, 103)</code>, BigQuery <code>PARSE_DATE('%d/%m/%Y', s)</code>. Never rely on a bare cast for ambiguous formats like 03/02/2024. SQL Server <code>TRY_CAST</code>, Snowflake <code>TRY_CAST</code> and BigQuery <code>SAFE_CAST</code> return NULL instead of failing.`],
  tryit: [{ q: 'All orders placed in March 2024, using <code>DATE_TRUNC</code>.', sql: `SELECT order_id FROM orders WHERE DATE_TRUNC('month', ordered_at) = DATE '2024-03-01' ORDER BY order_id;`, expected: `order_id\n108\n110\n111\n112\n113\n114\n116`, hint: '<code>DATE_TRUNC(\'month\', ts)</code> rounds a timestamp down to the first moment of its month.' },
    { q: 'How many days had each customer been signed up on 30 June 2024? Show customers 1–3.', sql: `SELECT customer_id, DATE '2024-06-30' - signup_date AS days FROM customers WHERE customer_id <= 3 ORDER BY customer_id;`, expected: `customer_id | days\n1 | 179\n2 | 167\n3 | 162`, hint: 'date − date is an integer number of days in PostgreSQL.' }],
});

// ===================================================================== strings
SQ.add({
  id: 't0-name-length', group: 't0:strings', title: 'Long names (string length)', level: 'easy',
  links: { lc: { n: 1683, slug: 'invalid-tweets', label: 'same pattern' } },
  prompt: `<p>The shop's label printer fits 9 characters. Return <code>customer_id, name</code> and the name's length (<code>len</code>) for customers whose name is <b>longer than 9 characters</b>, ordered by id.</p>`,
  idea: `<p><code>LENGTH(text)</code> (or the standard <code>CHAR_LENGTH</code>) counts <b>characters</b>, and spaces count. <code>OCTET_LENGTH</code> counts bytes: accented letters and emoji take 2–4 bytes in UTF-8 (run the demo). Exactly 9 characters still fits.</p>`,
  sql: String.raw`
SELECT customer_id, name,          --> Who …
       LENGTH(name) AS len         --> … and how many characters their name has.
FROM customers                     --> Every customer.
WHERE LENGTH(name) > 9             --> Too long for the label; exactly 9 is fine.
ORDER BY customer_id;              --> Stable order.
`,
  expected: `customer_id | name | len
2 | Ben Okafor | 10
5 | Eve Martin | 10
9 | eve martin | 10`,
  demos: [{ label: 'Characters vs bytes', sql: `SELECT LENGTH('café ☕') AS chars, OCTET_LENGTH('café ☕') AS bytes;`, note: 'é takes 2 bytes and ☕ takes 3 in UTF-8.' }],
  mistakes: [`In <b>MySQL</b>, <code>LENGTH()</code> returns <b>bytes</b>; use <code>CHAR_LENGTH()</code> for characters. In <b>SQL Server</b>, <code>LEN()</code> ignores trailing spaces while <code>DATALENGTH()</code> returns bytes.`],
  tryit: [{ q: 'The three longest e-mail addresses (ties by id). Careful: one e-mail is NULL.', sql: `SELECT customer_id, email FROM customers ORDER BY LENGTH(email) DESC NULLS LAST, customer_id LIMIT 3;`, expected: `customer_id | email\n2 | ben.o@mail.com\n6 | finn@mail.com\n3 | chen@shop.io`, hint: 'In PostgreSQL NULL sorts as the largest value, so <code>DESC</code> puts it first unless you say <code>NULLS LAST</code>.' }],
});

SQ.add({
  id: 't0-title-case', group: 't0:strings', title: 'Fix names that are not in title case', level: 'easy',
  links: { lc: { n: 1667, slug: 'fix-names-in-a-table', label: 'similar' } },
  prompt: `<p>Names should be in title case (each word capitalised). Return <code>customer_id</code>, the stored <code>name</code> and the corrected name (<code>fixed</code>) for every customer whose name is <b>not</b> already in title case.</p>`,
  idea: `<p><code>INITCAP</code> capitalises the first letter of every word and lower-cases the rest. Comparing a value with its corrected form finds the rows that need fixing: <code>name &lt;&gt; INITCAP(name)</code>.</p>
    <p>The LeetCode version wants only the <b>first character</b> upper-cased: <code>UPPER(LEFT(name, 1)) || LOWER(SUBSTRING(name FROM 2))</code>. That is right for one-word names and wrong for ours: run the wrong query. Read the spec before choosing the function.</p>`,
  sql: String.raw`
SELECT customer_id, name,                  --> Who, and the name as stored …
       INITCAP(name) AS fixed              --> … and the corrected version.
FROM customers                             --> Every customer.
WHERE name <> INITCAP(name);               --> Keep only names that change when corrected.
`,
  expected: `customer_id | name | fixed
9 | eve martin | Eve Martin`,
  wrong: [{ sql: `SELECT customer_id FROM customers WHERE name <> UPPER(LEFT(name, 1)) || LOWER(SUBSTRING(name FROM 2));`, why: 'The "first character only" rule lower-cases every surname (<code>Ana silva</code>), so every two-word name looks wrong.', expected: `customer_id\n1\n2\n3\n4\n5\n6\n7\n8\n9\n10\n11\n12` }],
  mistakes: [`INITCAP treats any non-letter as a word break: <code>o'neil</code> → <code>O'Neil</code>, <code>mary-jane</code> → <code>Mary-Jane</code>. Usually right for names, but know it.`, `A quote inside a string literal is written twice: <code>'o''neil'</code>.`],
  dialects: [`<code>||</code> concatenation: PostgreSQL, Oracle, SQLite, Snowflake. MySQL treats <code>||</code> as OR (unless <code>PIPES_AS_CONCAT</code>), so use <code>CONCAT()</code>. SQL Server uses <code>+</code> or <code>CONCAT()</code>. Careful: <code>'a' || NULL</code> is NULL, but <code>CONCAT('a', NULL)</code> is <code>'a'</code> (except in MySQL, where CONCAT with a NULL is NULL; use <code>CONCAT_WS</code>).`,
    `INITCAP exists in PostgreSQL, Oracle, Snowflake, BigQuery; not in MySQL or SQL Server.`],
  tryit: [{ q: 'First name and initials (first letter of each of the two words, upper case) for customers 1–3.', sql: `SELECT customer_id, SPLIT_PART(name, ' ', 1) AS first_name, UPPER(LEFT(name, 1) || LEFT(SPLIT_PART(name, ' ', 2), 1)) AS initials FROM customers WHERE customer_id <= 3 ORDER BY customer_id;`, expected: `customer_id | first_name | initials\n1 | Ana | AS\n2 | Ben | BO\n3 | Chen | CW`, hint: '<code>SPLIT_PART(text, delimiter, n)</code> returns the n-th piece.' }],
});

SQ.add({
  id: 't0-like', group: 't0:strings', title: 'Names starting with E (LIKE vs ILIKE, % and _)', level: 'easy',
  links: { lc: { n: 1527, slug: 'patients-with-a-condition', label: 'similar' } },
  prompt: `<p>Return <code>customer_id, name</code> of customers whose name starts with the letter E, <b>in either case</b>.</p>`,
  idea: `<p>In <code>LIKE</code> patterns <code>%</code> means "any run of characters (even none)" and <code>_</code> means "exactly one character". In PostgreSQL <code>LIKE</code> is case-sensitive, so <code>'E%'</code> misses <code>eve martin</code>. <code>ILIKE</code> ignores case (or compare <code>LOWER(name) LIKE 'e%'</code>, which works in every database).</p>`,
  sql: String.raw`
SELECT customer_id, name         --> Who.
FROM customers                   --> Every customer.
WHERE name ILIKE 'e%';           --> Starts with e or E; % = anything after it.
`,
  expected: `customer_id | name
5 | Eve Martin
9 | eve martin`,
  wrong: [{ sql: `SELECT customer_id, name FROM customers WHERE name LIKE 'E%';`, why: 'LIKE is case-sensitive in PostgreSQL: the lower-case duplicate <code>eve martin</code> is missed.', expected: `customer_id | name\n5 | Eve Martin` }],
  mistakes: [`To match a literal <code>%</code> or <code>_</code>, escape it: <code>LIKE '%\\_%'</code> (backslash is the default escape character) or <code>LIKE '%!_%' ESCAPE '!'</code>.`,
    `<code>LIKE</code> must match the <b>whole</b> string: <code>name LIKE 'Eve'</code> is an equality test, not "contains".`],
  dialects: [`<code>ILIKE</code> is PostgreSQL/Snowflake only. MySQL and SQL Server compare case-insensitively by default (it depends on the collation), so there plain <code>LIKE 'E%'</code> finds both rows.`],
  tryit: [{ q: 'Customers with an e-mail at the <code>shop.io</code> domain.', sql: `SELECT customer_id FROM customers WHERE email LIKE '%@shop.io';`, expected: `customer_id\n1\n3\n7\n10\n12` },
    { q: 'Names whose <b>second</b> letter is <code>a</code> (use <code>_</code>).', sql: `SELECT customer_id, name FROM customers WHERE name LIKE '_a%';`, expected: `customer_id | name\n4 | Dana Cruz\n11 | Kai Mori` }],
  perf: `<code>LIKE 'E%'</code> (fixed prefix) can use a B-tree index (with <code>text_pattern_ops</code> or the C collation). A leading wildcard (<code>'%@shop.io'</code>) cannot; it needs a trigram GIN index (<code>pg_trgm</code>), covered in Tier 6.`,
});

SQ.add({
  id: 't0-emails-regex', group: 't0:strings', title: 'Missing or invalid e-mails (regular expressions + NULL)', level: 'medium',
  links: { lc: { n: 1517, slug: 'find-users-with-valid-e-mails', label: 'similar' } },
  prompt: `<p>Before a newsletter goes out, list the customers whose e-mail is <b>missing or invalid</b>. Valid here means: starts with a letter, then letters, digits, <code>_</code>, <code>.</code> or <code>-</code>, then one <code>@</code>, then a domain of dot-separated parts. Return <code>customer_id, email</code> ordered by id.</p>`,
  idea: `<p>Use an anchored regex: <code>^</code> start, <code>[A-Za-z]</code> first letter, <code>[A-Za-z0-9_.-]*</code> the rest of the name, <code>@</code>, then <code>[A-Za-z0-9-]+(\\.[A-Za-z0-9-]+)+</code> for the domain, and <code>$</code> end. A dot that should be literal must be escaped (<code>\\.</code>), otherwise <code>.</code> matches <b>any</b> character.</p>
    <p>"Missing <b>or</b> invalid": a NULL e-mail does not match the pattern, but <code>NULL !~ pattern</code> is also NULL, so Dana is dropped unless you ask for NULL explicitly.</p>`,
  sql: String.raw`
SELECT customer_id, email                                                --> Who to fix.
FROM customers                                                           --> Every customer.
WHERE email IS NULL                                                      --> Missing e-mail …
   OR email !~ '^[A-Za-z][A-Za-z0-9_.-]*@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$'  --> … or one that does not match (!~ = does not match).
ORDER BY customer_id;                                                    --> Stable order.
`,
  expected: `customer_id | email
4 | NULL
8 | hugo@@mail`,
  wrong: [{ sql: String.raw`SELECT customer_id, email FROM customers WHERE email !~ '^[A-Za-z][A-Za-z0-9_.-]*@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$' ORDER BY customer_id;`, why: 'For Dana the e-mail is NULL, so the test is NULL rather than TRUE and she is not reported, even though she has no address at all.', expected: `customer_id | email\n8 | hugo@@mail` }],
  mistakes: [`Forgetting <code>^</code> or <code>$</code>: the pattern can then match part of the string, and almost anything passes.`, `In a character class put <code>-</code> first or last (<code>[_.-]</code>); in the middle it means a range.`,
    `E-mail validation by regex is always approximate. In real systems, send a confirmation mail.`],
  dialects: [`PostgreSQL: <code>~</code> (match), <code>~*</code> (case-insensitive), <code>!~</code> (no match). MySQL 8: <code>REGEXP_LIKE(email, '…', 'c')</code>; plain <code>REGEXP</code> is case-insensitive with default collations. BigQuery: <code>REGEXP_CONTAINS</code>. Snowflake: <code>REGEXP_LIKE</code> (implicitly anchored!). SQL Server has no regex before 2025; use <code>LIKE</code> approximations.`],
  tryit: [{ q: 'The distinct e-mail domains of valid addresses, lower-cased.', sql: String.raw`SELECT DISTINCT LOWER(SPLIT_PART(email, '@', 2)) AS domain FROM customers WHERE email ~ '^[A-Za-z][A-Za-z0-9_.-]*@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$' ORDER BY domain;`, expected: `domain\nmail.com\nshop.io`, hint: 'Customer 9 wrote <code>Mail.com</code>; LOWER makes it the same domain.' }],
});

SQ.add({
  id: 't0-string-agg', group: 't0:strings', title: 'Event types per customer (STRING_AGG)', level: 'easy',
  links: { lc: { n: 1484, slug: 'group-sold-products-by-the-date', label: 'same pattern' } },
  prompt: `<p>For each known customer in <code>events</code>, return <code>customer_id</code>, the number of <b>different</b> event types they produced (<code>types</code>), and those types <b>sorted alphabetically</b> and comma-separated (<code>event_types</code>). Order by customer_id.</p>`,
  idea: `<p>One row per customer → <code>GROUP BY customer_id</code> (Tier 1 covers grouping in depth). <code>COUNT(DISTINCT event_type)</code> counts different values, and <code>STRING_AGG(DISTINCT event_type, ',' ORDER BY event_type)</code> glues them in order. The <code>ORDER BY</code> <b>inside</b> the aggregate decides the order within the string; without it the order is arbitrary.</p>`,
  sql: String.raw`
SELECT customer_id,                                               --> The group key.
       COUNT(DISTINCT event_type) AS types,                       --> Different event types for this customer.
       STRING_AGG(DISTINCT event_type, ',' ORDER BY event_type)   --> The distinct types, sorted, joined with commas …
         AS event_types                                           --> … into one text column.
FROM events                                                       --> Every event.
WHERE customer_id IS NOT NULL                                     --> Skip the anonymous visitor.
GROUP BY customer_id                                              --> One output row per customer.
ORDER BY customer_id;                                             --> Stable order.
`,
  expected: `customer_id | types | event_types
1 | 4 | cart,purchase,view,visit
2 | 4 | cart,purchase,view,visit
3 | 3 | purchase,view,visit
4 | 3 | cart,view,visit
5 | 2 | purchase,visit
6 | 2 | purchase,visit
7 | 3 | purchase,view,visit
9 | 2 | purchase,visit`,
  wrong: [{ sql: `SELECT customer_id, STRING_AGG(DISTINCT event_type, ',' ORDER BY event_time) AS event_types FROM events GROUP BY customer_id;`, why: 'With DISTINCT, the aggregate can only be ordered by the value it aggregates. Which event_time would a de-duplicated "visit" have?', error: 'ORDER BY expressions must appear in argument list' }],
  dialects: [`MySQL: <code>GROUP_CONCAT(DISTINCT event_type ORDER BY event_type SEPARATOR ',')</code> (default max length 1024 bytes, see <code>group_concat_max_len</code>!). SQL Server 2017+: <code>STRING_AGG(x, ',') WITHIN GROUP (ORDER BY x)</code>, with no DISTINCT, so dedupe in a subquery first. Snowflake / Oracle: <code>LISTAGG(DISTINCT x, ',') WITHIN GROUP (ORDER BY x)</code>. BigQuery: <code>STRING_AGG(DISTINCT x, ',' ORDER BY x)</code>.`],
  tryit: [{ q: 'Return the types as a PostgreSQL <b>array</b> instead, for customers 1–3.', sql: `SELECT customer_id, ARRAY_AGG(DISTINCT event_type ORDER BY event_type) AS event_types FROM events WHERE customer_id <= 3 GROUP BY customer_id ORDER BY customer_id;`, expected: `customer_id | event_types\n1 | {cart,purchase,view,visit}\n2 | {cart,purchase,view,visit}\n3 | {purchase,view,visit}` }],
});

// ===================================================================== ORDER BY / NULLS
SQ.add({
  id: 't0-nulls-last', group: 't0:order', title: 'Most expensive first, unpriced last (NULLS LAST)', level: 'easy',
  prompt: `<p>List <code>name, price</code> of all products from the most to the least expensive, with <b>unpriced products last</b> and equal prices in name order.</p>`,
  idea: `<p>PostgreSQL treats NULL as <b>larger than every value</b> when sorting: NULLs come last in ASC and <b>first in DESC</b>. So <code>price DESC</code> would put the unpriced Lamp at the top. Say what you mean: <code>NULLS LAST</code>.</p>
    <p>Desk and Monitor both cost 300.00. Always end with a tie-breaker when the order matters, otherwise tied rows can come back in any order.</p>`,
  sql: String.raw`
SELECT name, price                   --> The columns to show.
FROM products                        --> Every product.
ORDER BY price DESC NULLS LAST,      --> Most expensive first; without NULLS LAST the Lamp would be first.
         name;                       --> Tie-breaker: Desk before Monitor.
`,
  expected: `name | price
Laptop | 1200.00
Desk | 300.00
Monitor | 300.00
Chair | 150.00
Mouse | 25.00
Notebook | 5.00
Pen | 2.00
Lamp | NULL`,
  wrong: [{ sql: `SELECT name, price FROM products ORDER BY price DESC, name;`, why: 'In DESC order PostgreSQL puts NULLs first, so the unpriced Lamp tops the list.', expected: `name | price\nLamp | NULL\nLaptop | 1200.00\nDesk | 300.00\nMonitor | 300.00\nChair | 150.00\nMouse | 25.00\nNotebook | 5.00\nPen | 2.00` }],
  dialects: [`NULL sorting defaults differ! PostgreSQL & Oracle: NULL is largest (last in ASC). MySQL, SQL Server, SQLite: NULL is smallest (first in ASC). <code>NULLS FIRST/LAST</code> works in PostgreSQL, Oracle, SQLite 3.30+, Snowflake, BigQuery but <b>not</b> MySQL or SQL Server, where you write <code>ORDER BY col IS NULL, col</code> (MySQL) or <code>ORDER BY CASE WHEN col IS NULL THEN 1 ELSE 0 END, col</code> (SQL Server).`],
  tryit: [{ q: 'Write the same ordering without NULLS LAST, the way you would in SQL Server.', sql: `SELECT name, price FROM products ORDER BY CASE WHEN price IS NULL THEN 1 ELSE 0 END, price DESC, name;`, expected: `name | price\nLaptop | 1200.00\nDesk | 300.00\nMonitor | 300.00\nChair | 150.00\nMouse | 25.00\nNotebook | 5.00\nPen | 2.00\nLamp | NULL`, hint: 'Sort first by a 0/1 "is it NULL" key.' },
    { q: 'The three cheapest priced products (LIMIT).', sql: `SELECT name, price FROM products WHERE price IS NOT NULL ORDER BY price, name LIMIT 3;`, expected: `name | price\nPen | 2.00\nNotebook | 5.00\nMouse | 25.00` }],
});

// ===================================================================== DML
SQ.add({
  id: 't0-delete-dupes', group: 't0:ex', example: true, title: 'Delete duplicate events, keep the smallest id (DELETE … USING)', level: 'easy',
  links: { lc: { n: 196, slug: 'delete-duplicate-emails', label: 'same pattern' } },
  prompt: `<p>The tracking script sometimes logs the same event twice: same customer, same time, same type, different <code>event_id</code>. <b>Delete</b> every such copy except the one with the smallest id, then show customer 2's events.</p>`,
  idea: `<p>Join the table to itself: a row <code>e</code> must go if another row <code>d</code> describes the same event with a smaller id. PostgreSQL writes that join in a DELETE with <code>USING</code>. A row that matches several <code>d</code> rows is still deleted only once.</p>
    <p>Compare customers with <code>IS NOT DISTINCT FROM</code>: two anonymous events (customer NULL) would never be "equal" with <code>=</code>. The <b>"Which rows go"</b> stage is the same test written as a SELECT. Always do that before running a DELETE for real.</p>`,
  sql: String.raw`
DELETE FROM events e                                --> Delete rows from events (alias e = the row that may go).
USING events d                                      --> A second copy of the table to compare against.
WHERE e.customer_id IS NOT DISTINCT FROM d.customer_id  --> Same customer (NULL-safe) …
  AND e.event_time = d.event_time                   --> … same moment …
  AND e.event_type = d.event_type                   --> … same type …
  AND e.event_id > d.event_id;                      --> … and e is not the smallest id → delete e.
SELECT * FROM events WHERE customer_id = 2          --> Show customer 2's events …
ORDER BY event_id;                                  --> … in id order.
`,
  expected: `event_id | customer_id | event_time | event_type
6 | 2 | 2024-01-16 08:40:00 | visit
7 | 2 | 2024-01-16 08:45:00 | view
9 | 2 | 2024-01-16 08:55:00 | cart
10 | 2 | 2024-01-16 09:00:00 | purchase`,
  stages: [
    { name: 'Before', sql: `SELECT * FROM events WHERE customer_id = 2 ORDER BY event_id`, note: 'Customer 2 has five events; 7 and 8 are the same view logged twice.', lines: [1, 1] },
    { name: 'Which rows go', sql: `SELECT e.*, NOT EXISTS (SELECT 1 FROM events d WHERE d.customer_id IS NOT DISTINCT FROM e.customer_id AND d.event_time = e.event_time AND d.event_type = e.event_type AND d.event_id < e.event_id) AS _keep FROM events e WHERE e.customer_id = 2 ORDER BY e.event_id`, note: 'The DELETE\'s condition as a SELECT: a row is struck out when a smaller id describes the same event. Only event 8 goes (in the whole table, too).', lines: [2, 6] },
    { name: 'After', after: true, sql: `SELECT * FROM events WHERE customer_id = 2 ORDER BY event_id`, note: 'Each event is left once, with its smallest id. The table now has 29 rows.', lines: [7, 8] },
  ],
  wrong: [{ sql: `DELETE FROM customers c USING customers d WHERE LOWER(c.email) = LOWER(d.email) AND c.customer_id > d.customer_id;`, why: 'The same trick on the duplicate <b>customers</b> (5 and 9) fails: customer 9 has an order and events pointing at it, and the foreign keys refuse to leave them orphaned. Merging duplicates means re-pointing the child rows first (Tier 8).', error: 'violates foreign key constraint' }],
  mistakes: [`Swapping the comparison (<code>e.event_id &lt; d.event_id</code>) keeps the <b>largest</b> id instead.`,
    `<code>DELETE … WHERE event_id NOT IN (SELECT MIN(event_id) … GROUP BY …)</code> also works, but if the subquery could return a NULL, NOT IN breaks (Tier 1).`],
  dialects: [`MySQL: <code>DELETE e FROM events e JOIN events d ON … AND e.event_id &gt; d.event_id;</code>. MySQL also refuses a subquery that reads the table being deleted from (error 1093), so the NOT IN version needs an extra derived table. SQL Server: <code>DELETE e FROM events e JOIN events d ON …</code>, or <code>WITH x AS (SELECT *, ROW_NUMBER() OVER (PARTITION BY … ORDER BY event_id) rn FROM events) DELETE FROM x WHERE rn &gt; 1</code> (Tier 5).`],
  tryit: [{ q: 'Do the same with <code>NOT IN</code> and <code>MIN(event_id)</code>, then count the remaining events.', sql: `DELETE FROM events WHERE event_id NOT IN (SELECT MIN(event_id) FROM events GROUP BY customer_id, event_time, event_type);\nSELECT COUNT(*) AS events FROM events;`, expected: `events\n29`, hint: 'GROUP BY treats NULLs as equal, so the anonymous events form one group by themselves.' }],
  perf: `The self-join compares rows describing the same event; an index on <code>(customer_id, event_time, event_type)</code> makes each lookup cheap. On huge tables, delete in batches (or rebuild the table with only the rows to keep) to avoid one giant transaction.`,
});

SQ.add({
  id: 't0-raise-prices', group: 't0:dml', title: 'Raise prices and see old and new (UPDATE … RETURNING)', level: 'medium',
  prompt: `<p>Raise the price of every priced <code>'Furniture'</code> product by 10% (rounded to cents) and return <code>product_id, name, old_price, new_price</code> for the rows that changed.</p>`,
  idea: `<p><code>UPDATE … SET … WHERE …</code> changes matching rows in place. <code>RETURNING</code> sends back the changed rows, so you do not need a second SELECT. Since PostgreSQL 18, RETURNING can read both versions of the row: <code>old.price</code> and <code>new.price</code>.</p>
    <p>The Lamp has no price; <code>NULL * 1.10</code> is NULL anyway, but updating it would write a new row version for nothing (Tier 7: every UPDATE writes a new version in PostgreSQL), so skip it.</p>`,
  sql: String.raw`
UPDATE products                              --> Change rows of products in place.
SET price = ROUND(price * 1.10, 2)           --> New price: +10%, rounded to cents.
WHERE category = 'Furniture'                 --> Only furniture …
  AND price IS NOT NULL                      --> … that has a price to raise.
RETURNING product_id, name,                  --> Send back the updated rows …
          old.price AS old_price,            --> … with the value before (PostgreSQL 18+) …
          new.price AS new_price;            --> … and after the update.
`,
  expected: `product_id | name | old_price | new_price
3 | Desk | 300.00 | 330.00
4 | Chair | 150.00 | 165.00`,
  stages: [
    { name: 'Before + match', sql: `SELECT *, (category = 'Furniture' AND price IS NOT NULL) AS _keep FROM products ORDER BY product_id`, note: 'Struck rows will not be updated: they are not furniture, or (the Lamp) have no price.', lines: [1, 4] },
    { name: 'After', after: true, sql: `SELECT * FROM products ORDER BY product_id`, note: 'Desk and Chair have their new prices; the other rows were never touched.', lines: [5, 7], hl: ['price'] },
  ],
  mistakes: [`Forgetting the WHERE: every product gets 10% dearer. Run the WHERE as a SELECT first.`,
    `<code>UPDATE … FROM other_table</code> joins another table into an UPDATE. If the join finds <b>two</b> rows for the same target row, PostgreSQL silently uses one of them (which one is not defined). Deduplicate the source first. (MERGE raises an error in that case, see Tier 7.)`],
  dialects: [`MySQL: <code>UPDATE products p JOIN s ON … SET p.price = …</code>. SQL Server: <code>UPDATE p SET … OUTPUT deleted.price, inserted.price FROM products p JOIN s ON …</code>. Before PostgreSQL 18, RETURNING sees only the new row. Snowflake / BigQuery: <code>UPDATE … FROM</code> as in PostgreSQL, with no RETURNING.`],
  tryit: [{ q: '<code>UPDATE … FROM</code>: set a product\'s list price to the highest price ever charged for it, where that is higher. Return <code>product_id, price</code>.', sql: `UPDATE products p SET price = s.max_price FROM (SELECT product_id, MAX(unit_price) AS max_price FROM order_items GROUP BY product_id) s WHERE s.product_id = p.product_id AND s.max_price > p.price RETURNING p.product_id, p.price;`, expected: `product_id | price\n3 | 320.00`, hint: 'The Desk was charged 320.00 in June, above its list price.' }],
});

SQ.add({
  id: 't0-move-rows', group: 't0:dml', title: 'Move rows to an archive in one statement (DELETE … RETURNING inside a CTE)', level: 'medium',
  prompt: `<p>Create <code>events_archive</code> with the same columns as <code>events</code>, then move every event from before <b>10 January 2024</b> into it atomically, returning the ids that moved.</p>`,
  idea: `<p><code>CREATE TABLE … (LIKE events INCLUDING ALL)</code> copies the column list, defaults and constraints. PostgreSQL lets a CTE contain a data-changing statement: <code>DELETE … RETURNING *</code> hands the deleted rows to the next part, which inserts them into the archive. It is one statement, so it is atomic: no row can be deleted without being archived.</p>`,
  sql: String.raw`
CREATE TABLE events_archive (LIKE events INCLUDING ALL);  --> Same columns and constraints, no rows.
WITH moved AS (                                           --> A data-modifying CTE named moved.
  DELETE FROM events                                      --> Remove rows from events …
  WHERE event_time < TIMESTAMP '2024-01-10'               --> … only the old ones …
  RETURNING *                                             --> … and pass every deleted row on.
)
INSERT INTO events_archive                                --> Insert into the archive …
SELECT * FROM moved                                       --> … exactly the rows the DELETE removed.
RETURNING event_id;                                       --> Report which ids moved.
`,
  expected: `event_id
1
2
3
4
5`,
  stages: [
    { name: 'events before', sql: `SELECT *, event_time >= TIMESTAMP '2024-01-10' AS _keep FROM events WHERE event_id <= 10 ORDER BY event_id`, note: 'The first ten events; the ones the DELETE will remove are struck out.', lines: [2, 6] },
    { name: 'events after', after: true, sql: `SELECT MIN(event_time) AS earliest, COUNT(*) AS events FROM events`, note: 'Five rows fewer, and nothing before 10 January is left.', lines: [3, 5] },
    { name: 'archive after', after: true, sql: `SELECT * FROM events_archive ORDER BY event_id`, note: 'The archive received exactly the deleted rows, in the same statement.', lines: [7, 9] },
  ],
  mistakes: [`Running <code>INSERT … SELECT … WHERE …</code> and then a separate <code>DELETE</code> outside a transaction: a row that arrives in between is deleted without being archived.`,
    `Archiving <b>orders</b> this way fails: order_items rows reference them (foreign key). Move or delete the children first, or declare the key <code>ON DELETE CASCADE</code>.`],
  dialects: [`Data-modifying CTEs are PostgreSQL-only. SQL Server: <code>DELETE FROM events OUTPUT deleted.* INTO events_archive WHERE …</code>. Elsewhere: wrap INSERT…SELECT and DELETE in one transaction. <code>CREATE TABLE … LIKE</code>: MySQL <code>CREATE TABLE a LIKE b</code>; SQL Server <code>SELECT * INTO a FROM b WHERE 1 = 0</code>.`],
  tryit: [{ q: 'Archive everything before February instead, and return the moved ids.', sql: `CREATE TABLE events_archive (LIKE events INCLUDING ALL);\nWITH moved AS (DELETE FROM events WHERE event_time < TIMESTAMP '2024-02-01' RETURNING *) INSERT INTO events_archive SELECT * FROM moved RETURNING event_id;`, expected: `event_id\n1\n2\n3\n4\n5\n6\n7\n8\n9\n10` }],
});

// ===================================================================== DDL
SQ.add({
  id: 't0-ddl-constraints', group: 't0:ddl', title: 'A reviews table whose constraints reject bad data', level: 'easy',
  prompt: `<p>Create <code>reviews</code> with: an auto-generated integer primary key <code>review_id</code>; a required <code>product_id</code> that must exist in <code>products</code>; an optional <code>customer_id</code> that must exist in <code>customers</code>; a required <code>stars</code> from 1 to 5; an optional <code>comment</code>; and at most one review per product per customer. Insert two reviews and show the table.</p>`,
  idea: `<p>Put rules in the table, not only in the application: the database then refuses bad rows from <b>every</b> client. Run the bad inserts in <b>Common mistakes</b>: PostgreSQL rejects each one with a specific error.</p>
    <p>Watch the NULL rules. A <code>CHECK</code> rejects a row only when the condition is <b>FALSE</b> (NULL passes), and a <code>UNIQUE</code> constraint allows many NULLs, because NULLs are not equal to each other.</p>`,
  sql: String.raw`
CREATE TABLE reviews (                                       --> A new table next to the shared ones.
  review_id   int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,  --> Auto-numbered; PRIMARY KEY = NOT NULL + UNIQUE (+ an index).
  product_id  int NOT NULL REFERENCES products,              --> Required, and must be an existing product (foreign key).
  customer_id int REFERENCES customers,                      --> Optional, but if given it must exist.
  stars       int NOT NULL CHECK (stars BETWEEN 1 AND 5),    --> Required and in range.
  comment     text,                                          --> Optional free text.
  UNIQUE (product_id, customer_id)                           --> One review per product per customer (a table constraint).
);                                                           --> End of the definition.
INSERT INTO reviews (product_id, customer_id, stars)         --> No review_id: it is generated …
VALUES (1, 1, 5);                                            --> … and comment stays NULL.
INSERT INTO reviews (product_id, customer_id, stars, comment)  --> List the columns you insert into …
VALUES (4, 5, 3, 'Wobbly');                                  --> … then the values in the same order.
SELECT * FROM reviews ORDER BY review_id;                    --> Show the result.
`,
  expected: `review_id | product_id | customer_id | stars | comment
1 | 1 | 1 | 5 | NULL
2 | 4 | 5 | 3 | Wobbly`,
  stages: [
    { name: 'Rows', after: true, sql: `SELECT * FROM reviews ORDER BY review_id`, note: 'review_id was generated (1, 2); comment defaulted to NULL in the first row.', lines: [8, 12] },
    { name: 'Columns', after: true, sql: `SELECT column_name, data_type, is_nullable, is_identity FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'reviews' ORDER BY ordinal_position`, note: 'The catalog (information_schema) describes what CREATE TABLE built: types, NULL-ability and the identity column.', lines: [1, 7] },
    { name: 'Constraints', after: true, sql: `SELECT conname, contype, pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conrelid = 'reviews'::regclass AND contype <> 'n' ORDER BY conname`, note: 'PostgreSQL named every constraint for you: p = primary key, f = foreign key, u = unique, c = check. Name them yourself (CONSTRAINT stars_range CHECK …) to get readable error messages.', lines: [2, 7] },
  ],
  wrong: [
    { after: true, sql: `INSERT INTO reviews (product_id, customer_id, stars) VALUES (1, 1, 4);`, why: 'Customer 1 already reviewed product 1: the UNIQUE constraint refuses it.', error: 'duplicate key value violates unique constraint "reviews_product_id_customer_id_key"' },
    { after: true, sql: `INSERT INTO reviews (product_id, stars) VALUES (2, 6);`, why: 'Six stars makes the CHECK FALSE.', error: 'violates check constraint "reviews_stars_check"' },
    { after: true, sql: `INSERT INTO reviews (product_id, stars) VALUES (99, 4);`, why: 'There is no product 99, so the foreign key refuses the row.', error: 'violates foreign key constraint "reviews_product_id_fkey"' },
    { after: true, sql: `INSERT INTO reviews (review_id, product_id, stars) VALUES (50, 2, 4);`, why: '<code>GENERATED ALWAYS</code> refuses explicit ids (use <code>BY DEFAULT</code> if you need to load ids, or <code>OVERRIDING SYSTEM VALUE</code>).', error: 'cannot insert a non-DEFAULT value into column "review_id"' },
  ],
  mistakes: [`<code>serial</code> is the old way to auto-number (a sequence plus a default). Prefer <code>GENERATED … AS IDENTITY</code> (SQL standard).`,
    `<code>TRUNCATE</code> vs <code>DELETE</code>: TRUNCATE empties the table instantly (no per-row work, no WHERE, resets identity with <code>RESTART IDENTITY</code>); DELETE removes rows one by one, fires row triggers and can be filtered. Both are transactional in PostgreSQL (TRUNCATE is not in MySQL).`],
  dialects: [`Auto-numbering: MySQL <code>AUTO_INCREMENT</code>, SQL Server <code>IDENTITY(1,1)</code>, SQLite <code>INTEGER PRIMARY KEY</code>, Oracle 12c+ <code>GENERATED AS IDENTITY</code>, Snowflake <code>AUTOINCREMENT</code>. MySQL before 8.0.16 parsed CHECK constraints but ignored them! Snowflake and BigQuery accept PRIMARY KEY / UNIQUE / FOREIGN KEY but <b>do not enforce</b> them (only NOT NULL), see Tier 8.`],
  tryit: [{ q: 'UNIQUE and NULL: insert two reviews of product 2 with no customer. Do both succeed? Count them.', sql: `CREATE TABLE reviews (review_id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, product_id int NOT NULL REFERENCES products, customer_id int REFERENCES customers, stars int NOT NULL, UNIQUE (product_id, customer_id));\nINSERT INTO reviews (product_id, stars) VALUES (2, 4), (2, 5);\nSELECT COUNT(*) AS anonymous_reviews FROM reviews WHERE customer_id IS NULL;`, expected: `anonymous_reviews\n2`, hint: 'NULLs are not equal to each other, so (2, NULL) and (2, NULL) do not clash. PostgreSQL 15+ can forbid that with <code>UNIQUE NULLS NOT DISTINCT</code>.' }],
});
