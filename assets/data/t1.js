// Tier 1 — Core mechanics & execution traps.

// ===================================================================== execution order
SQ.add({
  id: 't1-exec-order', group: 't1:ex', example: true, title: 'Why WHERE cannot see your alias', level: 'easy',
  prompt: `<p><code>employees(id, name, dept, salary, bonus)</code> — <code>bonus</code> may be NULL. Return each employee's <code>name</code> and <code>total_pay</code> (salary + bonus, a missing bonus counts as 0) for employees whose total pay is <b>above 5000</b>, highest first.</p>`,
  idea: `<p>Step through the Pipeline: <b>WHERE runs before SELECT</b>, so when WHERE runs the alias <code>total_pay</code> does not exist yet. Either repeat the expression in WHERE (shown here), or compute it in a subquery/CTE and filter outside. ORDER BY runs <b>after</b> SELECT, so it may use the alias.</p>
    <p>Second trap on the same line: <code>salary + bonus</code> is NULL when bonus is NULL — arithmetic with NULL gives NULL — so wrap it: <code>COALESCE(bonus, 0)</code>.</p>`,
  schema: `CREATE TABLE employees (
  id     int PRIMARY KEY,
  name   text,
  dept   text,
  salary int,
  bonus  int
);`,
  data: `INSERT INTO employees VALUES (1,'Ana','eng',4800,500), (2,'Ben','eng',5200,NULL), (3,'Cai','ops',3000,2500), (4,'Dee','ops',4900,NULL), (5,'Eve','eng',6000,1000);`,
  sql: String.raw`
SELECT name,                                    --> Runs 3rd (SELECT stage).
       salary + COALESCE(bonus, 0) AS total_pay --> The alias total_pay is born here — after WHERE.
FROM employees                                  --> Runs 1st.
WHERE salary + COALESCE(bonus, 0) > 5000        --> Runs 2nd: the alias does not exist yet, so repeat the expression.
ORDER BY total_pay DESC;                        --> Runs 4th, after SELECT: the alias is visible now.
`,
  expected: `name | total_pay
Eve | 7000
Cai | 5500
Ana | 5300
Ben | 5200`,
  wrong: [
    { sql: `SELECT name, salary + COALESCE(bonus, 0) AS total_pay FROM employees WHERE total_pay > 5000 ORDER BY total_pay DESC;`, why: 'WHERE is evaluated before SELECT, so the alias is unknown there.', error: 'column "total_pay" does not exist' },
    { sql: `SELECT name, salary + COALESCE(bonus, 0) AS total_pay FROM employees WHERE salary + bonus > 5000 ORDER BY total_pay DESC;`, why: 'Ben has no bonus: <code>5200 + NULL</code> is NULL, the comparison is NULL, and WHERE drops him.', expected: `name | total_pay\nEve | 7000\nCai | 5500\nAna | 5300` },
  ],
  mistakes: [`Wrapping the expression in a function in WHERE stops an index on <code>salary</code> from being used — computing it once in a CTE does not fix that (it is the same expression); an expression index would (Tier 6).`],
  dialects: [`MySQL lets <b>HAVING</b> use SELECT aliases, and PostgreSQL/MySQL let <b>GROUP BY</b> use them — SQL Server allows neither. No mainstream database allows an alias in WHERE (except DuckDB, Snowflake and BigQuery, which do resolve some SELECT aliases in WHERE/GROUP BY — don't rely on it in interviews).`],
  tryit: [{ q: 'Write it with a CTE so the expression appears only once.', sql: `WITH pay AS (SELECT name, salary + COALESCE(bonus, 0) AS total_pay FROM employees)\nSELECT name, total_pay FROM pay WHERE total_pay > 5000 ORDER BY total_pay DESC;`, expected: `name | total_pay\nEve | 7000\nCai | 5500\nAna | 5300\nBen | 5200` }],
});

SQ.add({
  id: 't1-latest-login', group: 't1:order', title: 'Latest login per user — why the window function cannot go in WHERE', level: 'medium',
  prompt: `<p><code>logins(user_id, login_at)</code>. Return each user's most recent login, ordered by user_id. Solve it with <code>ROW_NUMBER()</code>.</p>`,
  idea: `<p>Window functions are computed in the <b>SELECT stage</b>, after WHERE has finished. So <code>WHERE ROW_NUMBER() OVER (…) = 1</code> is impossible: the number does not exist yet. Compute it in a subquery, then filter in the outer query — the subquery's SELECT stage happens before the outer WHERE.</p>
    <p>For this exact question <code>MAX(login_at) … GROUP BY user_id</code> is simpler (try it below). ROW_NUMBER wins when you need <b>other columns</b> of the latest row (Tier 5, top-N per group).</p>`,
  schema: `CREATE TABLE logins (user_id int, login_at timestamp);`,
  data: `INSERT INTO logins VALUES (1,'2024-03-01 09:00'), (1,'2024-03-04 18:30'), (2,'2024-03-02 07:15'), (3,'2024-03-01 12:00'), (3,'2024-03-03 08:00'), (3,'2024-03-02 23:59');`,
  sql: String.raw`
SELECT user_id, login_at                         --> Outer query: return the two original columns.
FROM (                                           --> The FROM is a subquery; it runs completely first.
  SELECT user_id, login_at,                      --> Inside: keep the columns …
         ROW_NUMBER() OVER (PARTITION BY user_id --> … and number each user's logins (restart per user) …
                            ORDER BY login_at DESC) AS rn  --> … newest = 1.
  FROM logins                                    --> All logins.
) AS ranked                                      --> A subquery in FROM needs an alias.
WHERE rn = 1                                     --> Now rn is an ordinary column, so WHERE can use it.
ORDER BY user_id;                                --> Final order.
`,
  expected: `user_id | login_at
1 | 2024-03-04 18:30:00
2 | 2024-03-02 07:15:00
3 | 2024-03-03 08:00:00`,
  wrong: [{ sql: `SELECT user_id, login_at FROM logins WHERE ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY login_at DESC) = 1;`, why: 'Window functions only exist from the SELECT stage on.', error: 'window functions are not allowed in WHERE' }],
  dialects: [`Snowflake, BigQuery, DuckDB, Databricks and Teradata have <code>QUALIFY</code>, a filter that runs <b>after</b> window functions: <code>SELECT … FROM logins QUALIFY ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY login_at DESC) = 1</code>. PostgreSQL, MySQL and SQL Server need the subquery. PostgreSQL also has <code>DISTINCT ON (user_id) … ORDER BY user_id, login_at DESC</code>.`],
  tryit: [
    { q: 'Solve it with <code>GROUP BY</code> and <code>MAX</code>.', sql: `SELECT user_id, MAX(login_at) AS login_at FROM logins GROUP BY user_id ORDER BY user_id;`, expected: `user_id | login_at\n1 | 2024-03-04 18:30:00\n2 | 2024-03-02 07:15:00\n3 | 2024-03-03 08:00:00` },
    { q: 'Solve it with PostgreSQL\'s <code>DISTINCT ON</code>.', sql: `SELECT DISTINCT ON (user_id) user_id, login_at FROM logins ORDER BY user_id, login_at DESC;`, expected: `user_id | login_at\n1 | 2024-03-04 18:30:00\n2 | 2024-03-02 07:15:00\n3 | 2024-03-03 08:00:00` },
  ],
});

// ===================================================================== NULLs
SQ.add({
  id: 't1-never-ordered', group: 't1:ex', example: true, title: 'Customers who never ordered — NOT IN vs NOT EXISTS', level: 'easy',
  links: { lc: { n: 183, slug: 'customers-who-never-order' } },
  prompt: `<p><code>customers(id, name)</code> and <code>orders(id, customer_id)</code>. Guest checkouts store <code>customer_id</code> as NULL. Return the names of customers who never placed an order, as a column <code>customers</code>.</p>`,
  idea: `<p><code>x NOT IN (list)</code> means <code>x &lt;&gt; a AND x &lt;&gt; b AND …</code>. If the list contains a NULL, one of those comparisons is <code>x &lt;&gt; NULL</code> = NULL, and <code>… AND NULL</code> can never be TRUE. So <b>one NULL in the subquery makes NOT IN return nothing</b>. Open the <b>NULLs</b> tab: every customer gets NULL, never TRUE.</p>
    <p><code>NOT EXISTS</code> asks a different question — "is there a matching row?" — which is always TRUE or FALSE. Make it your default for anti-joins.</p>`,
  schema: `CREATE TABLE customers (id int PRIMARY KEY, name text);
CREATE TABLE orders (id int PRIMARY KEY, customer_id int);`,
  data: `INSERT INTO customers VALUES (1,'Joe'), (2,'Henry'), (3,'Sam'), (4,'Max');
INSERT INTO orders VALUES (1,3), (2,1), (3,NULL);`,
  sql: String.raw`
SELECT c.name AS customers           --> Output column named as asked.
FROM customers c                     --> Every customer.
WHERE NOT EXISTS (                   --> Keep the customer if the subquery finds NO row …
  SELECT 1                           --> (what it selects does not matter, only whether a row exists)
  FROM orders o                      --> … among the orders …
  WHERE o.customer_id = c.id         --> … belonging to this customer. NULL customer_ids simply never match.
);                                   --> Correlated: re-evaluated for every customer.
`,
  expected: `customers
Henry
Max`,
  nulls: { from: 'customers', show: 'id, name', exprs: ['id NOT IN (SELECT customer_id FROM orders)', 'NOT EXISTS (SELECT 1 FROM orders o WHERE o.customer_id = customers.id)', 'id NOT IN (SELECT customer_id FROM orders WHERE customer_id IS NOT NULL)'],
    note: 'Henry (id 2): <code>2 NOT IN (3, 1, NULL)</code> = <code>2&lt;&gt;3 AND 2&lt;&gt;1 AND 2&lt;&gt;NULL</code> = TRUE AND TRUE AND NULL = <b>NULL</b>.' },
  wrong: [{ sql: `SELECT name AS customers FROM customers WHERE id NOT IN (SELECT customer_id FROM orders);`, why: 'The NULL customer_id from the guest order makes every NOT IN test NULL — the query returns <b>zero rows</b>, silently.', expected: `customers` }],
  mistakes: [`"Fixing" it by adding <code>WHERE customer_id IS NOT NULL</code> inside the subquery works, but you have to remember it every time. NOT EXISTS cannot fall into this trap.`,
    `<code>IN</code> (without NOT) is safe: <code>3 IN (3, NULL)</code> is TRUE. Only the negated form breaks.`],
  dialects: [`Same behaviour in every database — it is the SQL standard's three-valued logic. Oracle and Snowflake also accept <code>MINUS</code> for the set-based version.`],
  tryit: [{ q: 'Write the anti-join as <code>LEFT JOIN … WHERE o.id IS NULL</code>.', sql: `SELECT c.name AS customers FROM customers c LEFT JOIN orders o ON o.customer_id = c.id WHERE o.id IS NULL;`, expected: `customers\nHenry\nMax`, hint: 'Test a column of orders that is never NULL in a real match — its primary key.' }],
  perf: `PostgreSQL plans NOT EXISTS (and LEFT JOIN … IS NULL) as a <b>hash anti-join</b>. A <code>NOT IN (subquery)</code> cannot be turned into an anti-join because of the NULL rule, so on large tables it can be dramatically slower as well as wrong.`,
});

SQ.add({
  id: 't1-count-variants', group: 't1:nulls', title: 'COUNT(*) vs COUNT(col) vs COUNT(DISTINCT) — and AVG with NULLs', level: 'easy',
  prompt: `<p>A <code>survey(id, respondent, rating)</code> table has skipped answers (NULL ratings) and people who answered more than once. In one row, return: all rows, rows with a rating, distinct respondents, the average rating ignoring skips, the average if a skip counts as 0 (both rounded to 2), and the sum of ratings above 5.</p>`,
  idea: `<ul><li><code>COUNT(*)</code> counts rows. <code>COUNT(col)</code> counts rows where col is <b>not NULL</b>. <code>COUNT(DISTINCT col)</code> counts different non-NULL values.</li>
    <li>Every aggregate except COUNT(*) <b>ignores NULLs</b>. So <code>AVG(rating)</code> divides by 3 (the answered rows), not 5. If a skip should count as 0, say so with <code>COALESCE</code>.</li>
    <li>An aggregate over <b>no</b> rows gives NULL (SUM, AVG, MAX…) — but COUNT gives 0.</li></ul>`,
  schema: `CREATE TABLE survey (id int PRIMARY KEY, respondent text, rating int);`,
  data: `INSERT INTO survey VALUES (1,'ann',4), (2,'ann',NULL), (3,'bob',2), (4,'cy',NULL), (5,'cy',3);`,
  sql: String.raw`
SELECT COUNT(*)                           AS all_rows,          --> 5: every row, NULLs or not.
       COUNT(rating)                      AS rated,             --> 3: rows where rating is not NULL.
       COUNT(DISTINCT respondent)         AS people,            --> 3: ann, bob, cy.
       ROUND(AVG(rating), 2)              AS avg_skip_nulls,    --> (4+2+3)/3 — NULL rows are left out.
       ROUND(AVG(COALESCE(rating, 0)), 2) AS avg_null_as_zero,  --> (4+0+2+0+3)/5 — NULL turned into 0 first.
       SUM(rating) FILTER (WHERE rating > 5) AS sum_over_5      --> No row qualifies → SUM of nothing is NULL, not 0.
FROM survey;                                                    --> No GROUP BY: the whole table is one group.
`,
  expected: `all_rows | rated | people | avg_skip_nulls | avg_null_as_zero | sum_over_5
5 | 3 | 3 | 3.00 | 1.80 | NULL`,
  mistakes: [`<code>COUNT(DISTINCT a, b)</code> works only in MySQL. PostgreSQL: <code>COUNT(DISTINCT (a, b))</code>; portable: count from a <code>SELECT DISTINCT a, b</code> subquery.`,
    `<code>COUNT(col)</code> in a LEFT JOIN is the standard way to get 0 for parents with no children — <code>COUNT(*)</code> would count the NULL-filled row as 1 (Tier 2).`],
  tryit: [
    { q: 'How many <b>distinct ratings</b> are there? (Does NULL count?)', sql: `SELECT COUNT(DISTINCT rating) AS distinct_ratings FROM survey;`, expected: `distinct_ratings\n3` },
    { q: 'Per respondent: number of answers and number of skipped answers.', sql: `SELECT respondent, COUNT(*) AS answers, COUNT(*) - COUNT(rating) AS skipped FROM survey GROUP BY respondent ORDER BY respondent;`, expected: `respondent | answers | skipped\nann | 2 | 1\nbob | 1 | 0\ncy | 2 | 1` },
  ],
});

SQ.add({
  id: 't1-ads-ctr', group: 't1:nulls', title: 'Click-through rate with NULLIF (divide-by-zero safe)', level: 'medium',
  links: { lc: { n: 1322, slug: 'ads-performance' } },
  prompt: `<p><code>ads(ad_id, user_id, action)</code> with action <code>'Clicked'</code>, <code>'Viewed'</code> or <code>'Ignored'</code>. CTR = clicks ÷ (clicks + views) × 100, rounded to 2 decimals, and <b>0.00</b> when an ad has no clicks and no views. Return <code>ad_id, ctr</code> ordered by ctr descending, then ad_id.</p>`,
  idea: `<p>Count the two kinds of rows with conditional aggregates (<code>COUNT(*) FILTER (WHERE …)</code>). The denominator can be 0 (ad 3 was only ignored), and dividing by 0 is an <b>error</b> in PostgreSQL. <code>NULLIF(denominator, 0)</code> turns 0 into NULL, the division then gives NULL, and <code>COALESCE(…, 0.00)</code> turns that into the 0 the question wants.</p>`,
  schema: `CREATE TABLE ads (ad_id int, user_id int, action text);`,
  data: `INSERT INTO ads VALUES (1,1,'Clicked'), (1,2,'Viewed'), (1,3,'Clicked'), (2,1,'Viewed'), (2,4,'Viewed'), (2,5,'Clicked'), (2,6,'Ignored'), (3,2,'Ignored'), (4,7,'Viewed'), (4,8,'Viewed');`,
  sql: String.raw`
SELECT ad_id,                                                          --> One row per ad.
       COALESCE(                                                       --> 3. NULL (no clicks or views) → 0.00
         ROUND(100.0 * COUNT(*) FILTER (WHERE action = 'Clicked')     --> 1. clicks × 100.0 (decimal from the start) …
               / NULLIF(COUNT(*) FILTER (WHERE action IN ('Clicked', 'Viewed')), 0), 2),  --> 2. … ÷ (clicks + views), 0 → NULL
         0.00) AS ctr                                                  --> 0.00 (not 0) so every value shows 2 decimals.
FROM ads                                                               --> All events.
GROUP BY ad_id                                                         --> Aggregate per ad.
ORDER BY ctr DESC, ad_id;                                              --> Best CTR first; ties by id.
`,
  expected: `ad_id | ctr
1 | 66.67
2 | 33.33
3 | 0.00
4 | 0.00`,
  wrong: [{ sql: `SELECT ad_id, ROUND(100.0 * COUNT(*) FILTER (WHERE action = 'Clicked') / COUNT(*) FILTER (WHERE action IN ('Clicked','Viewed')), 2) AS ctr FROM ads GROUP BY ad_id;`, why: 'Ad 3 has no clicks and no views, so the denominator is 0.', error: 'division by zero' }],
  mistakes: [`Writing <code>COALESCE(…, 0)</code> gives <code>0</code> instead of <code>0.00</code>: harmless numerically, but output checkers comparing text may reject it.`],
  dialects: [`<code>FILTER (WHERE …)</code> is standard SQL, supported by PostgreSQL and SQLite. MySQL, SQL Server, Snowflake, BigQuery: use <code>SUM(CASE WHEN action = 'Clicked' THEN 1 ELSE 0 END)</code> (or <code>COUNTIF</code> in BigQuery, <code>COUNT_IF</code> in Snowflake). BigQuery <code>SAFE_DIVIDE(a, b)</code> and Snowflake <code>DIV0(a, b)</code> / <code>DIV0NULL</code> replace the NULLIF trick.`],
  tryit: [{ q: 'Rewrite it with <code>SUM(CASE …)</code> instead of FILTER.', sql: `SELECT ad_id, COALESCE(ROUND(100.0 * SUM(CASE WHEN action = 'Clicked' THEN 1 ELSE 0 END) / NULLIF(SUM(CASE WHEN action IN ('Clicked','Viewed') THEN 1 ELSE 0 END), 0), 2), 0.00) AS ctr FROM ads GROUP BY ad_id ORDER BY ctr DESC, ad_id;`, expected: `ad_id | ctr\n1 | 66.67\n2 | 33.33\n3 | 0.00\n4 | 0.00` }],
});

SQ.add({
  id: 't1-biggest-single', group: 't1:nulls', title: 'Biggest number that appears once (aggregate over an empty set)', level: 'easy',
  links: { lc: { n: 619, slug: 'biggest-single-number' } },
  prompt: `<p>Return the largest number in <code>my_numbers(num)</code> that appears <b>exactly once</b>. If there is none, return a single row containing NULL.</p>`,
  idea: `<p>First find the singles (<code>GROUP BY num HAVING COUNT(*) = 1</code>), then take <code>MAX</code> over them. The outer MAX has no GROUP BY, so it always returns <b>exactly one row</b> — NULL when the inner query is empty. That is precisely the "return NULL" requirement.</p>
    <p>The tempting <code>… ORDER BY num DESC LIMIT 1</code> returns <b>zero rows</b> when there is no single number, not a NULL row (verified below on data with no singles).</p>`,
  schema: `CREATE TABLE my_numbers (num int);`,
  data: `INSERT INTO my_numbers VALUES (8), (8), (3), (3), (1), (4), (5), (6);`,
  sql: String.raw`
SELECT MAX(num) AS num             --> One row always: the largest single, or NULL if there is none.
FROM (                             --> Inner query first:
  SELECT num                       --> each distinct number …
  FROM my_numbers                  --> … from the table …
  GROUP BY num                     --> … grouped by value …
  HAVING COUNT(*) = 1              --> … keeping only values that occur once.
) AS singles;                      --> Derived table alias.
`,
  expected: `num
6`,
  checks: [
    { label: 'no singles → one NULL row', before: `DELETE FROM my_numbers WHERE num IN (1, 4, 5, 6);`, sql: `SELECT MAX(num) AS num FROM (SELECT num FROM my_numbers GROUP BY num HAVING COUNT(*) = 1) AS singles;`, expected: `num\nNULL` },
    { label: 'no singles → LIMIT version returns no row', before: `DELETE FROM my_numbers WHERE num IN (1, 4, 5, 6);`, sql: `SELECT num FROM my_numbers GROUP BY num HAVING COUNT(*) = 1 ORDER BY num DESC LIMIT 1;`, expected: `num` },
  ],
  mistakes: [`<code>SELECT num … ORDER BY num DESC LIMIT 1</code>: correct when a single exists, but returns an <b>empty result</b> (not NULL) otherwise. Try it in Edit &amp; run after deleting 1, 4, 5, 6 from the data.`],
  tryit: [{ q: 'Return <b>all</b> numbers that appear exactly once, largest first.', sql: `SELECT num FROM my_numbers GROUP BY num HAVING COUNT(*) = 1 ORDER BY num DESC;`, expected: `num\n6\n5\n4\n1` }],
});

// ===================================================================== WHERE vs HAVING
SQ.add({
  id: 't1-duplicate-emails', group: 't1:having', title: 'Duplicate e-mails (GROUP BY … HAVING)', level: 'easy',
  links: { lc: { n: 182, slug: 'duplicate-emails' } },
  prompt: `<p>Return every e-mail that appears in <code>person</code> more than once.</p>`,
  idea: `<p>"More than once" is a property of a <b>group</b>, not of a row, so it belongs in HAVING. WHERE runs before grouping and cannot use <code>COUNT(*)</code>. Watch the bands in the GROUP BY stage: each band becomes one row in HAVING.</p>`,
  schema: `CREATE TABLE person (id int PRIMARY KEY, email text);`,
  data: `INSERT INTO person VALUES (1,'a@b.com'), (2,'c@d.com'), (3,'a@b.com'), (4,'e@f.com'), (5,'c@d.com'), (6,'A@b.com');`,
  sql: String.raw`
SELECT email                 --> One row per duplicated e-mail.
FROM person                  --> Every row.
GROUP BY email               --> One group per exact e-mail value.
HAVING COUNT(*) > 1;         --> Keep groups with 2+ rows. (Case matters: A@b.com is its own group.)
`,
  expected: `email
a@b.com
c@d.com`,
  wrong: [{ sql: `SELECT email FROM person WHERE COUNT(*) > 1 GROUP BY email;`, why: 'WHERE filters single rows before groups exist; aggregates are not allowed there.', error: 'aggregate functions are not allowed in WHERE' }],
  mistakes: [`E-mails are usually case-insensitive: <code>GROUP BY LOWER(email)</code> catches <code>A@b.com</code> too (try it). In PostgreSQL the <code>citext</code> type does this automatically.`],
  tryit: [{ q: 'Treat e-mails case-insensitively.', sql: `SELECT LOWER(email) AS email FROM person GROUP BY LOWER(email) HAVING COUNT(*) > 1;`, expected: `email\na@b.com\nc@d.com` },
    { q: 'Return the duplicate e-mails with how many times each appears and the list of ids.', sql: `SELECT email, COUNT(*) AS n, STRING_AGG(id::text, ',' ORDER BY id) AS ids FROM person GROUP BY email HAVING COUNT(*) > 1 ORDER BY email;`, expected: `email | n | ids\na@b.com | 2 | 1,3\nc@d.com | 2 | 2,5` }],
});

SQ.add({
  id: 't1-big-classes', group: 't1:having', title: 'Classes with at least 5 students (COUNT DISTINCT in HAVING)', level: 'easy',
  links: { lc: { n: 596, slug: 'classes-with-at-least-5-students' } },
  prompt: `<p><code>courses(student, class)</code> — in this version the table <b>may contain duplicate enrolments</b>. Return the classes with at least five different students.</p>`,
  idea: `<p>Group by class and count <b>distinct</b> students. With duplicates, <code>COUNT(*)</code> counts rows, so a student enrolled twice counts twice (English has 5 rows but 4 students).</p>`,
  schema: `CREATE TABLE courses (student text, class text);`,
  data: `INSERT INTO courses VALUES ('A','Math'), ('B','Math'), ('C','Math'), ('D','Math'), ('E','Math'),
 ('A','English'), ('B','English'), ('C','English'), ('D','English'), ('D','English'), ('A','Biology');`,
  sql: String.raw`
SELECT class                          --> One row per qualifying class.
FROM courses                          --> All enrolment rows.
GROUP BY class                        --> One group per class.
HAVING COUNT(DISTINCT student) >= 5;  --> Different students, so the duplicate D in English counts once.
`,
  expected: `class
Math`,
  wrong: [{ sql: `SELECT class FROM courses GROUP BY class HAVING COUNT(*) >= 5;`, why: 'Counts rows, so English (4 students, 5 rows because D appears twice) sneaks in.', expected: `class\nMath\nEnglish` }],
});

SQ.add({
  id: 't1-sales-q1', group: 't1:having', title: 'Products sold only in Q1 (HAVING MIN/MAX)', level: 'medium',
  links: { lc: { n: 1084, slug: 'sales-analysis-iii' } },
  prompt: `<p>Return the products that were sold <b>only</b> between 2024-01-01 and 2024-03-31 inclusive — at least one sale in that range and none outside it. Output <code>product_id, product_name</code>.</p>`,
  idea: `<p>"Only in the range" is about <b>all</b> of a product's sales, so it is a group condition. The trick: all dates are inside the range exactly when the <b>earliest</b> is ≥ the start and the <b>latest</b> is ≤ the end — <code>HAVING MIN(d) &gt;= start AND MAX(d) &lt;= end</code>.</p>
    <p>Filtering with WHERE instead removes the out-of-range sales <b>before</b> grouping, so a product sold in February and June still looks like a Q1-only product.</p>`,
  schema: `CREATE TABLE product (product_id int PRIMARY KEY, product_name text, unit_price int);
CREATE TABLE sales (seller_id int, product_id int, buyer_id int, sale_date date, quantity int, price int);`,
  data: `INSERT INTO product VALUES (1,'S8',1000), (2,'G4',800), (3,'iPhone',1400), (4,'Pixel',900), (5,'Nokia',100);
INSERT INTO sales VALUES (1,1,1,'2024-01-21',2,2000), (1,2,2,'2024-02-17',1,800), (2,2,3,'2024-06-02',1,800), (3,3,4,'2024-05-13',2,2800), (3,4,1,'2024-03-31',1,900);`,
  sql: String.raw`
SELECT p.product_id, p.product_name               --> Output columns.
FROM product p                                    --> Start from products …
JOIN sales s ON s.product_id = p.product_id       --> … joined to every sale (never-sold Nokia drops out).
GROUP BY p.product_id, p.product_name             --> One group per product, holding all its sales.
HAVING MIN(s.sale_date) >= DATE '2024-01-01'      --> Earliest sale is not before Q1 …
   AND MAX(s.sale_date) <= DATE '2024-03-31';     --> … and latest sale is not after Q1.
`,
  expected: `product_id | product_name
1 | S8
4 | Pixel`,
  wrong: [{ sql: `SELECT DISTINCT p.product_id, p.product_name FROM product p JOIN sales s ON s.product_id = p.product_id WHERE s.sale_date BETWEEN '2024-01-01' AND '2024-03-31';`, why: 'Answers "sold at least once in Q1". G4 was also sold in June, but WHERE threw that sale away before anyone looked.', expected: `product_id | product_name\n1 | S8\n2 | G4\n4 | Pixel` }],
  mistakes: [`In PostgreSQL you could write <code>GROUP BY p.product_id</code> alone: product_name depends on the primary key, so it is allowed (functional dependency). MySQL with ONLY_FULL_GROUP_BY also accepts it; SQL Server does not.`],
  tryit: [{ q: 'Same idea with a boolean aggregate: <code>BOOL_AND</code> is TRUE when the condition holds for every row of the group.', sql: `SELECT p.product_id, p.product_name FROM product p JOIN sales s ON s.product_id = p.product_id GROUP BY p.product_id, p.product_name HAVING BOOL_AND(s.sale_date BETWEEN '2024-01-01' AND '2024-03-31');`, expected: `product_id | product_name\n1 | S8\n4 | Pixel` }],
});

SQ.add({
  id: 't1-having-no-group', group: 't1:having', title: 'HAVING without GROUP BY: one row or none', level: 'medium',
  prompt: `<p>Return the total revenue of <code>orders</code> as one row named <code>revenue</code> — but only if there are <b>at least 3 orders over 100</b>. Otherwise return <b>no rows at all</b>.</p>`,
  idea: `<p>With aggregates and no GROUP BY, the whole table is one group, so the query returns exactly one row. HAVING then decides whether that single group survives: the result is <b>one row or zero rows</b>. It is the only way to make a pure-aggregate query return nothing.</p>
    <p>The condition counts a subset of rows with <code>COUNT(*) FILTER (WHERE amount &gt; 100)</code>, while SUM still adds up every order.</p>`,
  schema: `CREATE TABLE orders (id int PRIMARY KEY, amount int);`,
  data: `INSERT INTO orders VALUES (1,50), (2,120), (3,300), (4,99), (5,101);`,
  sql: String.raw`
SELECT SUM(amount) AS revenue                      --> Total of ALL orders (the single group).
FROM orders                                        --> Every order.
HAVING COUNT(*) FILTER (WHERE amount > 100) >= 3;  --> Keep the one group only if 3+ orders exceed 100.
`,
  expected: `revenue
670`,
  checks: [{ label: 'only 2 big orders → zero rows', before: `DELETE FROM orders WHERE id = 5;`, sql: `SELECT SUM(amount) AS revenue FROM orders HAVING COUNT(*) FILTER (WHERE amount > 100) >= 3;`, expected: `revenue` }],
  mistakes: [`Moving the condition to WHERE (<code>WHERE amount &gt; 100</code>) changes the meaning: SUM would add only the big orders.`],
  tryit: [{ q: 'Compare: what does <code>SELECT SUM(amount) FROM orders WHERE amount &gt; 1000</code> return — zero rows or one row?', sql: `SELECT SUM(amount) AS revenue FROM orders WHERE amount > 1000;`, expected: `revenue\nNULL`, hint: 'No GROUP BY + an aggregate = always exactly one row, even when WHERE removed everything.' }],
});

// ===================================================================== conditional aggregation / pivot
SQ.add({
  id: 't1-monthly-transactions', group: 't1:pivot', title: 'Monthly transactions (conditional aggregation, NULL group)', level: 'medium',
  links: { lc: { n: 1193, slug: 'monthly-transactions-i' } },
  prompt: `<p>For each month (<code>YYYY-MM</code>) and country, return the number of transactions and their total amount, and the number and total amount of <b>approved</b> transactions: <code>month, country, trans_count, approved_count, trans_total_amount, approved_total_amount</code>.</p>`,
  idea: `<p>Conditional aggregation: one pass over the rows, several aggregates, each looking only at the rows it cares about — <code>COUNT(*) FILTER (WHERE state = 'approved')</code> or <code>SUM(CASE WHEN … THEN amount ELSE 0 END)</code>.</p>
    <p>Two traps: a country with no approved transactions gives <code>SUM(…) FILTER</code> = <b>NULL</b>, so wrap it in COALESCE; and a NULL country is a <b>group of its own</b> (GROUP BY treats NULLs as equal) — watch the GROUP BY bands.</p>`,
  schema: `CREATE TABLE transactions (id int PRIMARY KEY, country text, state text, amount int, trans_date date);`,
  data: `INSERT INTO transactions VALUES (121,'US','approved',1000,'2024-12-18'), (122,'US','declined',2000,'2024-12-19'), (123,'US','approved',2000,'2025-01-01'),
 (124,'DE','approved',2000,'2025-01-07'), (125,NULL,'declined',500,'2025-01-09'), (126,'DE','declined',300,'2025-01-20');`,
  sql: String.raw`
SELECT TO_CHAR(trans_date, 'YYYY-MM') AS month,                    --> Format the date as year-month.
       country,                                                    --> Second group key (may be NULL).
       COUNT(*)                                      AS trans_count,          --> All rows in the group.
       COUNT(*) FILTER (WHERE state = 'approved')    AS approved_count,       --> Only approved rows.
       SUM(amount)                                   AS trans_total_amount,   --> Sum of all amounts.
       COALESCE(SUM(amount) FILTER (WHERE state = 'approved'), 0)            --> Approved amounts; NULL if none …
         AS approved_total_amount                                            --> … turned into 0.
FROM transactions                                                  --> Every transaction.
GROUP BY month, country;                                           --> PostgreSQL lets GROUP BY use the SELECT alias month.
`,
  expected: `month | country | trans_count | approved_count | trans_total_amount | approved_total_amount
2024-12 | US | 2 | 1 | 3000 | 1000
2025-01 | US | 1 | 1 | 2000 | 2000
2025-01 | DE | 2 | 1 | 2300 | 2000
2025-01 | NULL | 1 | 0 | 500 | 0`,
  mistakes: [`<code>GROUP BY month</code> (an alias) works in PostgreSQL and MySQL but not SQL Server — there, repeat <code>FORMAT(trans_date, 'yyyy-MM')</code> or group by <code>YEAR(), MONTH()</code>.`,
    `Filtering <code>WHERE state = 'approved'</code> would make trans_count wrong: conditional aggregation exists precisely so you do not need WHERE for one column.`],
  dialects: [`Month bucketing: PostgreSQL <code>TO_CHAR(d, 'YYYY-MM')</code> or <code>DATE_TRUNC('month', d)</code>; MySQL <code>DATE_FORMAT(d, '%Y-%m')</code>; SQL Server <code>FORMAT(d, 'yyyy-MM')</code> (slow) or <code>DATEFROMPARTS(YEAR(d), MONTH(d), 1)</code>; BigQuery <code>FORMAT_DATE('%Y-%m', d)</code>; Snowflake <code>TO_CHAR(d, 'YYYY-MM')</code>.`],
  tryit: [{ q: 'Rewrite the two approved columns with <code>SUM(CASE …)</code>, so no COALESCE is needed.', sql: `SELECT TO_CHAR(trans_date, 'YYYY-MM') AS month, country, COUNT(*) AS trans_count, SUM(CASE WHEN state = 'approved' THEN 1 ELSE 0 END) AS approved_count, SUM(amount) AS trans_total_amount, SUM(CASE WHEN state = 'approved' THEN amount ELSE 0 END) AS approved_total_amount FROM transactions GROUP BY month, country;`, expected: `month | country | trans_count | approved_count | trans_total_amount | approved_total_amount\n2024-12 | US | 2 | 1 | 3000 | 1000\n2025-01 | US | 1 | 1 | 2000 | 2000\n2025-01 | DE | 2 | 1 | 2300 | 2000\n2025-01 | NULL | 1 | 0 | 500 | 0` }],
});

SQ.add({
  id: 't1-reformat-dept', group: 't1:pivot', title: 'Pivot rows into month columns', level: 'easy',
  links: { lc: { n: 1179, slug: 'reformat-department-table' } },
  prompt: `<p><code>department(id, revenue, month)</code> has one row per department and month (<code>'Jan'</code>, <code>'Feb'</code>, …). Turn it into one row per department with a revenue column per month — NULL when there is no row for that month. (The original problem asks for all twelve months; the data here only has Jan–Mar, so we build those three.)</p>`,
  idea: `<p>A <b>pivot</b> is GROUP BY the row key plus one conditional aggregate per output column: <code>SUM(revenue) FILTER (WHERE month = 'Jan') AS jan_revenue</code>. Without a matching row the aggregate gets no input and returns NULL — exactly what is asked. (Use <code>MAX</code> instead of SUM if you want to stress there is at most one row per cell.)</p>`,
  schema: `CREATE TABLE department (id int, revenue int, month text, PRIMARY KEY (id, month));`,
  data: `INSERT INTO department VALUES (1,8000,'Jan'), (2,9000,'Jan'), (3,10000,'Feb'), (1,7000,'Feb'), (1,6000,'Mar');`,
  sql: String.raw`
SELECT id,                                                  --> Row key: one output row per department.
       SUM(revenue) FILTER (WHERE month = 'Jan') AS jan_revenue,   --> Only Jan rows feed this column.
       SUM(revenue) FILTER (WHERE month = 'Feb') AS feb_revenue,   --> Only Feb rows.
       SUM(revenue) FILTER (WHERE month = 'Mar') AS mar_revenue    --> Only Mar rows; no row → NULL.
FROM department                                             --> All rows.
GROUP BY id                                                 --> Collapse each department to one row.
ORDER BY id;                                                --> Tidy output.
`,
  expected: `id | jan_revenue | feb_revenue | mar_revenue
1 | 8000 | 7000 | 6000
2 | 9000 | NULL | NULL
3 | NULL | 10000 | NULL`,
  mistakes: [`<code>SUM(CASE WHEN month='Jan' THEN revenue ELSE 0 END)</code> gives 0 instead of NULL — fine if the question wants 0, wrong here.`],
  dialects: [`SQL Server, Oracle, Snowflake and BigQuery have a <code>PIVOT</code> operator: <code>SELECT * FROM department PIVOT (SUM(revenue) FOR month IN ('Jan','Feb','Mar'))</code> (syntax varies). PostgreSQL has <code>crosstab()</code> in the tablefunc extension. Conditional aggregation works everywhere and is what interviewers expect.`],
  tryit: [{ q: 'Add a <code>total</code> column (all months) and a <code>months_reported</code> column.', sql: `SELECT id, SUM(revenue) FILTER (WHERE month = 'Jan') AS jan_revenue, SUM(revenue) FILTER (WHERE month = 'Feb') AS feb_revenue, SUM(revenue) FILTER (WHERE month = 'Mar') AS mar_revenue, SUM(revenue) AS total, COUNT(*) AS months_reported FROM department GROUP BY id ORDER BY id;`, expected: `id | jan_revenue | feb_revenue | mar_revenue | total | months_reported\n1 | 8000 | 7000 | 6000 | 21000 | 3\n2 | 9000 | NULL | NULL | 9000 | 1\n3 | NULL | 10000 | NULL | 10000 | 1` }],
});

SQ.add({
  id: 't1-processing-time', group: 't1:pivot', title: 'Average processing time (pivot start/end, then average)', level: 'medium',
  links: { lc: { n: 1661, slug: 'average-time-of-process-per-machine' } },
  prompt: `<p><code>activity(machine_id, process_id, activity_type, ts)</code> has a <code>'start'</code> and an <code>'end'</code> row for every process. Return each machine's average processing time (end − start), rounded to 3 decimals, as <code>processing_time</code>. (The original names the column <code>timestamp</code>; we call it <code>ts</code>.)</p>`,
  idea: `<p>Two levels of grouping. First <b>pivot</b> each (machine, process) pair into one row with <code>start_ts</code> and <code>end_ts</code> columns; then average the differences per machine. The Pipeline's FROM stage shows the pivoted subquery.</p>
    <p><code>ts</code> is <code>double precision</code>, and PostgreSQL's two-argument ROUND needs numeric — so cast before rounding.</p>`,
  schema: `CREATE TABLE activity (machine_id int, process_id int, activity_type text, ts double precision);`,
  data: `INSERT INTO activity VALUES (0,0,'start',0.5), (0,0,'end',1.7), (0,1,'start',2.0), (0,1,'end',2.9),
 (1,0,'start',1.0), (1,0,'end',1.25), (1,1,'start',3.1), (1,1,'end',4.0);`,
  sql: String.raw`
SELECT machine_id,                                               --> One row per machine.
       ROUND(AVG(end_ts - start_ts)::numeric, 3) AS processing_time  --> Average duration; cast so ROUND(…, 3) exists.
FROM (                                                           --> Step 1 (runs first): one row per process.
  SELECT machine_id, process_id,                                 --> The process key …
         MAX(ts) FILTER (WHERE activity_type = 'start') AS start_ts,  --> … its start time …
         MAX(ts) FILTER (WHERE activity_type = 'end')   AS end_ts     --> … and its end time, side by side.
  FROM activity                                                  --> All events.
  GROUP BY machine_id, process_id                                --> Collapse start+end into one row.
) AS p                                                           --> Name the pivoted result.
GROUP BY machine_id;                                             --> Step 2: average per machine.
`,
  expected: `machine_id | processing_time
0 | 1.050
1 | 0.575`,
  wrong: [{ sql: `SELECT machine_id, ROUND(AVG(end_ts - start_ts), 3) AS processing_time FROM (SELECT machine_id, process_id, MAX(ts) FILTER (WHERE activity_type = 'start') AS start_ts, MAX(ts) FILTER (WHERE activity_type = 'end') AS end_ts FROM activity GROUP BY machine_id, process_id) AS p GROUP BY machine_id;`, why: 'AVG of double precision is double precision, and there is no round(double precision, integer).', error: 'function round\\(double precision, integer\\) does not exist' }],
  tryit: [{ q: 'One-level trick: sum <code>+ts</code> for ends and <code>−ts</code> for starts, then divide by the number of processes.', sql: `SELECT machine_id, ROUND((SUM(CASE WHEN activity_type = 'end' THEN ts ELSE -ts END) / COUNT(DISTINCT process_id))::numeric, 3) AS processing_time FROM activity GROUP BY machine_id;`, expected: `machine_id | processing_time\n0 | 1.050\n1 | 0.575` }],
  perf: `The self-join version (<code>activity a JOIN activity b ON same machine/process AND a.type='start' AND b.type='end'</code>) reads the table twice; the pivot reads it once. Both are fine at this size — say which you'd pick on a billion rows and why.`,
});

SQ.add({
  id: 't1-queries-quality', group: 't1:pivot', title: 'Query quality and poor-query percentage', level: 'easy',
  links: { lc: { n: 1211, slug: 'queries-quality-and-percentage' } },
  prompt: `<p><code>queries(query_name, result, position, rating)</code>. For each query name: <b>quality</b> = average of rating ÷ position, and <b>poor_query_percentage</b> = percentage of rows with rating &lt; 3. Round both to 2 decimals. Ignore rows with a NULL query_name.</p>`,
  idea: `<p>Two traps in one line: <code>rating / position</code> is <b>integer division</b> (cast first), and a percentage is "conditional count ÷ count × 100" — write the <code>100.0</code> first.</p>`,
  schema: `CREATE TABLE queries (query_name text, result text, position int, rating int);`,
  data: `INSERT INTO queries VALUES ('Dog','Golden',1,5), ('Dog','Husky',2,4), ('Dog','Mule',100,1), ('Cat','Siamese',3,3), ('Cat','Sphynx',4,2), (NULL,'Unknown',1,1);`,
  sql: String.raw`
SELECT query_name,                                                     --> Group key.
       ROUND(AVG(rating::numeric / position), 2) AS quality,           --> Cast first: 1/100 must be 0.01, not 0.
       ROUND(100.0 * COUNT(*) FILTER (WHERE rating < 3) / COUNT(*), 2) --> Poor rows × 100.0 ÷ all rows.
         AS poor_query_percentage                                      --> Name the second metric.
FROM queries                                                           --> All rows …
WHERE query_name IS NOT NULL                                           --> … except the unnamed one (a row filter → WHERE).
GROUP BY query_name;                                                   --> One row per query name.
`,
  expected: `query_name | quality | poor_query_percentage
Dog | 2.34 | 33.33
Cat | 0.75 | 50.00`,
  wrong: [{ sql: `SELECT query_name, ROUND(AVG(rating / position), 2) AS quality, ROUND(100.0 * COUNT(*) FILTER (WHERE rating < 3) / COUNT(*), 2) AS poor_query_percentage FROM queries WHERE query_name IS NOT NULL GROUP BY query_name;`, why: 'Integer division inside AVG: 1/100 = 0 and 2/4 = 0, so both qualities come out too low.', expected: `query_name | quality | poor_query_percentage\nDog | 2.33 | 33.33\nCat | 0.50 | 50.00` }],
  tryit: [{ q: 'Compute the percentage as the average of a 0/1 flag: <code>AVG((rating &lt; 3)::int)</code>.', sql: `SELECT query_name, ROUND(100 * AVG((rating < 3)::int), 2) AS poor_query_percentage FROM queries WHERE query_name IS NOT NULL GROUP BY query_name;`, expected: `query_name | poor_query_percentage\nDog | 33.33\nCat | 50.00` }],
});

// ===================================================================== GROUPING SETS / ROLLUP / CUBE
SQ.add({
  id: 't1-rollup', group: 't1:rollup', title: 'Subtotals and grand total with ROLLUP and GROUPING()', level: 'medium',
  prompt: `<p><code>sales(region, product, amount)</code>. Return total sales per region and product, plus a <b>subtotal per region</b> and a <b>grand total</b>, labelled <code>'All products'</code> / <code>'All regions'</code>, with each region's subtotal right after its products and the grand total last.</p>`,
  idea: `<p><code>GROUP BY ROLLUP (region, product)</code> = the groupings <code>(region, product)</code>, <code>(region)</code> and <code>()</code>, UNION-ed. In the subtotal rows the rolled-up column is NULL. <code>GROUPING(col)</code> returns 1 when the NULL means "all values" (a subtotal) and 0 when it is a real value — that is how you label rows safely even if the data itself contains NULLs.</p>
    <p>Sorting: <code>ORDER BY GROUPING(region), region, GROUPING(product), product</code> puts detail rows before their subtotal and the grand total last.</p>`,
  schema: `CREATE TABLE sales (region text, product text, amount int);`,
  data: `INSERT INTO sales VALUES ('East','Laptop',1200), ('East','Phone',800), ('East','Phone',400), ('West','Laptop',1500), ('West','Tablet',600);`,
  sql: String.raw`
SELECT CASE WHEN GROUPING(region) = 1 THEN 'All regions' ELSE region END AS region,      --> 1 = this row sums over all regions.
       CASE WHEN GROUPING(product) = 1 THEN 'All products' ELSE product END AS product, --> 1 = subtotal over products.
       SUM(amount) AS total                                                             --> Sum for whichever grouping this row is.
FROM sales                                                                              --> All sales.
GROUP BY ROLLUP (region, product)                                                       --> (region, product) + (region) + ().
ORDER BY GROUPING(region), region, GROUPING(product), product;                          --> Details, then subtotal, grand total last.
`,
  expected: `region | product | total
East | Laptop | 1200
East | Phone | 1200
East | All products | 2400
West | Laptop | 1500
West | Tablet | 600
West | All products | 2100
All regions | All products | 4500`,
  mistakes: [`Labelling with <code>COALESCE(region, 'All regions')</code> breaks as soon as the data has a real NULL region — the real NULL group would be labelled as a total. Use <code>GROUPING()</code>.`,
    `ROLLUP is hierarchical: <code>ROLLUP(a, b)</code> gives (a,b), (a), () — never (b) alone. For every combination use CUBE.`],
  dialects: [`MySQL: <code>GROUP BY region, product WITH ROLLUP</code> (and <code>GROUPING()</code> since 8.0; no CUBE / GROUPING SETS). SQL Server, Oracle, Snowflake, BigQuery, PostgreSQL: <code>ROLLUP</code>, <code>CUBE</code>, <code>GROUPING SETS</code>. SQLite has none of them — UNION ALL the groupings yourself.`],
  tryit: [
    { q: 'Use <code>CUBE</code> to also get totals per product across regions (no labels).', sql: `SELECT region, product, SUM(amount) AS total FROM sales GROUP BY CUBE (region, product);`, expected: `region | product | total\nEast | Laptop | 1200\nEast | Phone | 1200\nWest | Laptop | 1500\nWest | Tablet | 600\nEast | NULL | 2400\nWest | NULL | 2100\nNULL | Laptop | 2700\nNULL | Phone | 1200\nNULL | Tablet | 600\nNULL | NULL | 4500` },
    { q: 'Only the per-region totals and the per-product totals, in one query, with <code>GROUPING SETS</code>.', sql: `SELECT region, product, SUM(amount) AS total FROM sales GROUP BY GROUPING SETS ((region), (product));`, expected: `region | product | total\nEast | NULL | 2400\nWest | NULL | 2100\nNULL | Laptop | 2700\nNULL | Phone | 1200\nNULL | Tablet | 600` },
  ],
});

// ===================================================================== set operations
SQ.add({
  id: 't1-mailing-list', group: 't1:setops', title: 'One mailing list from two tables (UNION vs UNION ALL)', level: 'easy',
  prompt: `<p>Build a mailing list from <code>newsletter(email)</code> and <code>customers(email)</code> with every address <b>once</b> and no NULLs.</p>`,
  idea: `<p><code>UNION</code> = combine and remove duplicates; <code>UNION ALL</code> = combine and keep everything (faster: no sort or hash). UNION removes duplicates <b>inside each branch too</b> (b@x appears twice in newsletter), and treats NULLs as equal to each other.</p>
    <p>Each branch is a full SELECT with its <b>own</b> WHERE: the <code>WHERE email IS NOT NULL</code> here belongs only to the second branch. Column names come from the first branch; ORDER BY at the end sorts the whole result.</p>`,
  schema: `CREATE TABLE newsletter (email text);
CREATE TABLE customers (email text);`,
  data: `INSERT INTO newsletter VALUES ('a@x'), ('b@x'), ('b@x'), ('c@x');
INSERT INTO customers VALUES ('c@x'), ('d@x'), (NULL);`,
  sql: String.raw`
SELECT email FROM newsletter     --> Branch 1: all newsletter rows (b@x twice).
UNION                            --> Combine and de-duplicate the whole result.
SELECT email FROM customers      --> Branch 2: customers …
WHERE email IS NOT NULL;         --> … minus the NULL — this WHERE belongs to branch 2 only.
`,
  expected: `email
a@x
b@x
c@x
d@x`,
  stages: [
    { name: 'Branch 1', sql: `SELECT email FROM newsletter`, note: 'The first SELECT on its own: 4 rows, b@x twice.', lines: [1, 1] },
    { name: 'Branch 2', sql: `SELECT email, email IS NOT NULL AS _keep FROM customers`, note: 'The second SELECT with its own WHERE: the NULL row is removed. (Without this WHERE, UNION would keep one NULL in the list.)', lines: [3, 4] },
    { name: 'UNION ALL would give', sql: `SELECT email FROM newsletter UNION ALL SELECT email FROM customers WHERE email IS NOT NULL`, note: 'UNION ALL just appends: 6 rows, with b@x twice and c@x twice.', lines: [2, 2] },
    { name: 'UNION', sql: `SELECT email FROM newsletter UNION SELECT email FROM customers WHERE email IS NOT NULL ORDER BY email`, note: 'UNION removes every duplicate row — across branches and inside a branch: 4 distinct addresses. (Sorted here for readability; without ORDER BY the order is arbitrary.)', lines: [1, 4] },
  ],
  mistakes: [`Using UNION "to be safe" when the branches cannot overlap: you pay for a sort/hash for nothing. Use UNION ALL unless you need de-duplication.`,
    `Branches must have the same number of columns with compatible types, matched by <b>position</b>, not name.`,
    `<code>SELECT … ORDER BY x UNION SELECT …</code> is a syntax error; ORDER BY/LIMIT go at the very end (or inside parentheses around a branch).`],
  dialects: [`<code>EXCEPT</code> is called <code>MINUS</code> in Oracle (and also accepted by Snowflake). <code>INTERSECT ALL</code> / <code>EXCEPT ALL</code> (multiset versions) exist in PostgreSQL, DB2, BigQuery (<code>EXCEPT DISTINCT</code> is required there for the normal one) — not in SQL Server or MySQL < 8.0.31. In BigQuery you must write <code>UNION DISTINCT</code> or <code>UNION ALL</code>.`],
  tryit: [
    { q: 'Addresses in <b>both</b> tables.', sql: `SELECT email FROM newsletter INTERSECT SELECT email FROM customers;`, expected: `email\nc@x` },
    { q: 'Newsletter subscribers who are <b>not</b> customers.', sql: `SELECT email FROM newsletter EXCEPT SELECT email FROM customers;`, expected: `email\na@x\nb@x` },
    { q: 'Same with <code>EXCEPT ALL</code>: why does b@x appear twice now?', sql: `SELECT email FROM newsletter EXCEPT ALL SELECT email FROM customers;`, expected: `email\na@x\nb@x\nb@x`, hint: 'ALL versions count copies: two b@x minus zero b@x leaves two.' },
  ],
});

SQ.add({
  id: 't1-rearrange-products', group: 't1:setops', title: 'Unpivot columns into rows (UNION ALL)', level: 'easy',
  links: { lc: { n: 1795, slug: 'rearrange-products-table' } },
  prompt: `<p><code>products(product_id, store1, store2, store3)</code> holds the price in each store, or NULL if the store does not sell it. Return one row per (product, store) that has a price: <code>product_id, store, price</code>.</p>`,
  idea: `<p>Unpivoting is the reverse of a pivot: one SELECT per column, each emitting the store name as a literal, glued with <code>UNION ALL</code> (the branches cannot overlap, so no de-duplication is needed). Each branch drops its NULL prices.</p>`,
  schema: `CREATE TABLE products (product_id int PRIMARY KEY, store1 int, store2 int, store3 int);`,
  data: `INSERT INTO products VALUES (0,95,100,105), (1,70,NULL,80), (2,NULL,60,NULL);`,
  sql: String.raw`
SELECT product_id, 'store1' AS store, store1 AS price   --> Branch 1: the store1 column as rows …
FROM products WHERE store1 IS NOT NULL                  --> … only where it has a price.
UNION ALL                                               --> Append (branches can't overlap: the store label differs).
SELECT product_id, 'store2', store2                     --> Branch 2; names come from branch 1.
FROM products WHERE store2 IS NOT NULL                  --> Skip missing prices.
UNION ALL                                               --> Append again.
SELECT product_id, 'store3', store3                     --> Branch 3.
FROM products WHERE store3 IS NOT NULL;                 --> Skip missing prices.
`,
  expected: `product_id | store | price
0 | store1 | 95
1 | store1 | 70
0 | store2 | 100
2 | store2 | 60
0 | store3 | 105
1 | store3 | 80`,
  stages: [
    { name: 'store1 branch', sql: `SELECT product_id, 'store1' AS store, store1 AS price, store1 IS NOT NULL AS _keep FROM products`, note: 'Every product once, labelled store1. Product 2 has no store1 price and is dropped by this branch\'s WHERE.', lines: [1, 2] },
    { name: 'store2 branch', sql: `SELECT product_id, 'store2' AS store, store2 AS price, store2 IS NOT NULL AS _keep FROM products`, note: 'Same for store2: product 1 is dropped.', lines: [4, 5] },
    { name: 'store3 branch', sql: `SELECT product_id, 'store3' AS store, store3 AS price, store3 IS NOT NULL AS _keep FROM products`, note: 'Same for store3: product 2 is dropped.', lines: [7, 8] },
    { name: 'UNION ALL', sql: `SELECT product_id, 'store1' AS store, store1 AS price FROM products WHERE store1 IS NOT NULL UNION ALL SELECT product_id, 'store2', store2 FROM products WHERE store2 IS NOT NULL UNION ALL SELECT product_id, 'store3', store3 FROM products WHERE store3 IS NOT NULL`, note: 'The three branches appended: 6 rows. Columns are named by the first branch.', lines: [1, 8] },
  ],
  dialects: [`SQL Server, Oracle, Snowflake, BigQuery and Databricks have <code>UNPIVOT</code> (which drops NULLs by default). PostgreSQL's idiomatic way is <code>CROSS JOIN LATERAL (VALUES …)</code> — try it below; it reads the table once instead of three times.`],
  tryit: [{ q: 'Unpivot with <code>CROSS JOIN LATERAL (VALUES …)</code>.', sql: `SELECT p.product_id, v.store, v.price FROM products p CROSS JOIN LATERAL (VALUES ('store1', p.store1), ('store2', p.store2), ('store3', p.store3)) AS v(store, price) WHERE v.price IS NOT NULL;`, expected: `product_id | store | price\n0 | store1 | 95\n0 | store2 | 100\n0 | store3 | 105\n1 | store1 | 70\n1 | store3 | 80\n2 | store2 | 60` }],
});

SQ.add({
  id: 't1-missing-info', group: 't1:setops', title: 'Employees with missing information (EXCEPT both ways)', level: 'easy',
  links: { lc: { n: 1965, slug: 'employees-with-missing-information' } },
  prompt: `<p><code>employees(employee_id, name)</code> and <code>salaries(employee_id, salary)</code>. Return the ids of employees whose name <b>or</b> salary is missing (the id is in only one of the tables), sorted ascending.</p>`,
  idea: `<p>"In A but not B" is <code>A EXCEPT B</code>. We need both directions, combined with UNION. <b>Parentheses matter</b>: UNION and EXCEPT have the same precedence and run left to right, so without them <code>A EXCEPT B UNION B EXCEPT A</code> means <code>((A EXCEPT B) UNION B) EXCEPT A</code>. (INTERSECT binds tighter than both.)</p>`,
  schema: `CREATE TABLE employees (employee_id int PRIMARY KEY, name text);
CREATE TABLE salaries (employee_id int PRIMARY KEY, salary int);`,
  data: `INSERT INTO employees VALUES (1,'Ana'), (3,'Bo'), (4,'Cy');
INSERT INTO salaries VALUES (3,5000), (4,6100), (6,4200);`,
  sql: String.raw`
(SELECT employee_id FROM employees     --> Ids that have a name …
 EXCEPT                                --> … minus …
 SELECT employee_id FROM salaries)     --> … ids that have a salary → no salary.
UNION                                  --> Combine both lists.
(SELECT employee_id FROM salaries      --> Ids that have a salary …
 EXCEPT                                --> … minus …
 SELECT employee_id FROM employees)    --> … ids that have a name → no name.
ORDER BY employee_id;                  --> Sort the combined result.
`,
  expected: `employee_id
1
6`,
  stages: [
    { name: 'No salary', sql: `SELECT employee_id, employee_id NOT IN (SELECT employee_id FROM salaries) AS _keep FROM employees ORDER BY 1`, note: '<code>employees EXCEPT salaries</code>: ids 3 and 4 also appear in salaries and are removed; id 1 has no salary.', lines: [1, 3] },
    { name: 'No name', sql: `SELECT employee_id, employee_id NOT IN (SELECT employee_id FROM employees) AS _keep FROM salaries ORDER BY 1`, note: '<code>salaries EXCEPT employees</code>: only id 6 has no name.', lines: [5, 7] },
    { name: 'UNION + ORDER BY', sql: `(SELECT employee_id FROM employees EXCEPT SELECT employee_id FROM salaries) UNION (SELECT employee_id FROM salaries EXCEPT SELECT employee_id FROM employees) ORDER BY employee_id`, note: 'Both lists combined and sorted: 1 and 6.', lines: [4, 8] },
  ],
  wrong: [{ sql: `SELECT employee_id FROM employees EXCEPT SELECT employee_id FROM salaries UNION SELECT employee_id FROM salaries EXCEPT SELECT employee_id FROM employees ORDER BY employee_id;`, why: 'Without parentheses this is <code>((E EXCEPT S) UNION S) EXCEPT E</code>: the final EXCEPT removes id 1 again.', expected: `employee_id\n6` }],
  tryit: [{ q: 'Solve it with a <code>FULL JOIN … USING</code>.', sql: `SELECT employee_id FROM employees e FULL JOIN salaries s USING (employee_id) WHERE e.name IS NULL OR s.salary IS NULL ORDER BY employee_id;`, expected: `employee_id\n1\n6`, hint: 'With USING, the output column employee_id is the non-NULL one of the two sides.' }],
});
