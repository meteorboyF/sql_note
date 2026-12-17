// Tier 3 — Subqueries & CTEs. All problems run on the shared dataset.

// ===================================================================== correlated example
SQ.add({
  id: 't3-above-avg', group: 't3:ex', example: true, title: 'Employees paid above their department average (correlated subquery)', level: 'easy',
  prompt: `<p>Return the employees whose salary is <b>above the average of their own department</b>: <code>name, dept, salary</code>, ordered by emp_id.</p>`,
  idea: `<p>"Above <i>their own</i> department's average" means the comparison value is different for every row. A <b>correlated subquery</b> refers to the outer row (<code>e.dept</code>), so it is, logically, re-evaluated for each employee.</p>
    <p>Open the <b>Per row</b> tab: it evaluates the subquery for every employee and shows the TRUE/FALSE the WHERE clause sees. Ada and Lou are alone in their departments (salary = average, so FALSE). Kim's department is NULL: <code>e2.dept = NULL</code> matches nobody, the average is NULL, and the comparison is NULL. The try-its solve the same question with a scalar subquery (company average), a CTE + join, and a window function.</p>`,
  sql: String.raw`
SELECT e.name, e.dept, e.salary        --> Output columns.
FROM employees e                       --> The outer row: one employee at a time.
WHERE e.salary > (                     --> Compare their salary with …
  SELECT AVG(e2.salary)                --> … the average salary …
  FROM employees e2                    --> … of a second copy of the table …
  WHERE e2.dept = e.dept               --> … restricted to THIS employee's department (the correlation).
)                                      --> One value per outer row.
ORDER BY e.emp_id;                     --> Stable order.
`,
  expected: `name | dept | salary
Ben | Eng | 180000
Cara | Sales | 150000
Gus | Eng | 130000`,
  rows: { label: 'Per row', from: 'employees', show: 'emp_id, name, dept, salary', order: 'emp_id', note: 'The subquery is evaluated once per outer row, with e.dept replaced by that row\'s department. Eng averages 129000, Sales 100000. For Kim (dept NULL) the subquery finds no rows, so the average and the test are NULL.',
    exprs: [{ sql: 'SELECT ROUND(AVG(e2.salary)) FROM employees e2 WHERE e2.dept = employees.dept', label: 'avg of my dept' }, { sql: 'salary > (SELECT AVG(e2.salary) FROM employees e2 WHERE e2.dept = employees.dept)', label: 'WHERE sees' }] },
  mistakes: [`Forgetting the correlation (<code>WHERE e2.dept = e.dept</code>) compares everybody with the <b>company</b> average: it runs and returns a plausible but wrong list.`,
    `Unqualified column names inside a subquery resolve to the <b>nearest</b> table that has them. <code>WHERE dept = dept</code> compares e2 with itself (always TRUE for non-NULL). Always alias both levels.`],
  tryit: [
    { q: 'Employees above the <b>company</b> average (uncorrelated scalar subquery, evaluated once).', sql: `SELECT name FROM employees WHERE salary > (SELECT AVG(salary) FROM employees) ORDER BY emp_id;`, expected: `name\nAda\nBen\nCara\nDev\nEli\nGus` },
    { q: 'Same question as the solution with a CTE of department averages and a join.', sql: `WITH avgs AS (SELECT dept, AVG(salary) AS avg_sal FROM employees GROUP BY dept)\nSELECT e.name, e.dept, e.salary FROM employees e JOIN avgs a ON a.dept = e.dept WHERE e.salary > a.avg_sal ORDER BY e.emp_id;`, expected: `name | dept | salary\nBen | Eng | 180000\nCara | Sales | 150000\nGus | Eng | 130000` },
    { q: 'Preview of Tier 4: with <code>AVG(…) OVER (PARTITION BY dept)</code>.', sql: `SELECT name, dept, salary FROM (SELECT *, AVG(salary) OVER (PARTITION BY dept) AS avg_sal FROM employees) t WHERE salary > avg_sal ORDER BY emp_id;`, expected: `name | dept | salary\nBen | Eng | 180000\nCara | Sales | 150000\nGus | Eng | 130000`, hint: 'PARTITION BY does put Kim in a NULL partition of her own (unlike the = join), but her salary equals that partition\'s average, so the result is the same.' },
  ],
  perf: `PostgreSQL does not literally re-run the subquery per row when it can avoid it, but a correlated subquery <b>in SELECT or WHERE</b> is usually executed as a SubPlan per outer row. The CTE/join and window versions read the table once or twice. On big tables prefer them; on small ones write whatever reads clearest.`,
});

// ===================================================================== scalar subqueries, ANY / ALL
SQ.add({
  id: 't3-second-highest', group: 't3:scalar', title: 'Second highest salary, or NULL (scalar subquery)', level: 'medium',
  links: { lc: { n: 176, slug: 'second-highest-salary', label: 'same pattern' } },
  prompt: `<p>Return the second highest <b>distinct</b> salary in <code>employees</code> as <code>second_highest_salary</code>. If there is none, return one row containing NULL.</p>`,
  idea: `<p>The query "distinct salaries, highest first, skip 1, take 1" returns <b>zero rows</b> when there is no second salary. Wrap it in a <b>scalar subquery</b>: a scalar subquery that finds no row evaluates to NULL, and an outer <code>SELECT</code> without FROM always returns exactly one row.</p>
    <p>The check below deletes everyone except Ada and runs the same query: it still returns one row, with NULL.</p>`,
  sql: String.raw`
SELECT (                                --> Outer SELECT with no FROM: always exactly one row.
  SELECT DISTINCT salary                --> Each salary value once (Dev and Eli's 120000 become one) …
  FROM employees                        --> … from the employees table …
  ORDER BY salary DESC                  --> … highest first …
  LIMIT 1 OFFSET 1                      --> … skip one, take one. No such row → the scalar subquery is NULL.
) AS second_highest_salary;             --> Name the column.
`,
  expected: `second_highest_salary
180000`,
  checks: [{ label: 'only Ada left → NULL, still one row', before: `DELETE FROM employees WHERE emp_id <> 1;`, sql: `SELECT (SELECT DISTINCT salary FROM employees ORDER BY salary DESC LIMIT 1 OFFSET 1) AS second_highest_salary;`, expected: `second_highest_salary\nNULL` }],
  mistakes: [`Without <code>DISTINCT</code>, ties shift every later position: the 6th highest distinct salary is 95000, but the 6th <i>row</i> is Eli's 120000 (try-it 2).`,
    `<code>SELECT DISTINCT salary … LIMIT 1 OFFSET 1</code> on its own returns <b>no row</b> (not a NULL row) when there is no second salary. The wrapper is what turns "nothing" into NULL.`,
    `A scalar subquery must return at most one row. If it can return several you get "more than one row returned by a subquery used as an expression".`],
  dialects: [`SQL Server: <code>OFFSET 1 ROWS FETCH NEXT 1 ROWS ONLY</code> (needs ORDER BY), or <code>TOP</code> with a nested query. MySQL: <code>LIMIT 1, 1</code> means OFFSET 1, LIMIT 1, the opposite order of the numbers.`],
  tryit: [
    { q: 'Write it with <code>MAX</code> only: the largest salary below the largest salary.', sql: `SELECT MAX(salary) AS second_highest_salary FROM employees WHERE salary < (SELECT MAX(salary) FROM employees);`, expected: `second_highest_salary\n180000`, hint: 'An aggregate without GROUP BY over zero rows returns one row with NULL, so this version handles the "no second salary" case by itself.' },
    { q: 'Generalise: the <b>N-th</b> highest distinct salary for N = 6, and the 6th row without DISTINCT.', sql: `SELECT (SELECT DISTINCT salary FROM employees ORDER BY salary DESC LIMIT 1 OFFSET 6 - 1) AS nth_distinct,\n       (SELECT salary FROM employees ORDER BY salary DESC LIMIT 1 OFFSET 6 - 1) AS nth_row;`, expected: `nth_distinct | nth_row\n95000 | 120000` },
  ],
});

SQ.add({
  id: 't3-any-all', group: 't3:scalar', title: 'Managers who out-earn all their reports (ALL and the empty set)', level: 'medium',
  prompt: `<p>Return the <b>managers</b> (employees with at least one direct report) who earn more than <b>every one</b> of their direct reports, ordered by emp_id.</p>`,
  idea: `<p><code>x &gt; ALL (subquery)</code> is TRUE when x is greater than every value the subquery returns. Two edge cases decide answers like this one:</p>
    <ul><li><b>Empty subquery:</b> <code>x &gt; ALL (nothing)</code> is <b>TRUE</b> ("greater than each of zero reports" is vacuously true), and <code>x &gt; ANY (nothing)</code> is FALSE. So every employee without reports passes the ALL test; the EXISTS line is what restricts the answer to managers (run the wrong query).</li>
    <li><b>A NULL in the subquery:</b> <code>3 &lt; ALL (5, NULL)</code> is NULL, not TRUE: the unknown value might be smaller. Had a report's salary been NULL, their manager would silently fail the test. Filter NULLs out inside the subquery when "unknown" should be ignored.</li></ul>
    <p>Run the demo to see the four cases side by side.</p>`,
  sql: String.raw`
SELECT m.name                                    --> Manager name.
FROM employees m                                 --> For each employee …
WHERE EXISTS (SELECT 1 FROM employees r          --> … who has at least one …
              WHERE r.manager_id = m.emp_id)     --> … direct report (otherwise ALL is vacuously TRUE) …
  AND m.salary > ALL (                           --> … their salary must be above every value of:
    SELECT r.salary                              --> … the salaries …
    FROM employees r                             --> … of the employees …
    WHERE r.manager_id = m.emp_id                --> … who report to them.
  )                                              --> Dev fails: Gus earns 130000 > 120000.
ORDER BY m.emp_id;                               --> Stable order.
`,
  expected: `name
Ada
Ben
Cara`,
  demos: [{ label: 'ALL / ANY over an empty set and over a NULL', sql: `SELECT 5 < ALL (SELECT 1 WHERE false) AS all_of_empty,\n       5 > ANY (SELECT 1 WHERE false) AS any_of_empty,\n       3 < ALL (VALUES (5), (NULL)) AS all_with_null,\n       3 < ANY (VALUES (5), (NULL)) AS any_with_null;`, note: 'ALL of nothing is TRUE, ANY of nothing is FALSE. With a NULL present, ALL can only be FALSE or NULL (never TRUE); ANY is TRUE as soon as one value qualifies.' }],
  wrong: [{ sql: `SELECT m.name FROM employees m WHERE m.salary > ALL (SELECT r.salary FROM employees r WHERE r.manager_id = m.emp_id) ORDER BY m.emp_id;`, why: 'Everybody without reports has an empty subquery, and <code>x &gt; ALL (nothing)</code> is TRUE: eight non-managers appear.', expected: `name\nAda\nBen\nCara\nEli\nFay\nGus\nHana\nIvan\nJo\nKim\nLou` }],
  mistakes: [`<code>x &lt;&gt; ALL (…)</code> is the same as <code>NOT IN</code>, with the same NULL trap. <code>x = ANY (…)</code> is the same as <code>IN</code>.`,
    `<code>salary &gt; (SELECT MAX(r.salary) …)</code> looks equivalent but is <b>not</b> for the empty case: MAX of nothing is NULL, so non-managers drop out. Here that happens to be what we want, so the MAX version needs no EXISTS. Know which behaviour you are relying on.`],
  tryit: [
    { q: 'Write it with <code>MAX</code> instead of ALL (no EXISTS needed, why?).', sql: `SELECT m.name FROM employees m WHERE m.salary > (SELECT MAX(r.salary) FROM employees r WHERE r.manager_id = m.emp_id) ORDER BY m.emp_id;`, expected: `name\nAda\nBen\nCara`, hint: 'For a non-manager the MAX is NULL, the comparison is NULL, and WHERE drops the row.' },
    { q: 'Managers who earn less than <b>at least one</b> report (<code>ANY</code>).', sql: `SELECT m.name FROM employees m WHERE m.salary < ANY (SELECT r.salary FROM employees r WHERE r.manager_id = m.emp_id) ORDER BY m.emp_id;`, expected: `name\nDev` },
  ],
});

// ===================================================================== IN / EXISTS
SQ.add({
  id: 't3-manager-left', group: 't3:exists', title: 'Employees whose manager left the company (NOT EXISTS)', level: 'easy',
  links: { lc: { n: 1978, slug: 'employees-whose-manager-left-the-company', label: 'same pattern' } },
  prompt: `<p>When a manager leaves, their row is deleted but the reports keep the old <code>manager_id</code>. Return <code>emp_id, name</code> of employees whose manager has left. (The original problem also filters on salary.)</p>`,
  idea: `<p>"Manager has left" = the employee <b>has</b> a manager id, and <b>no</b> employee row has that id: an anti-join, written with <code>NOT EXISTS</code>.</p>
    <p>The <code>manager_id IS NOT NULL</code> line matters: for Ada (the CEO, no manager at all) the subquery finds nothing, so NOT EXISTS is TRUE and she would be reported as "manager left".</p>`,
  sql: String.raw`
SELECT e.emp_id, e.name                --> Who is affected.
FROM employees e                       --> Each employee …
WHERE e.manager_id IS NOT NULL         --> … who has a manager id at all …
  AND NOT EXISTS (                     --> … and no row exists …
    SELECT 1 FROM employees m          --> … in employees …
    WHERE m.emp_id = e.manager_id      --> … with that manager's id.
  );                                   --> Lou's manager 99 is gone.
`,
  expected: `emp_id | name
12 | Lou`,
  rows: { label: 'Per row', from: 'employees', show: 'emp_id, name, manager_id', order: 'emp_id', note: 'Ada has no manager: the EXISTS test is FALSE for her too, which is why the solution also requires manager_id IS NOT NULL.',
    exprs: [{ sql: 'EXISTS (SELECT 1 FROM employees m WHERE m.emp_id = employees.manager_id)', label: 'manager row exists' }] },
  wrong: [{ sql: `SELECT e.emp_id, e.name FROM employees e WHERE NOT EXISTS (SELECT 1 FROM employees m WHERE m.emp_id = e.manager_id);`, why: 'Ada has no manager (NULL): the subquery finds no row, NOT EXISTS is TRUE, and she is reported as if her manager had left.', expected: `emp_id | name\n1 | Ada\n12 | Lou` }],
  tryit: [{ q: 'Write it with <code>NOT IN</code>. Why does Ada disappear without an explicit IS NOT NULL test?', sql: `SELECT emp_id, name FROM employees WHERE manager_id NOT IN (SELECT emp_id FROM employees);`, expected: `emp_id | name\n12 | Lou`, hint: '<code>NULL NOT IN (…)</code> is NULL, so rows with a NULL manager_id are dropped. NOT IN is safe here because the subquery column (a primary key) has no NULLs.' }],
});

SQ.add({
  id: 't3-shared-salary', group: 't3:exists', title: 'Shared salary, unique (department, hire year): IN with GROUP BY subqueries and row values', level: 'medium',
  links: { lc: { n: 585, slug: 'investments-in-2016', label: 'same pattern' } },
  prompt: `<p>Sum the salaries of employees who (1) have the <b>same salary</b> as at least one other employee, and (2) are the <b>only</b> person hired in their department in their hire year. Return it as <code>total</code>.</p>`,
  idea: `<p>Each condition is about a <b>group</b> the row belongs to, so compute each set with GROUP BY … HAVING in a subquery, then test membership with <code>IN</code>. For two columns at once, compare a <b>row value</b>: <code>(dept, year) IN (SELECT dept, year …)</code>.</p>
    <p>Condition 1 leaves Dev, Eli (120000) and Hana, Ivan (90000). Each of them is the only hire of their department in their year, so all four count.</p>`,
  sql: String.raw`
SELECT SUM(e.salary) AS total                                     --> One total over the qualifying rows.
FROM employees e                                                  --> Each employee …
WHERE e.salary IN (                                               --> … whose salary is in the set of …
  SELECT salary FROM employees                                    --> … salaries …
  GROUP BY salary HAVING COUNT(*) > 1                             --> … that occur more than once …
)                                                                 --> (120000 and 90000)
  AND (e.dept, EXTRACT(YEAR FROM e.hired_on)) IN (                --> … and whose (dept, year) pair is in …
  SELECT dept, EXTRACT(YEAR FROM hired_on) FROM employees         --> … the set of pairs …
  GROUP BY 1, 2 HAVING COUNT(*) = 1                               --> … that occur exactly once.
);                                                                --> Dev + Eli + Hana + Ivan.
`,
  expected: `total
420000`,
  wrong: [{ sql: `SELECT SUM(e.salary) AS total FROM employees e WHERE e.salary IN (SELECT salary FROM employees GROUP BY salary HAVING COUNT(*) > 1) AND EXTRACT(YEAR FROM e.hired_on) IN (SELECT EXTRACT(YEAR FROM hired_on) FROM employees GROUP BY 1 HAVING COUNT(*) = 1);`, why: 'Tests the year alone: Eli (2019) shares his year with Lou in Support, and Hana (2020) with Gus, so both are wrongly rejected. The condition is about the <b>pair</b>.', expected: `total\n210000` }],
  mistakes: [`<code>dept IN (…) AND year IN (…)</code> tests the two columns separately. It is a different question from "the pair is unique": compare the pair as a row value.`,
    `Kim's NULL department never equals anything, so the row-value IN can never be TRUE for her (she is not in condition 1 anyway).`],
  tryit: [{ q: 'Preview of Tier 4: compute both group sizes with <code>COUNT(*) OVER (PARTITION BY …)</code> and filter one level up.', sql: `SELECT SUM(salary) AS total FROM (SELECT *, COUNT(*) OVER (PARTITION BY salary) AS same_salary, COUNT(*) OVER (PARTITION BY dept, EXTRACT(YEAR FROM hired_on)) AS same_year FROM employees) t WHERE same_salary > 1 AND same_year = 1;`, expected: `total\n420000` }],
});

// ===================================================================== correlated subqueries
SQ.add({
  id: 't3-dept-highest', group: 't3:corr', title: 'Highest salary in each department (row-value IN), and the NULL group', level: 'medium',
  links: { lc: { n: 184, slug: 'department-highest-salary', label: 'same pattern' } },
  prompt: `<p>Return <code>dept, name, salary</code> for the top earner(s) of every department (all of them if several share the top salary).</p>`,
  idea: `<p>"Top earner per group" is two steps: find each department's maximum, then find the employees who have it. The subquery computes <code>(dept, MAX(salary))</code> pairs; the outer query keeps rows whose own pair is in that set. Ties would come for free: two employees with the department's top salary would both match.</p>
    <p>Kim has no department. GROUP BY makes a NULL group, so the subquery does return <code>(NULL, 65000)</code>, but <code>(NULL, 65000) IN (…)</code> compares NULL = NULL, which is never TRUE. She disappears silently; the RANK try-it keeps her.</p>`,
  sql: String.raw`
SELECT e.dept, e.name, e.salary                 --> Department and employee.
FROM employees e                                --> Each employee …
WHERE (e.dept, e.salary) IN (                   --> … kept if its (dept, salary) pair is …
  SELECT dept, MAX(salary)                      --> … one of the (dept, top salary) pairs.
  FROM employees GROUP BY dept                  --> One pair per department (NULL included).
);                                              --> Kim's (NULL, 65000) never compares equal.
`,
  expected: `dept | name | salary
Exec | Ada | 250000
Eng | Ben | 180000
Sales | Cara | 150000
Support | Lou | 55000`,
  wrong: [{ sql: `SELECT dept, name, MAX(salary) FROM employees GROUP BY dept;`, why: 'After grouping there is one row per department; which <code>name</code> should it show? PostgreSQL refuses. (Old MySQL silently picked an arbitrary one.)', error: 'must appear in the GROUP BY clause' }],
  tryit: [
    { q: 'Correlated version: the employee\'s salary equals the maximum <b>of their department</b>.', sql: `SELECT e.dept, e.name, e.salary FROM employees e WHERE e.salary = (SELECT MAX(x.salary) FROM employees x WHERE x.dept = e.dept);`, expected: `dept | name | salary\nExec | Ada | 250000\nEng | Ben | 180000\nSales | Cara | 150000\nSupport | Lou | 55000` },
    { q: 'Preview of Tier 4: <code>RANK()</code> per department, keep rank 1. Who appears now?', sql: `SELECT dept, name, salary FROM (SELECT dept, name, salary, RANK() OVER (PARTITION BY dept ORDER BY salary DESC) AS rk FROM employees) t WHERE rk = 1;`, expected: `dept | name | salary\nEng | Ben | 180000\nExec | Ada | 250000\nSales | Cara | 150000\nSupport | Lou | 55000\nNULL | Kim | 65000`, hint: 'PARTITION BY groups NULLs together (like GROUP BY) and nothing compares them with =, so Kim is the top of the NULL partition.' },
  ],
});

SQ.add({
  id: 't3-price-at-date', group: 't3:corr', title: 'Selling price on a given date (correlated ORDER BY … LIMIT 1)', level: 'medium',
  links: { lc: { n: 1164, slug: 'product-price-at-a-given-date', label: 'same pattern' } },
  prompt: `<p>What did each product sell for <b>before 1 February 2024</b>? Use the <code>unit_price</code> of its latest sale before that date; products not sold by then use their list <code>price</code>. Return <code>product_id, price</code> for every product.</p>`,
  idea: `<p>For each product: "the latest sale before the date", a correlated subquery with <code>ORDER BY ordered_at DESC LIMIT 1</code>. If there is none, the scalar subquery is NULL, and <code>COALESCE(…, p.price)</code> supplies the fallback. The outer query must list <b>every</b> product, so it starts from products, not from the filtered sales.</p>
    <p>The Laptop shows 1100: its January price, not today's 1200. The Lamp was never sold and has no list price, so it stays NULL.</p>`,
  sql: String.raw`
SELECT p.product_id,                                        --> Every product …
       COALESCE((SELECT oi.unit_price                       --> … with the price charged on …
                 FROM order_items oi                        --> … its order lines …
                 JOIN orders o ON o.order_id = oi.order_id  --> … (with the order time) …
                 WHERE oi.product_id = p.product_id         --> … for this product only …
                   AND o.ordered_at < DATE '2024-02-01'     --> … before the date …
                 ORDER BY o.ordered_at DESC                 --> … latest first …
                 LIMIT 1), p.price) AS price                --> … just one. Not sold yet → NULL → list price.
FROM products p                                             --> One row per product.
ORDER BY p.product_id;                                      --> Required order.
`,
  expected: `product_id | price
1 | 1100.00
2 | 25.00
3 | 300.00
4 | 150.00
5 | 5.00
6 | 2.00
7 | 300.00
8 | NULL`,
  rows: { label: 'Per row', from: 'products', show: 'product_id, name, price', order: 'product_id', note: 'The subquery runs once per product. The Chair and the Monitor were first sold in February, so it finds nothing (NULL) and COALESCE falls back to the list price.',
    exprs: [{ sql: `SELECT oi.unit_price FROM order_items oi JOIN orders o ON o.order_id = oi.order_id WHERE oi.product_id = products.product_id AND o.ordered_at < DATE '2024-02-01' ORDER BY o.ordered_at DESC LIMIT 1`, label: 'latest price before the date' }] },
  wrong: [{ sql: `SELECT oi.product_id, oi.unit_price AS price FROM order_items oi JOIN orders o ON o.order_id = oi.order_id WHERE (oi.product_id, o.ordered_at) IN (SELECT oi2.product_id, MAX(o2.ordered_at) FROM order_items oi2 JOIN orders o2 ON o2.order_id = oi2.order_id WHERE o2.ordered_at < DATE '2024-02-01' GROUP BY oi2.product_id) ORDER BY oi.product_id;`, why: 'Correct for products sold by the date, but the Chair, Monitor and Lamp are filtered out entirely instead of getting their list price.', expected: `product_id | price\n1 | 1100.00\n2 | 25.00\n3 | 300.00\n5 | 5.00\n6 | 2.00` }],
  tryit: [{ q: 'Write it with <code>LEFT JOIN LATERAL</code>.', sql: `SELECT p.product_id, COALESCE(l.unit_price, p.price) AS price FROM products p LEFT JOIN LATERAL (SELECT oi.unit_price FROM order_items oi JOIN orders o ON o.order_id = oi.order_id WHERE oi.product_id = p.product_id AND o.ordered_at < DATE '2024-02-01' ORDER BY o.ordered_at DESC LIMIT 1) l ON true ORDER BY p.product_id;`, expected: `product_id | price\n1 | 1100.00\n2 | 25.00\n3 | 300.00\n4 | 150.00\n5 | 5.00\n6 | 2.00\n7 | 300.00\n8 | NULL` }],
  perf: `With an index on <code>order_items (product_id)</code> and one on <code>orders (order_id)</code> each subquery call is a few index probes. Without indexes it scans both tables once per product.`,
});

SQ.add({
  id: 't3-corr-vs-join', group: 't3:corr', title: 'Order count and last order per customer: correlated subqueries vs one join', level: 'medium',
  prompt: `<p>For every customer return <code>name</code>, the number of orders (0 if none) and the time of the last order, ordered by customer_id.</p>`,
  idea: `<p>Two correlated subqueries in SELECT (one for the count, one for the max) are easy to write, but each is a separate lookup <b>per customer</b>. Pre-aggregating orders once (one row per customer) and LEFT JOINing gives the same answer with one pass over orders.</p>
    <p>The <b>Per row</b> tab shows the correlated version: two subqueries evaluated for every customer. The two demos show PostgreSQL's plans: the correlated version contains <code>SubPlan</code> nodes; the join version joins once against an aggregate.</p>`,
  sql: String.raw`
SELECT c.name,                                     --> Customer …
       COALESCE(o.n, 0) AS orders,                 --> … order count (no orders → NULL → 0) …
       o.last_order                                --> … and last order time (NULL if none).
FROM customers c                                   --> Every customer survives …
LEFT JOIN (SELECT customer_id, COUNT(*) AS n,      --> … joined to orders pre-aggregated …
                  MAX(ordered_at) AS last_order    --> … (count and latest time together) …
           FROM orders GROUP BY customer_id) o     --> … to one row per customer.
       ON o.customer_id = c.customer_id            --> 1:1 join, no fan-out.
ORDER BY c.customer_id;                            --> Stable order.
`,
  expected: `name | orders | last_order
Ana Silva | 4 | 2024-06-02 09:45:00
Ben Okafor | 2 | 2024-02-20 14:10:00
Chen Wei | 5 | 2024-03-10 19:00:00
Dana Cruz | 1 | 2024-03-01 11:00:00
Eve Martin | 2 | 2024-04-11 17:25:00
Finn Berg | 1 | 2024-03-10 13:30:00
Gia Rossi | 2 | 2024-06-05 21:10:00
Hugo Lima | 0 | NULL
eve martin | 1 | 2024-04-02 10:00:00
Jon Park | 1 | 2024-04-15 12:40:00
Kai Mori | 0 | NULL
Lena Vogt | 0 | NULL`,
  rows: { label: 'Per row', from: 'customers', show: 'customer_id, name', order: 'customer_id', note: 'The correlated version runs both subqueries once per customer. With 1 million customers that is 2 million lookups; the join version aggregates orders in one pass.',
    exprs: [{ sql: 'SELECT COUNT(*) FROM orders o WHERE o.customer_id = customers.customer_id', label: 'subquery 1: count' }, { sql: 'SELECT MAX(ordered_at) FROM orders o WHERE o.customer_id = customers.customer_id', label: 'subquery 2: last order' }] },
  demos: [
    { label: 'Plan of the correlated version', sql: `EXPLAIN (COSTS OFF)\nSELECT c.name, (SELECT COUNT(*) FROM orders o WHERE o.customer_id = c.customer_id) AS orders,\n       (SELECT MAX(ordered_at) FROM orders o WHERE o.customer_id = c.customer_id) AS last_order\nFROM customers c ORDER BY c.customer_id;`, note: 'Each SubPlan is executed per customer row.' },
    { label: 'Plan of the join version', sql: `EXPLAIN (COSTS OFF)\nSELECT c.name, COALESCE(o.n, 0) AS orders, o.last_order FROM customers c LEFT JOIN (SELECT customer_id, COUNT(*) AS n, MAX(ordered_at) AS last_order FROM orders GROUP BY customer_id) o ON o.customer_id = c.customer_id ORDER BY c.customer_id;`, note: 'orders is aggregated once, then joined. (On tiny tables the planner may choose any join type; the shape is what matters.)' },
  ],
  tryit: [{ q: 'Write the correlated version and check it gives the same rows.', sql: `SELECT c.name, (SELECT COUNT(*) FROM orders o WHERE o.customer_id = c.customer_id) AS orders, (SELECT MAX(ordered_at) FROM orders o WHERE o.customer_id = c.customer_id) AS last_order FROM customers c ORDER BY c.customer_id;`, expected: `name | orders | last_order\nAna Silva | 4 | 2024-06-02 09:45:00\nBen Okafor | 2 | 2024-02-20 14:10:00\nChen Wei | 5 | 2024-03-10 19:00:00\nDana Cruz | 1 | 2024-03-01 11:00:00\nEve Martin | 2 | 2024-04-11 17:25:00\nFinn Berg | 1 | 2024-03-10 13:30:00\nGia Rossi | 2 | 2024-06-05 21:10:00\nHugo Lima | 0 | NULL\neve martin | 1 | 2024-04-02 10:00:00\nJon Park | 1 | 2024-04-15 12:40:00\nKai Mori | 0 | NULL\nLena Vogt | 0 | NULL`, hint: 'COUNT in a scalar subquery returns 0 (not NULL) for a customer with no orders, so no COALESCE is needed there.' }],
  perf: `Rule of thumb: correlated subqueries are fine when the outer side is small (a page of 20 rows) and the inner lookup is indexed. For whole-table reports, aggregate once and join. A LATERAL join computing both values in one subquery halves the lookups of the correlated version.`,
});

// ===================================================================== CTEs
SQ.add({
  id: 't3-salary-categories', group: 't3:cte', title: 'Count salary categories, zeros included (CTE of labels + LEFT JOIN)', level: 'medium',
  links: { lc: { n: 1907, slug: 'count-salary-categories', label: 'same pattern' } },
  prompt: `<p>Count employees per salary category: <code>'Low'</code> (&lt; 80000), <code>'Average'</code> (80000 to 150000 inclusive), <code>'High'</code> (up to 300000), <code>'Top'</code> (above 300000). All four categories must appear, even with 0, in that order.</p>`,
  idea: `<p>Grouping the employees by a CASE label only produces categories that have at least one employee. To guarantee all four, build the list of categories yourself (a CTE over <code>VALUES</code>, with a sort key) and LEFT JOIN the labelled employees to it: the "dimension first, then facts" pattern from Tier 2, with CTEs naming each step.</p>`,
  sql: String.raw`
WITH cats(category, pos) AS (                             --> Step 1: the categories that must appear …
  VALUES ('Low', 1), ('Average', 2), ('High', 3), ('Top', 4)  --> … written out as a tiny table, with a sort key.
),
labelled AS (                                             --> Step 2: each employee with their category.
  SELECT CASE WHEN salary < 80000 THEN 'Low'              --> Below 80000.
              WHEN salary <= 150000 THEN 'Average'        --> 80000–150000 (the first WHEN already failed).
              WHEN salary <= 300000 THEN 'High'           --> Up to 300000.
              ELSE 'Top' END AS category                  --> Above 300000.
  FROM employees                                          --> One row per employee.
)
SELECT c.category,                                        --> Every category …
       COUNT(l.category) AS employees                     --> … counting only real matches (0 for none).
FROM cats c                                               --> Start from the category list …
LEFT JOIN labelled l ON l.category = c.category           --> … and attach the employees.
GROUP BY c.category, c.pos                                --> One row per category.
ORDER BY c.pos;                                           --> In the defined order.
`,
  expected: `category | employees
Low | 3
Average | 7
High | 2
Top | 0`,
  wrong: [{ sql: `SELECT CASE WHEN salary < 80000 THEN 'Low' WHEN salary <= 150000 THEN 'Average' WHEN salary <= 300000 THEN 'High' ELSE 'Top' END AS category, COUNT(*) AS employees FROM employees GROUP BY 1;`, why: 'Groups only exist for categories that have rows, so "Top" (0 employees) is missing.', expected: `category | employees\nLow | 3\nAverage | 7\nHigh | 2` }],
  tryit: [{ q: 'Single-row queries glued with <code>UNION ALL</code> (each aggregate always returns one row).', sql: `SELECT 'Low' AS category, COUNT(*) AS employees FROM employees WHERE salary < 80000\nUNION ALL SELECT 'Average', COUNT(*) FROM employees WHERE salary BETWEEN 80000 AND 150000\nUNION ALL SELECT 'High', COUNT(*) FROM employees WHERE salary > 150000 AND salary <= 300000\nUNION ALL SELECT 'Top', COUNT(*) FROM employees WHERE salary > 300000;`, expected: `category | employees\nLow | 3\nAverage | 7\nHigh | 2\nTop | 0` }],
});

SQ.add({
  id: 't3-cte-staging', group: 't3:cte', title: 'Month-over-month revenue change (chained CTEs)', level: 'medium',
  prompt: `<p>Return each month that has orders, its revenue (from order lines), the previous <b>calendar</b> month's revenue (NULL if that month had no orders) and the percentage change rounded to 1 decimal.</p>`,
  idea: `<p>Break the problem into named steps, each a CTE that reads the one before: <b>monthly</b> totals → <b>compared</b> (each month joined to the month before it) → the final SELECT computes the percentage. Each CTE can be run and checked on its own: the Pipeline tab starts with one stage per CTE.</p>
    <p>"Previous calendar month" is a join on <code>month - INTERVAL '1 month'</code>. May has no orders, so June's previous revenue is NULL. The try-it shows how a <code>LAG</code> version (Tier 4) quietly compares June with April instead.</p>`,
  sql: String.raw`
WITH monthly AS (                                             --> Step 1: one row per month.
  SELECT DATE_TRUNC('month', o.ordered_at)::date AS month,     --> First day of the month, as a date.
         SUM(oi.qty * oi.unit_price) AS revenue                --> Revenue of that month.
  FROM orders o JOIN order_items oi ON oi.order_id = o.order_id  --> Every order line with its order's time.
  GROUP BY 1                                                   --> Group by the first output column.
),
compared AS (                                                 --> Step 2: attach last month's revenue.
  SELECT cur.month, cur.revenue, prev.revenue AS prev_revenue  --> This month and the previous one.
  FROM monthly cur                                             --> Every month with orders …
  LEFT JOIN monthly prev                                       --> … joined to the same CTE again …
         ON prev.month = cur.month - INTERVAL '1 month'        --> … one calendar month earlier (NULL if absent).
)
SELECT month, revenue, prev_revenue,                          --> Step 3: present.
       ROUND(100.0 * (revenue - prev_revenue) / prev_revenue, 1) AS pct_change  --> Change in percent.
FROM compared                                                 --> Read the previous step.
ORDER BY month;                                               --> Chronological.
`,
  expected: `month | revenue | prev_revenue | pct_change
2024-01-01 | 1540.00 | NULL | NULL
2024-02-01 | 2425.00 | 1540.00 | 57.5
2024-03-01 | 2630.00 | 2425.00 | 8.5
2024-04-01 | 1275.00 | 2630.00 | -51.5
2024-06-01 | 495.00 | NULL | NULL`,
  mistakes: [`With integer columns, <code>100 * (revenue - prev) / prev</code> does integer division. Multiply by <code>100.0</code> first (here revenue is numeric, so it is safe either way).`,
    `Comparing month numbers (<code>EXTRACT(MONTH …) - 1</code>) breaks at January. Use date arithmetic.`],
  tryit: [{ q: 'Tier 4 preview: the same with <code>LAG</code>. Which row differs, and why?', sql: `WITH monthly AS (SELECT DATE_TRUNC('month', o.ordered_at)::date AS month, SUM(oi.qty * oi.unit_price) AS revenue FROM orders o JOIN order_items oi ON oi.order_id = o.order_id GROUP BY 1)\nSELECT month, revenue, LAG(revenue) OVER (ORDER BY month) AS prev_revenue FROM monthly ORDER BY month;`, expected: `month | revenue | prev_revenue\n2024-01-01 | 1540.00 | NULL\n2024-02-01 | 2425.00 | 1540.00\n2024-03-01 | 2630.00 | 2425.00\n2024-04-01 | 1275.00 | 2630.00\n2024-06-01 | 495.00 | 1275.00`, hint: 'LAG takes the previous <b>row</b>. May has no row, so June is compared with April. Fill missing months with a date spine first (section 4) if gaps matter.' }],
});

SQ.add({
  id: 't3-materialized', group: 't3:cte', title: 'CTE inlining: MATERIALIZED vs NOT MATERIALIZED', level: 'medium',
  prompt: `<p>Using a CTE of recent orders (from 2024-02-01), return customer 1's recent orders. Then compare how PostgreSQL executes the CTE with and without <code>MATERIALIZED</code>.</p>`,
  idea: `<p>Since PostgreSQL 12, a CTE that is referenced <b>once</b> and has no side effects is <b>inlined</b>: the planner treats it like a subquery and pushes the outer <code>customer_id = 1</code> filter into it, so an index on customer_id could be used. <code>AS MATERIALIZED</code> forces the old behaviour: compute the whole CTE first, store it, then filter the stored rows (a "CTE Scan").</p>
    <p>Run the two plan demos. On these tiny tables both are fast; the difference is the plan <b>shape</b>: one scan with both conditions vs a CTE Scan with the filter applied afterwards.</p>`,
  sql: String.raw`
WITH recent AS (                                  --> A named step: recent orders …
  SELECT * FROM orders                            --> … all columns …
  WHERE ordered_at >= DATE '2024-02-01'           --> … placed from February on.
)
SELECT order_id, status                           --> Only what we need.
FROM recent                                       --> Read the CTE (inlined by PostgreSQL 12+) …
WHERE customer_id = 1                             --> … this filter is pushed into it.
ORDER BY order_id;                                --> Stable order.
`,
  expected: `order_id | status
105 | cancelled
120 | shipped`,
  demos: [
    { label: 'Plan: default (inlined, same as NOT MATERIALIZED)', sql: `EXPLAIN (COSTS OFF)\nWITH recent AS NOT MATERIALIZED (SELECT * FROM orders WHERE ordered_at >= DATE '2024-02-01')\nSELECT order_id, status FROM recent WHERE customer_id = 1 ORDER BY order_id;`, note: 'No CTE node: both conditions are applied in the same scan of orders.' },
    { label: 'Plan: MATERIALIZED', sql: `EXPLAIN (COSTS OFF)\nWITH recent AS MATERIALIZED (SELECT * FROM orders WHERE ordered_at >= DATE '2024-02-01')\nSELECT order_id, status FROM recent WHERE customer_id = 1 ORDER BY order_id;`, note: 'The CTE is computed in full first; "CTE Scan on recent" then filters customer_id = 1 over the stored rows.' },
  ],
  mistakes: [`Before PostgreSQL 12, every CTE was an "optimization fence" (always materialized). Old advice like "CTEs are slow" comes from that.`,
    `A CTE referenced <b>twice</b> is materialized by default (computed once, read twice). Add <code>NOT MATERIALIZED</code> only if inlining each use is cheaper.`],
  dialects: [`SQL Server and Snowflake inline CTEs (a CTE referenced twice may be computed twice). MySQL 8 materializes or merges depending on the optimizer. BigQuery may evaluate a CTE once per reference. <code>MATERIALIZED</code> is PostgreSQL-specific syntax; elsewhere use a temp table to force a single evaluation.`],
  tryit: [{ q: 'Add <code>MATERIALIZED</code> and confirm the rows are the same (only the plan changes).', sql: `WITH recent AS MATERIALIZED (SELECT * FROM orders WHERE ordered_at >= DATE '2024-02-01') SELECT order_id, status FROM recent WHERE customer_id = 1 ORDER BY order_id;`, expected: `order_id | status\n105 | cancelled\n120 | shipped` }],
});

// ===================================================================== recursive CTEs
SQ.add({
  id: 't3-org-chart', group: 't3:ex', example: true, title: 'Org chart with depth and path (recursive CTE)', level: 'medium',
  prompt: `<p>List everyone reachable from the CEO with their <b>depth</b> below the CEO (CEO = 0) and their reporting <b>path</b> (<code>Ada &gt; Ben &gt; Dev</code>), sorted so each person appears under their manager.</p>`,
  idea: `<p>A recursive CTE has two parts joined by <code>UNION ALL</code>:</p>
    <ol><li><b>Anchor</b>: runs once and produces the starting rows (the CEO).</li>
    <li><b>Recursive part</b>: refers to the CTE itself and runs repeatedly. Each round it sees <b>only the rows produced by the previous round</b> and finds their direct reports. When a round produces no rows, recursion stops.</li></ol>
    <p>The <b>Recursion</b> tab shows each round as a band: round 0 is the anchor, round 1 the CEO's reports, and so on. Sorting by the path string puts every subtree under its root. Lou is missing: his manager 99 is not in the table, so no round ever reaches him.</p>`,
  sql: String.raw`
WITH RECURSIVE chain AS (                              --> RECURSIVE lets the CTE refer to itself.
  SELECT emp_id, name, manager_id,                     --> Anchor: the starting rows …
         0 AS depth,                                   --> … at depth 0 …
         CAST(name AS text) AS path                    --> … path = own name (type fixed for all rounds).
  FROM employees WHERE manager_id IS NULL              --> … i.e. the CEO.
  UNION ALL                                            --> Append each round's rows.
  SELECT e.emp_id, e.name, e.manager_id,               --> Recursive part: the next level …
         c.depth + 1,                                  --> … one deeper than their manager …
         c.path || ' > ' || e.name                     --> … manager's path plus own name …
  FROM employees e                                     --> … found among employees …
  JOIN chain c ON e.manager_id = c.emp_id              --> … whose manager was produced in the PREVIOUS round.
)
SELECT depth, name, path                               --> Use the CTE like a table.
FROM chain                                             --> All rounds together.
ORDER BY path;                                         --> Each subtree sorts under its root.
`,
  expected: `depth | name | path
0 | Ada | Ada
1 | Ben | Ada > Ben
2 | Dev | Ada > Ben > Dev
3 | Fay | Ada > Ben > Dev > Fay
3 | Gus | Ada > Ben > Dev > Gus
2 | Eli | Ada > Ben > Eli
2 | Kim | Ada > Ben > Kim
1 | Cara | Ada > Cara
2 | Hana | Ada > Cara > Hana
2 | Ivan | Ada > Cara > Ivan
2 | Jo | Ada > Cara > Jo`,
  recursive: { cte: 'chain', level: 'depth', order: 'name' },
  mistakes: [`<code>UNION</code> instead of <code>UNION ALL</code> removes duplicate rows each round (extra work, and only stops cycles when whole rows repeat).`,
    `Type mismatch between the anchor and the recursive part ("recursive query … column 5 has type character varying in non-recursive term but type text overall"): cast in the anchor.`,
    `Sorting a path string works for display; for a robust sibling order build an array path (<code>ARRAY[emp_id]</code>, <code>path || e.emp_id</code>) and sort by it.`],
  dialects: [`SQL Server and Oracle write <code>WITH chain AS (…)</code> without RECURSIVE (Oracle also has <code>CONNECT BY</code>). MySQL 8, SQLite, BigQuery, Snowflake: <code>WITH RECURSIVE</code>. SQL Server limits recursion to 100 levels by default (<code>OPTION (MAXRECURSION n)</code>).`],
  tryit: [
    { q: 'Everyone in Cara\'s subtree (Cara included): change only the anchor.', sql: `WITH RECURSIVE sub AS (SELECT emp_id, name FROM employees WHERE emp_id = 3 UNION ALL SELECT e.emp_id, e.name FROM employees e JOIN sub s ON e.manager_id = s.emp_id) SELECT name FROM sub ORDER BY emp_id;`, expected: `name\nCara\nHana\nIvan\nJo` },
    { q: 'Walk <b>up</b>: Fay\'s chain of managers to the top (flip the join direction).', sql: `WITH RECURSIVE up AS (SELECT emp_id, name, manager_id, 0 AS lvl FROM employees WHERE emp_id = 6 UNION ALL SELECT e.emp_id, e.name, e.manager_id, u.lvl + 1 FROM employees e JOIN up u ON e.emp_id = u.manager_id) SELECT name FROM up ORDER BY lvl;`, expected: `name\nFay\nDev\nBen\nAda` },
  ],
  perf: `Each round is one join between the previous round's rows and employees: index <code>employees(manager_id)</code> for walking down; the primary key covers walking up. Depth, not table size, sets the number of rounds.`,
});

SQ.add({
  id: 't3-date-spine', group: 't3:rec', title: 'Orders per month with the empty month filled (recursive date spine)', level: 'medium',
  prompt: `<p>Return the number of orders in <b>every</b> month from January to June 2024, with 0 for months without orders.</p>`,
  idea: `<p>You cannot GROUP BY months that have no rows (May). Generate the months first, a "date spine", then LEFT JOIN the facts. A recursive CTE generates a series: the anchor is the first month, each round adds one month, and the WHERE in the recursive part stops it.</p>
    <p><code>date + interval</code> is a timestamp, but the anchor is a date: cast back with <code>::date</code> or the two parts of the CTE disagree on the column type.</p>`,
  sql: String.raw`
WITH RECURSIVE months AS (                              --> Generate the calendar.
  SELECT DATE '2024-01-01' AS month, 1 AS n             --> Anchor: the first month (n counts rounds).
  UNION ALL                                             --> Then repeatedly …
  SELECT (month + INTERVAL '1 month')::date, n + 1      --> … add one month to the previous round's row …
  FROM months                                           --> … (the CTE itself) …
  WHERE month < DATE '2024-06-01'                       --> … until June is reached (stop condition).
)
SELECT m.month, COUNT(o.order_id) AS orders             --> Every month; matched orders only → 0 for May.
FROM months m                                           --> Start from the complete calendar …
LEFT JOIN orders o                                      --> … attach the orders …
       ON o.ordered_at >= m.month                       --> … placed from the first of the month …
      AND o.ordered_at < m.month + INTERVAL '1 month'   --> … up to the next month (half-open).
GROUP BY m.month                                        --> One row per month.
ORDER BY m.month;                                       --> Chronological.
`,
  expected: `month | orders
2024-01-01 | 3
2024-02-01 | 4
2024-03-01 | 7
2024-04-01 | 3
2024-05-01 | 0
2024-06-01 | 3`,
  recursive: { cte: 'months', level: 'n', stopNote: 'The round that would produce 2024-07-01 starts from June, which fails month &lt; 2024-06-01, so it is empty and recursion stops.' },
  wrong: [{ sql: `WITH RECURSIVE months AS (SELECT DATE '2024-01-01' AS month UNION ALL SELECT month + INTERVAL '1 month' FROM months WHERE month < DATE '2024-06-01') SELECT * FROM months;`, why: 'The anchor produces a <code>date</code>, the recursive part a <code>timestamp</code>.', error: 'recursive query "months" column 1 has type date in non-recursive term but type timestamp without time zone overall' }],
  mistakes: [`Forgetting the stop condition creates an infinite loop (PostgreSQL runs until it is cancelled or out of memory). Put it in the recursive part's WHERE.`,
    `<code>COUNT(*)</code> instead of <code>COUNT(o.order_id)</code> would count 1 for May (Tier 2's LEFT JOIN rule).`],
  dialects: [`PostgreSQL has <code>generate_series(start, stop, step)</code>; BigQuery <code>GENERATE_DATE_ARRAY</code> + UNNEST; Snowflake <code>GENERATOR</code> + <code>ROW_NUMBER</code> (or a calendar table); SQL Server 2022 <code>GENERATE_SERIES</code> (integers). Many teams keep a permanent <b>calendar table</b>.`],
  tryit: [{ q: 'Same result with <code>generate_series</code>.', sql: `SELECT m::date AS month, COUNT(o.order_id) AS orders FROM generate_series(DATE '2024-01-01', DATE '2024-06-01', INTERVAL '1 month') AS m LEFT JOIN orders o ON o.ordered_at >= m AND o.ordered_at < m + INTERVAL '1 month' GROUP BY m ORDER BY m;`, expected: `month | orders\n2024-01-01 | 3\n2024-02-01 | 4\n2024-03-01 | 7\n2024-04-01 | 3\n2024-05-01 | 0\n2024-06-01 | 3` }],
});

SQ.add({
  id: 't3-subtree-payroll', group: 't3:rec', title: 'Payroll under each manager, at any depth (recursion with a carried root)', level: 'hard',
  prompt: `<p>For every manager, return the number of people below them <b>at any depth</b> and the total salary of those people (<code>name, people, payroll</code>), ordered by emp_id.</p>`,
  idea: `<p>Walk down from <b>every</b> employee at once, carrying the starting employee along as <code>root</code>: the anchor makes one row per employee (root = themself, level 0); each round adds the reports of the previous round's people, with the same root. Afterwards, every (root, person below) pair exists once, so a GROUP BY root adds up each subtree.</p>
    <p>This is the same idea as a bill of materials ("total parts below each assembly"): carry what you need through the recursion, aggregate at the end.</p>`,
  sql: String.raw`
WITH RECURSIVE below AS (                          --> Every (root, someone in root's subtree) pair.
  SELECT emp_id AS root, emp_id, salary, 0 AS lvl  --> Anchor: each employee is the root of their own walk …
  FROM employees                                   --> … (all 12 at once).
  UNION ALL                                        --> Then, level by level …
  SELECT b.root, e.emp_id, e.salary, b.lvl + 1     --> … the reports, keeping the same root …
  FROM employees e                                 --> … found among employees …
  JOIN below b ON e.manager_id = b.emp_id          --> … managed by someone found in the previous round.
)
SELECT r.name, COUNT(*) AS people,                 --> The root's name and subtree size …
       SUM(b.salary) AS payroll                    --> … and the subtree's total salary.
FROM below b                                       --> All pairs …
JOIN employees r ON r.emp_id = b.root              --> … with the root's name.
WHERE b.lvl > 0                                    --> Do not count the root themself.
GROUP BY r.emp_id, r.name                          --> One row per root that has anyone below.
ORDER BY r.emp_id;                                 --> Required order.
`,
  expected: `name | people | payroll
Ada | 10 | 1110000
Ben | 5 | 530000
Cara | 3 | 250000
Dev | 2 | 225000`,
  recursive: { cte: 'below', level: 'lvl', order: 'root' },
  mistakes: [`Ada's 10 people are everyone except herself and Lou (whose manager 99 is missing, so he hangs from no tree).`,
    `Forgetting <code>WHERE b.lvl &gt; 0</code> adds each manager's own salary to their payroll.`],
  tryit: [{ q: 'Only Ben\'s subtree, people listed with their level below him.', sql: `WITH RECURSIVE below AS (SELECT emp_id, name, 0 AS lvl FROM employees WHERE emp_id = 2 UNION ALL SELECT e.emp_id, e.name, b.lvl + 1 FROM employees e JOIN below b ON e.manager_id = b.emp_id) SELECT name, lvl FROM below WHERE lvl > 0 ORDER BY lvl, emp_id;`, expected: `name | lvl\nDev | 1\nEli | 1\nKim | 1\nFay | 2\nGus | 2` }],
});

SQ.add({
  id: 't3-graph-cycle', group: 't3:rec', title: 'Products linked to the Laptop through shared orders (cycles: path array)', level: 'hard',
  prompt: `<p>Two products are <b>linked</b> when they appear in the same order. Starting from the Laptop (product 1), return every product reachable through links, with the <b>fewest hops</b> needed, ordered by hops and product_id.</p>`,
  idea: `<p>Links go both ways (Laptop–Mouse and Mouse–Laptop), so the graph is full of cycles, and a plain recursive walk never ends: 1 → 2 → 1 → 2 … Keep the <b>path</b> as an array and refuse to step onto a product already on it (<code>e.dst &lt;&gt; ALL (w.path)</code>). Each path is then finite. Several paths can reach a product (Monitor directly, or via the Mouse), so take <code>MIN(hops)</code>.</p>
    <p>PostgreSQL 14+ can do the bookkeeping for you with the standard <code>CYCLE</code> clause. The second try-it finds every connected group instead.</p>`,
  sql: String.raw`
WITH RECURSIVE edges AS (                              --> The graph: one row per directed link.
  SELECT DISTINCT a.product_id AS src, b.product_id AS dst  --> Two different products …
  FROM order_items a                                   --> … on order lines …
  JOIN order_items b ON b.order_id = a.order_id        --> … of the same order.
                    AND b.product_id <> a.product_id   --> (not a product with itself)
),
walk AS (                                              --> Every simple path that starts at the Laptop.
  SELECT dst AS product_id, 1 AS hops,                 --> Anchor: one link out of product 1 …
         ARRAY[1, dst] AS path                         --> … path so far, as an array.
  FROM edges WHERE src = 1                             --> Links leaving the Laptop.
  UNION ALL                                            --> Extend each path by one link …
  SELECT e.dst, w.hops + 1, w.path || e.dst            --> … new product, one more hop, longer path …
  FROM edges e                                         --> … using any link …
  JOIN walk w ON e.src = w.product_id                  --> … that leaves where the path ended …
  WHERE e.dst <> ALL (w.path)                          --> … unless it returns to a product already on the path.
)
SELECT product_id, MIN(hops) AS hops                   --> Fewest hops per product.
FROM walk                                              --> All paths.
GROUP BY product_id                                    --> One row per product.
ORDER BY hops, product_id;                             --> Required order.
`,
  expected: `product_id | hops
2 | 1
7 | 1`,
  recursive: { cte: 'walk', level: 'hops', order: 'product_id', stopNote: 'Round 2 found the longer paths 1 → 2 → 7 and 1 → 7 → 2. Every link out of 7 and 2 leads back onto the path, so round 3 is empty.' },
  mistakes: [`Removing the cycle guard makes the query run forever; it is not run here for that reason. As a last-resort safety net add a depth limit (<code>WHERE w.hops &lt; 20</code>).`,
    `<code>UNION</code> does not save this query: the rows differ (hops and path grow), so no row is ever an exact duplicate. It <i>does</i> save a walk whose rows are just (start, node): see the second try-it.`,
    `On large graphs, enumerating all simple paths explodes combinatorially. For shortest paths use a breadth-first walk that keeps only the first visit per node (or a graph engine).`],
  tryit: [
    { q: 'PostgreSQL 14+: the <code>CYCLE</code> clause marks a row whose product already appeared on its path, and stops extending it.', sql: `WITH RECURSIVE edges AS (SELECT DISTINCT a.product_id AS src, b.product_id AS dst FROM order_items a JOIN order_items b ON b.order_id = a.order_id AND b.product_id <> a.product_id),\nwalk(product_id, hops) AS (SELECT dst, 1 FROM edges WHERE src = 1 UNION ALL SELECT e.dst, w.hops + 1 FROM edges e JOIN walk w ON e.src = w.product_id) CYCLE product_id SET is_cycle USING path\nSELECT product_id, MIN(hops) AS hops FROM walk WHERE NOT is_cycle AND product_id <> 1 GROUP BY product_id ORDER BY hops, product_id;`, expected: `product_id | hops\n2 | 1\n7 | 1` },
    { q: 'Connected groups: label every product with the smallest id it can reach. Why does <code>UNION</code> stop the cycles here?', sql: `WITH RECURSIVE edges AS (SELECT DISTINCT a.product_id AS src, b.product_id AS dst FROM order_items a JOIN order_items b ON b.order_id = a.order_id AND b.product_id <> a.product_id),\nreach AS (SELECT product_id AS start, product_id AS node FROM products UNION SELECT r.start, e.dst FROM reach r JOIN edges e ON e.src = r.node)\nSELECT start AS product_id, MIN(node) AS grp FROM reach GROUP BY start ORDER BY start;`, expected: `product_id | grp\n1 | 1\n2 | 1\n3 | 3\n4 | 3\n5 | 5\n6 | 5\n7 | 1\n8 | 8`, hint: 'A (start, node) row that already exists is discarded by UNION, so once every reachable pair has been found a round adds nothing and recursion stops. The Lamp (8) has no links and is a group of its own.' },
  ],
});

SQ.add({
  id: 't3-all-report', group: 't3:rec', title: 'All people who report to Ben, at any depth', level: 'medium',
  links: { lc: { n: 1270, slug: 'all-people-report-to-the-given-manager', label: 'similar' } },
  prompt: `<p>Return the ids of everyone who reports to Ben (id 2) directly or indirectly (not Ben himself), in any order.</p>`,
  idea: `<p>A recursive walk down from Ben: the anchor is Ben's direct reports, each round adds the reports of the previous round's people.</p>
    <p>The LeetCode version adds a trap that is not in our data: the head of the company is recorded as their <b>own</b> manager. There, an anchor of <code>manager_id = 1</code> includes the head, the head's reports include the head again, and so on forever, so you must exclude the head in the anchor (<code>AND employee_id &lt;&gt; 1</code>).</p>`,
  sql: String.raw`
WITH RECURSIVE team AS (                      --> Everyone below Ben.
  SELECT emp_id, 1 AS lvl                     --> Anchor: direct reports, level 1 …
  FROM employees                              --> … from employees …
  WHERE manager_id = 2                        --> … whose manager is Ben.
  UNION ALL                                   --> Then repeatedly …
  SELECT e.emp_id, t.lvl + 1                  --> … the reports of the previous round's people.
  FROM employees e                            --> Look up employees …
  JOIN team t ON e.manager_id = t.emp_id      --> … managed by someone already in the team.
)
SELECT emp_id                                 --> Just the ids.
FROM team;                                    --> Any order.
`,
  expected: `emp_id
4
5
11
6
7`,
  recursive: { cte: 'team', level: 'lvl' },
  mistakes: [`With a self-managed head (the LeetCode data), forgetting to exclude the head from the anchor is an infinite loop. Any cycle in the manager column does the same; a path array (next problem) or a depth limit protects you.`],
  tryit: [{ q: 'LeetCode guarantees at most 3 levels, so chained self-joins also work. Here two levels are enough.', sql: `SELECT e1.emp_id FROM employees e1 WHERE e1.manager_id = 2 UNION ALL SELECT e2.emp_id FROM employees e2 JOIN employees e1 ON e2.manager_id = e1.emp_id WHERE e1.manager_id = 2;`, expected: `emp_id\n4\n5\n11\n6\n7`, hint: 'It works only while the tree is shallow, and silently misses anyone one level deeper than you wrote joins for.' }],
});

SQ.add({
  id: 't3-missing-ids', group: 't3:rec', title: 'Find the missing order ids (number series)', level: 'medium',
  links: { lc: { n: 1613, slug: 'find-the-missing-ids', label: 'same pattern' } },
  prompt: `<p>Order ids run from 101 to 122, but some are missing. Return the ids between the smallest and the largest existing id that are <b>not</b> used, as <code>ids</code>, ascending.</p>`,
  idea: `<p>Generate every id from the minimum to the maximum (a recursive series, started and stopped by scalar subqueries), then anti-join against the existing ids.</p>`,
  sql: String.raw`
WITH RECURSIVE ids AS (                                  --> The numbers min … max.
  SELECT (SELECT MIN(order_id) FROM orders) AS id        --> Anchor: start at the smallest id.
  UNION ALL                                              --> Then …
  SELECT id + 1 FROM ids                                 --> … the next number …
  WHERE id < (SELECT MAX(order_id) FROM orders)          --> … until the largest id (stop condition).
)
SELECT i.id AS ids                                       --> Name the output column.
FROM ids i                                               --> Every candidate id …
WHERE NOT EXISTS (                                       --> … that is not used …
  SELECT 1 FROM orders o WHERE o.order_id = i.id         --> … by any order.
)
ORDER BY i.id;                                           --> Ascending.
`,
  expected: `ids
109
115`,
  recursive: { cte: 'ids', level: 'id' },
  tryit: [{ q: 'With <code>generate_series</code> and <code>EXCEPT</code>.', sql: `SELECT g AS ids FROM generate_series((SELECT MIN(order_id) FROM orders), (SELECT MAX(order_id) FROM orders)) AS g EXCEPT SELECT order_id FROM orders ORDER BY ids;`, expected: `ids\n109\n115` }],
});
