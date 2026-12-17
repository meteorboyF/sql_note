// Tier 2 — Joins. All problems run on the shared dataset.

// ===================================================================== join types
SQ.add({
  id: 't2-join-types', group: 't2:ex', example: true, title: 'Every order with its customer (LEFT JOIN + COALESCE)', level: 'easy',
  prompt: `<p>List <b>every</b> order with the name of the customer who placed it, showing <code>'Guest'</code> for guest checkouts (order 122 has no customer_id), ordered by order_id.</p>`,
  idea: `<p>"Every order" means the orders table must not lose rows → <b>LEFT JOIN</b> with orders on the left. A LEFT JOIN keeps each left row at least once; when nothing matches, the right side's columns are NULL, and <code>COALESCE</code> replaces that NULL with a label.</p>
    <p>Open the <b>Join view</b>: each line is one matched pair. Order 122 has no line and gets NULLs; Hugo, Kai and Lena never match an order and are not in a LEFT JOIN result. The try-its run the INNER, FULL and CROSS versions on the same data.</p>`,
  sql: String.raw`
SELECT o.order_id,                                  --> Every order id …
       COALESCE(c.name, 'Guest') AS customer        --> … c.name is NULL when there was no match → label it.
FROM orders o                                       --> Left side: every order must survive.
LEFT JOIN customers c ON c.customer_id = o.customer_id  --> Attach the matching customer, or NULLs if none.
ORDER BY o.order_id;                                --> Stable order.
`,
  expected: `order_id | customer
101 | Ana Silva
102 | Ben Okafor
103 | Ana Silva
104 | Chen Wei
105 | Ana Silva
106 | Eve Martin
107 | Ben Okafor
108 | Dana Cruz
110 | Chen Wei
111 | Chen Wei
112 | Chen Wei
113 | Finn Berg
114 | Chen Wei
116 | Gia Rossi
117 | eve martin
118 | Eve Martin
119 | Jon Park
120 | Ana Silva
121 | Gia Rossi
122 | Guest`,
  mistakes: [`Writing <code>FROM customers c LEFT JOIN orders o</code>: now <i>customers</i> are preserved. Hugo, Kai and Lena appear with NULL orders and the guest order disappears. The table whose rows must all survive goes on the <b>left</b>.`,
    `<code>COALESCE(c.name, 'Guest')</code> must use a column that is NULL <i>only</i> because of the missing match. If customers.name could itself be NULL, test <code>c.customer_id IS NULL</code> to know whether a match happened.`],
  dialects: [`Every database supports INNER/LEFT/RIGHT/CROSS. <b>MySQL has no FULL OUTER JOIN</b>: emulate it with <code>LEFT JOIN … UNION ALL … RIGHT JOIN … WHERE left.id IS NULL</code>. Oracle's legacy <code>(+)</code> syntax and SQL Server's old <code>*=</code> are outer joins in the WHERE clause; do not write them.`],
  tryit: [
    { q: '<b>INNER JOIN</b>: how many orders have a known customer?', sql: `SELECT COUNT(*) AS orders FROM orders o JOIN customers c ON c.customer_id = o.customer_id;`, expected: `orders\n19` },
    { q: '<b>FULL JOIN</b>: the rows with no partner on one side or the other.', sql: `SELECT o.order_id, c.name FROM orders o FULL JOIN customers c ON c.customer_id = o.customer_id WHERE o.order_id IS NULL OR c.customer_id IS NULL;`, expected: `order_id | name\n122 | NULL\nNULL | Hugo Lima\nNULL | Kai Mori\nNULL | Lena Vogt` },
    { q: '<b>CROSS JOIN</b>: how many pairs does it produce?', sql: `SELECT COUNT(*) AS pairs FROM orders CROSS JOIN customers;`, expected: `pairs\n240`, hint: '20 orders × 12 customers.' },
  ],
});

SQ.add({
  id: 't2-event-names', group: 't2:basics', title: 'February events with the customer\'s name (optional match)', level: 'easy',
  links: { lc: { n: 1378, slug: 'replace-employee-id-with-the-unique-identifier', label: 'same pattern' } },
  prompt: `<p>For every event in February 2024, show <code>event_id, event_type</code> and the customer's <code>name</code> (NULL for the anonymous visitor), ordered by event_id.</p>`,
  idea: `<p>Every event must appear → LEFT JOIN from events. Event 19 has no customer_id, so it finds no customer and keeps NULLs. The WHERE only tests columns of <code>events</code>, the preserved side, so it cannot undo the LEFT JOIN.</p>`,
  sql: String.raw`
SELECT e.event_id, e.event_type, c.name             --> name from the right side (NULL when unmatched).
FROM events e                                       --> Every event survives …
LEFT JOIN customers c ON c.customer_id = e.customer_id  --> … with its customer if one exists.
WHERE e.event_time >= DATE '2024-02-01'             --> February only: a filter on the LEFT table …
  AND e.event_time <  DATE '2024-03-01'             --> … so it is safe in WHERE.
ORDER BY e.event_id;                                --> Stable order.
`,
  expected: `event_id | event_type | name
11 | visit | Chen Wei
12 | view | Chen Wei
13 | purchase | Chen Wei
14 | visit | Dana Cruz
15 | view | Dana Cruz
16 | cart | Dana Cruz
17 | visit | Eve Martin
18 | purchase | Eve Martin
19 | visit | NULL
20 | visit | Ana Silva
21 | cart | Ana Silva
22 | purchase | Ana Silva`,
  mistakes: [`An INNER JOIN would drop event 19. Before writing a join, ask: <b>which side's rows must all survive?</b>`],
});

SQ.add({
  id: 't2-price-diff', group: 't2:basics', title: 'Lines charged a different price than the list (INNER JOIN)', level: 'easy',
  links: { lc: { n: 1068, slug: 'product-sales-analysis-i', label: 'similar' } },
  prompt: `<p>Return the order lines whose <code>unit_price</code> differs from the product's current list <code>price</code>: <code>order_id, name, unit_price, list_price</code>.</p>`,
  idea: `<p>Every order line has a product, so INNER and LEFT give the same result here. With INNER JOIN the order of the two tables does not matter. Once the rows are joined, the WHERE compares a column from each side.</p>
    <p>This is why order_items stores <code>unit_price</code> at all: prices change (the laptop was 1100 in January), and the list price only knows today's value.</p>`,
  sql: String.raw`
SELECT oi.order_id, p.name,                          --> Columns from both tables …
       oi.unit_price, p.price AS list_price          --> … the charged price and today's price.
FROM order_items oi                                  --> One row per order line …
JOIN products p ON p.product_id = oi.product_id      --> … plus its product. The unsold Lamp does not appear.
WHERE oi.unit_price <> p.price;                      --> Charged ≠ list.
`,
  expected: `order_id | name | unit_price | list_price
101 | Laptop | 1100.00 | 1200.00
120 | Desk | 320.00 | 300.00`,
  mistakes: [`<code>JOIN</code> on its own means <code>INNER JOIN</code>. <code>USING (product_id)</code> is a shorter ON when both columns have the same name, and the output then has a single <code>product_id</code> column.`,
    `If a product's list price were NULL (the Lamp), <code>unit_price &lt;&gt; NULL</code> is NULL and the line would be silently skipped. <code>IS DISTINCT FROM</code> would catch it.`],
  tryit: [{ q: 'Write it with <code>USING</code> and also show the product_id.', sql: `SELECT product_id, oi.order_id, p.name, oi.unit_price FROM order_items oi JOIN products p USING (product_id) WHERE oi.unit_price <> p.price;`, expected: `product_id | order_id | name | unit_price\n1 | 101 | Laptop | 1100.00\n3 | 120 | Desk | 320.00` }],
});

SQ.add({
  id: 't2-grid-count', group: 't2:basics', title: 'Every customer × every event type (CROSS JOIN, then LEFT JOIN, then COUNT)', level: 'easy',
  links: { lc: { n: 1280, slug: 'students-and-examinations', label: 'same pattern' } },
  prompt: `<p>For customers 3 to 5 and <b>every event type</b>, return how many events of that type the customer produced (0 if none): <code>customer_id, name, event_type, events</code>, ordered by customer_id and event_type.</p>`,
  idea: `<p>"Every customer × every type" is a <b>CROSS JOIN</b>: it builds the full grid, including pairs that never happened. Then LEFT JOIN the facts onto the grid and count. <code>COUNT(e.event_id)</code> counts only real matches; <code>COUNT(*)</code> would count the NULL-filled row as 1.</p>
    <p>The Join view has two joins: pick <b>join 2</b> to see the grid on the left and the event rows matched onto it.</p>`,
  sql: String.raw`
SELECT c.customer_id, c.name, t.event_type,              --> The grid's columns …
       COUNT(e.event_id) AS events                       --> … and the number of REAL events (NULLs not counted).
FROM customers c                                         --> Every customer …
CROSS JOIN (SELECT DISTINCT event_type FROM events) t    --> … paired with every type: 12 × 4 = 48 grid rows.
LEFT JOIN events e                                       --> Attach events, keeping grid cells with none …
       ON e.customer_id = c.customer_id                  --> … same customer …
      AND e.event_type = t.event_type                    --> … and same type.
WHERE c.customer_id BETWEEN 3 AND 5                      --> Customers 3–5 only (a left-side filter).
GROUP BY c.customer_id, c.name, t.event_type             --> Back to one row per grid cell.
ORDER BY c.customer_id, t.event_type;                    --> Required order.
`,
  expected: `customer_id | name | event_type | events
3 | Chen Wei | cart | 0
3 | Chen Wei | purchase | 1
3 | Chen Wei | view | 1
3 | Chen Wei | visit | 1
4 | Dana Cruz | cart | 1
4 | Dana Cruz | purchase | 0
4 | Dana Cruz | view | 1
4 | Dana Cruz | visit | 1
5 | Eve Martin | cart | 0
5 | Eve Martin | purchase | 1
5 | Eve Martin | view | 0
5 | Eve Martin | visit | 1`,
  join: { index: 1 },
  wrong: [{ sql: `SELECT c.customer_id, c.name, t.event_type, COUNT(*) AS events FROM customers c CROSS JOIN (SELECT DISTINCT event_type FROM events) t LEFT JOIN events e ON e.customer_id = c.customer_id AND e.event_type = t.event_type WHERE c.customer_id BETWEEN 3 AND 5 GROUP BY c.customer_id, c.name, t.event_type ORDER BY c.customer_id, t.event_type;`, why: '<code>COUNT(*)</code> counts the NULL-filled row a LEFT JOIN produces for an unmatched grid cell, so every 0 becomes 1.', expected: `customer_id | name | event_type | events\n3 | Chen Wei | cart | 1\n3 | Chen Wei | purchase | 1\n3 | Chen Wei | view | 1\n3 | Chen Wei | visit | 1\n4 | Dana Cruz | cart | 1\n4 | Dana Cruz | purchase | 1\n4 | Dana Cruz | view | 1\n4 | Dana Cruz | visit | 1\n5 | Eve Martin | cart | 1\n5 | Eve Martin | purchase | 1\n5 | Eve Martin | view | 1\n5 | Eve Martin | visit | 1` }],
  mistakes: [`Starting from <code>events</code> and joining outward: pairs with zero events can never appear, because there is no row to start from. Build the grid first ("dense" output), then attach facts.`],
  perf: `A CROSS JOIN of n × m rows is fine for dimension-sized tables (customers × types, dates × products). Never cross-join two large fact tables. Pre-aggregating events to (customer, type, count) before the LEFT JOIN avoids carrying duplicate rows through the join.`,
});

SQ.add({
  id: 't2-manager-pay', group: 't2:basics', title: 'Manager earns under 150 000, or no manager (LEFT JOIN + NULL)', level: 'easy',
  links: { lc: { n: 577, slug: 'employee-bonus', label: 'same pattern' } },
  prompt: `<p>Return the <code>name</code> of every employee whose manager earns <b>less than 150 000</b>, together with that <code>manager_salary</code>. Include employees with no manager on record (Ada has none; Lou's manager 99 left the company).</p>`,
  idea: `<p>The second copy of <code>employees</code>, aliased <code>m</code>, plays the manager (a <b>self-join</b>; more in section 4). LEFT JOIN so employees without a matching manager survive (salary = NULL). Then filter in WHERE: <code>m.salary &lt; 150000</code> alone would drop the NULLs (NULL &lt; 150000 is NULL), so add <code>OR m.emp_id IS NULL</code>.</p>
    <p>Here the filter <b>must</b> be in WHERE: we want to remove employees whose manager earns 150 000+. The Join view's ON-vs-WHERE box shows what would happen in ON: the well-paid managers would just fail to match, and their reports would come back with NULL.</p>`,
  sql: String.raw`
SELECT e.name, m.salary AS manager_salary         --> Name plus manager's salary (NULL when no manager found).
FROM employees e                                  --> Every employee …
LEFT JOIN employees m ON m.emp_id = e.manager_id  --> … with their manager's row if it exists.
WHERE m.salary < 150000                           --> Keep cheaper managers …
   OR m.emp_id IS NULL;                           --> … and missing ones (otherwise NULL < 150000 drops them).
`,
  expected: `name | manager_salary
Ada | NULL
Fay | 120000
Gus | 120000
Lou | NULL`,
  join: { trapNote: 'WHERE is correct here: the question is "which employees have a cheap or no manager", so the reports of Ada, Ben and Cara must be removed. Moving the test into ON only stops those managers from matching and brings their reports back with NULL.' },
  wrong: [{ sql: `SELECT e.name, m.salary AS manager_salary FROM employees e LEFT JOIN employees m ON m.emp_id = e.manager_id WHERE m.salary < 150000;`, why: 'Employees without a manager row have <code>m.salary</code> = NULL, and <code>NULL &lt; 150000</code> is not TRUE.', expected: `name | manager_salary\nFay | 120000\nGus | 120000` }],
  mistakes: [`Cara earns exactly 150000, so her reports (Hana, Ivan, Jo) are correctly excluded by <code>&lt;</code>. Read "under" vs "at most" carefully.`],
  tryit: [{ q: 'Same result with <code>COALESCE</code>.', sql: `SELECT e.name, m.salary AS manager_salary FROM employees e LEFT JOIN employees m ON m.emp_id = e.manager_id WHERE COALESCE(m.salary, 0) < 150000;`, expected: `name | manager_salary\nAda | NULL\nFay | 120000\nGus | 120000\nLou | NULL` }],
});

// ===================================================================== fan-out
SQ.add({
  id: 't2-fanout', group: 't2:fanout', title: 'Revenue and events per customer inflated by a double join (fan-out): aggregate first', level: 'medium',
  prompt: `<p>For customers 1 to 5, return the total revenue of their order lines and the number of their website events: <code>customer_id, revenue, events</code>.</p>`,
  idea: `<p>A customer has many order lines <b>and</b> many events. Joining both to the customer produces lines × events rows: every line is paired with every event. Customer 5 has 2 lines and 2 events, so 4 rows; customer 1 has 5 lines and 8 events, so 40. SUM then counts each line once per event. This is the <b>fan-out</b> (or "chasm") trap: two independent one-to-many joins multiply.</p>
    <p>Fix: bring each child table down to <b>one row per customer</b> (aggregate in a subquery/CTE) <i>before</i> joining. Then every join is one-to-one. Run the demo to see the multiplied rows.</p>`,
  sql: String.raw`
SELECT c.customer_id,                                    --> One row per customer.
       r.revenue,                                        --> Already one value per customer …
       ev.events                                         --> … so no multiplication can happen.
FROM customers c                                         --> Grain of the result: the customer.
LEFT JOIN (SELECT o.customer_id,                         --> Revenue aggregated to one row per customer:
                  SUM(oi.qty * oi.unit_price) AS revenue --> the value of all their lines …
           FROM orders o JOIN order_items oi ON oi.order_id = o.order_id  --> … (orders → lines) …
           GROUP BY o.customer_id) r ON r.customer_id = c.customer_id   --> … then joined 1:1.
LEFT JOIN (SELECT customer_id, COUNT(*) AS events        --> Events aggregated to one row per customer …
           FROM events GROUP BY customer_id) ev ON ev.customer_id = c.customer_id  --> … then joined 1:1.
WHERE c.customer_id <= 5                                 --> Customers 1–5.
ORDER BY c.customer_id;                                  --> Stable order.
`,
  expected: `customer_id | revenue | events
1 | 2970.00 | 8
2 | 115.00 | 5
3 | 805.00 | 3
4 | 1525.00 | 3
5 | 1800.00 | 2`,
  demos: [{ label: 'The multiplied rows behind the wrong answer (customer 5)', sql: `SELECT o.order_id, oi.product_id, oi.qty * oi.unit_price AS line_total, e.event_id, e.event_type FROM orders o JOIN order_items oi ON oi.order_id = o.order_id JOIN events e ON e.customer_id = o.customer_id WHERE o.customer_id = 5 ORDER BY o.order_id, e.event_id;`, note: 'Customer 5 has 2 order lines × 2 events = 4 rows: each line appears twice, so its revenue is doubled.' }],
  wrong: [{ sql: `SELECT c.customer_id, SUM(oi.qty * oi.unit_price) AS revenue, COUNT(e.event_id) AS events FROM customers c JOIN orders o ON o.customer_id = c.customer_id JOIN order_items oi ON oi.order_id = o.order_id JOIN events e ON e.customer_id = c.customer_id WHERE c.customer_id <= 5 GROUP BY c.customer_id ORDER BY c.customer_id;`, why: 'Each customer is joined to lines × events rows, so revenue is multiplied by the number of events and events by the number of lines (customer 1: 2970 × 8 and 8 × 5).', expected: `customer_id | revenue | events\n1 | 23760.00 | 40\n2 | 575.00 | 15\n3 | 2415.00 | 15\n4 | 4575.00 | 9\n5 | 3600.00 | 4` }],
  mistakes: [`"Fixing" it with <code>SUM(DISTINCT …)</code>: it breaks as soon as two lines have the same value. <code>COUNT(DISTINCT e.event_id)</code> does give the right count, which hides the bug in the SUM next to it.`,
    `The general rule: before every join, say the <b>grain</b> of each side ("one row per customer", "one row per order line"). Joining two tables of different finer grains to a coarser one multiplies.`],
  tryit: [{ q: 'Write the fix with two CTEs instead of subqueries.', sql: `WITH r AS (SELECT o.customer_id, SUM(oi.qty * oi.unit_price) AS revenue FROM orders o JOIN order_items oi ON oi.order_id = o.order_id GROUP BY o.customer_id),\n     ev AS (SELECT customer_id, COUNT(*) AS events FROM events GROUP BY customer_id)\nSELECT c.customer_id, r.revenue, ev.events FROM customers c LEFT JOIN r ON r.customer_id = c.customer_id LEFT JOIN ev ON ev.customer_id = c.customer_id WHERE c.customer_id <= 5 ORDER BY c.customer_id;`, expected: `customer_id | revenue | events\n1 | 2970.00 | 8\n2 | 115.00 | 5\n3 | 805.00 | 3\n4 | 1525.00 | 3\n5 | 1800.00 | 2` }],
  perf: `Aggregating first also makes the join cheaper: the joined inputs shrink to one row per customer. In BI tools (Looker, Power BI) the same trap is called a "fan trap"; semantic layers solve it with symmetric aggregates.`,
});

// ===================================================================== ON vs WHERE
SQ.add({
  id: 't2-on-vs-where', group: 't2:ex', example: true, title: 'Problem orders per customer, including zero (filter in ON)', level: 'easy',
  prompt: `<p>List <b>every</b> customer with the number of their <b>cancelled or returned</b> orders, 0 for customers with none, ordered by customer_id.</p>`,
  idea: `<p>The filter <code>status IN ('cancelled', 'returned')</code> describes which <b>orders</b> to attach, not which customers to keep, so it goes in the <b>ON</b> clause. Rows of the right table that fail ON simply do not match; the left row survives with NULLs, and <code>COUNT(o.order_id)</code> counts 0.</p>
    <p>Put the same test in WHERE and it runs <b>after</b> the join, on the NULL-filled rows: <code>NULL IN (…)</code> is not TRUE, so every customer without a problem order disappears. Run the wrong query below.</p>`,
  sql: String.raw`
SELECT c.name,                                      --> Customer name.
       COUNT(o.order_id) AS problem_orders          --> Counts matched orders only; NULL-filled rows count 0.
FROM customers c                                    --> Every customer must survive.
LEFT JOIN orders o                                  --> Attach orders …
       ON o.customer_id = c.customer_id             --> … of this customer …
      AND o.status IN ('cancelled', 'returned')     --> … that went wrong. Part of the MATCH rule, so no customer is lost.
GROUP BY c.customer_id, c.name                      --> One row per customer.
ORDER BY c.customer_id;                             --> Stable order.
`,
  expected: `name | problem_orders
Ana Silva | 1
Ben Okafor | 1
Chen Wei | 0
Dana Cruz | 0
Eve Martin | 0
Finn Berg | 0
Gia Rossi | 1
Hugo Lima | 0
eve martin | 0
Jon Park | 0
Kai Mori | 0
Lena Vogt | 0`,
  wrong: [{ sql: `SELECT c.name, COUNT(o.order_id) AS problem_orders FROM customers c LEFT JOIN orders o ON o.customer_id = c.customer_id WHERE o.status IN ('cancelled', 'returned') GROUP BY c.customer_id, c.name ORDER BY c.customer_id;`, why: 'WHERE runs after the join: customers whose orders were all delivered, and customers with no orders, fail the test (FALSE or NULL) and vanish. The LEFT JOIN has become an INNER JOIN.', expected: `name | problem_orders\nAna Silva | 1\nBen Okafor | 1\nGia Rossi | 1` }],
  mistakes: [`The mirror-image trap: a condition on the <b>left</b> table in the ON of a LEFT JOIN (<code>… ON o.customer_id = c.customer_id AND c.city = 'Lisbon'</code>) does <b>not</b> remove other customers; it only stops their orders from matching. Filters on the preserved side belong in WHERE.`],
  tryit: [{ q: 'Each customer with delivered and other orders side by side (one join, conditional aggregation).', sql: `SELECT c.name, COUNT(o.order_id) FILTER (WHERE o.status = 'delivered') AS delivered, COUNT(o.order_id) FILTER (WHERE o.status <> 'delivered') AS other FROM customers c LEFT JOIN orders o ON o.customer_id = c.customer_id GROUP BY c.customer_id, c.name ORDER BY c.customer_id;`, expected: `name | delivered | other\nAna Silva | 2 | 2\nBen Okafor | 1 | 1\nChen Wei | 4 | 1\nDana Cruz | 1 | 0\nEve Martin | 2 | 0\nFinn Berg | 1 | 0\nGia Rossi | 1 | 1\nHugo Lima | 0 | 0\neve martin | 1 | 0\nJon Park | 1 | 0\nKai Mori | 0 | 0\nLena Vogt | 0 | 0` }],
});

SQ.add({
  id: 't2-march-orders', group: 't2:onwhere', title: 'Orders per customer in one month, zeros included', level: 'medium',
  links: { lc: { n: 1158, slug: 'market-analysis-i', label: 'same pattern' } },
  prompt: `<p>For each customer return <code>customer_id</code>, <code>signup_date</code> and the number of orders they placed in March 2024 (<code>march_orders</code>), including customers with none.</p>`,
  idea: `<p>Same pattern as the worked example: the date condition restricts which <b>orders</b> match, so it goes in ON. Write the month as a half-open range <code>&gt;= '2024-03-01' AND &lt; '2024-04-01'</code>: it works for timestamps (an order at 19:00 on 31 March is included) and lets an index on ordered_at be used, unlike <code>EXTRACT(MONTH FROM ordered_at) = 3</code>.</p>`,
  sql: String.raw`
SELECT c.customer_id,                              --> One row per customer.
       c.signup_date,                              --> Comes from customers.
       COUNT(o.order_id) AS march_orders           --> Matched orders only → 0 for nobody.
FROM customers c                                   --> Every customer survives.
LEFT JOIN orders o                                 --> Attach their orders …
       ON o.customer_id = c.customer_id            --> … of this customer …
      AND o.ordered_at >= DATE '2024-03-01'        --> … from March 1 on …
      AND o.ordered_at <  DATE '2024-04-01'        --> … and before April (half-open range).
GROUP BY c.customer_id, c.signup_date              --> One row per customer.
ORDER BY c.customer_id;                            --> Stable order.
`,
  expected: `customer_id | signup_date | march_orders
1 | 2024-01-03 | 0
2 | 2024-01-15 | 0
3 | 2024-01-20 | 4
4 | 2024-02-02 | 1
5 | 2024-02-14 | 0
6 | 2024-02-28 | 1
7 | 2024-03-05 | 1
8 | 2024-03-18 | 0
9 | 2024-04-01 | 0
10 | 2024-04-10 | 0
11 | 2024-05-06 | 0
12 | 2024-06-01 | 0`,
  wrong: [{ sql: `SELECT c.customer_id, c.signup_date, COUNT(o.order_id) AS march_orders FROM customers c LEFT JOIN orders o ON o.customer_id = c.customer_id WHERE EXTRACT(MONTH FROM o.ordered_at) = 3 GROUP BY c.customer_id, c.signup_date ORDER BY c.customer_id;`, why: 'Month filter in WHERE: customers with no March order fail the test and disappear.', expected: `customer_id | signup_date | march_orders\n3 | 2024-01-20 | 4\n4 | 2024-02-02 | 1\n6 | 2024-02-28 | 1\n7 | 2024-03-05 | 1` }],
  mistakes: [`<code>ordered_at &lt;= '2024-03-31'</code> on a timestamp means "up to midnight at the <b>start</b> of 31 March": orders later that day are lost. The half-open range avoids it.`],
});

// ===================================================================== self-joins
SQ.add({
  id: 't2-earn-more', group: 't2:self', title: 'Employees earning more than their managers (self-join)', level: 'easy',
  links: { lc: { n: 181, slug: 'employees-earning-more-than-their-managers', label: 'same pattern' } },
  prompt: `<p>Return the names of employees who earn more than their manager, as <code>employee</code>, with the manager's name as <code>manager</code>.</p>`,
  idea: `<p>A <b>self-join</b> uses the same table twice under two aliases with different roles: <code>e</code> = the employee, <code>m</code> = their manager. The join condition connects the roles: <code>m.emp_id = e.manager_id</code>. After that it is an ordinary comparison between two columns of one joined row.</p>`,
  sql: String.raw`
SELECT e.name AS employee,                        --> The employee's name …
       m.name AS manager                          --> … and the manager's.
FROM employees e                                  --> Role 1: the employee.
JOIN employees m ON m.emp_id = e.manager_id       --> Role 2: the same table again, as the employee's manager.
WHERE e.salary > m.salary;                        --> Compare the two roles' salaries in one joined row.
`,
  expected: `employee | manager
Gus | Dev`,
  mistakes: [`Writing <code>ON e.emp_id = m.manager_id</code> swaps the roles (it finds managers earning more than their reports).`, `Ada (no manager) and Lou (manager 99 does not exist) drop out of the inner join. Correct here: they have no manager to out-earn.`],
  tryit: [{ q: 'List every employee with their manager\'s name (NULL when there is none).', sql: `SELECT e.name AS employee, m.name AS manager FROM employees e LEFT JOIN employees m ON m.emp_id = e.manager_id ORDER BY e.emp_id;`, expected: `employee | manager\nAda | NULL\nBen | Ada\nCara | Ada\nDev | Ben\nEli | Ben\nFay | Dev\nGus | Dev\nHana | Cara\nIvan | Cara\nJo | Cara\nKim | Ben\nLou | NULL` }],
});

SQ.add({
  id: 't2-managers-3', group: 't2:self', title: 'Managers with at least three direct reports', level: 'medium',
  links: { lc: { n: 570, slug: 'managers-with-at-least-5-direct-reports', label: 'same pattern' } },
  prompt: `<p>Return the names of managers with <b>at least three</b> direct reports.</p>`,
  idea: `<p>Join each employee to their manager (self-join), group by the <b>manager</b>, keep groups with 3+ rows. Group by the manager's id as well as the name, in case two managers share a name.</p>`,
  sql: String.raw`
SELECT m.name                                  --> The manager's name.
FROM employees e                               --> Every employee (the report) …
JOIN employees m ON m.emp_id = e.manager_id    --> … joined to their manager; Lou's 99 matches nothing.
GROUP BY m.emp_id, m.name                      --> One group per manager.
HAVING COUNT(*) >= 3;                          --> 3+ direct reports.
`,
  expected: `name
Ben
Cara`,
  mistakes: [`<code>GROUP BY manager_id HAVING COUNT(*) &gt;= 1</code> without the join would also return 99, an id with no employee (next problem). Joining filters it.`, `Grouping by name only merges two different managers who happen to share a name.`],
  tryit: [{ q: 'Without the self-join: manager ids with 3+ reports, then their names with IN.', sql: `SELECT name FROM employees WHERE emp_id IN (SELECT manager_id FROM employees GROUP BY manager_id HAVING COUNT(*) >= 3);`, expected: `name\nBen\nCara` }],
});

SQ.add({
  id: 't2-daily-units', group: 't2:self', title: 'Days that sold more than the previous calendar day (self-join on a date)', level: 'easy',
  links: { lc: { n: 197, slug: 'rising-temperature', label: 'same pattern' } },
  prompt: `<p>Units sold per day are given by the CTE <code>daily(day, units)</code>. Return the days that sold <b>more units than the previous calendar day</b>, with both numbers. Days without orders are missing from <code>daily</code>.</p>`,
  idea: `<p>Join each day <code>t</code> to the row of the day before, <code>y</code>, by <b>date arithmetic</b>: <code>y.day = t.day - 1</code> (date − integer = date in PostgreSQL). If yesterday had no orders there is no row, so that day cannot qualify: exactly right.</p>
    <p>Do not compare with the previous <b>row</b>: most order days are weeks apart. Only 1–4 March are consecutive.</p>`,
  sql: String.raw`
WITH daily AS (                                       --> Step 1: units per calendar day.
  SELECT o.ordered_at::date AS day, SUM(oi.qty) AS units      --> Calendar day and units sold …
  FROM orders o JOIN order_items oi ON oi.order_id = o.order_id  --> … from every order line …
  GROUP BY 1                                                  --> … one row per day.
)
SELECT t.day, t.units, y.units AS prev_units          --> The day, its units and yesterday's.
FROM daily t                                          --> Each day …
JOIN daily y ON y.day = t.day - 1                     --> … with the row for the calendar day before (no row → no match).
WHERE t.units > y.units                               --> Sold more than yesterday.
ORDER BY t.day;                                       --> Chronological.
`,
  expected: `day | units | prev_units
2024-03-02 | 5 | 3
2024-03-03 | 10 | 5`,
  wrong: [{ sql: `WITH daily AS (SELECT o.ordered_at::date AS day, SUM(oi.qty) AS units, ROW_NUMBER() OVER (ORDER BY o.ordered_at::date) AS rn FROM orders o JOIN order_items oi ON oi.order_id = o.order_id GROUP BY 1)\nSELECT t.day, t.units, y.units AS prev_units FROM daily t JOIN daily y ON y.rn = t.rn - 1 WHERE t.units > y.units ORDER BY t.day;`, why: 'Numbering the days and joining on <code>rn - 1</code> compares with the previous <b>order day</b>, not the previous calendar day: 16 January is compared with 5 January.', expected: `day | units | prev_units\n2024-01-16 | 30 | 3\n2024-02-03 | 2 | 1\n2024-02-15 | 4 | 1\n2024-03-01 | 3 | 1\n2024-03-02 | 5 | 3\n2024-03-03 | 10 | 5\n2024-03-10 | 5 | 1\n2024-04-02 | 2 | 1\n2024-04-15 | 8 | 1` }],
  dialects: [`Date minus one day: MySQL <code>DATE_SUB(d, INTERVAL 1 DAY)</code>; SQL Server <code>DATEADD(day, -1, d)</code>; BigQuery <code>DATE_SUB(d, INTERVAL 1 DAY)</code>; Snowflake <code>DATEADD(day, -1, d)</code>; SQLite <code>date(d, '-1 day')</code>.`],
  tryit: [{ q: 'Preview of Tier 4: solve it with <code>LAG</code>. LAG gives the previous <i>row</i>, so also check the date gap.', sql: `WITH daily AS (SELECT o.ordered_at::date AS day, SUM(oi.qty) AS units FROM orders o JOIN order_items oi ON oi.order_id = o.order_id GROUP BY 1)\nSELECT day, units, prev_units FROM (SELECT day, units, LAG(day) OVER (ORDER BY day) AS prev_day, LAG(units) OVER (ORDER BY day) AS prev_units FROM daily) t WHERE prev_day = day - 1 AND units > prev_units ORDER BY day;`, expected: `day | units | prev_units\n2024-03-02 | 5 | 3\n2024-03-03 | 10 | 5` }],
});

SQ.add({
  id: 't2-reports-to-each', group: 't2:self', title: 'Number of reports and their average salary per manager', level: 'easy',
  links: { lc: { n: 1731, slug: 'the-number-of-employees-which-report-to-each-employee', label: 'same pattern' } },
  prompt: `<p>For every employee with at least one direct report, return <code>emp_id, name, reports_count</code> and the reports' average salary rounded to a whole number (<code>avg_report_salary</code>), ordered by emp_id.</p>`,
  idea: `<p>Self-join manager <code>m</code> to reports <code>e</code> with an <b>inner</b> join (employees without reports drop out, as required), group by the manager, aggregate the reports.</p>
    <p>The inner join also handles the dangling id: Lou reports to 99, which matches no employee row, so 99 never becomes a group.</p>`,
  sql: String.raw`
SELECT m.emp_id, m.name,                         --> The manager.
       COUNT(*) AS reports_count,                --> How many reports joined to them.
       ROUND(AVG(e.salary)) AS avg_report_salary --> Reports' average salary; ROUND(numeric) rounds .5 up.
FROM employees m                                 --> Role: manager …
JOIN employees e ON e.manager_id = m.emp_id      --> … and each of their direct reports.
GROUP BY m.emp_id, m.name                        --> One row per manager.
ORDER BY m.emp_id;                               --> Required order.
`,
  expected: `emp_id | name | reports_count | avg_report_salary
1 | Ada | 2 | 165000
2 | Ben | 3 | 101667
3 | Cara | 3 | 83333
4 | Dev | 2 | 112500`,
  wrong: [{ sql: `SELECT manager_id, COUNT(*) AS reports_count FROM employees WHERE manager_id IS NOT NULL GROUP BY manager_id ORDER BY manager_id;`, why: 'Grouping the manager_id column alone reports id 99, which belongs to no employee.', expected: `manager_id | reports_count\n1 | 2\n2 | 3\n3 | 3\n4 | 2\n99 | 1` }],
  mistakes: [`In some databases <code>AVG(int)</code> returns an integer (SQL Server truncates). Cast first: <code>AVG(e.salary * 1.0)</code>. PostgreSQL returns numeric.`],
});

// ===================================================================== semi / anti joins
SQ.add({
  id: 't2-orders-no-visit', group: 't2:semi', title: 'Orders with no website event that day (anti-join: LEFT JOIN … IS NULL)', level: 'easy',
  links: { lc: { n: 1581, slug: 'customer-who-visited-but-did-not-make-any-transactions', label: 'same pattern' } },
  prompt: `<p>Some orders are placed by phone: the customer has <b>no</b> website event on the day of the order. Count those orders per customer: <code>customer_id, orders_no_visit</code>, ordered by customer_id with the guest last.</p>`,
  idea: `<p>An <b>anti-join</b> keeps left rows with <b>no</b> match. With LEFT JOIN: join, then keep rows where a never-NULL column of the right side (its primary key) is NULL. Those are exactly the unmatched rows.</p>
    <p>Here the filter <b>has</b> to be in WHERE (it inspects the result of the join). The Join view's ON-vs-WHERE box shows why ON would be meaningless for this test. The guest order cannot match any event (NULL = NULL is not TRUE), so it forms its own NULL group.</p>`,
  sql: String.raw`
SELECT o.customer_id,                                --> Group key (NULL for the guest).
       COUNT(*) AS orders_no_visit                   --> Orders left after the anti-join filter.
FROM orders o                                        --> Every order …
LEFT JOIN events e                                   --> … with that customer's events …
       ON e.customer_id = o.customer_id              --> … same customer …
      AND e.event_time::date = o.ordered_at::date    --> … same day (1 Jan order 101 matches 5 events).
WHERE e.event_id IS NULL                             --> Keep only orders that matched nothing.
GROUP BY o.customer_id                               --> Count per customer.
ORDER BY o.customer_id NULLS LAST;                   --> Guest group last.
`,
  expected: `customer_id | orders_no_visit
1 | 2
2 | 1
3 | 4
4 | 1
5 | 1
7 | 1
10 | 1
NULL | 1`,
  join: { trapNote: 'here WHERE is the point: <code>e.event_id IS NULL</code> must look at the joined result to find orders that matched nothing. Moved into ON it means "match only events whose id is NULL", which matches nothing and keeps every order.' },
  tryit: [{ q: 'Write it with <code>NOT EXISTS</code>.', sql: `SELECT customer_id, COUNT(*) AS orders_no_visit FROM orders o WHERE NOT EXISTS (SELECT 1 FROM events e WHERE e.customer_id = o.customer_id AND e.event_time::date = o.ordered_at::date) GROUP BY customer_id ORDER BY customer_id NULLS LAST;`, expected: `customer_id | orders_no_visit\n1 | 2\n2 | 1\n3 | 4\n4 | 1\n5 | 1\n7 | 1\n10 | 1\nNULL | 1` }],
  perf: `PostgreSQL turns both LEFT JOIN … IS NULL and NOT EXISTS into the same <b>hash anti-join</b>. Test the right table's primary key (never NULL in a real match), not a nullable column. Casting <code>event_time::date</code> in the join condition prevents a plain index on event_time from being used (Tier 6).`,
});

SQ.add({
  id: 't2-semi-exists', group: 't2:semi', title: 'Customers who ordered in March: EXISTS vs JOIN duplicates (semi-join)', level: 'easy',
  prompt: `<p>Return the names of customers who placed <b>at least one</b> order in March 2024. Each customer once.</p>`,
  idea: `<p>A <b>semi-join</b> asks "is there at least one match?" and never multiplies rows. <code>EXISTS</code> and <code>IN</code> are semi-joins. A regular JOIN returns one row <b>per match</b>, so Chen (four March orders) appears four times and you need DISTINCT to undo it.</p>
    <p>The <b>Per row</b> tab evaluates the EXISTS test for each customer, next to the number of matching orders: the factor a JOIN would multiply that customer by.</p>`,
  sql: String.raw`
SELECT c.name                                 --> One row per qualifying customer.
FROM customers c                              --> Each customer …
WHERE EXISTS (                                --> … if at least one row exists …
  SELECT 1 FROM orders o                      --> … among the orders …
  WHERE o.customer_id = c.customer_id         --> … of this customer …
    AND o.ordered_at >= DATE '2024-03-01'     --> … in March. EXISTS stops at the first one found.
    AND o.ordered_at <  DATE '2024-04-01'  --> (half-open month range)
);                                            --> Never duplicates the customer.
`,
  expected: `name
Chen Wei
Dana Cruz
Finn Berg
Gia Rossi`,
  rows: { label: 'Per row', from: 'customers', show: 'customer_id, name', order: 'customer_id', note: 'The subquery is evaluated per customer. EXISTS only cares whether the count is 0 or not; a JOIN would repeat the customer once per matching order.',
    exprs: [{ sql: `EXISTS (SELECT 1 FROM orders o WHERE o.customer_id = customers.customer_id AND o.ordered_at >= DATE '2024-03-01' AND o.ordered_at < DATE '2024-04-01')`, label: 'EXISTS (March order)' }, { sql: `(SELECT COUNT(*) FROM orders o WHERE o.customer_id = customers.customer_id AND o.ordered_at >= DATE '2024-03-01' AND o.ordered_at < DATE '2024-04-01')`, label: 'matching orders = JOIN copies' }] },
  wrong: [{ sql: `SELECT c.name FROM customers c JOIN orders o ON o.customer_id = c.customer_id WHERE o.ordered_at >= DATE '2024-03-01' AND o.ordered_at < DATE '2024-04-01';`, why: 'A JOIN returns one row per matching order, so Chen Wei appears four times.', expected: `name\nChen Wei\nChen Wei\nChen Wei\nChen Wei\nDana Cruz\nFinn Berg\nGia Rossi` }],
  tryit: [{ q: 'Write it with <code>IN</code>.', sql: `SELECT name FROM customers WHERE customer_id IN (SELECT customer_id FROM orders WHERE ordered_at >= DATE '2024-03-01' AND ordered_at < DATE '2024-04-01');`, expected: `name\nChen Wei\nDana Cruz\nFinn Berg\nGia Rossi` }],
  perf: `PostgreSQL plans EXISTS/IN as a <b>semi-join</b> (hash or nested loop) that stops at the first match per row. JOIN + DISTINCT first builds all the duplicate rows and then sorts or hashes them away.`,
});

SQ.add({
  id: 't2-never-electronics', group: 't2:semi', title: 'Customers who never bought Electronics (anti-join with joins inside)', level: 'easy',
  links: { lc: { n: 607, slug: 'sales-person', label: 'same pattern' } },
  prompt: `<p>Return the names of customers who have <b>never</b> bought a product in the <code>'Electronics'</code> category, including customers who never ordered at all.</p>`,
  idea: `<p>"Never bought Electronics" is an anti-join against the set of (customer, Electronics line) pairs. NOT EXISTS lets the subquery contain its own joins. The tempting <code>WHERE p.category &lt;&gt; 'Electronics'</code> answers a different question, "bought something that is not Electronics", and also loses customers with no orders.</p>`,
  sql: String.raw`
SELECT c.name                                     --> Customer name.
FROM customers c                                  --> Every customer …
WHERE NOT EXISTS (                                --> … for whom there is no …
  SELECT 1                                        --> (any row will do)
  FROM orders o                                   --> … order …
  JOIN order_items oi ON oi.order_id = o.order_id --> … line …
  JOIN products p ON p.product_id = oi.product_id --> … (with its product) …
  WHERE o.customer_id = c.customer_id             --> … of this customer …
    AND p.category = 'Electronics'                --> … in Electronics.
);                                                --> Hugo, Kai and Lena never ordered and correctly qualify.
`,
  expected: `name
Finn Berg
Hugo Lima
Jon Park
Kai Mori
Lena Vogt`,
  wrong: [{ sql: `SELECT DISTINCT c.name FROM customers c JOIN orders o ON o.customer_id = c.customer_id JOIN order_items oi ON oi.order_id = o.order_id JOIN products p ON p.product_id = oi.product_id WHERE p.category <> 'Electronics';`, why: 'Finds customers with at least one non-Electronics line: Ana (who also bought a laptop) sneaks in, and the customers with no orders are lost.', expected: `name\nAna Silva\nBen Okafor\nChen Wei\nEve Martin\nFinn Berg\nGia Rossi\nJon Park` }],
  tryit: [{ q: 'Write it with <code>NOT IN</code>. Why is the result empty?', sql: `SELECT name FROM customers WHERE customer_id NOT IN (SELECT o.customer_id FROM orders o JOIN order_items oi ON oi.order_id = o.order_id JOIN products p ON p.product_id = oi.product_id WHERE p.category = 'Electronics');`, expected: `name`, hint: 'The guest order 122 bought a mouse, so the subquery contains a NULL customer_id, and one NULL makes NOT IN return nothing (Tier 1).' }],
});

// ===================================================================== range / non-equi joins
SQ.add({
  id: 't2-scd2-lookup', group: 't2:range', title: 'Price at order time from a history table (SCD2 range join)', level: 'medium',
  prompt: `<p>The CTE <code>price_history(product_id, price, valid_from, valid_to)</code> keeps every price the Laptop (1) and the Desk (3) ever had; <code>valid_to</code> is the day the next price started (exclusive) and NULL for the current price. For every order line of those products return <code>order_id, day, product_id, valid_price, unit_price</code>, using the price valid <b>when the order was placed</b>.</p>`,
  idea: `<p>This is a <b>range join</b> (a non-equi join): match the product with <code>=</code>, then the time with an interval test. Use a <b>half-open</b> interval <code>[valid_from, valid_to)</code>: <code>ordered_at &gt;= valid_from AND ordered_at &lt; valid_to</code>, and treat a NULL valid_to as "still valid".</p>
    <p>This is how you look up a Slowly Changing Dimension Type 2 (Tier 8): exactly one history row is valid at any moment, so each line matches exactly once. Here valid_price equals the stored unit_price on every line, which confirms the history.</p>`,
  sql: String.raw`
WITH price_history (product_id, price, valid_from, valid_to) AS (VALUES   --> A small history table, inline.
  (1, 1100.00, DATE '2024-01-01', DATE '2024-02-10'),  --> Laptop at 1100 until 10 Feb (exclusive) …
  (1, 1200.00, DATE '2024-02-10', NULL),               --> … then 1200, still current.
  (3,  300.00, DATE '2024-01-01', DATE '2024-06-01'),  --> Desk at 300 until 1 June …
  (3,  320.00, DATE '2024-06-01', NULL))               --> … then 320.
SELECT o.order_id, o.ordered_at::date AS day, oi.product_id,  --> Order info …
       h.price AS valid_price, oi.unit_price                  --> … the price that applied, and what was charged.
FROM order_items oi                                           --> Every order line …
JOIN orders o ON o.order_id = oi.order_id                     --> … with its order's time …
JOIN price_history h                                          --> … joined to a history row …
  ON h.product_id = oi.product_id                             --> … of the same product …
 AND o.ordered_at >= h.valid_from                             --> … that had started by the order time …
 AND (o.ordered_at < h.valid_to OR h.valid_to IS NULL)        --> … and had not ended yet (NULL = current).
ORDER BY o.order_id;                                          --> Stable order.
`,
  expected: `order_id | day | product_id | valid_price | unit_price
101 | 2024-01-05 | 1 | 1100.00 | 1100.00
103 | 2024-01-28 | 3 | 300.00 | 300.00
105 | 2024-02-10 | 1 | 1200.00 | 1200.00
108 | 2024-03-01 | 1 | 1200.00 | 1200.00
113 | 2024-03-10 | 3 | 300.00 | 300.00
118 | 2024-04-11 | 1 | 1200.00 | 1200.00
120 | 2024-06-02 | 3 | 320.00 | 320.00`,
  join: { index: 1 },
  wrong: [{ sql: `WITH price_history (product_id, price, valid_from, valid_to) AS (VALUES (1, 1100.00, DATE '2024-01-01', DATE '2024-02-10'), (1, 1200.00, DATE '2024-02-10', NULL), (3, 300.00, DATE '2024-01-01', DATE '2024-06-01'), (3, 320.00, DATE '2024-06-01', NULL))\nSELECT o.order_id, o.ordered_at::date AS day, oi.product_id, h.price AS valid_price, oi.unit_price FROM order_items oi JOIN orders o ON o.order_id = oi.order_id JOIN price_history h ON h.product_id = oi.product_id AND o.ordered_at::date BETWEEN h.valid_from AND h.valid_to ORDER BY o.order_id;`, why: 'Two bugs at once. BETWEEN is inclusive at both ends, so on 2024-02-10 the <b>old</b> price row matches (order 105 gets 1100). And <code>BETWEEN … AND NULL</code> is NULL, so every line at a current price (108, 118, 120) silently disappears.', expected: `order_id | day | product_id | valid_price | unit_price\n101 | 2024-01-05 | 1 | 1100.00 | 1100.00\n103 | 2024-01-28 | 3 | 300.00 | 300.00\n105 | 2024-02-10 | 1 | 1100.00 | 1200.00\n113 | 2024-03-10 | 3 | 300.00 | 300.00` }],
  mistakes: [`Overlapping history rows (a data bug) make one line match twice and double revenue. Validate the history: no two rows of a product may overlap (in PostgreSQL an exclusion constraint on a <code>daterange</code> can enforce it).`],
  dialects: [`PostgreSQL range types make this elegant: <code>daterange(valid_from, valid_to) @&gt; ordered_at::date</code> (NULL upper bound = unbounded) and can be indexed with GiST.`],
  tryit: [{ q: 'Same lookup with a range type and <code>@&gt;</code> (contains).', sql: `WITH price_history (product_id, price, valid_from, valid_to) AS (VALUES (1, 1100.00, DATE '2024-01-01', DATE '2024-02-10'), (1, 1200.00, DATE '2024-02-10', NULL), (3, 300.00, DATE '2024-01-01', DATE '2024-06-01'), (3, 320.00, DATE '2024-06-01', NULL))\nSELECT o.order_id, h.price FROM order_items oi JOIN orders o ON o.order_id = oi.order_id JOIN price_history h ON h.product_id = oi.product_id AND daterange(h.valid_from, h.valid_to) @> o.ordered_at::date ORDER BY o.order_id;`, expected: `order_id | price\n101 | 1100.00\n103 | 300.00\n105 | 1200.00\n108 | 1200.00\n113 | 300.00\n118 | 1200.00\n120 | 320.00`, hint: '<code>daterange(a, b)</code> is <code>[a, b)</code> by default and an upper bound of NULL means "no end".' }],
  perf: `Range joins cannot use a hash join (there is no single key to hash), so PostgreSQL uses a nested loop: fast with an index on <code>(product_id, valid_from)</code>, slow without. Warehouses handle large range joins poorly; there you often pre-compute a "date × product" price table instead.`,
});

SQ.add({
  id: 't2-time-window', group: 't2:range', title: 'Purchases within 10 minutes after adding to cart (time-window join)', level: 'medium',
  prompt: `<p>Match each <code>cart</code> event to the <code>purchase</code> events of the <b>same customer</b> within 10 minutes after it (inclusive). Return <code>customer_id, cart_time, purchase_time</code>, ordered by purchase time.</p>`,
  idea: `<p>Another non-equi join (here a self-join of events): equality on the customer, then a <b>window of time</b> relative to the cart: <code>p.event_time &gt;= c.event_time AND p.event_time &lt;= c.event_time + INTERVAL '10 minutes'</code>. Carts with no purchase in the window (customer 4) match nothing and drop out of the inner join.</p>`,
  sql: String.raw`
SELECT c.customer_id, c.event_time AS cart_time,            --> The cart event …
       p.event_time AS purchase_time                        --> … and the purchase it led to.
FROM events c                                               --> Role 1: cart events …
JOIN events p                                               --> … paired with role 2, purchases …
  ON p.customer_id = c.customer_id                          --> … by the same customer …
 AND p.event_type = 'purchase'                              --> … that are purchases …
 AND p.event_time >= c.event_time                           --> … not before the cart …
 AND p.event_time <= c.event_time + INTERVAL '10 minutes'   --> … and at most 10 minutes after it.
WHERE c.event_type = 'cart'                                 --> Only cart events on the left.
ORDER BY p.event_time;                                      --> Chronological.
`,
  expected: `customer_id | cart_time | purchase_time
1 | 2024-01-05 10:05:00 | 2024-01-05 10:15:00
2 | 2024-01-16 08:55:00 | 2024-01-16 09:00:00
1 | 2024-02-10 08:20:00 | 2024-02-10 08:30:00`,
  wrong: [{ sql: `SELECT c.customer_id, c.event_time AS cart_time, p.event_time AS purchase_time FROM events c JOIN events p ON p.customer_id = c.customer_id AND p.event_type = 'purchase' AND p.event_time <= c.event_time + INTERVAL '10 minutes' WHERE c.event_type = 'cart' ORDER BY p.event_time, c.event_time;`, why: 'Without the lower bound, a purchase <b>before</b> the cart also matches: customer 1\'s cart on 10 February is paired with their purchase on 5 January.', expected: `customer_id | cart_time | purchase_time\n1 | 2024-01-05 10:05:00 | 2024-01-05 10:15:00\n1 | 2024-02-10 08:20:00 | 2024-01-05 10:15:00\n2 | 2024-01-16 08:55:00 | 2024-01-16 09:00:00\n1 | 2024-02-10 08:20:00 | 2024-02-10 08:30:00` }],
  mistakes: [`Two carts a few minutes apart both "own" a purchase that follows them, so the purchase is counted twice. Real attribution picks one (last-touch: the latest event before the purchase), which is a LATERAL or window-function job.`,
    `Comparing <code>timestamptz</code> with local <code>timestamp</code> values silently shifts by the session time zone.`],
  dialects: [`Interval arithmetic: MySQL <code>t + INTERVAL 10 MINUTE</code>; SQL Server <code>DATEADD(minute, 10, t)</code>; BigQuery <code>TIMESTAMP_ADD(t, INTERVAL 10 MINUTE)</code>; Snowflake <code>DATEADD(minute, 10, t)</code>.`],
  tryit: [{ q: 'Last-touch: for each purchase, only the <b>latest</b> cart in the 30 minutes before it (use <code>LEFT JOIN LATERAL</code>, preview of section 7).', sql: `SELECT p.customer_id, p.event_time AS purchase_time, lc.event_time AS last_cart FROM events p LEFT JOIN LATERAL (SELECT c.event_time FROM events c WHERE c.customer_id = p.customer_id AND c.event_type = 'cart' AND c.event_time <= p.event_time AND c.event_time >= p.event_time - INTERVAL '30 minutes' ORDER BY c.event_time DESC LIMIT 1) lc ON true WHERE p.event_type = 'purchase' ORDER BY p.event_time;`, expected: `customer_id | purchase_time | last_cart\n1 | 2024-01-05 10:15:00 | 2024-01-05 10:05:00\n2 | 2024-01-16 09:00:00 | 2024-01-16 08:55:00\n3 | 2024-02-03 12:00:00 | NULL\n1 | 2024-02-10 08:30:00 | 2024-02-10 08:20:00\n5 | 2024-02-15 20:05:00 | NULL\n6 | 2024-03-10 13:30:00 | NULL\n7 | 2024-03-22 15:00:00 | NULL\n9 | 2024-04-02 10:00:00 | NULL` }],
  perf: `Index <code>events (customer_id, event_time)</code>: each cart then becomes one index range scan (nested loop). Without it, the database compares every cart with every event of that customer.`,
});

SQ.add({
  id: 't2-price-bands', group: 't2:range', title: 'Products per price band from a lookup table (non-equi join, empty bands kept)', level: 'medium',
  prompt: `<p>The CTE <code>bands(band, lo, hi)</code> defines price bands: a price belongs to a band when <code>lo ≤ price &lt; hi</code>, and the top band has no upper limit (<code>hi</code> NULL). Count the products in every band, including empty ones, in band order.</p>`,
  idea: `<p>Match each product to the band that contains its price: a range join with a <b>half-open</b> interval, because neighbouring bands share their boundary (the Mouse costs exactly 25, the Desk and Monitor exactly 300). LEFT JOIN from bands so the empty band survives with <code>COUNT(p.product_id)</code> = 0. The Lamp has no price and matches no band.</p>`,
  sql: String.raw`
WITH bands (band, lo, hi) AS (VALUES                    --> The lookup table, inline.
  ('under 25', 0, 25), ('25 to 300', 25, 300), ('300 to 1000', 300, 1000),  --> Neighbours share a boundary …
  ('1000 to 2000', 1000, 2000), ('2000+', 2000, NULL))                       --> … and the top band is open-ended.
SELECT b.band, COUNT(p.product_id) AS products          --> Real matches only → 0 for an empty band.
FROM bands b                                            --> Every band survives …
LEFT JOIN products p                                    --> … with the products …
       ON p.price >= b.lo                               --> … at or above its lower bound …
      AND (p.price < b.hi OR b.hi IS NULL)              --> … and below its upper bound (none for the top band).
GROUP BY b.band, b.lo                                   --> One row per band.
ORDER BY b.lo;                                          --> Band order.
`,
  expected: `band | products
under 25 | 2
25 to 300 | 2
300 to 1000 | 2
1000 to 2000 | 1
2000+ | 0`,
  wrong: [{ sql: `WITH bands (band, lo, hi) AS (VALUES ('under 25', 0, 25), ('25 to 300', 25, 300), ('300 to 1000', 300, 1000), ('1000 to 2000', 1000, 2000), ('2000+', 2000, NULL))\nSELECT b.band, COUNT(p.product_id) AS products FROM bands b LEFT JOIN products p ON p.price BETWEEN b.lo AND b.hi GROUP BY b.band, b.lo ORDER BY b.lo;`, why: 'BETWEEN includes both ends, so the Mouse (25) lands in two bands and the Desk and Monitor (300) too: 10 placements for 7 priced products.', expected: `band | products\nunder 25 | 3\n25 to 300 | 4\n300 to 1000 | 2\n1000 to 2000 | 1\n2000+ | 0` }],
  mistakes: [`Doing it with a CASE expression (Tier 0) works too, but a band table can be maintained as data, joined from many queries, and gives you the empty bands for free.`],
  tryit: [{ q: 'List the product names in each band.', sql: `WITH bands (band, lo, hi) AS (VALUES ('under 25', 0, 25), ('25 to 300', 25, 300), ('300 to 1000', 300, 1000), ('1000 to 2000', 1000, 2000), ('2000+', 2000, NULL))\nSELECT b.band, STRING_AGG(p.name, ', ' ORDER BY p.name) AS products FROM bands b LEFT JOIN products p ON p.price >= b.lo AND (p.price < b.hi OR b.hi IS NULL) GROUP BY b.band, b.lo ORDER BY b.lo;`, expected: `band | products\nunder 25 | Notebook, Pen\n25 to 300 | Chair, Mouse\n300 to 1000 | Desk, Monitor\n1000 to 2000 | Laptop\n2000+ | NULL` }],
});

// ===================================================================== LATERAL
SQ.add({
  id: 't2-lateral-top2', group: 't2:lateral', title: 'Two most recent orders per customer (LEFT JOIN LATERAL)', level: 'medium',
  prompt: `<p>For customers 1 to 8, return their <b>two most recent</b> orders (<code>name, order_id, ordered_at</code>). Customers without orders still appear once with NULLs. Order by customer_id, newest first.</p>`,
  idea: `<p>A <b>LATERAL</b> subquery may refer to columns of tables to its left, so it runs <b>once per left row</b>, like a for-each loop. Inside it, "this customer's orders, newest first, LIMIT 2" is trivial. <code>LEFT JOIN LATERAL … ON true</code> keeps customers for whom the subquery returned nothing (Hugo).</p>
    <p>The Join view switches to LATERAL mode: step through the customers to see what the subquery returned for each one.</p>`,
  sql: String.raw`
SELECT c.name, o.order_id, o.ordered_at            --> Customer plus up to two orders.
FROM customers c                                   --> For each customer …
LEFT JOIN LATERAL (                                --> … run this subquery (it can see c) …
  SELECT order_id, ordered_at                      --> … returning order columns …
  FROM orders                                      --> … from orders …
  WHERE orders.customer_id = c.customer_id         --> … of THIS customer (the lateral reference) …
  ORDER BY ordered_at DESC                         --> … newest first …
  LIMIT 2                                          --> … only two.
) o ON true                                        --> Keep the customer even if it returned nothing.
WHERE c.customer_id <= 8                           --> Customers 1–8.
ORDER BY c.customer_id, o.ordered_at DESC;         --> Final order.
`,
  expected: `name | order_id | ordered_at
Ana Silva | 120 | 2024-06-02 09:45:00
Ana Silva | 105 | 2024-02-10 08:30:00
Ben Okafor | 107 | 2024-02-20 14:10:00
Ben Okafor | 102 | 2024-01-16 09:00:00
Chen Wei | 114 | 2024-03-10 19:00:00
Chen Wei | 112 | 2024-03-04 09:10:00
Dana Cruz | 108 | 2024-03-01 11:00:00
Eve Martin | 118 | 2024-04-11 17:25:00
Eve Martin | 106 | 2024-02-15 20:05:00
Finn Berg | 113 | 2024-03-10 13:30:00
Gia Rossi | 121 | 2024-06-05 21:10:00
Gia Rossi | 116 | 2024-03-22 15:00:00
Hugo Lima | NULL | NULL`,
  mistakes: [`<code>CROSS JOIN LATERAL</code> (or <code>, LATERAL</code>) drops customers whose subquery returns no rows, like an inner join.`,
    `A plain subquery in FROM cannot refer to <code>c</code>: without the LATERAL keyword you get "invalid reference to FROM-clause entry for table c".`],
  wrong: [{ sql: `SELECT c.name, o.order_id, o.ordered_at FROM customers c LEFT JOIN (SELECT order_id, ordered_at FROM orders WHERE orders.customer_id = c.customer_id ORDER BY ordered_at DESC LIMIT 2) o ON true;`, why: 'Without LATERAL, a subquery in FROM is evaluated independently and cannot see <code>c</code>.', error: 'invalid reference to FROM-clause entry for table "c"' }],
  dialects: [`SQL Server and Oracle 12c+ call this <code>CROSS APPLY</code> / <code>OUTER APPLY</code>. MySQL 8.0.14+ supports <code>LATERAL</code>. BigQuery and Snowflake support correlated <code>UNNEST</code>/<code>LATERAL FLATTEN</code> but not general LATERAL subqueries with LIMIT; use <code>ROW_NUMBER()</code> (Tier 4/5).`],
  tryit: [{ q: 'Each customer\'s revenue over their two most recent orders (0 if none).', sql: `SELECT c.name, COALESCE(SUM(oi.qty * oi.unit_price), 0) AS last2_revenue FROM customers c LEFT JOIN LATERAL (SELECT order_id FROM orders WHERE customer_id = c.customer_id ORDER BY ordered_at DESC LIMIT 2) o ON true LEFT JOIN order_items oi ON oi.order_id = o.order_id WHERE c.customer_id <= 8 GROUP BY c.customer_id, c.name ORDER BY c.customer_id;`, expected: `name | last2_revenue\nAna Silva | 1520.00\nBen Okafor | 115.00\nChen Wei | 160.00\nDana Cruz | 1525.00\nEve Martin | 1800.00\nFinn Berg | 600.00\nGia Rossi | 450.00\nHugo Lima | 0` }],
  perf: `With an index on <code>orders (customer_id, ordered_at DESC)</code>, each lateral call reads just two index entries: ideal when there are few customers and many orders. For "top-N for <b>every</b> group" over a whole table, a window function with one pass is often cheaper (Tier 5 compares them).`,
});
