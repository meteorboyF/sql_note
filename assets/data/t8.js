// Tier 8 — Data modeling. Runs on the shared dataset; a few problems add small tables of their own.
const T8X = String.raw`
CREATE TABLE event_props (
  event_id int PRIMARY KEY REFERENCES events,
  props    jsonb NOT NULL                  -- semi-structured: device, items in the cart …
);
INSERT INTO event_props VALUES
 (3,  '{"device": "desktop", "items": [{"sku": "P1", "qty": 1}, {"sku": "P2", "qty": 2}]}'),
 (9,  '{"device": "mobile",  "items": [{"sku": "P5", "qty": 10}, {"sku": "P6", "qty": 20}]}'),
 (16, '{"device": "mobile",  "items": [{"sku": "P4", "qty": 1}], "coupon": "SPRING"}'),
 (21, '{"device": "desktop", "items": [{"sku": "P1", "qty": 1}]}');`;

const T8 = { pipeline: false, join: false };

// ===================================================================== normalisation
SQ.add({ ...T8,
  id: 't8-normalize', group: 't8:ex', example: true, title: 'Spot the update anomaly in a flat spreadsheet (why normalise)', level: 'easy',
  prompt: `<p>Sales used to be tracked in one flat sheet: one row per order line with the customer's name and email repeated on every line. Find the customers whose email is <b>not consistent</b> across their rows: <code>customer, emails</code>.</p>`,
  idea: `<p>In the flat sheet, the customer's email depends only on the customer, not on the order line: a <b>functional dependency</b> customer → email stored many times. Every copy must be updated together; miss one and the data contradicts itself (an <b>update anomaly</b>). Grouping by the determinant and counting distinct values of the dependent column finds the contradictions.</p>
    <p>Normalising splits the sheet so each fact is stored once: <code>customers(customer_id, name, email)</code>, <code>orders(order_id, customer_id, …)</code>, <code>order_items(order_id, product_id, qty, unit_price)</code>: exactly the shared dataset's design.</p>`,
  sql: String.raw`
WITH sheet(order_id, customer, email, product, qty) AS (    --> The old flat sheet …
  VALUES (101, 'Ana Silva', 'ana@shop.io', 'Laptop', 1),    --> … one row per order line …
         (101, 'Ana Silva', 'ana@shop.io', 'Mouse', 2),     --> … customer details repeated …
         (103, 'Ana Silva', 'ana.silva@shop.io', 'Desk', 1),--> … and updated in only one place.
         (102, 'Ben Okafor', 'ben.o@mail.com', 'Notebook', 10), --> Ben's rows …
         (107, 'Ben Okafor', 'ben.o@mail.com', 'Mouse', 1)  --> … agree.
)
SELECT customer, string_agg(DISTINCT email, ', ') AS emails --> Each customer and the emails stored for them …
FROM sheet                                                  --> … from the sheet …
GROUP BY customer                                           --> … per customer (the determinant) …
HAVING COUNT(DISTINCT email) > 1;                           --> … keeping those with contradictions.
`,
  expected: `customer | emails
Ana Silva | ana.silva@shop.io, ana@shop.io`,
  mistakes: [`Normalising is not "split everything": a reporting table or a cached total may be <b>deliberately denormalised</b> for speed, as long as one place is the source of truth and the copy is rebuilt from it.`],
  dialects: [`Normal forms in one breath: <b>1NF</b> atomic values, no repeating groups; <b>2NF</b> no attribute depends on part of a composite key; <b>3NF</b> no attribute depends on another non-key attribute; <b>BCNF</b> every determinant is a candidate key.`],
  tryit: [{ q: 'Build the customers table of the normalised design from the sheet (one row per customer, the latest email = the one on the highest order_id).', sql: `WITH sheet(order_id, customer, email) AS (VALUES (101, 'Ana Silva', 'ana@shop.io'), (101, 'Ana Silva', 'ana@shop.io'), (103, 'Ana Silva', 'ana.silva@shop.io'), (102, 'Ben Okafor', 'ben.o@mail.com'), (107, 'Ben Okafor', 'ben.o@mail.com'))\nSELECT DISTINCT ON (customer) customer, email FROM sheet ORDER BY customer, order_id DESC;`, expected: `customer | email\nAna Silva | ana.silva@shop.io\nBen Okafor | ben.o@mail.com` }],
});

// ===================================================================== star schema
SQ.add({ ...T8,
  id: 't8-star', group: 't8:star', title: 'Build a small star schema and query it', level: 'medium',
  prompt: `<p>Turn the shop's tables into a star schema: <code>fact_sales</code> at the grain <b>one row per order line</b>, with dimensions <code>dim_date</code> and <code>dim_product</code>. Then report revenue per quarter and category.</p>`,
  idea: `<p>A <b>star schema</b> has one central <b>fact</b> table of measurements (qty, revenue) at a declared <b>grain</b>, surrounded by <b>dimension</b> tables describing them (date, product, customer). Analysts join the fact to a few dimensions and group by their attributes. A <b>snowflake</b> schema normalises the dimensions further (product → category table): less redundancy, more joins.</p>
    <p>State the grain first, always: "one row per order line" decides which measures are additive and what a COUNT(*) means.</p>`,
  sql: String.raw`
CREATE TABLE dim_date AS                                            --> Date dimension: one row per day of 2024 …
  SELECT d::date AS date_key, EXTRACT(QUARTER FROM d)::int AS quarter,  --> … its key and quarter …
         to_char(d, 'Mon') AS month_name                            --> … and month name.
  FROM generate_series(DATE '2024-01-01', DATE '2024-12-31', INTERVAL '1 day') AS d;  --> Every day.
CREATE TABLE dim_product AS SELECT product_id, name, category FROM products;  --> Product dimension.
CREATE TABLE fact_sales AS                                          --> The fact table, grain = order line:
  SELECT oi.order_id, o.ordered_at::date AS date_key, oi.product_id, --> … foreign keys to the dimensions …
         oi.qty, oi.qty * oi.unit_price AS revenue                  --> … and the additive measures.
  FROM order_items oi JOIN orders o ON o.order_id = oi.order_id;    --> Built from the operational tables.
SELECT d.quarter, p.category, SUM(f.revenue) AS revenue             --> Report: quarter × category …
FROM fact_sales f                                                   --> … from the facts …
JOIN dim_date d ON d.date_key = f.date_key                          --> … described by date …
JOIN dim_product p ON p.product_id = f.product_id                   --> … and by product.
GROUP BY d.quarter, p.category                                      --> One row per combination.
ORDER BY d.quarter, p.category;                                     --> Sorted.
`,
  expected: `quarter | category | revenue
1 | Electronics | 4800.00
1 | Furniture | 1650.00
1 | Stationery | 145.00
2 | Electronics | 1275.00
2 | Furniture | 470.00
2 | Stationery | 25.00`,
  mistakes: [`Non-additive measures: you can SUM revenue across any dimension, but not a ratio or a balance (semi-additive: sum across accounts, not across time). Store the components (numerator, denominator) and compute the ratio after aggregating.`,
    `Mixing grains in one fact table (order header totals next to line amounts) makes every SUM double count.`],
  dialects: [`Fact table kinds: <b>transaction</b> (one row per event, like this one), <b>periodic snapshot</b> (one row per entity per period: month-end balances), <b>accumulating snapshot</b> (one row per process instance with a date per milestone: ordered, shipped, delivered, updated as it progresses), and <b>factless</b> facts (events with no measure: attendance).`],
  tryit: [{ q: 'Units sold per month name for Electronics.', sql: `CREATE TABLE dim_date AS SELECT d::date AS date_key, EXTRACT(MONTH FROM d)::int AS month, to_char(d, 'Mon') AS month_name FROM generate_series(DATE '2024-01-01', DATE '2024-12-31', INTERVAL '1 day') AS d; CREATE TABLE fact_sales AS SELECT o.ordered_at::date AS date_key, oi.product_id, oi.qty FROM order_items oi JOIN orders o ON o.order_id = oi.order_id;\nSELECT d.month_name, SUM(f.qty) AS units FROM fact_sales f JOIN dim_date d ON d.date_key = f.date_key JOIN products p ON p.product_id = f.product_id WHERE p.category = 'Electronics' GROUP BY d.month, d.month_name ORDER BY d.month;`, expected: `month_name | units\nJan | 3\nFeb | 4\nMar | 4\nApr | 3\nJun | 1` }],
});

SQ.add({ ...T8,
  id: 't8-snapshot', group: 't8:star', title: 'A periodic snapshot fact: orders to date at each month end', level: 'medium',
  prompt: `<p>Build a monthly snapshot for customers 1 and 3: for every month from January to June 2024, the number of orders they had placed <b>up to the end of that month</b>: <code>customer_id, month, orders_to_date</code>.</p>`,
  idea: `<p>A <b>periodic snapshot</b> has one row per entity per period, even when nothing happened (customer 3 in May still has a row). Build the grid first (months × customers, a CROSS JOIN), then LEFT JOIN the events that happened up to each period end and count them. The result is a cumulative, <b>semi-additive</b> measure: summing it across months is meaningless.</p>`,
  sql: String.raw`
WITH months AS (                                                    --> The periods …
  SELECT generate_series(DATE '2024-01-01', DATE '2024-06-01', INTERVAL '1 month')::date AS month  --> … January to June.
)
SELECT c.customer_id, m.month, COUNT(o.order_id) AS orders_to_date  --> One row per customer per month.
FROM months m                                                       --> Every month …
CROSS JOIN (VALUES (1), (3)) AS c(customer_id)                      --> … for each of the two customers (the grid) …
LEFT JOIN orders o ON o.customer_id = c.customer_id                 --> … with their orders …
                  AND o.ordered_at < m.month + INTERVAL '1 month'   --> … placed before the month ended.
GROUP BY c.customer_id, m.month                                     --> Count per grid cell.
ORDER BY c.customer_id, m.month;                                    --> In order.
`,
  expected: `customer_id | month | orders_to_date
1 | 2024-01-01 | 2
1 | 2024-02-01 | 3
1 | 2024-03-01 | 3
1 | 2024-04-01 | 3
1 | 2024-05-01 | 3
1 | 2024-06-01 | 4
3 | 2024-01-01 | 0
3 | 2024-02-01 | 1
3 | 2024-03-01 | 5
3 | 2024-04-01 | 5
3 | 2024-05-01 | 5
3 | 2024-06-01 | 5`,
  mistakes: [`Starting from orders instead of the grid: months without orders disappear from the snapshot.`],
  tryit: [{ q: 'Revenue to date at each month end for customer 1.', sql: `WITH months AS (SELECT generate_series(DATE '2024-01-01', DATE '2024-06-01', INTERVAL '1 month')::date AS month)\nSELECT m.month, COALESCE(SUM(oi.qty * oi.unit_price), 0) AS revenue_to_date FROM months m LEFT JOIN orders o ON o.customer_id = 1 AND o.ordered_at < m.month + INTERVAL '1 month' LEFT JOIN order_items oi ON oi.order_id = o.order_id GROUP BY m.month ORDER BY m.month;`, expected: `month | revenue_to_date\n2024-01-01 | 1450.00\n2024-02-01 | 2650.00\n2024-03-01 | 2650.00\n2024-04-01 | 2650.00\n2024-05-01 | 2650.00\n2024-06-01 | 2970.00` }],
});

// ===================================================================== slowly changing dimensions
SQ.add({ ...T8,
  id: 't8-scd2', group: 't8:scd', title: 'A working SCD Type 2 load: expire, then insert new versions', level: 'hard',
  prompt: `<p>The customer dimension keeps <b>history</b> of the city (SCD Type 2). Today's extract (<code>stg_customer</code>, effective 2024-07-01) says Ana moved to Porto, Finn (city unknown so far) is in Oslo, Ben is unchanged, and a new customer 13 signed up. Load it, then show the dimension rows of customers 1, 2, 6 and 13.</p>`,
  idea: `<p>Type 2 keeps one row <b>per version</b>: a surrogate key (<code>customer_sk</code>), the natural key (<code>customer_id</code>), the tracked attributes, and a validity range (<code>valid_from</code>, <code>valid_to</code>, <code>is_current</code>). Facts reference the surrogate key valid when they happened, so old sales stay attributed to the old city.</p>
    <p>The load is two statements in one transaction: <b>(1)</b> close the current row of every customer whose tracked attribute changed; <b>(2)</b> insert a new current row for every staged customer that now has no current row (the changed ones and the brand-new ones). <code>IS DISTINCT FROM</code> treats NULL → 'Oslo' as a change, which <code>&lt;&gt;</code> would miss.</p>`,
  sql: String.raw`
CREATE TABLE dim_customer (                                           --> The Type 2 dimension:
  customer_sk int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,           --> surrogate key, one per version …
  customer_id int NOT NULL, name text NOT NULL, city text,            --> natural key and attributes …
  valid_from date NOT NULL, valid_to date NOT NULL, is_current boolean NOT NULL);  --> validity of this version.
INSERT INTO dim_customer (customer_id, name, city, valid_from, valid_to, is_current)  --> Initial load …
  SELECT customer_id, name, city, signup_date, DATE '9999-12-31', true FROM customers;  --> … one current version each.
CREATE TABLE stg_customer (customer_id int, name text, city text);    --> Today's extract.
INSERT INTO stg_customer VALUES (1, 'Ana Silva', 'Porto'), (2, 'Ben Okafor', 'Lagos'),  --> Ana moved; Ben did not …
  (6, 'Finn Berg', 'Oslo'), (13, 'Mia Chen', 'Taipei');               --> … Finn's city is now known; Mia is new.
BEGIN;                                                                --> The load is one transaction.
UPDATE dim_customer d SET valid_to = DATE '2024-07-01', is_current = false  --> (1) Close the current version …
FROM stg_customer s                                                   --> … using the extract …
WHERE d.customer_id = s.customer_id AND d.is_current                  --> … of the same customer …
  AND d.city IS DISTINCT FROM s.city;                                 --> … when the tracked attribute changed (NULL-safe).
INSERT INTO dim_customer (customer_id, name, city, valid_from, valid_to, is_current)  --> (2) New current versions …
  SELECT s.customer_id, s.name, s.city, DATE '2024-07-01', DATE '9999-12-31', true  --> … valid from today …
  FROM stg_customer s                                                 --> … for staged customers …
  WHERE NOT EXISTS (SELECT 1 FROM dim_customer d                      --> … that have no current version now
                    WHERE d.customer_id = s.customer_id AND d.is_current);  --> (changed or brand new).
COMMIT;                                                               --> Both steps or neither.
SELECT customer_sk, customer_id, city, valid_from, valid_to, is_current  --> The history …
FROM dim_customer WHERE customer_id IN (1, 2, 6, 13)                  --> … of the four staged customers …
ORDER BY customer_id, valid_from;                                     --> … version by version.
`,
  expected: `customer_sk | customer_id | city | valid_from | valid_to | is_current
1 | 1 | Lisbon | 2024-01-03 | 2024-07-01 | false
13 | 1 | Porto | 2024-07-01 | 9999-12-31 | true
2 | 2 | Lagos | 2024-01-15 | 9999-12-31 | true
6 | 6 | NULL | 2024-02-28 | 2024-07-01 | false
14 | 6 | Oslo | 2024-07-01 | 9999-12-31 | true
15 | 13 | Taipei | 2024-07-01 | 9999-12-31 | true`,
  mistakes: [`Using <code>d.city &lt;&gt; s.city</code>: NULL &lt;&gt; 'Oslo' is NULL, so Finn's change is silently skipped.`,
    `Running step 2 before step 1: every changed customer still has a current row, so no new version is inserted.`,
    `Overlapping or gapped ranges: use the same date as the old version's valid_to and the new version's valid_from, and query with <code>valid_from &lt;= d AND d &lt; valid_to</code> (half-open).`],
  dialects: [`<b>Type 1</b>: overwrite, no history. <b>Type 2</b>: new row per change (this). <b>Type 3</b>: a "previous value" column, one level of history. Snowflake, BigQuery, Databricks, SQL Server: the same two steps, or one MERGE with a union source (try it). dbt implements Type 2 as "snapshots".`],
  tryit: [
    { q: 'Which city did customer 1 have on 2024-08-01, and on 2024-03-01? (point-in-time lookup after the load)', sql: `CREATE TABLE dim_customer (customer_sk int GENERATED ALWAYS AS IDENTITY, customer_id int, city text, valid_from date, valid_to date, is_current boolean); INSERT INTO dim_customer (customer_id, city, valid_from, valid_to, is_current) VALUES (1, 'Lisbon', '2024-01-03', '2024-07-01', false), (1, 'Porto', '2024-07-01', '9999-12-31', true);\nSELECT d.day, c.city FROM (VALUES (DATE '2024-03-01'), (DATE '2024-08-01')) AS d(day) JOIN dim_customer c ON c.customer_id = 1 AND c.valid_from <= d.day AND d.day < c.valid_to ORDER BY d.day;`, expected: `day | city\n2024-03-01 | Lisbon\n2024-08-01 | Porto` },
    { q: 'The same load as one <code>MERGE</code>: the source lists every staged row once to match on, plus a second, unmatched copy of each <i>changed</i> row to insert its new version.', sql: `CREATE TABLE dim_customer (customer_sk int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, customer_id int NOT NULL, name text NOT NULL, city text, valid_from date NOT NULL, valid_to date NOT NULL, is_current boolean NOT NULL); INSERT INTO dim_customer (customer_id, name, city, valid_from, valid_to, is_current) SELECT customer_id, name, city, signup_date, DATE '9999-12-31', true FROM customers; CREATE TABLE stg_customer (customer_id int, name text, city text); INSERT INTO stg_customer VALUES (1, 'Ana Silva', 'Porto'), (2, 'Ben Okafor', 'Lagos'), (6, 'Finn Berg', 'Oslo'), (13, 'Mia Chen', 'Taipei');\nMERGE INTO dim_customer d USING (SELECT s.*, s.customer_id AS match_id FROM stg_customer s UNION ALL SELECT s.*, NULL FROM stg_customer s JOIN dim_customer c ON c.customer_id = s.customer_id AND c.is_current AND c.city IS DISTINCT FROM s.city) src ON d.customer_id = src.match_id AND d.is_current WHEN MATCHED AND d.city IS DISTINCT FROM src.city THEN UPDATE SET valid_to = DATE '2024-07-01', is_current = false WHEN NOT MATCHED THEN INSERT (customer_id, name, city, valid_from, valid_to, is_current) VALUES (src.customer_id, src.name, src.city, DATE '2024-07-01', DATE '9999-12-31', true);\nSELECT customer_sk, customer_id, city, valid_from, valid_to, is_current FROM dim_customer WHERE customer_id IN (1, 2, 6, 13) ORDER BY customer_id, valid_from;`, expected: `customer_sk | customer_id | city | valid_from | valid_to | is_current\n1 | 1 | Lisbon | 2024-01-03 | 2024-07-01 | false\n14 | 1 | Porto | 2024-07-01 | 9999-12-31 | true\n2 | 2 | Lagos | 2024-01-15 | 9999-12-31 | true\n6 | 6 | NULL | 2024-02-28 | 2024-07-01 | false\n15 | 6 | Oslo | 2024-07-01 | 9999-12-31 | true\n13 | 13 | Taipei | 2024-07-01 | 9999-12-31 | true`, hint: 'Same versions and dates as the two-statement load, but the surrogate keys come out in a different order (MERGE inserts in the order it processes the source). That is fine: a surrogate key carries no meaning, only identity.' }],
});

SQ.add({ ...T8,
  id: 't8-scd1-3', group: 't8:scd', title: 'SCD Type 1 (overwrite) and Type 3 (previous-value column)', level: 'easy',
  prompt: `<p>Ana moves to Porto. Record it as <b>Type 3</b>: keep the old city in a <code>prev_city</code> column. Fix Hugo's malformed email as <b>Type 1</b> (overwrite, no history). Show both customers afterwards.</p>`,
  idea: `<p>Not every attribute deserves history. A corrected typo is <b>Type 1</b>: overwrite, because the old value was never true. A move where reports want "current vs previous" is <b>Type 3</b>: one extra column holds the prior value, so you can compare the two but not go further back. Full history needs Type 2.</p>`,
  sql: String.raw`
ALTER TABLE customers ADD COLUMN prev_city text;                        --> Type 3 needs a column for the prior value.
UPDATE customers SET prev_city = city, city = 'Porto' WHERE customer_id = 1;  --> Shift current → previous, then set the new value.
UPDATE customers SET email = 'hugo@mail.com' WHERE customer_id = 8;     --> Type 1: overwrite the wrong value.
SELECT customer_id, name, email, city, prev_city                        --> The result …
FROM customers WHERE customer_id IN (1, 8) ORDER BY customer_id;        --> … for the two customers.
`,
  expected: `customer_id | name | email | city | prev_city
1 | Ana Silva | ana@shop.io | Porto | Lisbon
8 | Hugo Lima | hugo@mail.com | Lisbon | NULL`,
  mistakes: [`In one UPDATE, the SET expressions all see the <b>old</b> row: <code>SET prev_city = city, city = 'Porto'</code> stores the old city, whatever the order of the assignments (in MySQL, assignments are applied left to right, so the order matters there).`],
  tryit: [{ q: 'Type 3 again: Ana moves on to Braga. What is lost?', sql: `ALTER TABLE customers ADD COLUMN prev_city text; UPDATE customers SET prev_city = city, city = 'Porto' WHERE customer_id = 1; UPDATE customers SET prev_city = city, city = 'Braga' WHERE customer_id = 1; SELECT city, prev_city FROM customers WHERE customer_id = 1;`, expected: `city | prev_city\nBraga | Porto`, hint: 'Lisbon is gone: Type 3 keeps only one previous value.' }],
});

// ===================================================================== keys and constraints
SQ.add({ ...T8,
  id: 't8-constraints', group: 't8:keys', title: 'Which constraints would the current data violate?', level: 'medium',
  prompt: `<p>Before adding constraints to the shared dataset, list every row that would violate them: a foreign key from <code>employees.manager_id</code> to <code>employees</code>, unique emails ignoring case, a NOT NULL on <code>products.price</code>, and a simple email-format CHECK. Return <code>constraint_needed, offending</code>.</p>`,
  idea: `<p>Constraints are the database enforcing your model: a primary key (unique + not null), foreign keys (the referenced row exists), UNIQUE, NOT NULL, CHECK. Adding one to a table that already breaks it fails, so audit first. Each audit below is the logical negation of its constraint.</p>
    <p><b>Surrogate vs natural keys</b>: a natural key (email, ISBN) has business meaning but can change or be messy (two Eves); a surrogate key (identity column, UUID) never changes and keeps joins narrow. Common practice: surrogate primary key plus a UNIQUE constraint on the natural key.</p>`,
  sql: String.raw`
SELECT 'FK manager_id → employees' AS constraint_needed, e.emp_id::text AS offending  --> Managers that do not exist …
FROM employees e                                                       --> … among employees …
WHERE e.manager_id IS NOT NULL                                         --> … with a manager set …
  AND NOT EXISTS (SELECT 1 FROM employees m WHERE m.emp_id = e.manager_id)  --> … that is not an employee.
UNION ALL                                                              --> Next audit:
SELECT 'UNIQUE lower(email)', string_agg(customer_id::text, ', ')      --> Duplicate emails, ignoring case …
FROM customers WHERE email IS NOT NULL                                 --> … among customers with an email …
GROUP BY lower(email) HAVING COUNT(*) > 1                              --> … grouped by normalised email.
UNION ALL                                                              --> Next audit:
SELECT 'NOT NULL products.price', product_id::text                     --> Products without a price.
FROM products WHERE price IS NULL                                      --> (Lamp.)
UNION ALL                                                              --> Next audit:
SELECT 'CHECK email format', customer_id::text                         --> Emails that do not look like x@y.z …
FROM customers WHERE email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$';            --> … (NULL emails pass a CHECK: NULL is not FALSE).
`,
  expected: `constraint_needed | offending
FK manager_id → employees | 12
UNIQUE lower(email) | 5, 9
NOT NULL products.price | 8
CHECK email format | 8`,
  wrong: [{ sql: `ALTER TABLE employees ADD CONSTRAINT fk_manager FOREIGN KEY (manager_id) REFERENCES employees (emp_id);`, why: 'Lou\'s manager_id is 99, which is not an employee, so PostgreSQL refuses to add the constraint. (<code>NOT VALID</code> adds it for new rows only, and <code>VALIDATE CONSTRAINT</code> checks the old ones later.)', error: 'violates foreign key constraint' }],
  mistakes: [`A CHECK passes when its expression is NULL: <code>CHECK (email ~ …)</code> allows NULL emails. Add NOT NULL if they must exist.`],
  dialects: [`<b>Warehouses</b> (Snowflake, BigQuery, Redshift, Databricks) accept PRIMARY KEY / FOREIGN KEY / UNIQUE declarations but <b>do not enforce</b> them (only NOT NULL is enforced); the optimizer may still trust them. Duplicates and orphans must be caught by tests (dbt <code>unique</code> / <code>relationships</code>). MySQL enforces CHECK only from 8.0.16.`],
  tryit: [{ q: 'Orders whose customer does not exist (would block a FOREIGN KEY if it were missing)?', sql: `SELECT o.order_id FROM orders o WHERE o.customer_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM customers c WHERE c.customer_id = o.customer_id);`, expected: `order_id`, hint: 'None: orders.customer_id already REFERENCES customers, so the database never let one in.' }],
});

// ===================================================================== semi-structured data
SQ.add({ ...T8, extra: T8X, extraTitle: 'Extra table for this problem <span class="muted small">· event_props (JSONB)</span>',
  id: 't8-json', group: 't8:json', title: 'Querying a JSONB column: fields, containment, arrays', level: 'medium',
  prompt: `<p>Each cart event has a JSONB document in <code>event_props</code>. Return the units added to carts per SKU, counting only carts made on <b>mobile</b>: <code>sku, units</code>, by SKU.</p>`,
  idea: `<ul><li><code>props -&gt; 'items'</code> returns JSON; <code>props -&gt;&gt; 'device'</code> returns text.</li>
    <li><code>props @&gt; '{"device": "mobile"}'</code> tests containment and can use a GIN index.</li>
    <li><code>jsonb_array_elements(props -&gt; 'items')</code> turns the array into rows (a lateral function in FROM), one per item.</li>
    <li>Cast extracted text before arithmetic: <code>(item -&gt;&gt; 'qty')::int</code>.</li></ul>
    <p>JSON columns suit attributes that vary per row or come from outside (event payloads, settings). Fields you filter, join or aggregate on all the time usually deserve real columns.</p>`,
  sql: String.raw`
SELECT item ->> 'sku' AS sku,                                   --> The SKU as text …
       SUM((item ->> 'qty')::int) AS units                      --> … and the quantities, cast to int.
FROM event_props p,                                             --> Each cart's document …
     jsonb_array_elements(p.props -> 'items') AS item           --> … exploded into one row per item.
WHERE p.props @> '{"device": "mobile"}'                         --> Mobile carts only (containment).
GROUP BY item ->> 'sku'                                         --> Per SKU.
ORDER BY sku;                                                   --> Alphabetical.
`,
  expected: `sku | units
P4 | 1
P5 | 10
P6 | 20`,
  mistakes: [`<code>props -&gt; 'device' = 'mobile'</code> compares JSON with text and fails (or compares '"mobile"' in other databases). Use <code>-&gt;&gt;</code> for text.`,
    `Missing keys give NULL, not an error: <code>props -&gt;&gt; 'coupon'</code> is NULL for carts without a coupon.`],
  dialects: [`MySQL: <code>JSON_EXTRACT(props, '$.device')</code> / <code>props-&gt;&gt;'$.device'</code>, <code>JSON_TABLE</code> for arrays. SQL Server: <code>JSON_VALUE</code>, <code>OPENJSON</code>. BigQuery: <code>JSON_VALUE</code>, <code>UNNEST(JSON_QUERY_ARRAY(…))</code>. Snowflake: <code>props:device::string</code>, <code>LATERAL FLATTEN</code>.`],
  tryit: [{ q: 'Which carts used a coupon, and which one? (customer_id from events)', sql: `SELECT e.customer_id, p.props ->> 'coupon' AS coupon FROM event_props p JOIN events e ON e.event_id = p.event_id WHERE p.props ? 'coupon';`, expected: `customer_id | coupon\n4 | SPRING`, hint: 'The <code>?</code> operator tests whether a top-level key exists.' }],
});

// ===================================================================== live design
SQ.add({ ...T8,
  id: 't8-design', group: 't8:design', title: 'Design live: subscriptions with "one active plan per user"', level: 'medium',
  prompt: `<p>Interview task: design tables for a subscription product. Users subscribe to plans; a user may have many past subscriptions but <b>at most one active</b> at a time; prices change over time but past subscriptions keep the price they were sold at. Create the tables, load a few rows, and report monthly recurring revenue (MRR) per plan from active subscriptions.</p>`,
  idea: `<p>Talk through it in this order: <b>entities</b> (user, plan, subscription), <b>grain</b> of each table, <b>keys</b>, <b>constraints</b> that encode the rules, then the <b>queries</b> it must answer.</p>
    <ul><li>The rule "one active subscription per user" is a <b>partial unique index</b>: unique user_id among rows where ended_at IS NULL.</li>
    <li>"Past subscriptions keep their price": copy the price into the subscription row (a deliberate denormalisation of a value that must not change later).</li>
    <li>CHECKs for the obvious invariants: positive prices, end after start.</li></ul>`,
  sql: String.raw`
CREATE TABLE plans (plan_id int PRIMARY KEY, name text NOT NULL UNIQUE,  --> One row per plan …
  monthly_price numeric(8,2) NOT NULL CHECK (monthly_price > 0));     --> … with today's price.
CREATE TABLE subscriptions (                                          --> One row per subscription period:
  sub_id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,                --> surrogate key …
  customer_id int NOT NULL REFERENCES customers,                      --> … who …
  plan_id int NOT NULL REFERENCES plans,                              --> … which plan …
  price numeric(8,2) NOT NULL,                                        --> … price at signup, frozen …
  started_at date NOT NULL, ended_at date,                            --> … NULL end = still active …
  CHECK (ended_at IS NULL OR ended_at > started_at));                 --> … and no negative periods.
CREATE UNIQUE INDEX one_active_sub ON subscriptions (customer_id) WHERE ended_at IS NULL;  --> The rule, enforced.
INSERT INTO plans VALUES (1, 'Basic', 9.00), (2, 'Pro', 29.00);       --> Two plans.
INSERT INTO subscriptions (customer_id, plan_id, price, started_at, ended_at) VALUES  --> Some history:
  (1, 1, 8.00, '2024-01-05', '2024-03-01'), (1, 2, 29.00, '2024-03-01', NULL),  --> Ana upgraded …
  (2, 1, 9.00, '2024-02-01', NULL), (3, 2, 25.00, '2024-01-20', NULL);  --> … Ben and Chen are active.
SELECT p.name, COUNT(*) AS active, SUM(s.price) AS mrr               --> MRR per plan …
FROM subscriptions s JOIN plans p ON p.plan_id = s.plan_id            --> … from subscriptions and plans …
WHERE s.ended_at IS NULL                                              --> … only active ones …
GROUP BY p.name ORDER BY p.name;                                      --> … per plan.
`,
  expected: `name | active | mrr
Basic | 1 | 9.00
Pro | 2 | 54.00`,
  wrong: [{ sql: `CREATE TABLE plans (plan_id int PRIMARY KEY, name text, monthly_price numeric(8,2)); CREATE TABLE subscriptions (sub_id int GENERATED ALWAYS AS IDENTITY, customer_id int, plan_id int, price numeric(8,2), started_at date, ended_at date); CREATE UNIQUE INDEX one_active_sub ON subscriptions (customer_id) WHERE ended_at IS NULL; INSERT INTO subscriptions (customer_id, plan_id, price, started_at) VALUES (2, 1, 9.00, '2024-02-01'), (2, 2, 29.00, '2024-05-01');`, why: 'A second active subscription for Ben breaks the rule, and the partial unique index rejects it.', error: 'duplicate key value violates unique constraint' }],
  mistakes: [`Storing "is_active" as a boolean next to dates: two sources of truth that will disagree. Derive it from ended_at.`,
    `Forgetting the price history: joining subscriptions to plans for revenue silently re-prices old subscriptions at today's price.`],
  tryit: [{ q: 'Ana\'s subscription history with the plan name, oldest first.', sql: `CREATE TABLE plans (plan_id int PRIMARY KEY, name text); CREATE TABLE subscriptions (customer_id int, plan_id int, price numeric(8,2), started_at date, ended_at date); INSERT INTO plans VALUES (1, 'Basic'), (2, 'Pro'); INSERT INTO subscriptions VALUES (1, 1, 8.00, '2024-01-05', '2024-03-01'), (1, 2, 29.00, '2024-03-01', NULL);\nSELECT p.name, s.price, s.started_at, s.ended_at FROM subscriptions s JOIN plans p ON p.plan_id = s.plan_id WHERE s.customer_id = 1 ORDER BY s.started_at;`, expected: `name | price | started_at | ended_at\nBasic | 8.00 | 2024-01-05 | 2024-03-01\nPro | 29.00 | 2024-03-01 | NULL` }],
});
