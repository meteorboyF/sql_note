// Tier 3 — Subqueries & CTEs.

// ===================================================================== correlated example
SQ.add({
  id: 't3-above-avg', group: 't3:ex', example: true, title: 'Employees paid above their department average (correlated subquery)', level: 'easy',
  prompt: `<p><code>employees(id, name, dept, salary)</code>. Return the employees whose salary is <b>above the average of their own department</b>, ordered by id.</p>`,
  idea: `<p>"Above <i>their own</i> department's average" means the comparison value is different for every row. A <b>correlated subquery</b> refers to the outer row (<code>e.dept</code>), so it is — logically — re-evaluated for each employee.</p>
    <p>Open the <b>Per row</b> tab: it evaluates the subquery for every employee and shows the TRUE/FALSE the WHERE clause sees. The try-its solve the same question with a scalar subquery (company average), a CTE + join, and a window function.</p>`,
  schema: `CREATE TABLE employees (id int PRIMARY KEY, name text, dept text, salary int);`,
  data: `INSERT INTO employees VALUES (1,'Ana','Eng',100), (2,'Ben','Eng',80), (3,'Cai','Eng',60), (4,'Dee','Ops',50), (5,'Eli','Ops',70), (6,'Fay','HR',40);`,
  sql: String.raw`
SELECT e.name, e.dept, e.salary        --> Output columns.
FROM employees e                       --> The outer row: one employee at a time.
WHERE e.salary > (                     --> Compare their salary with …
  SELECT AVG(e2.salary)                --> … the average salary …
  FROM employees e2                    --> … of a second copy of the table …
  WHERE e2.dept = e.dept               --> … restricted to THIS employee's department (the correlation).
)
ORDER BY e.id;                         --> Stable order.
`,
  expected: `name | dept | salary
Ana | Eng | 100
Eli | Ops | 70`,
  rows: { label: 'Per row', from: 'employees', show: 'id, name, dept, salary', order: 'id', note: 'The subquery is evaluated once per outer row, with e.dept replaced by that row\'s department. Fay is alone in HR, so her salary equals the average and 40 > 40 is FALSE.',
    exprs: [{ sql: 'SELECT ROUND(AVG(e2.salary), 2) FROM employees e2 WHERE e2.dept = employees.dept', label: 'avg of my dept' }, { sql: 'salary > (SELECT AVG(e2.salary) FROM employees e2 WHERE e2.dept = employees.dept)', label: 'WHERE sees' }] },
  mistakes: [`Forgetting the correlation (<code>WHERE e2.dept = e.dept</code>) compares everybody with the <b>company</b> average — it runs and returns a plausible but wrong list.`,
    `Unqualified column names inside a subquery resolve to the <b>nearest</b> table that has them. <code>WHERE dept = dept</code> compares e2 with itself (always TRUE). Always alias both levels.`],
  tryit: [
    { q: 'Employees above the <b>company</b> average (uncorrelated scalar subquery, evaluated once).', sql: `SELECT name FROM employees WHERE salary > (SELECT AVG(salary) FROM employees) ORDER BY id;`, expected: `name\nAna\nBen\nEli` },
    { q: 'Same question as the solution with a CTE of department averages and a join.', sql: `WITH avgs AS (SELECT dept, AVG(salary) AS avg_sal FROM employees GROUP BY dept)\nSELECT e.name, e.dept, e.salary FROM employees e JOIN avgs a ON a.dept = e.dept WHERE e.salary > a.avg_sal ORDER BY e.id;`, expected: `name | dept | salary\nAna | Eng | 100\nEli | Ops | 70` },
    { q: 'Preview of Tier 4: with <code>AVG(…) OVER (PARTITION BY dept)</code>.', sql: `SELECT name, dept, salary FROM (SELECT *, AVG(salary) OVER (PARTITION BY dept) AS avg_sal FROM employees) t WHERE salary > avg_sal ORDER BY id;`, expected: `name | dept | salary\nAna | Eng | 100\nEli | Ops | 70` },
  ],
  perf: `PostgreSQL does not literally re-run the subquery per row when it can avoid it, but a correlated subquery <b>in SELECT or WHERE</b> is usually executed as a SubPlan per outer row. The CTE/join and window versions read the table once or twice. On big tables prefer them; on small ones write whatever reads clearest.`,
});

// ===================================================================== scalar subqueries, ANY / ALL
SQ.add({
  id: 't3-second-highest', group: 't3:scalar', title: 'Second highest salary, or NULL (scalar subquery)', level: 'medium',
  links: { lc: { n: 176, slug: 'second-highest-salary' } },
  prompt: `<p><code>employee(id, salary)</code>. Return the second highest <b>distinct</b> salary as <code>second_highest_salary</code>. If there is none, return one row containing NULL.</p>`,
  idea: `<p>The query "distinct salaries, highest first, skip 1, take 1" returns <b>zero rows</b> when there is no second salary. Wrap it in a <b>scalar subquery</b>: a scalar subquery that finds no row evaluates to NULL, and an outer <code>SELECT</code> without FROM always returns exactly one row.</p>
    <p>The check below deletes all but one employee and runs the same query: it still returns one row, with NULL.</p>`,
  schema: `CREATE TABLE employee (id int PRIMARY KEY, salary int);`,
  data: `INSERT INTO employee VALUES (1,100), (2,200), (3,300), (4,300);`,
  sql: String.raw`
SELECT (                                --> Outer SELECT with no FROM: always exactly one row.
  SELECT DISTINCT salary                --> Each salary value once (the two 300s become one) …
  FROM employee                         --> … from the employee table …
  ORDER BY salary DESC                  --> … highest first …
  LIMIT 1 OFFSET 1                      --> … skip one, take one. No such row → the scalar subquery is NULL.
) AS second_highest_salary;             --> Name the column.
`,
  expected: `second_highest_salary
200`,
  checks: [{ label: 'only one employee left → NULL, still one row', before: `DELETE FROM employee WHERE id <> 1;`, sql: `SELECT (SELECT DISTINCT salary FROM employee ORDER BY salary DESC LIMIT 1 OFFSET 1) AS second_highest_salary;`, expected: `second_highest_salary\nNULL` }],
  mistakes: [`Without <code>DISTINCT</code>, the second row is the other 300 — "second highest" means the second highest <b>value</b>.`,
    `<code>SELECT DISTINCT salary … LIMIT 1 OFFSET 1</code> on its own returns <b>no row</b> (not a NULL row) when there is no second salary. The wrapper is what turns "nothing" into NULL.`,
    `A scalar subquery must return at most one row. If it can return several you get "more than one row returned by a subquery used as an expression".`],
  dialects: [`SQL Server: <code>OFFSET 1 ROWS FETCH NEXT 1 ROWS ONLY</code> (needs ORDER BY), or <code>TOP</code> with a nested query. MySQL: <code>LIMIT 1, 1</code> means OFFSET 1, LIMIT 1 — the opposite order of the numbers.`],
  tryit: [
    { q: 'Write it with <code>MAX</code> only: the largest salary below the largest salary.', sql: `SELECT MAX(salary) AS second_highest_salary FROM employee WHERE salary < (SELECT MAX(salary) FROM employee);`, expected: `second_highest_salary\n200`, hint: 'An aggregate without GROUP BY over zero rows returns one row with NULL — so this version handles the "no second salary" case by itself.' },
    { q: 'Generalise: the <b>N-th</b> highest distinct salary for N = 3.', sql: `SELECT (SELECT DISTINCT salary FROM employee ORDER BY salary DESC LIMIT 1 OFFSET 3 - 1) AS nth_highest;`, expected: `nth_highest\n100` },
  ],
});

SQ.add({
  id: 't3-any-all', group: 't3:scalar', title: 'Cheaper than every competitor offer (ALL, the empty set and NULL)', level: 'medium',
  prompt: `<p><code>products(id, name, price)</code> and competitor <code>offers(product_id, price)</code>; an offer's price may be unknown (NULL). Return the products that are strictly cheaper than <b>every known</b> competitor offer for the same product. A product with no offers counts as cheapest.</p>`,
  idea: `<p><code>x &lt; ALL (subquery)</code> is TRUE when x is less than every value the subquery returns. Two edge cases decide the answer:</p>
    <ul><li><b>Empty subquery:</b> <code>x &lt; ALL (nothing)</code> is <b>TRUE</b> ("every one of zero offers is more expensive" is vacuously true), and <code>x &gt; ANY (nothing)</code> is FALSE. Here that is what we want for <i>pad</i>.</li>
    <li><b>A NULL in the subquery:</b> <code>3 &lt; ALL (5, NULL)</code> is NULL, not TRUE — the unknown offer might be cheaper. Filter NULLs out inside the subquery when "unknown" should be ignored.</li></ul>
    <p>Run the demo to see the three values side by side.</p>`,
  schema: `CREATE TABLE products (id int PRIMARY KEY, name text, price int);
CREATE TABLE offers (product_id int, price int);`,
  data: `INSERT INTO products VALUES (1,'pen',5), (2,'ink',9), (3,'pad',4), (4,'cap',3);
INSERT INTO offers VALUES (1,6), (1,7), (2,8), (4,5), (4,NULL);`,
  sql: String.raw`
SELECT p.name                          --> Product name.
FROM products p                        --> For each product …
WHERE p.price < ALL (                  --> … its price must be below every value of:
  SELECT o.price                       --> … the competitor prices …
  FROM offers o                        --> … in offers …
  WHERE o.product_id = p.id            --> … for this product …
    AND o.price IS NOT NULL            --> … that are known (a NULL would make the whole ALL test NULL).
)
ORDER BY p.id;                         --> Stable order.
`,
  expected: `name
pen
pad
cap`,
  demos: [{ label: 'ALL / ANY over an empty set and over a NULL', sql: `SELECT 5 < ALL (SELECT 1 WHERE false) AS all_of_empty,\n       5 > ANY (SELECT 1 WHERE false) AS any_of_empty,\n       3 < ALL (VALUES (5), (NULL)) AS all_with_null,\n       3 < ANY (VALUES (5), (NULL)) AS any_with_null;`, note: 'ALL of nothing is TRUE, ANY of nothing is FALSE. With a NULL present, ALL can only be FALSE or NULL (never TRUE); ANY is TRUE as soon as one value qualifies.' }],
  wrong: [{ sql: `SELECT p.name FROM products p WHERE p.price < ALL (SELECT o.price FROM offers o WHERE o.product_id = p.id) ORDER BY p.id;`, why: 'cap\'s offers are (5, NULL): <code>3 &lt; ALL (5, NULL)</code> is NULL, so WHERE drops cap.', expected: `name\npen\npad` }],
  mistakes: [`<code>x &lt;&gt; ALL (…)</code> is the same as <code>NOT IN</code> — and has the same NULL trap. <code>x = ANY (…)</code> is the same as <code>IN</code>.`,
    `<code>price &lt; (SELECT MIN(price) …)</code> looks equivalent but is <b>not</b> for the empty case: MIN of nothing is NULL, so products without offers disappear.`],
  tryit: [
    { q: 'Write the solution with <code>NOT EXISTS</code> ("no known offer is at or below my price").', sql: `SELECT p.name FROM products p WHERE NOT EXISTS (SELECT 1 FROM offers o WHERE o.product_id = p.id AND o.price <= p.price) ORDER BY p.id;`, expected: `name\npen\npad\ncap`, hint: 'NULL offers make <code>o.price &lt;= p.price</code> NULL, so they never count as a cheaper offer — NOT EXISTS ignores them automatically.' },
    { q: 'Products cheaper than <b>at least one</b> offer (<code>ANY</code>).', sql: `SELECT p.name FROM products p WHERE p.price < ANY (SELECT o.price FROM offers o WHERE o.product_id = p.id) ORDER BY p.id;`, expected: `name\npen\ncap` },
  ],
});

// ===================================================================== IN / EXISTS
SQ.add({
  id: 't3-manager-left', group: 't3:exists', title: 'Employees whose manager left the company (NOT EXISTS)', level: 'easy',
  links: { lc: { n: 1978, slug: 'employees-whose-manager-left-the-company' } },
  prompt: `<p><code>employees(employee_id, name, manager_id, salary)</code>. When a manager leaves, their row is deleted but the reports keep the old <code>manager_id</code>. Return the ids of employees earning <b>less than 30000</b> whose manager has left, ordered by id.</p>`,
  idea: `<p>"Manager has left" = the employee <b>has</b> a manager id, and <b>no</b> employee row has that id: an anti-join, written with <code>NOT EXISTS</code>.</p>
    <p>The <code>manager_id IS NOT NULL</code> line matters: for Bea (no manager at all) the subquery finds nothing, so NOT EXISTS is TRUE and she would be reported as "manager left".</p>`,
  schema: `CREATE TABLE employees (employee_id int PRIMARY KEY, name text, manager_id int, salary int);`,
  data: `INSERT INTO employees VALUES (1,'Ari',5,21000), (2,'Bea',NULL,29000), (3,'Col',7,25000), (4,'Dan',2,18000), (5,'Eve',NULL,50000), (6,'Fin',7,40000);`,
  sql: String.raw`
SELECT e.employee_id                   --> Only the id is asked for.
FROM employees e                       --> Each employee …
WHERE e.salary < 30000                 --> … earning under 30000 …
  AND e.manager_id IS NOT NULL         --> … who has a manager id at all …
  AND NOT EXISTS (                     --> … and no row exists …
    SELECT 1 FROM employees m          --> … in employees …
    WHERE m.employee_id = e.manager_id --> … with that manager's id.
  )
ORDER BY e.employee_id;                --> Required order.
`,
  expected: `employee_id
3`,
  rows: { label: 'Per row', from: 'employees', show: 'employee_id, name, manager_id, salary', order: 'employee_id', note: 'Bea has no manager: the EXISTS test is FALSE for her too, which is why the solution also requires manager_id IS NOT NULL.',
    exprs: [{ sql: 'EXISTS (SELECT 1 FROM employees m WHERE m.employee_id = employees.manager_id)', label: 'manager row exists' }] },
  wrong: [{ sql: `SELECT e.employee_id FROM employees e WHERE e.salary < 30000 AND NOT EXISTS (SELECT 1 FROM employees m WHERE m.employee_id = e.manager_id) ORDER BY e.employee_id;`, why: 'Bea has no manager (NULL): the subquery finds no row, NOT EXISTS is TRUE, and she is reported as if her manager had left.', expected: `employee_id\n2\n3` }],
  tryit: [{ q: 'Write it with <code>NOT IN</code>. Why does Bea disappear without an explicit IS NOT NULL test?', sql: `SELECT employee_id FROM employees WHERE salary < 30000 AND manager_id NOT IN (SELECT employee_id FROM employees) ORDER BY employee_id;`, expected: `employee_id\n3`, hint: '<code>NULL NOT IN (…)</code> is NULL, so rows with a NULL manager_id are dropped. NOT IN is safe here because the subquery column (a primary key) has no NULLs.' }],
});

SQ.add({
  id: 't3-investments', group: 't3:exists', title: 'Investments in 2016 (IN with GROUP BY subqueries, row values)', level: 'medium',
  links: { lc: { n: 585, slug: 'investments-in-2016' } },
  prompt: `<p><code>insurance(pid, tiv_2015, tiv_2016, lat, lon)</code>. Sum <code>tiv_2016</code> (rounded to 2 decimals) over policyholders whose <code>tiv_2015</code> value is <b>shared</b> with at least one other policyholder, and whose location <code>(lat, lon)</code> is <b>unique</b>.</p>`,
  idea: `<p>Each condition is about a <b>group</b> the row belongs to, so compute each set with GROUP BY … HAVING in a subquery, then test membership with <code>IN</code>. For two columns at once, compare a <b>row value</b>: <code>(lat, lon) IN (SELECT lat, lon …)</code>.</p>`,
  schema: `CREATE TABLE insurance (pid int PRIMARY KEY, tiv_2015 numeric(10,2), tiv_2016 numeric(10,2), lat numeric(5,2), lon numeric(5,2));`,
  data: `INSERT INTO insurance VALUES (1,10,5,10,10), (2,20,20,20,20), (3,10,30,20,20), (4,10,40,40,40), (5,30,50,50,50);`,
  sql: String.raw`
SELECT ROUND(SUM(i.tiv_2016), 2) AS tiv_2016   --> One total over the qualifying rows.
FROM insurance i                                --> Each policyholder …
WHERE i.tiv_2015 IN (                           --> … whose 2015 value is in the set of …
  SELECT tiv_2015 FROM insurance                --> … 2015 values …
  GROUP BY tiv_2015 HAVING COUNT(*) > 1         --> … that occur more than once …
)
  AND (i.lat, i.lon) IN (                       --> … and whose location (a row value) is in …
  SELECT lat, lon FROM insurance                --> … the set of locations …
  GROUP BY lat, lon HAVING COUNT(*) = 1         --> … that occur exactly once.
);
`,
  expected: `tiv_2016
45.00`,
  mistakes: [`<code>lat IN (…unique lats…) AND lon IN (…unique lons…)</code> tests the two columns separately. Locations (10, 20) and (20, 10) are both unique, yet neither lat 10 nor lon 20 is unique on its own, so both rows would be wrongly rejected. Compare the <b>pair</b>.`,
    `Floating-point <code>lat</code>/<code>lon</code> make equality fragile; LeetCode uses floats, real systems use <code>numeric</code> or a geography type.`],
  tryit: [{ q: 'Preview of Tier 4: compute both group sizes with <code>COUNT(*) OVER (PARTITION BY …)</code> and filter one level up.', sql: `SELECT ROUND(SUM(tiv_2016), 2) AS tiv_2016 FROM (SELECT *, COUNT(*) OVER (PARTITION BY tiv_2015) AS same_tiv, COUNT(*) OVER (PARTITION BY lat, lon) AS same_loc FROM insurance) t WHERE same_tiv > 1 AND same_loc = 1;`, expected: `tiv_2016\n45.00` }],
});

// ===================================================================== correlated subqueries
SQ.add({
  id: 't3-dept-highest', group: 't3:corr', title: 'Highest salary in each department, ties included', level: 'medium',
  links: { lc: { n: 184, slug: 'department-highest-salary' } },
  prompt: `<p><code>employee(id, name, salary, department_id)</code>, <code>department(id, name)</code>. Return <code>department, employee, salary</code> for the top earner(s) of every department — all of them if several share the top salary.</p>`,
  idea: `<p>"Top earner per group" is two steps: find each department's maximum, then find the employees who have it. The subquery computes <code>(department_id, MAX(salary))</code> pairs; the outer query keeps rows whose own pair is in that set. Ties come for free: both of IT's 90000 earners match.</p>`,
  schema: `CREATE TABLE department (id int PRIMARY KEY, name text);
CREATE TABLE employee (id int PRIMARY KEY, name text, salary int, department_id int REFERENCES department);`,
  data: `INSERT INTO department VALUES (1,'IT'), (2,'Sales'), (3,'Legal');
INSERT INTO employee VALUES (1,'Joe',70000,1), (2,'Jim',90000,1), (3,'Hen',80000,2), (4,'Sam',60000,2), (5,'Max',90000,1);`,
  sql: String.raw`
SELECT d.name AS department,                    --> Department name …
       e.name AS employee, e.salary             --> … and the employee.
FROM employee e                                 --> Each employee …
JOIN department d ON d.id = e.department_id     --> … with their department.
WHERE (e.department_id, e.salary) IN (          --> Keep the row if its (dept, salary) pair is …
  SELECT department_id, MAX(salary)             --> … one of the (dept, top salary) pairs.
  FROM employee GROUP BY department_id          --> One pair per department.
);
`,
  expected: `department | employee | salary
IT | Jim | 90000
IT | Max | 90000
Sales | Hen | 80000`,
  wrong: [{ sql: `SELECT department_id, name, MAX(salary) FROM employee GROUP BY department_id;`, why: 'After grouping there is one row per department; which <code>name</code> should it show? PostgreSQL refuses. (Old MySQL silently picked an arbitrary one.)', error: 'must appear in the GROUP BY clause' }],
  tryit: [
    { q: 'Correlated version: the employee\'s salary equals the maximum <b>of their department</b>.', sql: `SELECT d.name AS department, e.name AS employee, e.salary FROM employee e JOIN department d ON d.id = e.department_id WHERE e.salary = (SELECT MAX(x.salary) FROM employee x WHERE x.department_id = e.department_id);`, expected: `department | employee | salary\nIT | Jim | 90000\nIT | Max | 90000\nSales | Hen | 80000` },
    { q: 'Preview of Tier 4: <code>RANK()</code> per department, keep rank 1.', sql: `SELECT department, employee, salary FROM (SELECT d.name AS department, e.name AS employee, e.salary, RANK() OVER (PARTITION BY e.department_id ORDER BY e.salary DESC) AS rk FROM employee e JOIN department d ON d.id = e.department_id) t WHERE rk = 1;`, expected: `department | employee | salary\nIT | Jim | 90000\nIT | Max | 90000\nSales | Hen | 80000` },
  ],
});

SQ.add({
  id: 't3-price-at-date', group: 't3:corr', title: 'Product price on a given date (correlated ORDER BY … LIMIT 1)', level: 'medium',
  links: { lc: { n: 1164, slug: 'product-price-at-a-given-date' } },
  prompt: `<p><code>products(product_id, new_price, change_date)</code> records price changes. Every product cost <b>10</b> before its first change. Return every product's price on <b>2024-08-16</b> (the original uses 2019), ordered by product_id.</p>`,
  idea: `<p>For each product: "the latest change on or before the date" — a correlated subquery with <code>ORDER BY change_date DESC LIMIT 1</code>. If there is none, the scalar subquery is NULL, and <code>COALESCE(…, 10)</code> supplies the starting price. The outer query must list <b>every</b> product, so it starts from the distinct product ids, not from the filtered changes.</p>`,
  schema: `CREATE TABLE products (product_id int, new_price int, change_date date, PRIMARY KEY (product_id, change_date));`,
  data: `INSERT INTO products VALUES (1,20,'2024-08-14'), (2,50,'2024-08-14'), (1,30,'2024-08-15'), (1,35,'2024-08-16'), (2,65,'2024-08-17'), (3,20,'2024-08-18');`,
  sql: String.raw`
SELECT p.product_id,                                --> Every product …
       COALESCE((SELECT x.new_price                 --> … with the price of …
                 FROM products x                    --> … its change rows …
                 WHERE x.product_id = p.product_id  --> … (this product only) …
                   AND x.change_date <= DATE '2024-08-16'  --> … on or before the date …
                 ORDER BY x.change_date DESC        --> … latest first …
                 LIMIT 1), 10) AS price             --> … just one. No change yet → NULL → 10.
FROM (SELECT DISTINCT product_id FROM products) p   --> One row per product (product 3 included).
ORDER BY p.product_id;                              --> Required order.
`,
  expected: `product_id | price
1 | 35
2 | 50
3 | 10`,
  rows: { label: 'Per row', from: 'SELECT DISTINCT product_id FROM products', show: 'product_id', order: 'product_id', note: 'The subquery runs once per product. Product 3\'s only change is after the date, so it finds nothing (NULL) and COALESCE turns that into 10.',
    exprs: [{ sql: `SELECT x.new_price FROM products x WHERE x.product_id = s.product_id AND x.change_date <= DATE '2024-08-16' ORDER BY x.change_date DESC LIMIT 1`, label: 'latest price on/before the date' }] },
  wrong: [{ sql: `SELECT product_id, new_price AS price FROM products WHERE (product_id, change_date) IN (SELECT product_id, MAX(change_date) FROM products WHERE change_date <= DATE '2024-08-16' GROUP BY product_id) ORDER BY product_id;`, why: 'Correct for products that changed by the date, but product 3 (first change after the date) is filtered out entirely instead of getting the default 10.', expected: `product_id | price\n1 | 35\n2 | 50` }],
  tryit: [{ q: 'Write it with <code>LEFT JOIN LATERAL</code>.', sql: `SELECT d.product_id, COALESCE(l.new_price, 10) AS price FROM (SELECT DISTINCT product_id FROM products) d LEFT JOIN LATERAL (SELECT new_price FROM products x WHERE x.product_id = d.product_id AND x.change_date <= DATE '2024-08-16' ORDER BY x.change_date DESC LIMIT 1) l ON true ORDER BY d.product_id;`, expected: `product_id | price\n1 | 35\n2 | 50\n3 | 10` }],
  perf: `With the primary key <code>(product_id, change_date)</code> each subquery call is a single backward index probe — very cheap. Without such an index it scans the table once per product.`,
});

SQ.add({
  id: 't3-corr-vs-join', group: 't3:corr', title: 'Order count and last order per customer: correlated subqueries vs one join', level: 'medium',
  prompt: `<p>For every customer return <code>name</code>, the number of orders (0 if none) and the date of the last order, ordered by customer id.</p>`,
  idea: `<p>Two correlated subqueries in SELECT (one for the count, one for the max) are easy to write, but each is a separate lookup <b>per customer</b>. Pre-aggregating orders once (one row per customer) and LEFT JOINing gives the same answer with one pass over orders.</p>
    <p>The <b>Per row</b> tab shows the correlated version: two subqueries evaluated for every customer. The two demos show PostgreSQL's plans: the correlated version contains <code>SubPlan</code> nodes; the join version is one Hash Join over an aggregate.</p>`,
  schema: `CREATE TABLE customers (id int PRIMARY KEY, name text);
CREATE TABLE orders (id int PRIMARY KEY, customer_id int, placed date);`,
  data: `INSERT INTO customers VALUES (1,'Ann'), (2,'Bob'), (3,'Cy');
INSERT INTO orders VALUES (1,1,'2024-01-05'), (2,1,'2024-02-01'), (3,2,'2024-01-20');`,
  sql: String.raw`
SELECT c.name,                                     --> Customer …
       COALESCE(o.n, 0) AS orders,                 --> … order count (no orders → NULL → 0) …
       o.last_order                                --> … and last order date (NULL if none).
FROM customers c                                   --> Every customer survives …
LEFT JOIN (SELECT customer_id, COUNT(*) AS n,      --> … joined to orders pre-aggregated …
                  MAX(placed) AS last_order        --> … (count and latest date together) …
           FROM orders GROUP BY customer_id) o     --> … to one row per customer.
       ON o.customer_id = c.id                     --> 1:1 join — no fan-out.
ORDER BY c.id;                                     --> Stable order.
`,
  expected: `name | orders | last_order
Ann | 2 | 2024-02-01
Bob | 1 | 2024-01-20
Cy | 0 | NULL`,
  rows: { label: 'Per row', from: 'customers', show: 'id, name', order: 'id', note: 'The correlated version runs both subqueries once per customer. With 1 million customers that is 2 million index lookups; the join version aggregates orders in one pass.',
    exprs: [{ sql: 'SELECT COUNT(*) FROM orders o WHERE o.customer_id = customers.id', label: 'subquery 1: count' }, { sql: 'SELECT MAX(placed) FROM orders o WHERE o.customer_id = customers.id', label: 'subquery 2: last order' }] },
  demos: [
    { label: 'Plan of the correlated version', sql: `EXPLAIN (COSTS OFF)\nSELECT c.name, (SELECT COUNT(*) FROM orders o WHERE o.customer_id = c.id) AS orders,\n       (SELECT MAX(placed) FROM orders o WHERE o.customer_id = c.id) AS last_order\nFROM customers c ORDER BY c.id;`, note: 'Each SubPlan is executed per customer row.' },
    { label: 'Plan of the join version', sql: `EXPLAIN (COSTS OFF)\nSELECT c.name, COALESCE(o.n, 0) AS orders, o.last_order FROM customers c LEFT JOIN (SELECT customer_id, COUNT(*) AS n, MAX(placed) AS last_order FROM orders GROUP BY customer_id) o ON o.customer_id = c.id ORDER BY c.id;`, note: 'orders is aggregated once, then hash-joined. (On tiny tables the planner may choose other join types; the shape is what matters.)' },
  ],
  tryit: [{ q: 'Write the correlated version and check it gives the same rows.', sql: `SELECT c.name, (SELECT COUNT(*) FROM orders o WHERE o.customer_id = c.id) AS orders, (SELECT MAX(placed) FROM orders o WHERE o.customer_id = c.id) AS last_order FROM customers c ORDER BY c.id;`, expected: `name | orders | last_order\nAnn | 2 | 2024-02-01\nBob | 1 | 2024-01-20\nCy | 0 | NULL`, hint: 'COUNT in a scalar subquery returns 0 (not NULL) for a customer with no orders, so no COALESCE is needed there.' }],
  perf: `Rule of thumb: correlated subqueries are fine when the outer side is small (a page of 20 rows) and the inner lookup is indexed. For whole-table reports, aggregate once and join. A LATERAL join computing both values in one subquery halves the lookups of the correlated version.`,
});

// ===================================================================== CTEs
SQ.add({
  id: 't3-salary-categories', group: 't3:cte', title: 'Count salary categories, zeros included (CTE of labels + LEFT JOIN)', level: 'medium',
  links: { lc: { n: 1907, slug: 'count-salary-categories' } },
  prompt: `<p><code>accounts(account_id, income)</code>. Return how many accounts fall into each category — <code>'Low Salary'</code> (&lt; 20000), <code>'Average Salary'</code> (20000 to 50000 inclusive), <code>'High Salary'</code> (&gt; 50000). All three categories must appear, even with 0.</p>`,
  idea: `<p>Grouping the accounts by a CASE label only produces categories that have at least one account. To guarantee all three, build the list of categories yourself (a CTE over <code>VALUES</code>) and LEFT JOIN the labelled accounts to it — the "dimension first, then facts" pattern from Tier 2, with CTEs naming each step.</p>`,
  schema: `CREATE TABLE accounts (account_id int PRIMARY KEY, income int);`,
  data: `INSERT INTO accounts VALUES (1,12000), (2,55000), (3,52000), (4,90000), (5,8000);`,
  sql: String.raw`
WITH cats(category) AS (                                  --> Step 1: the categories that must appear …
  VALUES ('Low Salary'), ('Average Salary'), ('High Salary')  --> … written out as a tiny table.
),
labelled AS (                                             --> Step 2: each account with its category.
  SELECT CASE WHEN income < 20000 THEN 'Low Salary'       --> Below 20000.
              WHEN income <= 50000 THEN 'Average Salary'  --> 20000–50000 (the first WHEN already failed).
              ELSE 'High Salary' END AS category          --> Above 50000.
  FROM accounts                                           --> One row per account.
)
SELECT c.category,                                        --> Every category …
       COUNT(l.category) AS accounts_count                --> … counting only real matches (0 for none).
FROM cats c                                               --> Start from the category list …
LEFT JOIN labelled l ON l.category = c.category           --> … and attach the accounts.
GROUP BY c.category;                                      --> One row per category.
`,
  expected: `category | accounts_count
Low Salary | 2
Average Salary | 0
High Salary | 3`,
  wrong: [{ sql: `SELECT CASE WHEN income < 20000 THEN 'Low Salary' WHEN income <= 50000 THEN 'Average Salary' ELSE 'High Salary' END AS category, COUNT(*) AS accounts_count FROM accounts GROUP BY 1;`, why: 'Groups only exist for categories that have rows, so "Average Salary" (0 accounts) is missing.', expected: `category | accounts_count\nLow Salary | 2\nHigh Salary | 3` }],
  tryit: [{ q: 'Three single-row queries glued with <code>UNION ALL</code> (each aggregate always returns one row).', sql: `SELECT 'Low Salary' AS category, COUNT(*) AS accounts_count FROM accounts WHERE income < 20000\nUNION ALL SELECT 'Average Salary', COUNT(*) FROM accounts WHERE income BETWEEN 20000 AND 50000\nUNION ALL SELECT 'High Salary', COUNT(*) FROM accounts WHERE income > 50000;`, expected: `category | accounts_count\nLow Salary | 2\nAverage Salary | 0\nHigh Salary | 3` }],
});

SQ.add({
  id: 't3-cte-staging', group: 't3:cte', title: 'Month-over-month revenue change (chained CTEs)', level: 'medium',
  prompt: `<p><code>sales(sold_on, amount)</code>. Return each month that has sales, its revenue, the previous <b>calendar</b> month's revenue (NULL if that month had no sales) and the percentage change rounded to 1 decimal.</p>`,
  idea: `<p>Break the problem into named steps, each a CTE that reads the one before: <b>monthly</b> totals → <b>compared</b> (each month joined to the month before it) → the final SELECT computes the percentage. Each CTE can be run and checked on its own — the Pipeline tab starts with one stage per CTE.</p>
    <p>"Previous calendar month" is a join on <code>month - INTERVAL '1 month'</code>. April has no sales, so May's previous revenue is NULL — the try-it shows how a <code>LAG</code> version (Tier 4) quietly compares May with March instead.</p>`,
  schema: `CREATE TABLE sales (sold_on date, amount int);`,
  data: `INSERT INTO sales VALUES ('2024-01-03',100), ('2024-01-20',50), ('2024-02-11',200), ('2024-03-02',100), ('2024-03-30',80), ('2024-05-09',90);`,
  sql: String.raw`
WITH monthly AS (                                             --> Step 1: one row per month.
  SELECT DATE_TRUNC('month', sold_on)::date AS month,          --> First day of the month, as a date.
         SUM(amount) AS revenue                                --> Revenue of that month.
  FROM sales GROUP BY 1                                        --> Group by the first output column.
),
compared AS (                                                 --> Step 2: attach last month's revenue.
  SELECT cur.month, cur.revenue, prev.revenue AS prev_revenue  --> This month and the previous one.
  FROM monthly cur                                             --> Every month with sales …
  LEFT JOIN monthly prev                                       --> … joined to the same CTE again …
         ON prev.month = cur.month - INTERVAL '1 month'        --> … one calendar month earlier (NULL if absent).
)
SELECT month, revenue, prev_revenue,                          --> Step 3: present.
       ROUND(100.0 * (revenue - prev_revenue) / prev_revenue, 1) AS pct_change  --> 100.0 forces decimal division.
FROM compared                                                 --> Read the previous step.
ORDER BY month;                                               --> Chronological.
`,
  expected: `month | revenue | prev_revenue | pct_change
2024-01-01 | 150 | NULL | NULL
2024-02-01 | 200 | 150 | 33.3
2024-03-01 | 180 | 200 | -10.0
2024-05-01 | 90 | NULL | NULL`,
  mistakes: [`<code>100 * (revenue - prev) / prev</code> with integer columns does integer division (33, not 33.3). Multiply by <code>100.0</code> first.`,
    `Comparing month numbers (<code>EXTRACT(MONTH …) - 1</code>) breaks at January. Use date arithmetic.`],
  tryit: [{ q: 'Tier 4 preview: the same with <code>LAG</code>. Which row differs, and why?', sql: `WITH monthly AS (SELECT DATE_TRUNC('month', sold_on)::date AS month, SUM(amount) AS revenue FROM sales GROUP BY 1)\nSELECT month, revenue, LAG(revenue) OVER (ORDER BY month) AS prev_revenue FROM monthly ORDER BY month;`, expected: `month | revenue | prev_revenue\n2024-01-01 | 150 | NULL\n2024-02-01 | 200 | 150\n2024-03-01 | 180 | 200\n2024-05-01 | 90 | 180`, hint: 'LAG takes the previous <b>row</b>. April has no row, so May is compared with March. Fill missing months with a date spine first (section 4) if gaps matter.' }],
});

SQ.add({
  id: 't3-materialized', group: 't3:cte', title: 'CTE inlining: MATERIALIZED vs NOT MATERIALIZED', level: 'medium',
  prompt: `<p><code>orders(id, customer_id, placed, amount)</code>. Using a CTE of recent orders (from 2024-02-01), return customer 1's recent orders. Then compare how PostgreSQL executes the CTE with and without <code>MATERIALIZED</code>.</p>`,
  idea: `<p>Since PostgreSQL 12, a CTE that is referenced <b>once</b> and has no side effects is <b>inlined</b>: the planner treats it like a subquery and pushes the outer <code>customer_id = 1</code> filter into it, so an index on customer_id can be used. <code>AS MATERIALIZED</code> forces the old behaviour: compute the whole CTE first, store it, then filter the stored rows (a "CTE Scan").</p>
    <p>Run the two plan demos. On these tiny tables both are fast; the difference is the plan <b>shape</b>: one scan with both conditions vs a CTE Scan with the filter applied afterwards.</p>`,
  schema: `CREATE TABLE orders (id int PRIMARY KEY, customer_id int, placed date, amount int);
CREATE INDEX orders_customer ON orders (customer_id);`,
  data: `INSERT INTO orders VALUES (1,1,'2024-01-05',10), (2,1,'2024-02-10',20), (3,2,'2024-02-11',30), (4,1,'2024-03-01',40);`,
  sql: String.raw`
WITH recent AS (                                  --> A named step: recent orders …
  SELECT * FROM orders                            --> … all columns …
  WHERE placed >= DATE '2024-02-01'               --> … placed from February on.
)
SELECT id, amount                                 --> Only what we need.
FROM recent                                       --> Read the CTE (inlined by PostgreSQL 12+) …
WHERE customer_id = 1                             --> … this filter is pushed into it.
ORDER BY id;                                      --> Stable order.
`,
  expected: `id | amount
2 | 20
4 | 40`,
  demos: [
    { label: 'Plan: default (inlined, same as NOT MATERIALIZED)', sql: `EXPLAIN (COSTS OFF)\nWITH recent AS NOT MATERIALIZED (SELECT * FROM orders WHERE placed >= DATE '2024-02-01')\nSELECT id, amount FROM recent WHERE customer_id = 1 ORDER BY id;`, note: 'No CTE node: both conditions are applied in the same scan of orders.' },
    { label: 'Plan: MATERIALIZED', sql: `EXPLAIN (COSTS OFF)\nWITH recent AS MATERIALIZED (SELECT * FROM orders WHERE placed >= DATE '2024-02-01')\nSELECT id, amount FROM recent WHERE customer_id = 1 ORDER BY id;`, note: 'The CTE is computed in full first; "CTE Scan on recent" then filters customer_id = 1 over the stored rows.' },
  ],
  mistakes: [`Before PostgreSQL 12, every CTE was an "optimization fence" (always materialized). Old advice like "CTEs are slow" comes from that.`,
    `A CTE referenced <b>twice</b> is materialized by default (computed once, read twice). Add <code>NOT MATERIALIZED</code> only if inlining each use is cheaper.`],
  dialects: [`SQL Server and Snowflake inline CTEs (a CTE referenced twice may be computed twice). MySQL 8 materializes or merges depending on the optimizer. BigQuery may evaluate a CTE once per reference. <code>MATERIALIZED</code> is PostgreSQL-specific syntax; elsewhere use a temp table to force a single evaluation.`],
  tryit: [{ q: 'Add <code>MATERIALIZED</code> and confirm the rows are the same (only the plan changes).', sql: `WITH recent AS MATERIALIZED (SELECT * FROM orders WHERE placed >= DATE '2024-02-01') SELECT id, amount FROM recent WHERE customer_id = 1 ORDER BY id;`, expected: `id | amount\n2 | 20\n4 | 40` }],
});

// ===================================================================== recursive CTEs
SQ.add({
  id: 't3-org-chart', group: 't3:ex', example: true, title: 'Org chart with depth and path (recursive CTE)', level: 'medium',
  prompt: `<p><code>employees(id, name, manager_id)</code>. List everyone with their <b>depth</b> below the CEO (CEO = 0) and their reporting <b>path</b> (<code>Ada &gt; Bo &gt; Di</code>), sorted so each person appears under their manager.</p>`,
  idea: `<p>A recursive CTE has two parts joined by <code>UNION ALL</code>:</p>
    <ol><li><b>Anchor</b> — runs once: the starting rows (the CEO).</li>
    <li><b>Recursive part</b> — refers to the CTE itself and runs repeatedly. Each round it sees <b>only the rows produced by the previous round</b> and finds their direct reports. When a round produces no rows, recursion stops.</li></ol>
    <p>The <b>Recursion</b> tab shows each round as a band: round 0 is the anchor, round 1 the CEO's reports, and so on. Sorting by the path string puts every subtree under its root.</p>`,
  schema: `CREATE TABLE employees (id int PRIMARY KEY, name text, manager_id int);`,
  data: `INSERT INTO employees VALUES (1,'Ada',NULL), (2,'Bo',1), (3,'Cy',1), (4,'Di',2), (5,'Ed',2), (6,'Flo',4);`,
  sql: String.raw`
WITH RECURSIVE chain AS (                              --> RECURSIVE lets the CTE refer to itself.
  SELECT id, name, manager_id,                         --> Anchor: the starting rows …
         0 AS depth,                                   --> … at depth 0 …
         CAST(name AS text) AS path                    --> … path = own name (type fixed for all rounds).
  FROM employees WHERE manager_id IS NULL              --> … i.e. the CEO.
  UNION ALL                                            --> Append each round's rows.
  SELECT e.id, e.name, e.manager_id,                   --> Recursive part: the next level …
         c.depth + 1,                                  --> … one deeper than their manager …
         c.path || ' > ' || e.name                     --> … manager's path plus own name …
  FROM employees e                                     --> … found among employees …
  JOIN chain c ON e.manager_id = c.id                  --> … whose manager was produced in the PREVIOUS round.
)
SELECT depth, name, path                               --> Use the CTE like a table.
FROM chain                                             --> All rounds together.
ORDER BY path;                                         --> Each subtree sorts under its root.
`,
  expected: `depth | name | path
0 | Ada | Ada
1 | Bo | Ada > Bo
2 | Di | Ada > Bo > Di
3 | Flo | Ada > Bo > Di > Flo
2 | Ed | Ada > Bo > Ed
1 | Cy | Ada > Cy`,
  recursive: { cte: 'chain', level: 'depth', order: 'name' },
  mistakes: [`<code>UNION</code> instead of <code>UNION ALL</code> removes duplicate rows each round (extra work, and only stops cycles when whole rows repeat).`,
    `Type mismatch between the anchor and the recursive part ("recursive query … column 5 has type character varying in non-recursive term but type text overall") — cast in the anchor.`,
    `Sorting a path string works for display; for a robust sibling order build an array path (<code>ARRAY[id]</code>, <code>path || e.id</code>) and sort by it.`],
  dialects: [`SQL Server and Oracle write <code>WITH chain AS (…)</code> without RECURSIVE (Oracle also has <code>CONNECT BY</code>). MySQL 8, SQLite, BigQuery, Snowflake: <code>WITH RECURSIVE</code>. SQL Server limits recursion to 100 levels by default (<code>OPTION (MAXRECURSION n)</code>).`],
  tryit: [
    { q: 'Everyone in Bo\'s subtree (Bo included): change only the anchor.', sql: `WITH RECURSIVE sub AS (SELECT id, name FROM employees WHERE id = 2 UNION ALL SELECT e.id, e.name FROM employees e JOIN sub s ON e.manager_id = s.id) SELECT name FROM sub ORDER BY id;`, expected: `name\nBo\nDi\nEd\nFlo` },
    { q: 'Walk <b>up</b>: Flo\'s chain of managers to the top (flip the join direction).', sql: `WITH RECURSIVE up AS (SELECT id, name, manager_id, 0 AS lvl FROM employees WHERE id = 6 UNION ALL SELECT e.id, e.name, e.manager_id, u.lvl + 1 FROM employees e JOIN up u ON e.id = u.manager_id) SELECT name FROM up ORDER BY lvl;`, expected: `name\nFlo\nDi\nBo\nAda` },
  ],
  perf: `Each round is one join between the previous round's rows and employees — index <code>employees(manager_id)</code> for walking down, the primary key covers walking up. Depth, not table size, sets the number of rounds.`,
});

SQ.add({
  id: 't3-date-spine', group: 't3:rec', title: 'Daily totals with missing days filled (recursive date spine)', level: 'medium',
  prompt: `<p><code>sales(day, amount)</code> has no rows for days without sales. Return the total for <b>every</b> day from 2024-03-01 to 2024-03-05, with 0 for empty days.</p>`,
  idea: `<p>You cannot GROUP BY days that have no rows. Generate the days first — a "date spine" — then LEFT JOIN the facts. A recursive CTE generates a series: the anchor is the first day, each round adds one day, and the WHERE in the recursive part stops it.</p>`,
  schema: `CREATE TABLE sales (day date, amount int);`,
  data: `INSERT INTO sales VALUES ('2024-03-01',10), ('2024-03-01',5), ('2024-03-03',7), ('2024-03-05',2);`,
  sql: String.raw`
WITH RECURSIVE days AS (                           --> Generate the calendar.
  SELECT DATE '2024-03-01' AS day, 1 AS n          --> Anchor: the first day (n counts rounds).
  UNION ALL                                        --> Then repeatedly …
  SELECT day + 1, n + 1 FROM days                  --> … add one day to the previous round's row …
  WHERE day < DATE '2024-03-05'                    --> … until the last day is reached (stop condition).
)
SELECT d.day, COALESCE(SUM(s.amount), 0) AS total  --> Every day; SUM over no matches is NULL → 0.
FROM days d                                        --> Start from the complete calendar …
LEFT JOIN sales s ON s.day = d.day                 --> … attach that day's sales, if any.
GROUP BY d.day                                     --> One row per day.
ORDER BY d.day;                                    --> Chronological.
`,
  expected: `day | total
2024-03-01 | 15
2024-03-02 | 0
2024-03-03 | 7
2024-03-04 | 0
2024-03-05 | 2`,
  recursive: { cte: 'days', level: 'n', stopNote: 'The round that would produce 2024-03-06 finds no row satisfying day &lt; 2024-03-05, so it is empty and recursion stops.' },
  mistakes: [`Forgetting the stop condition creates an infinite loop (PostgreSQL runs until it is cancelled or out of memory). Put it in the recursive part's WHERE.`,
    `<code>COUNT(*)</code> instead of <code>COUNT(s.day)</code> for "number of sales per day" would count 1 on empty days (Tier 2's LEFT JOIN rule).`],
  dialects: [`PostgreSQL has <code>generate_series(start, stop, step)</code>; BigQuery <code>GENERATE_DATE_ARRAY</code> + UNNEST; Snowflake <code>GENERATOR</code> + <code>ROW_NUMBER</code> (or a calendar table); SQL Server 2022 <code>GENERATE_SERIES</code> (integers). Many teams keep a permanent <b>calendar table</b>.`],
  tryit: [{ q: 'Same result with <code>generate_series</code>.', sql: `SELECT d::date AS day, COALESCE(SUM(s.amount), 0) AS total FROM generate_series(DATE '2024-03-01', DATE '2024-03-05', INTERVAL '1 day') AS d LEFT JOIN sales s ON s.day = d::date GROUP BY d ORDER BY d;`, expected: `day | total\n2024-03-01 | 15\n2024-03-02 | 0\n2024-03-03 | 7\n2024-03-04 | 0\n2024-03-05 | 2` }],
});

SQ.add({
  id: 't3-bom', group: 't3:rec', title: 'Bill of materials: base parts needed for one bike', level: 'hard',
  prompt: `<p><code>bom(parent, child, qty)</code>: one <code>parent</code> needs <code>qty</code> of <code>child</code>. Children can have children. Return the total quantity of each <b>base part</b> (a part that is nobody's parent) needed to build one <code>'bike'</code>, ordered by part.</p>`,
  idea: `<p>Walk down the tree from the bike, <b>multiplying</b> quantities along the path: a wheel needs 32 spokes and a bike needs 2 wheels → 64 spokes. A part can be reached by several paths (bolts are in the hub and the frame), so finish with <code>SUM</code> per part. Keep only leaves with an anti-join on <code>parent</code>.</p>`,
  schema: `CREATE TABLE bom (parent text, child text, qty int);`,
  data: `INSERT INTO bom VALUES ('bike','wheel',2), ('bike','frame',1), ('wheel','spoke',32), ('wheel','rim',1), ('wheel','hub',1), ('frame','tube',3), ('hub','bolt',4), ('frame','bolt',2);`,
  sql: String.raw`
WITH RECURSIVE need AS (                        --> Every (part, quantity) reached from the bike.
  SELECT child AS part, qty AS total, 1 AS lvl  --> Anchor: the bike's direct components.
  FROM bom WHERE parent = 'bike'                --> Rows whose parent is the bike.
  UNION ALL                                     --> Then, level by level …
  SELECT b.child, n.total * b.qty, n.lvl + 1    --> … each component's children, quantities multiplied.
  FROM bom b                                    --> Look up children …
  JOIN need n ON b.parent = n.part              --> … of the parts found in the previous round.
)
SELECT part, SUM(total) AS total                --> Add up all paths to the same part.
FROM need                                       --> Everything the walk produced.
WHERE part NOT IN (SELECT parent FROM bom)      --> Leaves only (parent is never NULL here, so NOT IN is safe).
GROUP BY part                                   --> One row per base part.
ORDER BY part;                                  --> Required order.
`,
  expected: `part | total
bolt | 10
rim | 2
spoke | 64
tube | 3`,
  recursive: { cte: 'need', level: 'lvl', order: 'part' },
  mistakes: [`Adding instead of multiplying quantities down the tree.`, `Forgetting the final SUM: bolt would appear twice (8 via wheels→hub, 2 via the frame).`],
  tryit: [{ q: 'Base parts for an order of <b>3</b> bikes.', sql: `WITH RECURSIVE need AS (SELECT child AS part, qty * 3 AS total FROM bom WHERE parent = 'bike' UNION ALL SELECT b.child, n.total * b.qty FROM bom b JOIN need n ON b.parent = n.part) SELECT part, SUM(total) AS total FROM need WHERE part NOT IN (SELECT parent FROM bom) GROUP BY part ORDER BY part;`, expected: `part | total\nbolt | 30\nrim | 6\nspoke | 192\ntube | 9` }],
});

SQ.add({
  id: 't3-graph-cycle', group: 't3:rec', title: 'Reachable cities in a graph with cycles (path array / CYCLE clause)', level: 'hard',
  prompt: `<p><code>routes(src, dst)</code> are one-way flights; the network has cycles (A → B → C → A). Return every city reachable from <code>'A'</code> (other than A itself) with the <b>fewest hops</b> needed, ordered by hops and city.</p>`,
  idea: `<p>A plain recursive walk on a cyclic graph never ends: A → B → C → A → B → … Keep the <b>path</b> as an array and refuse to step onto a city already on the path (<code>r.dst &lt;&gt; ALL (w.path)</code>). Each path is then finite. Many paths may reach a city, so take <code>MIN(hops)</code>.</p>
    <p>PostgreSQL 14+ can do the bookkeeping for you with the standard <code>CYCLE</code> clause — see the try-it.</p>`,
  schema: `CREATE TABLE routes (src text, dst text);`,
  data: `INSERT INTO routes VALUES ('A','B'), ('B','C'), ('C','A'), ('C','D'), ('B','D'), ('D','E');`,
  sql: String.raw`
WITH RECURSIVE walk AS (                          --> Every simple path that starts at A.
  SELECT dst AS city, 1 AS hops,                  --> Anchor: one flight out of A …
         ARRAY['A', dst] AS path                  --> … path so far, as an array.
  FROM routes WHERE src = 'A'                     --> Flights leaving A.
  UNION ALL                                       --> Extend each path by one flight …
  SELECT r.dst, w.hops + 1, w.path || r.dst       --> … new city, one more hop, longer path …
  FROM routes r                                   --> … using any flight …
  JOIN walk w ON r.src = w.city                   --> … that leaves the city the path ended at …
  WHERE r.dst <> ALL (w.path)                     --> … unless it goes back to a city already on the path.
)
SELECT city, MIN(hops) AS hops                    --> Fewest hops per city.
FROM walk                                         --> All paths.
GROUP BY city                                     --> One row per city.
ORDER BY hops, city;                              --> Required order.
`,
  expected: `city | hops
B | 1
C | 2
D | 2
E | 3`,
  recursive: { cte: 'walk', level: 'hops', order: 'city', stopNote: 'Round 4 produced only E, and no flight leaves E, so there is nothing left to extend.' },
  mistakes: [`Removing the cycle guard makes the query run forever — it is not run here for that reason. As a last-resort safety net add a depth limit (<code>WHERE w.hops &lt; 20</code>).`,
    `<code>UNION</code> does not save you here: the rows differ (hops, path grow), so no row is ever an exact duplicate.`,
    `On large graphs, enumerating all simple paths explodes combinatorially. For shortest paths use a breadth-first walk that keeps only the first visit per city (or a graph engine).`],
  tryit: [{ q: 'PostgreSQL 14+: the <code>CYCLE</code> clause marks a row whose city already appeared on its path, and stops extending it.', sql: `WITH RECURSIVE walk(city, hops) AS (SELECT dst, 1 FROM routes WHERE src = 'A' UNION ALL SELECT r.dst, w.hops + 1 FROM routes r JOIN walk w ON r.src = w.city) CYCLE city SET is_cycle USING path\nSELECT city, MIN(hops) AS hops FROM walk WHERE NOT is_cycle AND city <> 'A' GROUP BY city ORDER BY hops, city;`, expected: `city | hops\nB | 1\nC | 2\nD | 2\nE | 3` }],
});

SQ.add({
  id: 't3-all-report', group: 't3:rec', title: 'All people who report to the head, at any depth', level: 'medium',
  links: { lc: { n: 1270, slug: 'all-people-report-to-the-given-manager' } },
  prompt: `<p><code>employees(employee_id, employee_name, manager_id)</code>. The head of the company (id 1) is recorded as their <b>own</b> manager. Return the ids of everyone who reports to the head directly or indirectly (not the head), in any order.</p>`,
  idea: `<p>A recursive walk down from the head. The data has a trap: the head's row points to itself, so a naive anchor (<code>manager_id = 1</code>) includes the head, the head's reports include the head again, … forever. Exclude the head in the anchor. (LeetCode guarantees at most 3 levels, so a triple self-join also passes — the recursive CTE works at any depth.)</p>`,
  schema: `CREATE TABLE employees (employee_id int PRIMARY KEY, employee_name text, manager_id int);`,
  data: `INSERT INTO employees VALUES (1,'Head',1), (2,'Bea',1), (77,'Rui',1), (4,'Dev',2), (7,'Lia',4), (3,'Ana',3), (8,'Jo',3), (9,'Kai',8);`,
  sql: String.raw`
WITH RECURSIVE team AS (                      --> Everyone below the head.
  SELECT employee_id, 1 AS lvl                --> Anchor: direct reports, level 1 …
  FROM employees                              --> … from employees …
  WHERE manager_id = 1 AND employee_id <> 1   --> … excluding the head's own self-loop.
  UNION ALL                                   --> Then repeatedly …
  SELECT e.employee_id, t.lvl + 1             --> … the reports of the previous round's people.
  FROM employees e                            --> Look up employees …
  JOIN team t ON e.manager_id = t.employee_id --> … managed by someone already in the team.
)
SELECT employee_id                            --> Just the ids.
FROM team;                                    --> Any order.
`,
  expected: `employee_id
2
77
4
7`,
  recursive: { cte: 'team', level: 'lvl' },
  mistakes: [`Without <code>employee_id &lt;&gt; 1</code> the head is in the anchor, and because the head manages themself, every round finds them again: an infinite loop. (Not run here for that reason.) Ana (id 3) is another self-managed root; she is never reached from the head.`],
  tryit: [{ q: 'The 3-level self-join that LeetCode\'s limit allows.', sql: `SELECT e1.employee_id FROM employees e1 JOIN employees e2 ON e1.manager_id = e2.employee_id JOIN employees e3 ON e2.manager_id = e3.employee_id WHERE e3.manager_id = 1 AND e1.employee_id <> 1;`, expected: `employee_id\n2\n77\n4\n7`, hint: 'It works only because the head\'s self-loop lets shorter chains "pad" up to three hops — and it silently misses anyone four levels down.' }],
});

SQ.add({
  id: 't3-missing-ids', group: 't3:rec', title: 'Find the missing customer ids (number series)', level: 'medium',
  links: { lc: { n: 1613, slug: 'find-the-missing-ids' } },
  prompt: `<p><code>customers(customer_id, name)</code>. Return the ids between 1 and the largest existing id that are <b>not</b> used, as <code>ids</code>, ascending.</p>`,
  idea: `<p>Generate every id from 1 to the maximum (a recursive series, stopped by a scalar subquery), then anti-join against the existing ids.</p>`,
  schema: `CREATE TABLE customers (customer_id int PRIMARY KEY, name text);`,
  data: `INSERT INTO customers VALUES (1,'A'), (4,'D'), (5,'E'), (7,'G');`,
  sql: String.raw`
WITH RECURSIVE ids AS (                              --> The numbers 1 … max.
  SELECT 1 AS id                                     --> Anchor: start at 1.
  UNION ALL                                          --> Then …
  SELECT id + 1 FROM ids                             --> … the next number …
  WHERE id < (SELECT MAX(customer_id) FROM customers)  --> … until the largest id (stop condition).
)
SELECT i.id AS ids                                   --> Name the output column.
FROM ids i                                           --> Every candidate id …
WHERE NOT EXISTS (                                   --> … that is not used …
  SELECT 1 FROM customers c WHERE c.customer_id = i.id  --> … by any customer.
)
ORDER BY i.id;                                       --> Ascending.
`,
  expected: `ids
2
3
6`,
  recursive: { cte: 'ids', level: 'id' },
  tryit: [{ q: 'With <code>generate_series</code> and <code>EXCEPT</code>.', sql: `SELECT g AS ids FROM generate_series(1, (SELECT MAX(customer_id) FROM customers)) AS g EXCEPT SELECT customer_id FROM customers ORDER BY ids;`, expected: `ids\n2\n3\n6` }],
});
