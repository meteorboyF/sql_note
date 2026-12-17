// Tier 2 — Joins.

// ===================================================================== join types
SQ.add({
  id: 't2-join-types', group: 't2:ex', example: true, title: 'Every employee with their department (LEFT JOIN + COALESCE)', level: 'easy',
  prompt: `<p><code>employees(id, name, dept_id)</code> and <code>departments(id, name)</code>. List <b>every</b> employee with their department name, showing <code>'No department'</code> for employees without one, ordered by employee id.</p>`,
  idea: `<p>"Every employee" means the employees table must not lose rows → <b>LEFT JOIN</b> with employees on the left. A LEFT JOIN keeps each left row at least once; when nothing matches, the right side's columns are NULL, and <code>COALESCE</code> replaces that NULL with a label.</p>
    <p>Open the <b>Join view</b>: each line is one matched pair. Dee (no dept_id) has no line and gets NULLs; Legal never matches anyone and is not in a LEFT JOIN result. The try-its run the INNER, FULL and CROSS versions on the same data.</p>`,
  schema: `CREATE TABLE departments (id int PRIMARY KEY, name text);
CREATE TABLE employees (id int PRIMARY KEY, name text, dept_id int REFERENCES departments(id));`,
  data: `INSERT INTO departments VALUES (10,'Eng'), (20,'Ops'), (30,'Legal');
INSERT INTO employees VALUES (1,'Ana',10), (2,'Ben',10), (3,'Cai',20), (4,'Dee',NULL);`,
  sql: String.raw`
SELECT e.name AS employee,                          --> Employee name, renamed.
       COALESCE(d.name, 'No department') AS department  --> d.name is NULL when there was no match → label it.
FROM employees e                                    --> Left side: every employee must survive.
LEFT JOIN departments d ON d.id = e.dept_id         --> Attach the matching department, or NULLs if none.
ORDER BY e.id;                                      --> Stable order.
`,
  expected: `employee | department
Ana | Eng
Ben | Eng
Cai | Ops
Dee | No department`,
  mistakes: [`Writing <code>FROM departments d LEFT JOIN employees e</code>: now <i>departments</i> are preserved — Legal appears with a NULL employee and Dee disappears. The table whose rows must all survive goes on the <b>left</b>.`,
    `<code>COALESCE(d.name, 'No department')</code> must use a column that is NULL <i>only</i> because of the missing match. If departments.name could itself be NULL, test <code>d.id IS NULL</code> to know whether a match happened.`],
  dialects: [`Every database supports INNER/LEFT/RIGHT/CROSS. <b>MySQL has no FULL OUTER JOIN</b> — emulate it with <code>LEFT JOIN … UNION ALL … RIGHT JOIN … WHERE left.id IS NULL</code>. Oracle's legacy <code>(+)</code> syntax and SQL Server's old <code>*=</code> are outer joins in the WHERE clause; do not write them.`],
  tryit: [
    { q: '<b>INNER JOIN</b>: only employees that have a department.', sql: `SELECT e.name AS employee, d.name AS department FROM employees e JOIN departments d ON d.id = e.dept_id ORDER BY e.id;`, expected: `employee | department\nAna | Eng\nBen | Eng\nCai | Ops` },
    { q: '<b>FULL JOIN</b>: everybody and every department, matched where possible.', sql: `SELECT e.name AS employee, d.name AS department FROM employees e FULL JOIN departments d ON d.id = e.dept_id;`, expected: `employee | department\nAna | Eng\nBen | Eng\nCai | Ops\nDee | NULL\nNULL | Legal` },
    { q: '<b>CROSS JOIN</b>: how many pairs does it produce?', sql: `SELECT COUNT(*) AS pairs FROM employees CROSS JOIN departments;`, expected: `pairs\n12`, hint: '4 employees × 3 departments.' },
    { q: 'Departments with <b>no</b> employees.', sql: `SELECT d.name FROM departments d LEFT JOIN employees e ON e.dept_id = d.id WHERE e.id IS NULL;`, expected: `name\nLegal` },
  ],
});

SQ.add({
  id: 't2-replace-id', group: 't2:basics', title: 'Replace employee id with the unique identifier', level: 'easy',
  links: { lc: { n: 1378, slug: 'replace-employee-id-with-the-unique-identifier' } },
  prompt: `<p><code>employees(id, name)</code> and <code>employee_uni(id, unique_id)</code>. Show every employee's <code>unique_id</code> (NULL if they have none) and <code>name</code>.</p>`,
  idea: `<p>Every employee must appear → LEFT JOIN from employees. Row 15 in employee_uni has no employee and simply never shows up.</p>`,
  schema: `CREATE TABLE employees (id int PRIMARY KEY, name text);
CREATE TABLE employee_uni (id int, unique_id int, PRIMARY KEY (id, unique_id));`,
  data: `INSERT INTO employees VALUES (1,'Asha'), (4,'Bilal'), (9,'Chen'), (12,'Dara');
INSERT INTO employee_uni VALUES (4,201), (12,202), (15,203);`,
  sql: String.raw`
SELECT u.unique_id, e.name                    --> unique_id from the right side (NULL when unmatched).
FROM employees e                              --> Every employee survives …
LEFT JOIN employee_uni u ON u.id = e.id;      --> … with their unique id if one exists.
`,
  expected: `unique_id | name
NULL | Asha
201 | Bilal
NULL | Chen
202 | Dara`,
  mistakes: [`An INNER JOIN would drop Asha and Chen. Before writing a join, ask: <b>which side's rows must all survive?</b>`],
});

SQ.add({
  id: 't2-product-sales', group: 't2:basics', title: 'Product sales analysis (INNER JOIN)', level: 'easy',
  links: { lc: { n: 1068, slug: 'product-sales-analysis-i' } },
  prompt: `<p>For every sale in <code>sales(sale_id, product_id, year, quantity, price)</code>, report <code>product_name, year, price</code> using <code>product(product_id, product_name)</code>.</p>`,
  idea: `<p>Every sale has a product (foreign key), so INNER and LEFT give the same result here. With INNER JOIN the order of the two tables does not matter.</p>`,
  schema: `CREATE TABLE product (product_id int PRIMARY KEY, product_name text);
CREATE TABLE sales (sale_id int, product_id int REFERENCES product, year int, quantity int, price int, PRIMARY KEY (sale_id, year));`,
  data: `INSERT INTO product VALUES (100,'Nokia'), (200,'Apple'), (300,'Samsung');
INSERT INTO sales VALUES (1,100,2023,10,5000), (2,100,2024,12,5000), (7,200,2024,15,9000);`,
  sql: String.raw`
SELECT p.product_name, s.year, s.price          --> Columns from both tables.
FROM sales s                                    --> One row per sale …
JOIN product p ON p.product_id = s.product_id;  --> … plus its product's name. Samsung has no sale and does not appear.
`,
  expected: `product_name | year | price
Nokia | 2023 | 5000
Nokia | 2024 | 5000
Apple | 2024 | 9000`,
  mistakes: [`<code>JOIN</code> on its own means <code>INNER JOIN</code>. <code>USING (product_id)</code> is a shorter ON when both columns have the same name — and the output then has a single <code>product_id</code> column.`],
  tryit: [{ q: 'Write it with <code>USING</code> and also show the product_id.', sql: `SELECT product_id, p.product_name, s.year, s.price FROM sales s JOIN product p USING (product_id) ORDER BY s.sale_id;`, expected: `product_id | product_name | year | price\n100 | Nokia | 2023 | 5000\n100 | Nokia | 2024 | 5000\n200 | Apple | 2024 | 9000` }],
});

SQ.add({
  id: 't2-students-exams', group: 't2:basics', title: 'Students and examinations (CROSS JOIN, then LEFT JOIN, then COUNT)', level: 'easy',
  links: { lc: { n: 1280, slug: 'students-and-examinations' } },
  prompt: `<p>For <b>every student and every subject</b>, return how many times the student attended that subject's exam (0 if never): <code>student_id, student_name, subject_name, attended_exams</code>, ordered by student_id and subject_name.</p>`,
  idea: `<p>"Every student × every subject" is a <b>CROSS JOIN</b> — it builds the full grid, including pairs that never happened. Then LEFT JOIN the facts onto the grid and count. <code>COUNT(e.student_id)</code> counts only real matches; <code>COUNT(*)</code> would count the NULL-filled row as 1.</p>
    <p>The Join view has two joins: pick <b>join 2</b> to see the 6-row grid on the left and the exam rows matched onto it (Ali + Math matches twice).</p>`,
  schema: `CREATE TABLE students (student_id int PRIMARY KEY, student_name text);
CREATE TABLE subjects (subject_name text PRIMARY KEY);
CREATE TABLE examinations (student_id int, subject_name text);`,
  data: `INSERT INTO students VALUES (1,'Ali'), (2,'Bea'), (5,'Cem');
INSERT INTO subjects VALUES ('Art'), ('Math');
INSERT INTO examinations VALUES (1,'Math'), (1,'Math'), (1,'Art'), (2,'Math');`,
  sql: String.raw`
SELECT s.student_id, s.student_name, sub.subject_name,   --> The grid's columns …
       COUNT(e.student_id) AS attended_exams             --> … and the number of REAL exam rows (NULLs not counted).
FROM students s                                          --> Every student …
CROSS JOIN subjects sub                                  --> … paired with every subject: 3 × 2 = 6 grid rows.
LEFT JOIN examinations e                                 --> Attach exam rows, keeping grid rows with none …
       ON e.student_id = s.student_id                    --> … same student …
      AND e.subject_name = sub.subject_name              --> … and same subject.
GROUP BY s.student_id, s.student_name, sub.subject_name  --> Back to one row per grid cell.
ORDER BY s.student_id, sub.subject_name;                 --> Required order.
`,
  expected: `student_id | student_name | subject_name | attended_exams
1 | Ali | Art | 1
1 | Ali | Math | 2
2 | Bea | Art | 0
2 | Bea | Math | 1
5 | Cem | Art | 0
5 | Cem | Math | 0`,
  join: { index: 1 },
  wrong: [{ sql: `SELECT s.student_id, s.student_name, sub.subject_name, COUNT(*) AS attended_exams FROM students s CROSS JOIN subjects sub LEFT JOIN examinations e ON e.student_id = s.student_id AND e.subject_name = sub.subject_name GROUP BY s.student_id, s.student_name, sub.subject_name ORDER BY s.student_id, sub.subject_name;`, why: '<code>COUNT(*)</code> counts the NULL-filled row a LEFT JOIN produces for an unmatched grid cell, so every 0 becomes 1.', expected: `student_id | student_name | subject_name | attended_exams\n1 | Ali | Art | 1\n1 | Ali | Math | 2\n2 | Bea | Art | 1\n2 | Bea | Math | 1\n5 | Cem | Art | 1\n5 | Cem | Math | 1` }],
  mistakes: [`Starting from <code>examinations</code> and joining outward: pairs with zero exams can never appear, because there is no row to start from. Build the grid first ("dense" output), then attach facts.`],
  perf: `A CROSS JOIN of n × m rows is fine for dimension-sized tables (students × subjects, dates × products). Never cross-join two large fact tables. Pre-aggregating examinations to (student, subject, count) before the LEFT JOIN avoids carrying duplicate rows through the join.`,
});

SQ.add({
  id: 't2-employee-bonus', group: 't2:basics', title: 'Employee bonus below 1000, or none (LEFT JOIN + NULL)', level: 'easy',
  links: { lc: { n: 577, slug: 'employee-bonus' } },
  prompt: `<p>Return the <code>name</code> and <code>bonus</code> of every employee whose bonus is <b>less than 1000</b> — including employees with no bonus row.</p>`,
  idea: `<p>LEFT JOIN so employees without a bonus row survive (bonus = NULL). Then filter in WHERE: <code>bonus &lt; 1000</code> alone would drop the NULLs (NULL &lt; 1000 is NULL), so add <code>OR b.bonus IS NULL</code>.</p>
    <p>Here the filter <b>must</b> be in WHERE: we want to remove employees whose bonus is 1000+. The Join view's ON-vs-WHERE box shows what would happen in ON: Dev's 2000 bonus would just fail to match, and Dev would come back with a NULL bonus.</p>`,
  schema: `CREATE TABLE employee (emp_id int PRIMARY KEY, name text, supervisor int, salary int);
CREATE TABLE bonus (emp_id int PRIMARY KEY, bonus int);`,
  data: `INSERT INTO employee VALUES (1,'Ann',3,70000), (2,'Bo',3,30000), (3,'Cy',NULL,40000), (4,'Dev',2,20000);
INSERT INTO bonus VALUES (2,500), (4,2000);`,
  sql: String.raw`
SELECT e.name, b.bonus                       --> Name plus bonus (NULL when there is no bonus row).
FROM employee e                              --> Every employee …
LEFT JOIN bonus b ON b.emp_id = e.emp_id     --> … with their bonus row if any.
WHERE b.bonus < 1000                         --> Keep small bonuses …
   OR b.bonus IS NULL;                       --> … and missing ones (otherwise NULL < 1000 drops them).
`,
  expected: `name | bonus
Ann | NULL
Bo | 500
Cy | NULL`,
  join: { trapNote: 'WHERE is correct here: the question is "which employees have a small or no bonus", so Dev (2000) must be removed. Moving the test into ON only stops the 2000 row from matching and brings Dev back with NULL.' },
  wrong: [{ sql: `SELECT e.name, b.bonus FROM employee e LEFT JOIN bonus b ON b.emp_id = e.emp_id WHERE b.bonus < 1000;`, why: 'Employees without a bonus have <code>b.bonus</code> = NULL, and <code>NULL &lt; 1000</code> is not TRUE.', expected: `name | bonus\nBo | 500` }],
  tryit: [{ q: 'Same result with <code>COALESCE</code>.', sql: `SELECT e.name, b.bonus FROM employee e LEFT JOIN bonus b ON b.emp_id = e.emp_id WHERE COALESCE(b.bonus, 0) < 1000;`, expected: `name | bonus\nAnn | NULL\nBo | 500\nCy | NULL` }],
});

// ===================================================================== fan-out
SQ.add({
  id: 't2-fanout', group: 't2:fanout', title: 'Order totals inflated by a double join (fan-out) — aggregate first', level: 'medium',
  prompt: `<p>Each order has several <code>items(order_id, product, amount)</code> and several <code>payments(order_id, paid)</code>. Return, per order, the total of its items and the total paid.</p>`,
  idea: `<p>Joining one order to its 2 items <b>and</b> its 2 payments produces 2 × 2 = 4 rows — every item is paired with every payment. SUM then counts each item twice and each payment twice. This is the <b>fan-out</b> (or "chasm") trap: two independent one-to-many joins multiply.</p>
    <p>Fix: bring each child table down to <b>one row per order</b> (aggregate in a subquery/CTE) <i>before</i> joining. Then every join is one-to-one. Run the demo to see the 4 multiplied rows.</p>`,
  schema: `CREATE TABLE orders (id int PRIMARY KEY, customer text);
CREATE TABLE items (order_id int, product text, amount int);
CREATE TABLE payments (order_id int, paid int);`,
  data: `INSERT INTO orders VALUES (1,'ann'), (2,'bob');
INSERT INTO items VALUES (1,'pen',10), (1,'ink',20), (2,'pad',5);
INSERT INTO payments VALUES (1,15), (1,15), (2,5);`,
  sql: String.raw`
SELECT o.id,                                          --> One row per order.
       i.items_total,                                 --> Already one value per order …
       p.paid_total                                   --> … so no multiplication can happen.
FROM orders o                                         --> Grain of the result: the order.
LEFT JOIN (SELECT order_id, SUM(amount) AS items_total  --> Items aggregated to one row per order …
           FROM items GROUP BY order_id) i ON i.order_id = o.id     --> … then joined 1:1.
LEFT JOIN (SELECT order_id, SUM(paid) AS paid_total     --> Payments aggregated to one row per order …
           FROM payments GROUP BY order_id) p ON p.order_id = o.id  --> … then joined 1:1.
ORDER BY o.id;                                        --> Stable order.
`,
  expected: `id | items_total | paid_total
1 | 30 | 30
2 | 5 | 5`,
  demos: [{ label: 'The multiplied rows behind the wrong answer', sql: `SELECT o.id, i.product, i.amount, p.paid FROM orders o JOIN items i ON i.order_id = o.id JOIN payments p ON p.order_id = o.id ORDER BY o.id, i.product;`, note: 'Order 1 has 2 items × 2 payments = 4 rows: each item appears twice and each payment appears twice.' }],
  wrong: [{ sql: `SELECT o.id, SUM(i.amount) AS items_total, SUM(p.paid) AS paid_total FROM orders o JOIN items i ON i.order_id = o.id JOIN payments p ON p.order_id = o.id GROUP BY o.id ORDER BY o.id;`, why: 'Order 1 is joined to 2 items × 2 payments = 4 rows, so both sums are doubled.', expected: `id | items_total | paid_total\n1 | 60 | 60\n2 | 5 | 5` }],
  mistakes: [`"Fixing" it with <code>SUM(DISTINCT amount)</code>: it breaks as soon as two items have the same amount. Fix the grain, not the symptom.`,
    `The general rule: before every join, say the <b>grain</b> of each side ("one row per order", "one row per order item"). Joining two tables of different finer grains to a coarser one multiplies.`],
  tryit: [{ q: 'Write the fix with two CTEs instead of subqueries.', sql: `WITH it AS (SELECT order_id, SUM(amount) AS items_total FROM items GROUP BY order_id),\n     pa AS (SELECT order_id, SUM(paid) AS paid_total FROM payments GROUP BY order_id)\nSELECT o.id, it.items_total, pa.paid_total FROM orders o LEFT JOIN it ON it.order_id = o.id LEFT JOIN pa ON pa.order_id = o.id ORDER BY o.id;`, expected: `id | items_total | paid_total\n1 | 30 | 30\n2 | 5 | 5` }],
  perf: `Aggregating first also makes the join cheaper: the joined inputs shrink to one row per order. In BI tools (Looker, Power BI) the same trap is called a "fan trap"; semantic layers solve it with symmetric aggregates.`,
});

// ===================================================================== ON vs WHERE
SQ.add({
  id: 't2-on-vs-where', group: 't2:ex', example: true, title: 'Paid orders per customer, including zero (filter in ON)', level: 'easy',
  prompt: `<p>List <b>every</b> customer with the number of their <b>paid</b> orders — 0 for customers with none.</p>`,
  idea: `<p>The filter <code>status = 'paid'</code> describes which <b>orders</b> to attach, not which customers to keep — so it goes in the <b>ON</b> clause. Rows of the right table that fail ON simply do not match; the left row survives with NULLs, and <code>COUNT(o.id)</code> counts 0.</p>
    <p>Put the same test in WHERE and it runs <b>after</b> the join, on the NULL-filled rows: <code>NULL = 'paid'</code> is not TRUE, so Bob and Cy disappear. Run the wrong query below.</p>`,
  schema: `CREATE TABLE customers (id int PRIMARY KEY, name text);
CREATE TABLE orders (id int PRIMARY KEY, customer_id int, status text);`,
  data: `INSERT INTO customers VALUES (1,'Ann'), (2,'Bob'), (3,'Cy');
INSERT INTO orders VALUES (1,1,'paid'), (2,1,'paid'), (3,2,'refunded'), (4,1,'refunded');`,
  sql: String.raw`
SELECT c.name,                         --> Customer name.
       COUNT(o.id) AS paid_orders      --> Counts matched orders only; NULL-filled rows count 0.
FROM customers c                       --> Every customer must survive.
LEFT JOIN orders o                     --> Attach orders …
       ON o.customer_id = c.id         --> … of this customer …
      AND o.status = 'paid'            --> … that are paid. Part of the MATCH rule, so no customer is lost.
GROUP BY c.id, c.name                  --> One row per customer.
ORDER BY c.id;                         --> Stable order.
`,
  expected: `name | paid_orders
Ann | 2
Bob | 0
Cy | 0`,
  wrong: [{ sql: `SELECT c.name, COUNT(o.id) AS paid_orders FROM customers c LEFT JOIN orders o ON o.customer_id = c.id WHERE o.status = 'paid' GROUP BY c.id, c.name ORDER BY c.id;`, why: 'WHERE runs after the join: Bob\'s only order is refunded and Cy has none, so their rows fail <code>o.status = \'paid\'</code> (FALSE or NULL) and vanish. The LEFT JOIN has become an INNER JOIN.', expected: `name | paid_orders\nAnn | 2` }],
  mistakes: [`The mirror-image trap: a condition on the <b>left</b> table in the ON of a LEFT JOIN (<code>LEFT JOIN orders o ON o.customer_id = c.id AND c.name = 'Ann'</code>) does <b>not</b> remove other customers — it only stops their orders from matching. Filters on the preserved side belong in WHERE.`],
  tryit: [{ q: 'Show each customer with paid and refunded counts side by side (one join, conditional aggregation).', sql: `SELECT c.name, COUNT(o.id) FILTER (WHERE o.status = 'paid') AS paid, COUNT(o.id) FILTER (WHERE o.status = 'refunded') AS refunded FROM customers c LEFT JOIN orders o ON o.customer_id = c.id GROUP BY c.id, c.name ORDER BY c.id;`, expected: `name | paid | refunded\nAnn | 2 | 1\nBob | 0 | 1\nCy | 0 | 0` }],
});

SQ.add({
  id: 't2-market-analysis', group: 't2:onwhere', title: 'Orders per user in one year, zeros included', level: 'medium',
  links: { lc: { n: 1158, slug: 'market-analysis-i' } },
  prompt: `<p>For each user return <code>buyer_id</code>, <code>join_date</code> and the number of orders they <b>bought</b> in 2024 (<code>orders_in_2024</code>), including users with none. (The original problem uses 2019.)</p>`,
  idea: `<p>Same pattern as the worked example: the date condition restricts which <b>orders</b> match, so it goes in ON. Write the year as a half-open range <code>&gt;= '2024-01-01' AND &lt; '2025-01-01'</code> — it works for dates and timestamps and lets an index on order_date be used (unlike <code>EXTRACT(YEAR FROM order_date) = 2024</code>).</p>`,
  schema: `CREATE TABLE users (user_id int PRIMARY KEY, join_date date, favorite_brand text);
CREATE TABLE orders (order_id int PRIMARY KEY, order_date date, item_id int, buyer_id int, seller_id int);`,
  data: `INSERT INTO users VALUES (1,'2023-01-01','Lenovo'), (2,'2023-02-09','Samsung'), (3,'2023-01-19','LG'), (4,'2023-05-21','HP');
INSERT INTO orders VALUES (1,'2024-08-01',4,1,2), (2,'2023-08-02',2,1,3), (3,'2024-08-03',3,2,3), (4,'2023-08-04',1,4,2), (5,'2023-08-04',1,3,4), (6,'2024-08-05',2,2,4);`,
  sql: String.raw`
SELECT u.user_id AS buyer_id,                      --> Rename as asked.
       u.join_date,                                --> Comes from users.
       COUNT(o.order_id) AS orders_in_2024         --> Matched orders only → 0 for nobody.
FROM users u                                       --> Every user survives.
LEFT JOIN orders o                                 --> Attach their purchases …
       ON o.buyer_id = u.user_id                   --> … as the buyer …
      AND o.order_date >= DATE '2024-01-01'        --> … from 2024 on …
      AND o.order_date <  DATE '2025-01-01'        --> … and before 2025 (half-open range).
GROUP BY u.user_id, u.join_date;                   --> One row per user.
`,
  expected: `buyer_id | join_date | orders_in_2024
1 | 2023-01-01 | 1
2 | 2023-02-09 | 2
3 | 2023-01-19 | 0
4 | 2023-05-21 | 0`,
  wrong: [{ sql: `SELECT u.user_id AS buyer_id, u.join_date, COUNT(o.order_id) AS orders_in_2024 FROM users u LEFT JOIN orders o ON o.buyer_id = u.user_id WHERE EXTRACT(YEAR FROM o.order_date) = 2024 GROUP BY u.user_id, u.join_date;`, why: 'Year filter in WHERE: users 3 and 4 have no 2024 orders, their rows fail the test and disappear.', expected: `buyer_id | join_date | orders_in_2024\n1 | 2023-01-01 | 1\n2 | 2023-02-09 | 2` }],
});

// ===================================================================== self-joins
SQ.add({
  id: 't2-earn-more', group: 't2:self', title: 'Employees earning more than their managers (self-join)', level: 'easy',
  links: { lc: { n: 181, slug: 'employees-earning-more-than-their-managers' } },
  prompt: `<p><code>employee(id, name, salary, manager_id)</code>. Return the names of employees who earn more than their manager, as <code>employee</code>.</p>`,
  idea: `<p>A <b>self-join</b> uses the same table twice under two aliases with different roles: <code>e</code> = the employee, <code>m</code> = their manager. The join condition connects the roles: <code>m.id = e.manager_id</code>. After that it is an ordinary comparison between two columns of one joined row.</p>`,
  schema: `CREATE TABLE employee (id int PRIMARY KEY, name text, salary int, manager_id int);`,
  data: `INSERT INTO employee VALUES (1,'Ana',7000,3), (2,'Ben',8000,4), (3,'Cai',6000,NULL), (4,'Dee',9000,NULL), (5,'Eli',6500,1);`,
  sql: String.raw`
SELECT e.name AS employee              --> The employee's name.
FROM employee e                        --> Role 1: the employee.
JOIN employee m ON m.id = e.manager_id --> Role 2: the same table again, as the employee's manager.
WHERE e.salary > m.salary;             --> Compare the two roles' salaries in one joined row.
`,
  expected: `employee
Ana`,
  mistakes: [`Writing <code>ON e.id = m.manager_id</code> swaps the roles (it finds managers earning more than their reports).`, `People without a manager (Cai, Dee) drop out of the inner join — correct here, since they have no manager to out-earn.`],
  tryit: [{ q: 'List every employee with their manager\'s name (NULL for the top bosses).', sql: `SELECT e.name AS employee, m.name AS manager FROM employee e LEFT JOIN employee m ON m.id = e.manager_id ORDER BY e.id;`, expected: `employee | manager\nAna | Cai\nBen | Dee\nCai | NULL\nDee | NULL\nEli | Ana` }],
});

SQ.add({
  id: 't2-managers-5', group: 't2:self', title: 'Managers with at least five direct reports', level: 'medium',
  links: { lc: { n: 570, slug: 'managers-with-at-least-5-direct-reports' } },
  prompt: `<p>Return the names of managers with <b>at least five</b> direct reports in <code>employee(id, name, manager_id)</code>. Some rows point to a manager id that does not exist in the table — those must not be reported.</p>`,
  idea: `<p>Join each employee to their manager (self-join), group by the <b>manager</b>, keep groups with 5+ rows. The inner join also solves the dangling-id trap: the five people reporting to the non-existent id 99 match no manager row and vanish before grouping.</p>`,
  schema: `CREATE TABLE employee (id int PRIMARY KEY, name text, manager_id int);`,
  data: `INSERT INTO employee VALUES (1,'Boss',NULL), (2,'A',1), (3,'B',1), (4,'C',1), (5,'D',1), (6,'E',1), (7,'F',2), (8,'G',2),
 (9,'H',99), (10,'I',99), (11,'J',99), (12,'K',99), (13,'L',99);`,
  sql: String.raw`
SELECT m.name                          --> The manager's name.
FROM employee e                        --> Every employee (the report) …
JOIN employee m ON m.id = e.manager_id --> … joined to their manager; id 99 matches nothing.
GROUP BY m.id, m.name                  --> One group per manager (id too, in case two managers share a name).
HAVING COUNT(*) >= 5;                  --> 5+ direct reports.
`,
  expected: `name
Boss`,
  mistakes: [`<code>GROUP BY manager_id HAVING COUNT(*) &gt;= 5</code> alone returns id 99 too — an id with no employee. Joining (or <code>WHERE id IN (…)</code>) filters it.`, `Grouping by name only merges two different managers who happen to share a name.`],
});

SQ.add({
  id: 't2-rising-temp', group: 't2:self', title: 'Rising temperature (self-join on the previous day)', level: 'easy',
  links: { lc: { n: 197, slug: 'rising-temperature' } },
  prompt: `<p><code>weather(id, record_date, temperature)</code>. Return the ids of days that were warmer than the <b>previous calendar day</b>. Some days are missing.</p>`,
  idea: `<p>Join each day <code>w</code> to the row of the day before, <code>y</code>, by <b>date arithmetic</b>: <code>y.record_date = w.record_date - 1</code> (date − integer = date in PostgreSQL). If yesterday is missing there is no match, so that day cannot qualify — exactly right.</p>
    <p>Do not join on <code>id - 1</code>: ids are not dates (Jan 4 is missing here).</p>`,
  schema: `CREATE TABLE weather (id int PRIMARY KEY, record_date date UNIQUE, temperature int);`,
  data: `INSERT INTO weather VALUES (1,'2024-01-01',10), (2,'2024-01-02',25), (3,'2024-01-03',20), (4,'2024-01-05',30), (5,'2024-01-06',35);`,
  sql: String.raw`
SELECT w.id                                        --> The warmer day's id.
FROM weather w                                     --> Each day …
JOIN weather y ON y.record_date = w.record_date - 1 --> … with the row for the calendar day before (no row → no match).
WHERE w.temperature > y.temperature;               --> Warmer than yesterday.
`,
  expected: `id
2
5`,
  wrong: [{ sql: `SELECT w.id FROM weather w JOIN weather y ON y.id = w.id - 1 WHERE w.temperature > y.temperature;`, why: 'Consecutive ids are not consecutive days: id 4 (Jan 5) is compared with id 3 (Jan 3).', expected: `id\n2\n4\n5` }],
  dialects: [`Date minus one day: MySQL <code>DATE_SUB(d, INTERVAL 1 DAY)</code> or <code>DATEDIFF(a, b) = 1</code>; SQL Server <code>DATEADD(day, -1, d)</code>; BigQuery <code>DATE_SUB(d, INTERVAL 1 DAY)</code>; Snowflake <code>DATEADD(day, -1, d)</code>; SQLite <code>date(d, '-1 day')</code>.`],
  tryit: [{ q: 'Preview of Tier 4: solve it with <code>LAG</code> — careful, LAG gives the previous <i>row</i>, so also check the date gap.', sql: `SELECT id FROM (SELECT id, record_date, temperature, LAG(record_date) OVER (ORDER BY record_date) AS prev_date, LAG(temperature) OVER (ORDER BY record_date) AS prev_temp FROM weather) t WHERE prev_date = record_date - 1 AND temperature > prev_temp;`, expected: `id\n2\n5` }],
});

SQ.add({
  id: 't2-reports-to-each', group: 't2:self', title: 'Number of employees reporting to each manager', level: 'easy',
  links: { lc: { n: 1731, slug: 'the-number-of-employees-which-report-to-each-employee' } },
  prompt: `<p>For every employee with at least one direct report, return <code>employee_id, name, reports_count</code> and the reports' average age rounded to the nearest integer (<code>average_age</code>), ordered by employee_id.</p>`,
  idea: `<p>Self-join manager <code>m</code> to reports <code>e</code> with an <b>inner</b> join (managers without reports drop out — as required), group by the manager, aggregate the reports.</p>`,
  schema: `CREATE TABLE employees (employee_id int PRIMARY KEY, name text, reports_to int, age int);`,
  data: `INSERT INTO employees VALUES (1,'Mona',NULL,50), (2,'Ravi',1,31), (3,'Sara',1,36), (4,'Tom',3,29), (5,'Uma',NULL,44);`,
  sql: String.raw`
SELECT m.employee_id, m.name,                    --> The manager.
       COUNT(*) AS reports_count,                --> How many reports joined to them.
       ROUND(AVG(e.age)) AS average_age          --> Reports' average age; ROUND(numeric) rounds .5 up (33.5 → 34).
FROM employees m                                 --> Role: manager …
JOIN employees e ON e.reports_to = m.employee_id --> … and each of their direct reports.
GROUP BY m.employee_id, m.name                   --> One row per manager.
ORDER BY m.employee_id;                          --> Required order.
`,
  expected: `employee_id | name | reports_count | average_age
1 | Mona | 2 | 34
3 | Sara | 1 | 29`,
  mistakes: [`In some databases <code>AVG(int)</code> returns an integer (SQL Server truncates: 33). Cast first: <code>AVG(e.age * 1.0)</code>. PostgreSQL returns numeric, and ROUND of numeric rounds half away from zero.`],
});

// ===================================================================== semi / anti joins
SQ.add({
  id: 't2-visits-no-trans', group: 't2:semi', title: 'Visits without a transaction (anti-join: LEFT JOIN … IS NULL)', level: 'easy',
  links: { lc: { n: 1581, slug: 'customer-who-visited-but-did-not-make-any-transactions' } },
  prompt: `<p><code>visits(visit_id, customer_id)</code> and <code>transactions(transaction_id, visit_id, amount)</code>. For each customer, count the visits in which they made <b>no</b> transaction: <code>customer_id, count_no_trans</code>.</p>`,
  idea: `<p>An <b>anti-join</b> keeps left rows with <b>no</b> match. With LEFT JOIN: join, then keep rows where a never-NULL column of the right side (its primary key) is NULL — those are exactly the unmatched rows.</p>
    <p>Here the filter <b>has</b> to be in WHERE (it inspects the result of the join). The Join view's ON-vs-WHERE box shows why ON would be meaningless for this test.</p>`,
  schema: `CREATE TABLE visits (visit_id int PRIMARY KEY, customer_id int);
CREATE TABLE transactions (transaction_id int PRIMARY KEY, visit_id int, amount int);`,
  data: `INSERT INTO visits VALUES (1,10), (2,11), (3,10), (4,12), (5,10), (6,13);
INSERT INTO transactions VALUES (1,2,50), (2,3,20), (3,3,30), (4,6,10);`,
  sql: String.raw`
SELECT v.customer_id,                              --> Group key.
       COUNT(*) AS count_no_trans                  --> Visits left after the anti-join filter.
FROM visits v                                      --> Every visit …
LEFT JOIN transactions t ON t.visit_id = v.visit_id  --> … with its transactions (visit 3 matches twice).
WHERE t.transaction_id IS NULL                     --> Keep only visits that matched nothing.
GROUP BY v.customer_id;                            --> Count per customer.
`,
  expected: `customer_id | count_no_trans
10 | 2
12 | 1`,
  join: { trapNote: 'here WHERE is the point: <code>t.transaction_id IS NULL</code> must look at the joined result to find visits that matched nothing. Moved into ON it means "match only transactions whose id is NULL", which matches nothing and keeps every visit.' },
  tryit: [{ q: 'Write it with <code>NOT EXISTS</code>.', sql: `SELECT customer_id, COUNT(*) AS count_no_trans FROM visits v WHERE NOT EXISTS (SELECT 1 FROM transactions t WHERE t.visit_id = v.visit_id) GROUP BY customer_id;`, expected: `customer_id | count_no_trans\n10 | 2\n12 | 1` }],
  perf: `PostgreSQL turns both LEFT JOIN … IS NULL and NOT EXISTS into the same <b>hash anti-join</b>. Test the right table's primary key (never NULL in a real match), not a nullable column like amount.`,
});

SQ.add({
  id: 't2-semi-exists', group: 't2:semi', title: 'Customers with a big order: EXISTS vs JOIN duplicates (semi-join)', level: 'easy',
  prompt: `<p>Return the names of customers who placed <b>at least one</b> order over 100. Each customer once.</p>`,
  idea: `<p>A <b>semi-join</b> asks "is there at least one match?" — it never multiplies rows. <code>EXISTS</code> and <code>IN</code> are semi-joins. A regular JOIN returns one row <b>per match</b>, so Ann (two big orders) appears twice and you need DISTINCT to undo it.</p>
    <p>The <b>Per row</b> tab evaluates the EXISTS test for each customer, next to the number of matching orders — the factor a JOIN would multiply that customer by.</p>`,
  schema: `CREATE TABLE customers (id int PRIMARY KEY, name text);
CREATE TABLE orders (id int PRIMARY KEY, customer_id int, amount int);`,
  data: `INSERT INTO customers VALUES (1,'Ann'), (2,'Bob'), (3,'Cy');
INSERT INTO orders VALUES (1,1,150), (2,1,300), (3,2,80), (4,3,120);`,
  sql: String.raw`
SELECT c.name                          --> One row per qualifying customer.
FROM customers c                       --> Each customer …
WHERE EXISTS (                         --> … if at least one row exists …
  SELECT 1 FROM orders o               --> … among the orders …
  WHERE o.customer_id = c.id           --> … of this customer …
    AND o.amount > 100                 --> … over 100. EXISTS stops at the first one found.
);                                     --> Never duplicates the customer.
`,
  expected: `name
Ann
Cy`,
  rows: { label: 'Per row', from: 'customers', show: 'id, name', order: 'id', note: 'The subquery is evaluated per customer. EXISTS only cares whether the count is 0 or not; a JOIN would repeat the customer once per matching order.',
    exprs: [{ sql: 'EXISTS (SELECT 1 FROM orders o WHERE o.customer_id = customers.id AND o.amount > 100)', label: 'EXISTS (order > 100)' }, { sql: '(SELECT COUNT(*) FROM orders o WHERE o.customer_id = customers.id AND o.amount > 100)', label: 'matching orders = JOIN copies' }] },
  wrong: [{ sql: `SELECT c.name FROM customers c JOIN orders o ON o.customer_id = c.id WHERE o.amount > 100;`, why: 'A JOIN returns one row per matching order, so Ann appears twice.', expected: `name\nAnn\nAnn\nCy` }],
  tryit: [{ q: 'Write it with <code>IN</code>.', sql: `SELECT name FROM customers WHERE id IN (SELECT customer_id FROM orders WHERE amount > 100);`, expected: `name\nAnn\nCy` }],
  perf: `PostgreSQL plans EXISTS/IN as a <b>semi-join</b> (hash or nested loop) that stops at the first match per row. JOIN + DISTINCT first builds all the duplicate rows and then sorts or hashes them away.`,
});

SQ.add({
  id: 't2-sales-person', group: 't2:semi', title: 'Salespeople with no orders for company RED (anti-join with a join inside)', level: 'easy',
  links: { lc: { n: 607, slug: 'sales-person' } },
  prompt: `<p>Return the names of salespeople who have <b>no</b> orders for the company named <code>'RED'</code>.</p>`,
  idea: `<p>"No order for RED" is an anti-join against the set of (salesperson, RED order) pairs. NOT EXISTS lets the subquery contain its own join. The tempting <code>WHERE c.name &lt;&gt; 'RED'</code> answers a different question — "has some order that is not for RED" — and also loses salespeople with no orders at all.</p>`,
  schema: `CREATE TABLE salesperson (sales_id int PRIMARY KEY, name text);
CREATE TABLE company (com_id int PRIMARY KEY, name text);
CREATE TABLE orders (order_id int PRIMARY KEY, com_id int, sales_id int);`,
  data: `INSERT INTO salesperson VALUES (1,'Ola'), (2,'Ken'), (3,'Lia'), (4,'Max');
INSERT INTO company VALUES (1,'RED'), (2,'BLUE'), (3,'GREEN');
INSERT INTO orders VALUES (1,1,2), (2,2,1), (3,1,4), (4,3,4);`,
  sql: String.raw`
SELECT s.name                               --> Salesperson name.
FROM salesperson s                          --> Every salesperson …
WHERE NOT EXISTS (                          --> … for whom there is no …
  SELECT 1                                  --> (any row will do)
  FROM orders o                             --> … order …
  JOIN company c ON c.com_id = o.com_id     --> … (with its company) …
  WHERE o.sales_id = s.sales_id             --> … made by this salesperson …
    AND c.name = 'RED'                      --> … for RED.
);                                          --> Lia has no orders at all and correctly qualifies.
`,
  expected: `name
Ola
Lia`,
  wrong: [{ sql: `SELECT DISTINCT s.name FROM salesperson s JOIN orders o ON o.sales_id = s.sales_id JOIN company c ON c.com_id = o.com_id WHERE c.name <> 'RED';`, why: 'Finds salespeople with at least one non-RED order: Max (who also sold to RED) sneaks in, and Lia (no orders) is lost.', expected: `name\nOla\nMax` }],
  tryit: [{ q: 'Write it with <code>NOT IN</code> — and explain why it is safe here.', sql: `SELECT name FROM salesperson WHERE sales_id NOT IN (SELECT o.sales_id FROM orders o JOIN company c ON c.com_id = o.com_id WHERE c.name = 'RED');`, expected: `name\nOla\nLia`, hint: 'It is safe only because orders.sales_id is never NULL in this data. One NULL there and the result would be empty.' }],
});

// ===================================================================== range / non-equi joins
SQ.add({
  id: 't2-scd2-lookup', group: 't2:range', title: 'Price at order time from a history table (SCD2 range join)', level: 'medium',
  prompt: `<p><code>price_history(product_id, price, valid_from, valid_to)</code> keeps every price a product ever had; <code>valid_to</code> is the day the next price started (exclusive) and NULL for the current price. Return <code>order_id, ordered_at, price, revenue</code> for every order, using the price valid <b>on the order date</b>.</p>`,
  idea: `<p>This is a <b>range join</b> (a non-equi join): match the product with <code>=</code>, then the date with an interval test. Use a <b>half-open</b> interval <code>[valid_from, valid_to)</code>: <code>ordered_at &gt;= valid_from AND ordered_at &lt; valid_to</code>, and treat a NULL valid_to as "still valid".</p>
    <p>This is how you look up a Slowly Changing Dimension Type 2 (Tier 8): exactly one history row is valid at any moment, so each order matches exactly once.</p>`,
  schema: `CREATE TABLE price_history (product_id int, price numeric(8,2), valid_from date, valid_to date);
CREATE TABLE orders (order_id int PRIMARY KEY, product_id int, ordered_at date, qty int);`,
  data: `INSERT INTO price_history VALUES (1,10.00,'2024-01-01','2024-03-01'), (1,12.00,'2024-03-01',NULL), (2,5.00,'2024-01-01',NULL);
INSERT INTO orders VALUES (100,1,'2024-02-15',2), (101,1,'2024-03-01',1), (102,2,'2024-03-10',4), (103,1,'2024-04-20',3);`,
  sql: String.raw`
SELECT o.order_id, o.ordered_at, h.price,               --> Order info plus the price that applied.
       o.qty * h.price AS revenue                       --> Revenue at the historical price.
FROM orders o                                           --> Every order …
JOIN price_history h                                    --> … joined to a history row …
  ON h.product_id = o.product_id                        --> … of the same product …
 AND o.ordered_at >= h.valid_from                       --> … that had started by the order date …
 AND (o.ordered_at < h.valid_to OR h.valid_to IS NULL)  --> … and had not ended yet (NULL = current).
ORDER BY o.order_id;                                    --> Stable order.
`,
  expected: `order_id | ordered_at | price | revenue
100 | 2024-02-15 | 10.00 | 20.00
101 | 2024-03-01 | 12.00 | 12.00
102 | 2024-03-10 | 5.00 | 20.00
103 | 2024-04-20 | 12.00 | 36.00`,
  wrong: [{ sql: `SELECT o.order_id, o.ordered_at, h.price, o.qty * h.price AS revenue FROM orders o JOIN price_history h ON h.product_id = o.product_id AND o.ordered_at BETWEEN h.valid_from AND h.valid_to ORDER BY o.order_id;`, why: 'Two bugs at once. BETWEEN is inclusive at both ends, so on 2024-03-01 the <b>old</b> price row also matches (order 101 got 10.00). And <code>BETWEEN … AND NULL</code> is NULL, so every order at a current price (102, 103) silently disappears.', expected: `order_id | ordered_at | price | revenue\n100 | 2024-02-15 | 10.00 | 20.00\n101 | 2024-03-01 | 10.00 | 10.00` }],
  mistakes: [`Overlapping history rows (a data bug) make one order match twice and double revenue. Validate the history: no two rows of a product may overlap (in PostgreSQL an exclusion constraint on a <code>daterange</code> can enforce it).`],
  dialects: [`PostgreSQL range types make this elegant: <code>daterange(valid_from, valid_to) @&gt; o.ordered_at</code> (NULL upper bound = unbounded) and can be indexed with GiST.`],
  tryit: [{ q: 'Write the open end with <code>COALESCE(valid_to, DATE \'infinity\')</code> instead of the OR.', sql: `SELECT o.order_id, h.price FROM orders o JOIN price_history h ON h.product_id = o.product_id AND o.ordered_at >= h.valid_from AND o.ordered_at < COALESCE(h.valid_to, DATE 'infinity') ORDER BY o.order_id;`, expected: `order_id | price\n100 | 10.00\n101 | 12.00\n102 | 5.00\n103 | 12.00` },
    { q: 'Same lookup with a range type and <code>@&gt;</code> (contains).', sql: `SELECT o.order_id, h.price FROM orders o JOIN price_history h ON h.product_id = o.product_id AND daterange(h.valid_from, h.valid_to) @> o.ordered_at ORDER BY o.order_id;`, expected: `order_id | price\n100 | 10.00\n101 | 12.00\n102 | 5.00\n103 | 12.00`, hint: '<code>daterange(a, b)</code> is <code>[a, b)</code> by default and an upper bound of NULL means "no end".' }],
  perf: `Range joins cannot use a hash join (there is no single key to hash), so PostgreSQL uses a nested loop — fast with an index on <code>(product_id, valid_from)</code>, slow without. Warehouses (Snowflake, BigQuery) handle large range joins poorly; there you often pre-compute a "date × product" price table instead.`,
});

SQ.add({
  id: 't2-time-window', group: 't2:range', title: 'Purchases within 30 minutes after an ad click (time-window join)', level: 'medium',
  prompt: `<p>Attribute a purchase to an ad click if the <b>same user</b> bought within 30 minutes after clicking (inclusive). Return <code>user_id, clicked_at, purchased_at, amount</code> for the attributed purchases, ordered by purchase time.</p>`,
  idea: `<p>Another non-equi join: equality on the user, then a <b>window of time</b> relative to the click: <code>purchased_at &gt;= clicked_at AND purchased_at &lt;= clicked_at + INTERVAL '30 minutes'</code>. Purchases outside every window match nothing and drop out of the inner join.</p>`,
  schema: `CREATE TABLE ad_clicks (user_id int, clicked_at timestamp);
CREATE TABLE purchases (user_id int, purchased_at timestamp, amount int);`,
  data: `INSERT INTO ad_clicks VALUES (1,'2024-05-01 10:00'), (1,'2024-05-01 12:00'), (2,'2024-05-01 09:00');
INSERT INTO purchases VALUES (1,'2024-05-01 10:20',50), (1,'2024-05-01 11:00',20), (1,'2024-05-01 12:29',30), (2,'2024-05-01 09:31',40);`,
  sql: String.raw`
SELECT c.user_id, c.clicked_at, p.purchased_at, p.amount        --> The click and the purchase it gets credit for.
FROM ad_clicks c                                                --> Every click …
JOIN purchases p                                                --> … paired with purchases …
  ON p.user_id = c.user_id                                      --> … by the same user …
 AND p.purchased_at >= c.clicked_at                             --> … not before the click …
 AND p.purchased_at <= c.clicked_at + INTERVAL '30 minutes'     --> … and at most 30 minutes after it.
ORDER BY p.purchased_at;                                        --> Chronological.
`,
  expected: `user_id | clicked_at | purchased_at | amount
1 | 2024-05-01 10:00:00 | 2024-05-01 10:20:00 | 50
1 | 2024-05-01 12:00:00 | 2024-05-01 12:29:00 | 30`,
  mistakes: [`Two clicks 10 minutes apart both "own" a purchase that follows them → the purchase is counted twice. Real attribution picks one click (last-touch: the latest click before the purchase) — that is a LATERAL / window-function job (Tier 4–5).`,
    `Comparing <code>timestamptz</code> with local <code>timestamp</code> values silently shifts by the session time zone.`],
  dialects: [`Interval arithmetic: MySQL <code>c.clicked_at + INTERVAL 30 MINUTE</code>; SQL Server <code>DATEADD(minute, 30, c.clicked_at)</code>; BigQuery <code>TIMESTAMP_ADD(c.clicked_at, INTERVAL 30 MINUTE)</code>; Snowflake <code>DATEADD(minute, 30, c.clicked_at)</code>.`],
  tryit: [{ q: 'Last-touch attribution: for each purchase, only the <b>latest</b> click in the 30 minutes before it (use <code>LEFT JOIN LATERAL</code>, preview of section 7).', sql: `SELECT p.user_id, p.purchased_at, lc.clicked_at FROM purchases p LEFT JOIN LATERAL (SELECT c.clicked_at FROM ad_clicks c WHERE c.user_id = p.user_id AND c.clicked_at <= p.purchased_at AND c.clicked_at >= p.purchased_at - INTERVAL '30 minutes' ORDER BY c.clicked_at DESC LIMIT 1) lc ON true ORDER BY p.purchased_at;`, expected: `user_id | purchased_at | clicked_at\n2 | 2024-05-01 09:31:00 | NULL\n1 | 2024-05-01 10:20:00 | 2024-05-01 10:00:00\n1 | 2024-05-01 11:00:00 | NULL\n1 | 2024-05-01 12:29:00 | 2024-05-01 12:00:00` }],
  perf: `Index <code>purchases (user_id, purchased_at)</code>: each click then becomes one index range scan (nested loop). Without it, the database compares every click with every purchase of that user.`,
});

SQ.add({
  id: 't2-avg-selling-price', group: 't2:range', title: 'Average selling price with date ranges (range join + weighted average)', level: 'medium',
  links: { lc: { n: 1251, slug: 'average-selling-price' } },
  prompt: `<p><code>prices(product_id, start_date, end_date, price)</code> gives each product's price per period (inclusive); <code>units_sold(product_id, purchase_date, units)</code> records sales. Return every product's <b>average selling price</b> (Σ price × units ÷ Σ units), rounded to 2 decimals, and 0 for products that never sold.</p>`,
  idea: `<p>Match each sale to the price period that contains its date — a range join with <code>BETWEEN</code> (inclusive here, because the periods are given as inclusive and do not touch). LEFT JOIN from prices so unsold products survive, then a <b>weighted</b> average: total revenue ÷ total units, not the average of prices.</p>`,
  schema: `CREATE TABLE prices (product_id int, start_date date, end_date date, price int);
CREATE TABLE units_sold (product_id int, purchase_date date, units int);`,
  data: `INSERT INTO prices VALUES (1,'2024-02-17','2024-02-28',5), (1,'2024-03-01','2024-03-22',20), (2,'2024-02-01','2024-02-20',15), (2,'2024-02-21','2024-03-31',30), (3,'2024-02-21','2024-03-31',30);
INSERT INTO units_sold VALUES (1,'2024-02-25',40), (1,'2024-03-05',10), (2,'2024-02-10',100), (2,'2024-03-22',50);`,
  sql: String.raw`
SELECT p.product_id,                                         --> One row per product.
       COALESCE(ROUND(SUM(p.price * u.units)::numeric        --> Revenue (cast so the division keeps decimals) …
                      / SUM(u.units), 2), 0) AS average_price  --> … ÷ units; no sales → NULL → 0.
FROM prices p                                                --> Every price period …
LEFT JOIN units_sold u                                       --> … with the sales …
       ON u.product_id = p.product_id                        --> … of that product …
      AND u.purchase_date BETWEEN p.start_date AND p.end_date  --> … that fall inside the period.
GROUP BY p.product_id;                                       --> Combine all periods of a product.
`,
  expected: `product_id | average_price
1 | 8.00
2 | 20.00
3 | 0`,
  wrong: [{ sql: `SELECT p.product_id, ROUND(AVG(p.price), 2) AS average_price FROM prices p JOIN units_sold u ON u.product_id = p.product_id AND u.purchase_date BETWEEN p.start_date AND p.end_date GROUP BY p.product_id;`, why: 'Average of prices ignores how many units sold at each price (40 units at 5 vs 10 at 20 is not "12.50"), and the inner join drops product 3.', expected: `product_id | average_price\n1 | 12.50\n2 | 22.50` }],
});

// ===================================================================== LATERAL
SQ.add({
  id: 't2-lateral-top2', group: 't2:lateral', title: 'Two most recent orders per customer (LEFT JOIN LATERAL)', level: 'medium',
  prompt: `<p>For every customer, return their <b>two most recent</b> orders (<code>name, placed, amount</code>). Customers without orders still appear once with NULLs. Order by name, newest first.</p>`,
  idea: `<p>A <b>LATERAL</b> subquery may refer to columns of tables to its left, so it runs <b>once per left row</b> — like a for-each loop. Inside it, "this customer's orders, newest first, LIMIT 2" is trivial. <code>LEFT JOIN LATERAL … ON true</code> keeps customers for whom the subquery returned nothing.</p>
    <p>The Join view switches to LATERAL mode: step through the customers to see what the subquery returned for each one.</p>`,
  schema: `CREATE TABLE customers (id int PRIMARY KEY, name text);
CREATE TABLE orders (id int PRIMARY KEY, customer_id int, placed date, amount int);`,
  data: `INSERT INTO customers VALUES (1,'Ann'), (2,'Bob'), (3,'Cy');
INSERT INTO orders VALUES (1,1,'2024-01-05',10), (2,1,'2024-02-01',20), (3,1,'2024-03-09',30), (4,2,'2024-02-14',15);`,
  sql: String.raw`
SELECT c.name, o.placed, o.amount          --> Customer plus up to two orders.
FROM customers c                           --> For each customer …
LEFT JOIN LATERAL (                        --> … run this subquery (it can see c) …
  SELECT placed, amount                    --> … returning order columns …
  FROM orders                              --> … from orders …
  WHERE orders.customer_id = c.id          --> … of THIS customer (the lateral reference) …
  ORDER BY placed DESC                     --> … newest first …
  LIMIT 2                                  --> … only two.
) o ON true                                --> Keep the customer even if it returned nothing.
ORDER BY c.name, o.placed DESC;            --> Final order.
`,
  expected: `name | placed | amount
Ann | 2024-03-09 | 30
Ann | 2024-02-01 | 20
Bob | 2024-02-14 | 15
Cy | NULL | NULL`,
  mistakes: [`<code>CROSS JOIN LATERAL</code> (or <code>, LATERAL</code>) drops customers whose subquery returns no rows — like an inner join.`,
    `A plain subquery in FROM cannot refer to <code>c</code> — without the LATERAL keyword you get "invalid reference to FROM-clause entry for table c".`],
  wrong: [{ sql: `SELECT c.name, o.placed, o.amount FROM customers c LEFT JOIN (SELECT placed, amount FROM orders WHERE orders.customer_id = c.id ORDER BY placed DESC LIMIT 2) o ON true;`, why: 'Without LATERAL, a subquery in FROM is evaluated independently and cannot see <code>c</code>.', error: 'invalid reference to FROM-clause entry for table "c"' }],
  dialects: [`SQL Server and Oracle 12c+ call this <code>CROSS APPLY</code> / <code>OUTER APPLY</code>. MySQL 8.0.14+ supports <code>LATERAL</code>. BigQuery and Snowflake support correlated <code>UNNEST</code>/<code>LATERAL FLATTEN</code> but not general LATERAL subqueries with LIMIT — use <code>ROW_NUMBER()</code> (Tier 4/5).`],
  tryit: [{ q: 'Each customer\'s total over their two most recent orders (0 if none).', sql: `SELECT c.name, COALESCE(SUM(o.amount), 0) AS last2_total FROM customers c LEFT JOIN LATERAL (SELECT amount FROM orders WHERE customer_id = c.id ORDER BY placed DESC LIMIT 2) o ON true GROUP BY c.name ORDER BY c.name;`, expected: `name | last2_total\nAnn | 50\nBob | 15\nCy | 0` }],
  perf: `With an index on <code>orders (customer_id, placed DESC)</code>, each lateral call reads just two index entries — ideal when there are few customers and many orders. For "top-N for <b>every</b> group" over a whole table, a window function with one pass is often cheaper (Tier 5 compares them).`,
});
