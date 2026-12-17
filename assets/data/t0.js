// Tier 0 — Foundations. Every solution line ends with "--> explanation".
// Problem statements are written in our own words; links point to the original problems.

// ===================================================================== SELECT / WHERE / ORDER BY
SQ.add({
  id: 't0-recyclable', group: 't0:ex', example: true, title: 'Recyclable and low-fat products', level: 'easy',
  links: { lc: { n: 1757, slug: 'recyclable-and-low-fat-products' } },
  prompt: `<p>A <code>products</code> table flags each product with <code>low_fats</code> and <code>recyclable</code> (<code>'Y'</code> or <code>'N'</code>). Return the ids of products that are <b>both</b> low fat and recyclable, in any order.</p>`,
  idea: `<p>The simplest query shape there is: <b>FROM</b> picks the table, <b>WHERE</b> keeps the rows you want, <b>SELECT</b> picks the columns. When two conditions must both hold, join them with <code>AND</code>.</p>
    <p>Read it in execution order, not writing order: <code>FROM products</code> → <code>WHERE …</code> → <code>SELECT product_id</code>. Watch the Pipeline tab strike out rows that fail the test.</p>`,
  schema: `CREATE TABLE products (
  product_id int PRIMARY KEY,
  low_fats   text,
  recyclable text
);`,
  data: `INSERT INTO products VALUES (0,'Y','N'), (1,'Y','Y'), (2,'N','Y'), (3,'Y','Y'), (4,'N','N');`,
  sql: String.raw`
SELECT product_id          --> Runs third: from the surviving rows keep only the product_id column.
FROM products              --> Runs first: start with every row of products.
WHERE low_fats = 'Y'       --> Runs second: a row survives only if it is low fat…
  AND recyclable = 'Y';    --> …AND recyclable. AND needs both sides TRUE.
`,
  expected: `product_id
1
3`,
  mistakes: [`Writing <code>"Y"</code> with double quotes. In standard SQL (and PostgreSQL) double quotes mean an <b>identifier</b> (a column name), so <code>low_fats = "Y"</code> looks for a column called Y. String literals use single quotes.`,
    `Mixing AND and OR without brackets. <code>a OR b AND c</code> means <code>a OR (b AND c)</code> — AND binds tighter. Always add brackets when you mix them.`],
  wrong: [{ sql: `SELECT product_id FROM products WHERE low_fats = "Y" AND recyclable = "Y";`, why: 'Double quotes are identifiers in PostgreSQL, so this asks for a column named <code>Y</code>.', error: 'column "Y" does not exist' }],
  dialects: [`MySQL accepts <code>"Y"</code> as a string by default (unless <code>ANSI_QUOTES</code> mode is on) — a habit that breaks everywhere else.`],
  tryit: [{ q: 'Return products that are low fat <b>or</b> recyclable but not both.', sql: `SELECT product_id FROM products WHERE (low_fats = 'Y') <> (recyclable = 'Y');`, expected: `product_id\n0\n2`, hint: 'Comparing two booleans with <code>&lt;&gt;</code> is XOR.' }],
});

SQ.add({
  id: 't0-referee', group: 't0:select', title: 'Customers not referred by customer 2', level: 'easy',
  links: { lc: { n: 584, slug: 'find-customer-referee' } },
  prompt: `<p><code>customer(id, name, referee_id)</code>: <code>referee_id</code> is the id of the customer who referred them, or NULL if nobody did. Return the names of customers who were <b>not</b> referred by customer 2 — including customers referred by nobody.</p>`,
  idea: `<p>This is the most famous NULL trap. <code>referee_id &lt;&gt; 2</code> is <b>NULL</b> (unknown) when <code>referee_id</code> is NULL, and WHERE keeps only TRUE rows, so everybody without a referee silently disappears.</p>
    <p>Fix it by asking for NULL explicitly: <code>referee_id &lt;&gt; 2 OR referee_id IS NULL</code>, or use the NULL-safe comparison <code>referee_id IS DISTINCT FROM 2</code>. Open the <b>NULLs</b> tab to see all three conditions evaluated row by row.</p>`,
  schema: `CREATE TABLE customer (
  id          int PRIMARY KEY,
  name        text,
  referee_id  int
);`,
  data: `INSERT INTO customer VALUES (1,'Will',NULL), (2,'Jane',NULL), (3,'Alex',2), (4,'Bill',NULL), (5,'Zack',1), (6,'Mark',2);`,
  sql: String.raw`
SELECT name                          --> Output just the name.
FROM customer                        --> Look at every customer.
WHERE referee_id <> 2                --> Referred by someone other than 2 …
   OR referee_id IS NULL;            --> … or referred by nobody. Without this line the NULL rows vanish.
`,
  expected: `name
Will
Jane
Bill
Zack`,
  nulls: { from: 'customer', show: 'id, name, referee_id', exprs: ['referee_id <> 2', 'referee_id <> 2 OR referee_id IS NULL', 'referee_id IS DISTINCT FROM 2'],
    note: 'For a NULL referee the first condition is NULL (not TRUE), so WHERE drops the row. The other two are TRUE for those rows.' },
  wrong: [{ sql: `SELECT name FROM customer WHERE referee_id <> 2;`, why: 'Looks right, but every customer with a NULL referee fails: <code>NULL &lt;&gt; 2</code> is NULL, not TRUE.', expected: `name\nZack` },
    { sql: `SELECT name FROM customer WHERE referee_id != 2 OR referee_id = NULL;`, why: '<code>= NULL</code> is never TRUE — not even when the value is NULL. Use <code>IS NULL</code>.', expected: `name\nZack` }],
  mistakes: [`Using <code>= NULL</code> instead of <code>IS NULL</code>. Any comparison with NULL using <code>=</code>, <code>&lt;&gt;</code>, <code>&lt;</code>… gives NULL.`],
  dialects: [`<code>IS DISTINCT FROM</code> works in PostgreSQL, SQL Server 2022+, BigQuery, Snowflake, DuckDB and SQLite (as <code>IS NOT</code>). MySQL has the NULL-safe equals <code>&lt;=&gt;</code>: write <code>NOT (referee_id &lt;=&gt; 2)</code>.`],
  tryit: [{ q: 'Rewrite the solution with <code>COALESCE</code> instead of <code>OR … IS NULL</code>.', sql: `SELECT name FROM customer WHERE COALESCE(referee_id, 0) <> 2;`, expected: `name\nWill\nJane\nBill\nZack`, hint: 'Replace NULL with a value that can never be a real id, such as 0 or -1.' }],
  perf: `<code>COALESCE(referee_id, 0) &lt;&gt; 2</code> wraps the column in a function, so a plain index on <code>referee_id</code> cannot be used for it (it is not SARGable). For a filter like "≠ 2" an index rarely helps anyway, but remember the rule for range and equality filters (Tier 6).`,
});

SQ.add({
  id: 't0-big-countries', group: 't0:select', title: 'Big countries (OR across two columns)', level: 'easy',
  links: { lc: { n: 595, slug: 'big-countries' } },
  prompt: `<p>A country is <b>big</b> if its area is at least 3,000,000 km² <b>or</b> its population is at least 25,000,000. Return <code>name, population, area</code> of the big countries.</p>`,
  idea: `<p>A plain <code>OR</code> filter. Notice the numbers are written without separators — <code>25000000</code>; SQL has no <code>25,000,000</code> literal (PostgreSQL 16+ accepts <code>25_000_000</code>).</p>`,
  schema: `CREATE TABLE world (
  name       text PRIMARY KEY,
  continent  text,
  area       int,
  population bigint
);`,
  data: `INSERT INTO world VALUES
 ('Brazil','South America',8515767,203000000), ('Canada','North America',9984670,40000000),
 ('Iceland','Europe',103000,390000), ('Kenya','Africa',580367,55000000),
 ('Nepal','Asia',147516,30000000), ('Portugal','Europe',92212,10400000);`,
  sql: String.raw`
SELECT name, population, area      --> The three columns the question asks for.
FROM world                         --> Every country.
WHERE area >= 3000000              --> Big by area…
   OR population >= 25000000;      --> …or big by population. One TRUE side is enough for OR.
`,
  expected: `name | population | area
Brazil | 203000000 | 8515767
Canada | 40000000 | 9984670
Kenya | 55000000 | 580367
Nepal | 30000000 | 147516`,
  mistakes: [`Using <code>&gt;</code> where the question says "at least" (≥). Read boundaries carefully; interviewers test exactly the boundary row.`],
  perf: `With separate indexes on <code>area</code> and <code>population</code>, PostgreSQL can combine them for an OR with a <b>BitmapOr</b>. Some engines (older MySQL) handle OR across columns badly; the classic workaround is <code>… WHERE area &gt;= 3000000 UNION SELECT … WHERE population &gt;= 25000000</code>, so each half uses its own index.`,
  tryit: [{ q: 'Write the UNION version. Why must it be <code>UNION</code>, not <code>UNION ALL</code>?', sql: `SELECT name, population, area FROM world WHERE area >= 3000000\nUNION\nSELECT name, population, area FROM world WHERE population >= 25000000;`, expected: `name | population | area\nBrazil | 203000000 | 8515767\nCanada | 40000000 | 9984670\nKenya | 55000000 | 580367\nNepal | 30000000 | 147516`, hint: 'Brazil and Canada pass both tests; UNION ALL would list them twice.' }],
});

SQ.add({
  id: 't0-article-views', group: 't0:select', title: 'Authors who viewed their own articles (DISTINCT)', level: 'easy',
  links: { lc: { n: 1148, slug: 'article-views-i' } },
  prompt: `<p><code>views(article_id, author_id, viewer_id, view_date)</code> has one row per view, and may contain duplicate rows. Return the ids of authors who viewed at least one of their own articles, as a column named <code>id</code>, sorted ascending.</p>`,
  idea: `<p>"Viewed their own article" means <code>author_id = viewer_id</code> in the same row. One author can do that many times, so add <code>DISTINCT</code>. The Pipeline shows the order: WHERE → SELECT → DISTINCT → ORDER BY, which is why <code>ORDER BY id</code> can use the alias.</p>`,
  schema: `CREATE TABLE views (
  article_id int,
  author_id  int,
  viewer_id  int,
  view_date  date
);`,
  data: `INSERT INTO views VALUES
 (10,3,5,'2024-03-01'), (10,3,3,'2024-03-02'), (11,7,7,'2024-03-01'), (11,7,7,'2024-03-04'),
 (12,7,2,'2024-03-02'), (13,4,1,'2024-02-28'), (14,9,9,'2024-03-05'), (14,9,9,'2024-03-05');`,
  sql: String.raw`
SELECT DISTINCT author_id AS id   --> Rename to id; DISTINCT then removes repeated ids.
FROM views                        --> Every view.
WHERE author_id = viewer_id       --> Keep views where the viewer is the author.
ORDER BY id;                      --> ORDER BY runs after SELECT, so the alias id works here.
`,
  expected: `id
3
7
9`,
  mistakes: [`Forgetting DISTINCT: author 7 and author 9 would appear twice.`,
    `Using <code>GROUP BY author_id</code> instead also works — DISTINCT is the same as grouping by every selected column with no aggregates.`],
  tryit: [{ q: 'Count how many <b>distinct articles</b> each author viewed themselves.', sql: `SELECT author_id, COUNT(DISTINCT article_id) AS own_articles FROM views WHERE author_id = viewer_id GROUP BY author_id ORDER BY author_id;`, expected: `author_id | own_articles\n3 | 1\n7 | 1\n9 | 1` }],
});

// ===================================================================== CASE
SQ.add({
  id: 't0-special-bonus', group: 't0:case', title: 'Special bonus (CASE + LIKE + %)', level: 'easy',
  links: { lc: { n: 1873, slug: 'calculate-special-bonus' } },
  prompt: `<p>An employee gets a bonus equal to 100% of their salary if their id is <b>odd</b> and their name does <b>not</b> start with <code>'M'</code>; otherwise the bonus is 0. Return <code>employee_id, bonus</code> ordered by <code>employee_id</code>.</p>`,
  idea: `<p>A <b>searched CASE</b> picks a value per row: the first <code>WHEN</code> that is TRUE wins, and if none is, you get the <code>ELSE</code> (or NULL if you left ELSE out). Odd means <code>employee_id % 2 = 1</code>; "starts with M" is <code>name LIKE 'M%'</code>.</p>`,
  schema: `CREATE TABLE employees (
  employee_id int PRIMARY KEY,
  name        text,
  salary      int
);`,
  data: `INSERT INTO employees VALUES (1,'Maya',5000), (2,'Ravi',4200), (3,'Lena',3900), (4,'Omar',6100), (5,'Mike',7000), (7,'Ana',2500);`,
  sql: String.raw`
SELECT employee_id,                                    --> Keep the id.
       CASE                                            --> Start a searched CASE: tests are checked top to bottom.
         WHEN employee_id % 2 = 1 AND name NOT LIKE 'M%'  --> Odd id and name not starting with M …
           THEN salary                                 --> … then the bonus is the full salary.
         ELSE 0                                        --> Everyone else gets 0 (without ELSE they would get NULL).
       END AS bonus                                    --> END closes the CASE; AS bonus names the new column.
FROM employees                                         --> Every employee.
ORDER BY employee_id;                                  --> The question asks for this order.
`,
  expected: `employee_id | bonus
1 | 0
2 | 0
3 | 3900
4 | 0
5 | 0
7 | 2500`,
  mistakes: [`Leaving out ELSE: rows that match no WHEN get <b>NULL</b>, not 0.`, `<code>LIKE 'M%'</code> is case-sensitive in PostgreSQL; use <code>ILIKE</code> if "m" should count too.`,
    `Putting a CASE branch of a different type (e.g. <code>THEN salary ELSE 'none'</code>): all branches must share one type.`],
  wrong: [{ sql: `SELECT employee_id, CASE WHEN employee_id % 2 = 1 AND name NOT LIKE 'M%' THEN salary ELSE 'none' END AS bonus FROM employees;`, why: 'CASE branches must have one common type; <code>int</code> and the text <code>\'none\'</code> do not mix.', error: 'invalid input syntax for type integer' }],
  dialects: [`SQL Server and MySQL also accept <code>IIF(cond, a, b)</code> / <code>IF(cond, a, b)</code>. <code>%</code> is <code>MOD(a, b)</code> in Oracle. MySQL's <code>LIKE</code> is case-insensitive with the default collations.`],
  tryit: [{ q: 'Same rules, but give employees whose name starts with M a 10% bonus instead of 0.', sql: `SELECT employee_id, CASE WHEN employee_id % 2 = 1 AND name NOT LIKE 'M%' THEN salary WHEN name LIKE 'M%' THEN salary / 10 ELSE 0 END AS bonus FROM employees ORDER BY employee_id;`, expected: `employee_id | bonus\n1 | 500\n2 | 0\n3 | 3900\n4 | 0\n5 | 700\n7 | 2500` }],
});

SQ.add({
  id: 't0-triangle', group: 't0:case', title: 'Triangle judgement', level: 'easy',
  links: { lc: { n: 610, slug: 'triangle-judgement' } },
  prompt: `<p>Each row of <code>triangle(x, y, z)</code> holds three side lengths. Add a column <code>triangle</code> with <code>'Yes'</code> if the sides can form a triangle and <code>'No'</code> otherwise.</p>`,
  idea: `<p>Three sides form a triangle when <b>each pair sums to more than the third</b>. That is three conditions joined with AND inside a CASE. The boundary <code>1, 1, 2</code> (a flat line) is not a triangle — strict <code>&gt;</code>.</p>`,
  schema: `CREATE TABLE triangle (x int, y int, z int);`,
  data: `INSERT INTO triangle VALUES (13,15,30), (10,20,15), (3,4,5), (1,1,2), (7,7,7);`,
  sql: String.raw`
SELECT x, y, z,                                   --> Keep the three sides.
       CASE WHEN x + y > z                        --> First pair beats the third side …
             AND x + z > y                        --> … and the second pair …
             AND y + z > x                        --> … and the third pair.
            THEN 'Yes' ELSE 'No'                  --> All three TRUE → Yes, otherwise No.
       END AS triangle                            --> Name the computed column.
FROM triangle;                                    --> One output row per input row.
`,
  expected: `x | y | z | triangle
13 | 15 | 30 | No
10 | 20 | 15 | Yes
3 | 4 | 5 | Yes
1 | 1 | 2 | No
7 | 7 | 7 | Yes`,
  mistakes: [`Using <code>&gt;=</code>: then <code>1,1,2</code> would wrongly be a triangle.`],
  tryit: [{ q: 'Shorter trick: the sides form a triangle when the sum of all three is more than twice the largest. Write it with <code>GREATEST</code>.', sql: `SELECT x, y, z, CASE WHEN x + y + z > 2 * GREATEST(x, y, z) THEN 'Yes' ELSE 'No' END AS triangle FROM triangle;`, expected: `x | y | z | triangle\n13 | 15 | 30 | No\n10 | 20 | 15 | Yes\n3 | 4 | 5 | Yes\n1 | 1 | 2 | No\n7 | 7 | 7 | Yes` }],
});

SQ.add({
  id: 't0-swap-salary', group: 't0:case', title: 'Swap two values with one UPDATE', level: 'easy',
  links: { lc: { n: 627, slug: 'swap-salary' } },
  prompt: `<p>In <code>salary(id, name, sex, salary)</code> the <code>sex</code> column holds <code>'m'</code> or <code>'f'</code>. Swap every <code>'m'</code> to <code>'f'</code> and vice versa with a <b>single UPDATE</b> and no temporary table. Then show the table ordered by id.</p>`,
  idea: `<p>A CASE can be the new value in <code>SET</code>. All the right-hand sides of an UPDATE are computed from the row <b>as it was before</b> the statement, so there is no "first change m→f, then change them all back" problem.</p>
    <p>This problem changes data, so the pipeline is authored: <b>Before</b> → the value CASE will compute → <b>After</b>.</p>`,
  schema: `CREATE TABLE salary (
  id     int PRIMARY KEY,
  name   text,
  sex    char(1),
  salary int
);`,
  data: `INSERT INTO salary VALUES (1,'A','m',2500), (2,'B','f',1500), (3,'C','m',5500), (4,'D','f',500);`,
  sql: String.raw`
UPDATE salary                          --> Change rows of salary in place.
SET sex = CASE sex                     --> A simple CASE: compare sex with each WHEN value.
            WHEN 'm' THEN 'f'          --> m becomes f …
            ELSE 'm'                   --> … and everything else (f) becomes m.
          END;                         --> No WHERE: every row is updated.
SELECT * FROM salary ORDER BY id;      --> Show the result.
`,
  expected: `id | name | sex | salary
1 | A | f | 2500
2 | B | m | 1500
3 | C | f | 5500
4 | D | m | 500`,
  stages: [
    { name: 'Before', sql: `SELECT * FROM salary ORDER BY id`, note: 'The table before the UPDATE runs.', lines: [1, 1] },
    { name: 'SET computes', sql: `SELECT id, name, sex, CASE sex WHEN 'm' THEN 'f' ELSE 'm' END AS new_sex FROM salary ORDER BY id`, note: 'For every row the CASE is evaluated against the <b>old</b> value of sex. The UPDATE then writes new_sex into sex for all rows at once.', lines: [2, 5] },
    { name: 'After', after: true, sql: `SELECT * FROM salary ORDER BY id`, note: 'After the statement: every m is now f and every f is now m. One statement, no temporary value needed.', lines: [6, 6], hl: ['sex'] },
  ],
  mistakes: [`Running two UPDATEs (<code>SET sex='f' WHERE sex='m'</code> then <code>SET sex='m' WHERE sex='f'</code>): the second one also flips the rows you just changed, so everything ends up <code>'m'</code>.`,
    `Forgetting that an UPDATE without WHERE touches every row. In real work, run the same WHERE as a SELECT first.`],
  dialects: [`MySQL evaluates <code>SET a = b, b = a</code> left to right using the <b>new</b> value of <code>a</code> — so swapping two columns that way fails in MySQL but works in PostgreSQL and SQL Server.`],
  tryit: [{ q: 'Swap the sexes <b>and</b> give everyone who becomes <code>f</code> a 10% raise, in one statement. Show the table ordered by id.', sql: `UPDATE salary SET sex = CASE sex WHEN 'm' THEN 'f' ELSE 'm' END, salary = CASE WHEN sex = 'm' THEN salary * 11 / 10 ELSE salary END;\nSELECT * FROM salary ORDER BY id;`, expected: `id | name | sex | salary\n1 | A | f | 2750\n2 | B | m | 1500\n3 | C | f | 6050\n4 | D | m | 500`, hint: 'In the second SET expression, <code>sex</code> still means the <b>old</b> value.' }],
});

// ===================================================================== CAST / division / ROUND
SQ.add({
  id: 't0-int-division', group: 't0:ex', example: true, title: 'Price per item — the integer-division trap', level: 'easy',
  prompt: `<p><code>order_lines(order_id, items, total_cents)</code> stores whole numbers. Return each order's <b>price per item in dollars</b>, rounded to 2 decimal places, as <code>price_per_item</code>, ordered by <code>order_id</code>.</p>`,
  idea: `<p>In PostgreSQL (and SQL Server, SQLite) <b>integer ÷ integer is an integer</b>: <code>5 / 2 = 2</code>, and <code>100 / 7 / 100 = 0</code>. Make at least one side a decimal <b>before</b> dividing: <code>total_cents::numeric / items</code>. Casting after the division is too late — the fraction is already gone.</p>
    <p><code>ROUND(x, 2)</code> needs a <code>numeric</code> in PostgreSQL; there is no <code>round(double precision, int)</code>. That is another reason to cast to <code>numeric</code>, not <code>float</code>.</p>`,
  schema: `CREATE TABLE order_lines (
  order_id    int PRIMARY KEY,
  items       int,
  total_cents int
);`,
  data: `INSERT INTO order_lines VALUES (1,3,1000), (2,4,999), (3,7,100), (4,2,501);`,
  sql: String.raw`
SELECT order_id,                                              --> Keep the order id.
       ROUND(total_cents::numeric / items / 100, 2)          --> Cast first, then divide: 999/4 = 249.75 cents = 2.4975 → 2.50.
         AS price_per_item                                    --> Name the computed column.
FROM order_lines                                              --> One row per order.
ORDER BY order_id;                                            --> The order the question asks for.
`,
  expected: `order_id | price_per_item
1 | 3.33
2 | 2.50
3 | 0.14
4 | 2.51`,
  wrong: [
    { sql: `SELECT order_id, total_cents / items / 100 AS price_per_item FROM order_lines ORDER BY order_id;`, why: 'Pure integer arithmetic: every step throws away the fraction. Order 3 becomes 100/7 = 14, then 14/100 = 0.', expected: `order_id | price_per_item\n1 | 3\n2 | 2\n3 | 0\n4 | 2` },
    { sql: `SELECT order_id, ROUND(total_cents / items / 100.0, 2) AS price_per_item FROM order_lines ORDER BY order_id;`, why: 'The decimal arrives too late. <code>999 / 4</code> is already the integer 249 before <code>/ 100.0</code> runs, so order 2 gives 2.49 and order 4 gives 2.50 — both wrong.', expected: `order_id | price_per_item\n1 | 3.33\n2 | 2.49\n3 | 0.14\n4 | 2.50` },
    { sql: `SELECT order_id, ROUND(total_cents::float / items / 100, 2) AS price_per_item FROM order_lines ORDER BY order_id;`, why: 'PostgreSQL has no two-argument ROUND for <code>double precision</code>.', error: 'function round\\(double precision, integer\\) does not exist' },
  ],
  mistakes: [`<code>AVG(int_column)</code> is fine — AVG returns numeric in PostgreSQL. But <code>SUM(a) / COUNT(*)</code> is integer division! Write <code>SUM(a)::numeric / COUNT(*)</code> or <code>AVG(a)</code>.`,
    `Multiplying by 1.0 works too (<code>1.0 * total_cents / items</code>), but only if the 1.0 comes <b>first</b> (left-to-right evaluation).`],
  dialects: [`<b>MySQL</b>: <code>/</code> always returns a decimal (<code>5/2 = 2.5000</code>); integer division is <code>DIV</code>. <b>SQL Server</b> and <b>SQLite</b> behave like PostgreSQL (<code>5/2 = 2</code>). <b>BigQuery</b>: <code>/</code> returns FLOAT64; use <code>DIV()</code> for integers and <code>SAFE_DIVIDE</code> to get NULL instead of an error on ÷0. <b>Oracle</b> returns a decimal.`,
    `ROUND of an exact .5: PostgreSQL's numeric rounds half away from zero (2.505 → 2.51); floats may not (2.505 is really 2.50499… in binary). SQL Server and MySQL DECIMAL also round half away from zero.`],
  tryit: [{ q: 'Show the price per item truncated (not rounded) to 2 decimals.', sql: `SELECT order_id, TRUNC(total_cents::numeric / items / 100, 2) AS price_per_item FROM order_lines ORDER BY order_id;`, expected: `order_id | price_per_item\n1 | 3.33\n2 | 2.49\n3 | 0.14\n4 | 2.50` }],
});

SQ.add({
  id: 't0-cast-clean', group: 't0:types', title: 'Clean up text columns with CAST, NULLIF and TO_DATE', level: 'medium',
  prompt: `<p>A CSV import landed every column as text in <code>raw_payments(id, amount_text, paid_on_text)</code>. Amounts may be blank strings and may have spaces; dates are written <code>DD/MM/YYYY</code>. Return <code>id</code>, <code>amount</code> as <code>numeric(10,2)</code> (blank → NULL) and <code>paid_on</code> as a real <code>date</code>, ordered by id.</p>`,
  idea: `<p>Casting text fails loudly on bad input, so clean first: <code>NULLIF(amount_text, '')</code> turns the empty string into NULL (and casting NULL is fine). For dates, never trust a bare <code>::date</code> on ambiguous formats — <code>03/02/2024</code> is 3 February in Europe and March 2 in the US. Say the format with <code>TO_DATE(text, 'DD/MM/YYYY')</code>.</p>`,
  schema: `CREATE TABLE raw_payments (
  id           int PRIMARY KEY,
  amount_text  text,
  paid_on_text text
);`,
  data: `INSERT INTO raw_payments VALUES (1,'19.99','03/02/2024'), (2,'','15/02/2024'), (3,'5','29/02/2024'), (4,' 7.5 ','01/03/2024');`,
  sql: String.raw`
SELECT id,                                                --> Keep the id.
       NULLIF(amount_text, '')::numeric(10,2) AS amount,  --> '' → NULL first, then cast; numeric(10,2) shows 2 decimals.
       TO_DATE(paid_on_text, 'DD/MM/YYYY')   AS paid_on   --> Parse with an explicit format: day first.
FROM raw_payments                                         --> Every imported row.
ORDER BY id;                                              --> Stable output order.
`,
  expected: `id | amount | paid_on
1 | 19.99 | 2024-02-03
2 | NULL | 2024-02-15
3 | 5.00 | 2024-02-29
4 | 7.50 | 2024-03-01`,
  wrong: [
    { sql: `SELECT id, amount_text::numeric AS amount FROM raw_payments;`, why: 'The empty string is not a number, so the whole query fails on row 2.', error: 'invalid input syntax for type numeric: ""' },
    { sql: `SELECT id, paid_on_text::date AS paid_on FROM raw_payments;`, why: 'With the US-style DateStyle (MDY) <code>03/02/2024</code> silently becomes March 2, and <code>15/02/2024</code> fails because there is no month 15.', error: 'out of range' },
  ],
  mistakes: [`<code>CAST(x AS int)</code> on <code>'7.5'</code> fails in PostgreSQL ("invalid input syntax for type integer"). Cast to numeric first, then round or truncate.`,
    `Thousands separators: <code>'1,200.50'::numeric</code> fails. Use <code>REPLACE(x, ',', '')</code> or <code>TO_NUMBER(x, '9G999D99')</code>.`],
  dialects: [`<code>::type</code> is PostgreSQL shorthand; <code>CAST(x AS type)</code> is standard and works everywhere. SQL Server has <code>TRY_CAST</code> / <code>TRY_CONVERT</code>, Snowflake <code>TRY_CAST</code> / <code>TRY_TO_DATE</code>, BigQuery <code>SAFE_CAST</code>: they return NULL instead of failing. PostgreSQL 16+ has <code>pg_input_is_valid(text, type)</code> to test first.`,
    `Date parsing: MySQL <code>STR_TO_DATE(s, '%d/%m/%Y')</code>, SQL Server <code>CONVERT(date, s, 103)</code>, BigQuery <code>PARSE_DATE('%d/%m/%Y', s)</code>, Snowflake <code>TO_DATE(s, 'DD/MM/YYYY')</code>.`],
  tryit: [{ q: 'Return only the rows whose amount text is <b>not</b> a valid number (blank counts as invalid). Hint: PostgreSQL 16+ has <code>pg_input_is_valid</code>.', sql: `SELECT id, amount_text FROM raw_payments WHERE NOT pg_input_is_valid(amount_text, 'numeric');`, expected: `id | amount_text\n2 | ''` }],
});

// ===================================================================== strings
SQ.add({
  id: 't0-invalid-tweets', group: 't0:strings', title: 'Invalid tweets (string length)', level: 'easy',
  links: { lc: { n: 1683, slug: 'invalid-tweets' } },
  prompt: `<p>A tweet is invalid if its <code>content</code> is <b>longer than 15 characters</b>. Return the ids of invalid tweets.</p>`,
  idea: `<p><code>LENGTH(text)</code> (or the standard <code>CHAR_LENGTH</code>) counts <b>characters</b>. <code>OCTET_LENGTH</code> counts bytes — accented letters and emoji take 2–4 bytes in UTF-8. Row 5 shows the difference.</p>`,
  schema: `CREATE TABLE tweets (
  tweet_id int PRIMARY KEY,
  content  varchar(50)
);`,
  data: `INSERT INTO tweets VALUES (1,'Let us Code'), (2,'More than fifteen chars are here!'), (3,'SQL > NoSQL :)'), (4,'exactly 15 char'), (5,'café ☕ time');`,
  sql: String.raw`
SELECT tweet_id                  --> Only the id is needed.
FROM tweets                      --> Every tweet.
WHERE LENGTH(content) > 15;      --> Characters, not bytes. Exactly 15 is still valid.
`,
  expected: `tweet_id
2`,
  checks: [{ label: 'characters vs bytes', sql: `SELECT tweet_id, LENGTH(content), OCTET_LENGTH(content) FROM tweets WHERE tweet_id = 5`, expected: `tweet_id | length | octet_length\n5 | 11 | 14` }],
  mistakes: [`In <b>MySQL</b>, <code>LENGTH()</code> returns <b>bytes</b>; use <code>CHAR_LENGTH()</code> for characters. In <b>SQL Server</b>, <code>LEN()</code> ignores trailing spaces while <code>DATALENGTH()</code> returns bytes.`],
  tryit: [{ q: 'Show each tweet with its character and byte length, longest (in bytes) first.', sql: `SELECT tweet_id, CHAR_LENGTH(content) AS chars, OCTET_LENGTH(content) AS bytes FROM tweets ORDER BY bytes DESC, tweet_id;`, expected: `tweet_id | chars | bytes\n2 | 33 | 33\n4 | 15 | 15\n3 | 14 | 14\n5 | 11 | 14\n1 | 11 | 11` }],
});

SQ.add({
  id: 't0-fix-names', group: 't0:strings', title: 'Fix names: first letter upper, rest lower', level: 'easy',
  links: { lc: { n: 1667, slug: 'fix-names-in-a-table' } },
  prompt: `<p>Names in <code>users</code> have random capitalisation. Return <code>user_id, name</code> where only the <b>first character</b> is upper case and the rest is lower case, ordered by <code>user_id</code>.</p>`,
  idea: `<p>Split the string: <code>LEFT(name, 1)</code> is the first character, <code>SUBSTRING(name FROM 2)</code> is everything after it. Upper-case one, lower-case the other, glue them with <code>||</code>.</p>
    <p><code>INITCAP</code> looks tempting but capitalises <b>every word</b> (after any non-letter): <code>o'neil</code> → <code>O'Neil</code>, <code>MARY-jane</code> → <code>Mary-Jane</code>. Read the spec: "only the first character".</p>`,
  schema: `CREATE TABLE users (user_id int PRIMARY KEY, name text);`,
  data: `INSERT INTO users VALUES (1,'aLICE'), (2,'bOB'), (3,'o''neil'), (4,'MARY-jane');`,
  sql: String.raw`
SELECT user_id,                                    --> Keep the id.
       UPPER(LEFT(name, 1))                        --> First character, upper-cased …
       || LOWER(SUBSTRING(name FROM 2)) AS name    --> … glued to the rest, lower-cased.
FROM users                                         --> Every user.
ORDER BY user_id;                                  --> Requested order.
`,
  expected: `user_id | name
1 | Alice
2 | Bob
3 | O'neil
4 | Mary-jane`,
  wrong: [{ sql: `SELECT user_id, INITCAP(name) AS name FROM users ORDER BY user_id;`, why: 'INITCAP capitalises the first letter of <b>every word</b>, and treats <code>\'</code> and <code>-</code> as word breaks.', expected: `user_id | name\n1 | Alice\n2 | Bob\n3 | O'Neil\n4 | Mary-Jane` }],
  mistakes: [`Writing the string literal <code>'o'neil'</code>: a quote inside a string is written twice, <code>'o''neil'</code>.`],
  dialects: [`<code>||</code> concatenation: PostgreSQL, Oracle, SQLite, Snowflake. MySQL treats <code>||</code> as OR (unless <code>PIPES_AS_CONCAT</code>) — use <code>CONCAT()</code>. SQL Server uses <code>+</code> or <code>CONCAT()</code>. Careful: <code>'a' || NULL</code> is NULL, but <code>CONCAT('a', NULL)</code> is <code>'a'</code> (except in MySQL, where CONCAT with a NULL is NULL — use <code>CONCAT_WS</code>).`,
    `<code>SUBSTRING(s FROM 2)</code> is standard; <code>SUBSTR(s, 2)</code> works in PostgreSQL, MySQL, Oracle, SQLite, BigQuery. SQL Server needs the length: <code>SUBSTRING(s, 2, LEN(s))</code>.`],
});

SQ.add({
  id: 't0-patients-diab', group: 't0:strings', title: 'Patients with a condition code (LIKE at a word start)', level: 'easy',
  links: { lc: { n: 1527, slug: 'patients-with-a-condition' } },
  prompt: `<p><code>conditions</code> holds zero or more space-separated codes. Type I diabetes codes start with <code>DIAB1</code>. Return every column for patients who have one — the code must be at the <b>start of a word</b>, so <code>SADIAB100</code> does not count.</p>`,
  idea: `<p>A code at the start of a word is either at the start of the whole string (<code>LIKE 'DIAB1%'</code>) or right after a space (<code>LIKE '% DIAB1%'</code>). <code>LIKE '%DIAB1%'</code> is too loose. In LIKE, <code>%</code> means "any run of characters" and <code>_</code> means "exactly one character".</p>`,
  schema: `CREATE TABLE patients (
  patient_id   int PRIMARY KEY,
  patient_name text,
  conditions   text
);`,
  data: `INSERT INTO patients VALUES (1,'Daniel','YFEV COUGH'), (2,'Alice',''), (3,'Bob','DIAB100 MYOP'), (4,'George','ACNE DIAB100'), (5,'Alain','DIAB201'), (6,'Zoe','SADIAB100 ACNE');`,
  sql: String.raw`
SELECT *                               --> Every column, as asked.
FROM patients                          --> Every patient.
WHERE conditions LIKE 'DIAB1%'         --> The first code starts with DIAB1 …
   OR conditions LIKE '% DIAB1%';      --> … or some later code does (a space comes right before it).
`,
  expected: `patient_id | patient_name | conditions
3 | Bob | DIAB100 MYOP
4 | George | ACNE DIAB100`,
  wrong: [{ sql: `SELECT * FROM patients WHERE conditions LIKE '%DIAB1%';`, why: 'Matches DIAB1 anywhere, including inside <code>SADIAB100</code>.', expected: `patient_id | patient_name | conditions\n3 | Bob | DIAB100 MYOP\n4 | George | ACNE DIAB100\n6 | Zoe | SADIAB100 ACNE` }],
  dialects: [`PostgreSQL regex: <code>conditions ~ '\\mDIAB1'</code> (<code>\\m</code> = start of a word). MySQL 8: <code>REGEXP '\\\\bDIAB1'</code>; BigQuery <code>REGEXP_CONTAINS(conditions, r'\\bDIAB1')</code>; SQL Server has no regex before 2025 — stick with the two LIKEs.`],
  tryit: [{ q: 'Write it with a single PostgreSQL regular expression.', sql: String.raw`SELECT * FROM patients WHERE conditions ~ '(^| )DIAB1';`, expected: `patient_id | patient_name | conditions\n3 | Bob | DIAB100 MYOP\n4 | George | ACNE DIAB100`, hint: '<code>(^| )</code> means "start of string or a space".' }],
  perf: `<code>LIKE 'DIAB1%'</code> (fixed prefix) can use a B-tree index (with <code>text_pattern_ops</code> or the C collation). A leading wildcard (<code>'% DIAB1%'</code>) cannot — it needs a trigram GIN index (<code>pg_trgm</code>), covered in Tier 6.`,
});

SQ.add({
  id: 't0-valid-emails', group: 't0:strings', title: 'Valid e-mails with a regular expression', level: 'medium',
  links: { lc: { n: 1517, slug: 'find-users-with-valid-e-mails' } },
  prompt: `<p>A valid e-mail here has a prefix that <b>starts with a letter</b> and contains only letters, digits, <code>_</code>, <code>.</code> and <code>-</code>, followed by exactly the domain <code>@sqlnotes.dev</code>. Return the users with valid e-mails.</p>`,
  idea: `<p>Use an anchored regex: <code>^</code> start, <code>[A-Za-z]</code> first letter, <code>[A-Za-z0-9_.-]*</code> the rest of the prefix, then the literal domain and <code>$</code> end. Inside the domain the dot must be escaped (<code>\\.</code>), otherwise <code>.</code> matches <b>any</b> character.</p>`,
  schema: `CREATE TABLE users (user_id int PRIMARY KEY, name text, mail text);`,
  data: `INSERT INTO users VALUES (1,'Ann','ann@sqlnotes.dev'), (2,'Bo','bo.b-1_x@sqlnotes.dev'), (3,'Cy','1cy@sqlnotes.dev'), (4,'Di','di@sqlnotesXdev'), (5,'Ed','.ed@sqlnotes.dev'), (6,'Flo','flo#@sqlnotes.dev'), (7,'Gus','gus@sqlnotes.dev.evil.com');`,
  sql: String.raw`
SELECT *                                                   --> All columns of the valid users.
FROM users                                                 --> Every user.
WHERE mail ~ '^[A-Za-z][A-Za-z0-9_.-]*@sqlnotes\.dev$';    --> ~ is a case-sensitive regex match; ^…$ anchor the whole string.
`,
  expected: `user_id | name | mail
1 | Ann | ann@sqlnotes.dev
2 | Bo | bo.b-1_x@sqlnotes.dev`,
  wrong: [
    { sql: String.raw`SELECT * FROM users WHERE mail ~ '^[A-Za-z][A-Za-z0-9_.-]*@sqlnotes.dev$';`, why: 'Unescaped dot: <code>sqlnotesXdev</code> matches because <code>.</code> means any character.', expected: `user_id | name | mail\n1 | Ann | ann@sqlnotes.dev\n2 | Bo | bo.b-1_x@sqlnotes.dev\n4 | Di | di@sqlnotesXdev` },
    { sql: `SELECT * FROM users WHERE mail LIKE '%@sqlnotes.dev';`, why: 'LIKE cannot check which characters the prefix contains: <code>1cy</code>, <code>.ed</code> and <code>flo#</code> slip through.', expected: `user_id | name | mail\n1 | Ann | ann@sqlnotes.dev\n2 | Bo | bo.b-1_x@sqlnotes.dev\n3 | Cy | 1cy@sqlnotes.dev\n5 | Ed | .ed@sqlnotes.dev\n6 | Flo | flo#@sqlnotes.dev` },
  ],
  mistakes: [`Forgetting <code>$</code>: then <code>gus@sqlnotes.dev.evil.com</code> passes.`, `In a character class put <code>-</code> first or last (<code>[_.-]</code>); in the middle it means a range.`],
  dialects: [`PostgreSQL: <code>~</code> (case-sensitive), <code>~*</code> (insensitive), <code>!~</code> (not). MySQL 8: <code>REGEXP_LIKE(mail, '…', 'c')</code> — plain <code>REGEXP</code> is case-insensitive with default collations. BigQuery: <code>REGEXP_CONTAINS</code>. Snowflake: <code>REGEXP_LIKE</code> (implicitly anchored!). Oracle: <code>REGEXP_LIKE</code>.`],
  tryit: [{ q: 'Pull the part before the @ out of every valid address with <code>SPLIT_PART</code>.', sql: String.raw`SELECT user_id, SPLIT_PART(mail, '@', 1) AS prefix FROM users WHERE mail ~ '^[A-Za-z][A-Za-z0-9_.-]*@sqlnotes\.dev$' ORDER BY user_id;`, expected: `user_id | prefix\n1 | ann\n2 | bo.b-1_x` }],
});

SQ.add({
  id: 't0-sold-by-date', group: 't0:strings', title: 'Group sold products by date (string_agg)', level: 'easy',
  links: { lc: { n: 1484, slug: 'group-sold-products-by-the-date' } },
  prompt: `<p><code>activities(sell_date, product)</code> may contain duplicates. For each date return <code>sell_date</code>, the number of <b>different</b> products sold (<code>num_sold</code>) and their names <b>sorted alphabetically</b>, comma-separated (<code>products</code>). Order by <code>sell_date</code>.</p>`,
  idea: `<p>One row per date → <code>GROUP BY sell_date</code>. <code>COUNT(DISTINCT product)</code> counts different names, and <code>STRING_AGG(DISTINCT product, ',' ORDER BY product)</code> glues them in order. The <code>ORDER BY</code> <b>inside</b> the aggregate decides the order within the string; without it the order is arbitrary.</p>`,
  schema: `CREATE TABLE activities (sell_date date, product text);`,
  data: `INSERT INTO activities VALUES ('2024-05-30','Headphone'), ('2024-06-01','Pencil'), ('2024-06-02','Mask'), ('2024-05-30','Basketball'), ('2024-06-01','Bible'), ('2024-06-02','Mask'), ('2024-05-30','T-Shirt');`,
  sql: String.raw`
SELECT sell_date,                                              --> The group key.
       COUNT(DISTINCT product) AS num_sold,                    --> Different products on that date.
       STRING_AGG(DISTINCT product, ',' ORDER BY product)      --> Join the distinct names, sorted, with commas …
         AS products                                           --> … into one text column.
FROM activities                                                --> Every sale.
GROUP BY sell_date                                             --> One output row per date.
ORDER BY sell_date;                                            --> Earliest date first.
`,
  expected: `sell_date | num_sold | products
2024-05-30 | 3 | Basketball,Headphone,T-Shirt
2024-06-01 | 2 | Bible,Pencil
2024-06-02 | 1 | Mask`,
  mistakes: [`<code>STRING_AGG(DISTINCT product, ',' ORDER BY sell_date)</code> fails: with DISTINCT, the ORDER BY inside must use the aggregated expression itself.`],
  wrong: [{ sql: `SELECT sell_date, COUNT(DISTINCT product) AS num_sold, STRING_AGG(DISTINCT product, ',' ORDER BY sell_date) AS products FROM activities GROUP BY sell_date;`, why: 'With DISTINCT, the aggregate can only be ordered by the value it aggregates.', error: 'ORDER BY expressions must appear in argument list' }],
  dialects: [`MySQL: <code>GROUP_CONCAT(DISTINCT product ORDER BY product SEPARATOR ',')</code> (default max length 1024 bytes — <code>group_concat_max_len</code>!). SQL Server 2017+: <code>STRING_AGG(product, ',') WITHIN GROUP (ORDER BY product)</code> — no DISTINCT, dedupe in a subquery first. Snowflake / Oracle: <code>LISTAGG(DISTINCT product, ',') WITHIN GROUP (ORDER BY product)</code>. BigQuery: <code>STRING_AGG(DISTINCT product, ',' ORDER BY product)</code>. SQLite: <code>GROUP_CONCAT</code> (ORDER BY inside since 3.44).`],
  tryit: [{ q: 'Return the products as a PostgreSQL <b>array</b> instead of a string.', sql: `SELECT sell_date, ARRAY_AGG(DISTINCT product ORDER BY product) AS products FROM activities GROUP BY sell_date ORDER BY sell_date;`, expected: `sell_date | products\n2024-05-30 | {Basketball,Headphone,T-Shirt}\n2024-06-01 | {Bible,Pencil}\n2024-06-02 | {Mask}` }],
});

// ===================================================================== ORDER BY / NULLS
SQ.add({
  id: 't0-nulls-last', group: 't0:order', title: 'Sort with NULLS FIRST / LAST', level: 'easy',
  prompt: `<p>List <code>tasks</code> by due date (earliest first) with <b>undated tasks last</b>; within the same date, highest priority first with <b>unknown priority last</b>; break remaining ties by id.</p>`,
  idea: `<p>PostgreSQL treats NULL as <b>larger than every value</b> when sorting: NULLs come last in ASC and <b>first in DESC</b>. So <code>due ASC</code> already puts NULLs last, but <code>priority DESC</code> would put unknown priorities first. Say what you mean on every key: <code>NULLS LAST</code>.</p>
    <p>Always end with a unique tie-breaker (<code>id</code>) when the order matters — otherwise tied rows can come back in any order.</p>`,
  schema: `CREATE TABLE tasks (
  id       int PRIMARY KEY,
  title    text,
  due      date,
  priority int
);`,
  data: `INSERT INTO tasks VALUES (1,'Write spec','2024-07-03',2), (2,'Fix login',NULL,5), (3,'Deploy','2024-07-01',NULL), (4,'Review PR','2024-07-01',3), (5,'Plan offsite',NULL,NULL), (6,'Email client','2024-07-03',2);`,
  sql: String.raw`
SELECT id, title, due, priority      --> All the columns.
FROM tasks                           --> Every task.
ORDER BY due ASC NULLS LAST,         --> Earliest due date first; undated at the end (the default for ASC, written out anyway).
         priority DESC NULLS LAST,   --> Higher priority first; DESC would put NULLs FIRST without this.
         id;                         --> Unique tie-breaker so the order is fully defined.
`,
  expected: `id | title | due | priority
4 | Review PR | 2024-07-01 | 3
3 | Deploy | 2024-07-01 | NULL
1 | Write spec | 2024-07-03 | 2
6 | Email client | 2024-07-03 | 2
2 | Fix login | NULL | 5
5 | Plan offsite | NULL | NULL`,
  wrong: [{ sql: `SELECT id, title, due, priority FROM tasks ORDER BY due, priority DESC, id;`, why: 'In DESC order PostgreSQL puts NULLs first, so "Deploy" (unknown priority) jumps above "Review PR".', expected: `id | title | due | priority\n3 | Deploy | 2024-07-01 | NULL\n4 | Review PR | 2024-07-01 | 3\n1 | Write spec | 2024-07-03 | 2\n6 | Email client | 2024-07-03 | 2\n5 | Plan offsite | NULL | NULL\n2 | Fix login | NULL | 5` }],
  dialects: [`NULL sorting defaults differ! PostgreSQL & Oracle: NULL is largest (last in ASC). MySQL, SQL Server, SQLite: NULL is smallest (first in ASC). <code>NULLS FIRST/LAST</code> works in PostgreSQL, Oracle, SQLite 3.30+, Snowflake, BigQuery — <b>not</b> MySQL or SQL Server, where you write <code>ORDER BY col IS NULL, col</code> (MySQL) or <code>ORDER BY CASE WHEN col IS NULL THEN 1 ELSE 0 END, col</code> (SQL Server).`],
  tryit: [{ q: 'Write the same ordering without NULLS FIRST/LAST, the way you would in MySQL or SQL Server.', sql: `SELECT id, title, due, priority FROM tasks ORDER BY CASE WHEN due IS NULL THEN 1 ELSE 0 END, due, CASE WHEN priority IS NULL THEN 1 ELSE 0 END, priority DESC, id;`, expected: `id | title | due | priority\n4 | Review PR | 2024-07-01 | 3\n3 | Deploy | 2024-07-01 | NULL\n1 | Write spec | 2024-07-03 | 2\n6 | Email client | 2024-07-03 | 2\n2 | Fix login | NULL | 5\n5 | Plan offsite | NULL | NULL`, hint: 'Sort first by a 0/1 "is it NULL" key.' }],
});

// ===================================================================== DML
SQ.add({
  id: 't0-delete-dupes', group: 't0:ex', example: true, title: 'Delete duplicate e-mails, keep the smallest id (DELETE … USING)', level: 'easy',
  links: { lc: { n: 196, slug: 'delete-duplicate-emails' } },
  prompt: `<p><code>person(id, email)</code> contains repeated e-mails. <b>Delete</b> every row whose e-mail already appears with a smaller id, so each e-mail keeps only its smallest id. Then show the table.</p>`,
  idea: `<p>Join the table to itself: a row <code>p</code> must go if there is another row <code>q</code> with the same e-mail and a smaller id. PostgreSQL writes that join in a DELETE with <code>USING</code>. A row that matches several <code>q</code> rows (id 5 matches ids 1 and 3) is still deleted only once.</p>
    <p>The <b>"Which rows go"</b> stage is the same test written as a SELECT — always do that before running a DELETE for real.</p>`,
  schema: `CREATE TABLE person (id int PRIMARY KEY, email text);`,
  data: `INSERT INTO person VALUES (1,'john@x.com'), (2,'bob@x.com'), (3,'john@x.com'), (4,'amy@x.com'), (5,'john@x.com'), (6,'bob@x.com');`,
  sql: String.raw`
DELETE FROM person p              --> Delete rows from person (alias p = the row that may go).
USING person q                    --> Bring in a second copy of the table to compare against.
WHERE p.email = q.email           --> Same e-mail …
  AND p.id > q.id;                --> … and p is not the smallest id → delete p.
SELECT * FROM person ORDER BY id; --> Show what is left.
`,
  expected: `id | email
1 | john@x.com
2 | bob@x.com
4 | amy@x.com`,
  stages: [
    { name: 'Before', sql: `SELECT * FROM person ORDER BY id`, note: 'Six rows; john appears three times and bob twice.', lines: [1, 1] },
    { name: 'Which rows go', sql: `SELECT p.*, NOT EXISTS (SELECT 1 FROM person q WHERE q.email = p.email AND q.id < p.id) AS _keep FROM person p ORDER BY p.id`, note: 'The DELETE\'s condition as a SELECT: a row is struck out when a smaller id has the same e-mail. Ids 3, 5 and 6 go.', lines: [2, 4] },
    { name: 'After', after: true, sql: `SELECT * FROM person ORDER BY id`, note: 'Each e-mail is left once, with its smallest id.', lines: [5, 5] },
  ],
  mistakes: [`Swapping the comparison (<code>p.id &lt; q.id</code>) keeps the <b>largest</b> id instead.`,
    `<code>DELETE … WHERE id NOT IN (SELECT MIN(id) FROM person GROUP BY email)</code> also works — but if <code>id</code> could be NULL, NOT IN breaks (Tier 1).`],
  dialects: [`MySQL: <code>DELETE p FROM person p JOIN person q ON p.email = q.email AND p.id &gt; q.id;</code> — and MySQL refuses a subquery that reads the table being deleted from (error 1093), so the NOT IN version needs an extra derived table. SQL Server: <code>DELETE p FROM person p JOIN person q ON …</code>, or the CTE trick <code>WITH d AS (SELECT *, ROW_NUMBER() OVER (PARTITION BY email ORDER BY id) rn FROM person) DELETE FROM d WHERE rn &gt; 1</code> (Tier 5).`],
  tryit: [{ q: 'Do the same with <code>NOT IN</code> and <code>MIN(id)</code>, then show the table.', sql: `DELETE FROM person WHERE id NOT IN (SELECT MIN(id) FROM person GROUP BY email);\nSELECT * FROM person ORDER BY id;`, expected: `id | email\n1 | john@x.com\n2 | bob@x.com\n4 | amy@x.com` }],
  perf: `The self-join compares rows with the same e-mail; an index on <code>(email, id)</code> makes each lookup cheap. On huge tables, deleting in batches (or rebuilding the table with only the rows to keep) avoids one giant transaction.`,
});

SQ.add({
  id: 't0-update-from', group: 't0:dml', title: 'Apply price changes from a staging table (UPDATE … FROM … RETURNING)', level: 'medium',
  prompt: `<p><code>price_changes(product_id, new_price)</code> holds new prices. Update <code>products</code> from it — only rows whose price really changes — and return <code>id, name, old_price, new_price</code> for the rows that were updated.</p>`,
  idea: `<p><code>UPDATE … FROM other_table WHERE join_condition</code> is PostgreSQL's "update with a join". <code>RETURNING</code> sends back the changed rows, so you do not need a second SELECT. Since PostgreSQL 18, RETURNING can read both versions of the row: <code>old.price</code> and <code>new.price</code>.</p>
    <p>Skipping rows where nothing changes (<code>IS DISTINCT FROM</code>) avoids writing new row versions for nothing (Tier 7: every UPDATE writes a new version in PostgreSQL).</p>`,
  schema: `CREATE TABLE products (id int PRIMARY KEY, name text, price numeric(8,2));
CREATE TABLE price_changes (product_id int, new_price numeric(8,2));`,
  data: `INSERT INTO products VALUES (1,'Pen',1.50), (2,'Pad',3.00), (3,'Ink',7.25), (4,'Tape',2.00);
INSERT INTO price_changes VALUES (1,1.75), (3,7.25), (4,1.80), (5,9.99);`,
  sql: String.raw`
UPDATE products p                                    --> Update rows of products (alias p).
SET price = c.new_price                              --> The new value comes from the joined row.
FROM price_changes c                                 --> Join in the staging table …
WHERE c.product_id = p.id                            --> … matched on the product id.
  AND c.new_price IS DISTINCT FROM p.price           --> Skip no-op updates (Ink keeps 7.25).
RETURNING p.id, p.name,                              --> Send back the updated rows …
          old.price AS old_price,                    --> … with the value before (PostgreSQL 18+) …
          new.price AS new_price;                    --> … and after the update.
`,
  expected: `id | name | old_price | new_price
1 | Pen | 1.50 | 1.75
4 | Tape | 2.00 | 1.80`,
  stages: [
    { name: 'Before + match', sql: `SELECT p.*, c.new_price, (c.new_price IS DISTINCT FROM p.price AND c.product_id IS NOT NULL) AS _keep FROM products p LEFT JOIN price_changes c ON c.product_id = p.id ORDER BY p.id`, note: 'Each product with its staged price. Struck rows will not be updated: Pad has no change row, Ink\'s price is unchanged. Product 5 in price_changes has no product at all, so it is ignored.', lines: [1, 5] },
    { name: 'After', after: true, sql: `SELECT * FROM products ORDER BY id`, note: 'Pen and Tape have their new prices; the other rows were never touched.', lines: [6, 8], hl: ['price'] },
  ],
  mistakes: [`If <code>price_changes</code> had <b>two</b> rows for the same product, PostgreSQL would silently use one of them (which one is not defined). Deduplicate the source first. (MERGE raises an error in that case — Tier 7.)`],
  dialects: [`MySQL: <code>UPDATE products p JOIN price_changes c ON c.product_id = p.id SET p.price = c.new_price</code>. SQL Server: <code>UPDATE p SET p.price = c.new_price OUTPUT deleted.price, inserted.price FROM products p JOIN price_changes c ON …</code>. Before PostgreSQL 18, RETURNING sees only the new row — to get the old price, join the source again or use a CTE that selects it first. Snowflake / BigQuery: <code>UPDATE … FROM</code> as in PostgreSQL (no RETURNING).`],
  tryit: [{ q: 'Without <code>old.</code>/<code>new.</code>: return <code>id, price</code> for the updated rows (the new price only).', sql: `UPDATE products p SET price = c.new_price FROM price_changes c WHERE c.product_id = p.id AND c.new_price IS DISTINCT FROM p.price RETURNING p.id, p.price;`, expected: `id | price\n1 | 1.75\n4 | 1.80` }],
});

SQ.add({
  id: 't0-move-rows', group: 't0:dml', title: 'Move rows to an archive in one statement (DELETE … RETURNING inside a CTE)', level: 'medium',
  prompt: `<p>Move every <b>cancelled</b> order from <code>orders</code> into <code>orders_archive</code> (same columns) atomically, and return the ids that moved.</p>`,
  idea: `<p>PostgreSQL lets a CTE contain a data-changing statement. <code>DELETE … RETURNING *</code> hands the deleted rows to the next part, which inserts them into the archive. It is one statement, so it is atomic: no row can be deleted without being archived.</p>`,
  schema: `CREATE TABLE orders (id int PRIMARY KEY, customer text, placed date, status text);
CREATE TABLE orders_archive (LIKE orders INCLUDING ALL);`,
  data: `INSERT INTO orders VALUES (1,'ann','2024-01-03','shipped'), (2,'bob','2024-01-05','cancelled'), (3,'cy','2024-02-01','pending'), (4,'ann','2024-02-10','cancelled');`,
  sql: String.raw`
WITH moved AS (                          --> A data-modifying CTE named moved.
  DELETE FROM orders                     --> Remove rows from orders …
  WHERE status = 'cancelled'             --> … only the cancelled ones …
  RETURNING *                            --> … and pass every deleted row on to the outer statement.
)
INSERT INTO orders_archive               --> Insert into the archive …
SELECT * FROM moved                      --> … exactly the rows the DELETE removed.
RETURNING id;                            --> Report which ids moved.
`,
  expected: `id
2
4`,
  stages: [
    { name: 'orders before', sql: `SELECT *, status <> 'cancelled' AS _keep FROM orders ORDER BY id`, note: 'The rows the DELETE will remove are struck out.', lines: [1, 5] },
    { name: 'orders after', after: true, sql: `SELECT * FROM orders ORDER BY id`, note: 'Only non-cancelled orders remain.', lines: [2, 4] },
    { name: 'archive after', after: true, sql: `SELECT * FROM orders_archive ORDER BY id`, note: 'The archive received exactly the deleted rows, in the same statement.', lines: [6, 8] },
  ],
  mistakes: [`Running <code>INSERT … SELECT … WHERE status='cancelled'</code> and then a separate <code>DELETE</code> without a transaction: a row cancelled in between is deleted without being archived.`],
  dialects: [`Data-modifying CTEs are PostgreSQL-only. SQL Server: <code>DELETE FROM orders OUTPUT deleted.* INTO orders_archive WHERE status = 'cancelled'</code>. Elsewhere: wrap INSERT…SELECT and DELETE in one transaction.`],
  tryit: [{ q: 'Archive only orders placed before February 2024 (any status) and return the moved ids.', sql: `WITH moved AS (DELETE FROM orders WHERE placed < DATE '2024-02-01' RETURNING *) INSERT INTO orders_archive SELECT * FROM moved RETURNING id;`, expected: `id\n1\n2` }],
});

// ===================================================================== DDL
SQ.add({
  id: 't0-ddl-constraints', group: 't0:ddl', title: 'Create a table whose constraints reject bad data', level: 'easy',
  prompt: `<p>Create <code>accounts</code> with: an auto-generated integer primary key <code>id</code>; a required, unique <code>email</code>; an optional <code>age</code> that must be at least 13 when given; and a <code>plan</code> that defaults to <code>'free'</code> and may only be <code>'free'</code> or <code>'pro'</code>. Insert two accounts and show the table.</p>`,
  idea: `<p>Put rules in the table, not only in the application: the database then refuses bad rows from <b>every</b> client. Open the <b>Common mistakes</b> section and run the bad inserts — each one is rejected by PostgreSQL with a specific error.</p>
    <p>Watch the NULL rule: a <code>CHECK</code> rejects a row only when the condition is <b>FALSE</b>. <code>NULL &gt;= 13</code> is NULL, so a NULL age passes. Add <code>NOT NULL</code> if the value is required.</p>`,
  schema: `-- This problem starts from an empty schema: the solution creates the table.`,
  data: ``,
  sql: String.raw`
CREATE TABLE accounts (                                   --> A new table.
  id    int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,     --> Auto-numbered; PRIMARY KEY = NOT NULL + UNIQUE (+ an index).
  email text NOT NULL UNIQUE,                             --> Required and no two accounts may share it.
  age   int CHECK (age >= 13),                            --> Optional, but if present it must be ≥ 13.
  plan  text NOT NULL DEFAULT 'free'                      --> Required; filled with 'free' when the INSERT omits it …
        CHECK (plan IN ('free', 'pro'))                   --> … and only these two values are allowed.
);                                                        --> End of the column list.
INSERT INTO accounts (email, age) VALUES ('a@x.io', 30);  --> No id (generated) and no plan (default).
INSERT INTO accounts (email, age, plan)                   --> List the columns you insert into …
VALUES ('b@x.io', NULL, 'pro');                           --> … NULL age passes the CHECK (NULL is not FALSE).
SELECT * FROM accounts ORDER BY id;                       --> Show the result.
`,
  expected: `id | email | age | plan
1 | a@x.io | 30 | free
2 | b@x.io | NULL | pro`,
  stages: [
    { name: 'Rows', after: true, sql: `SELECT * FROM accounts ORDER BY id`, note: 'id was generated (1, 2) and plan defaulted to free for the first row.', lines: [8, 10] },
    { name: 'Columns', after: true, sql: `SELECT column_name, data_type, is_nullable, column_default, is_identity FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'accounts' ORDER BY ordinal_position`, note: 'The catalog (information_schema) describes what CREATE TABLE built: types, NULL-ability, defaults and the identity column.', lines: [1, 7] },
    { name: 'Constraints', after: true, sql: `SELECT conname, contype, pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conrelid = 'accounts'::regclass AND contype <> 'n' ORDER BY conname`, note: 'PostgreSQL named every constraint for you: p = primary key, u = unique, c = check. Name them yourself (CONSTRAINT age_min CHECK …) to get readable error messages.', lines: [2, 6] },
  ],
  wrong: [
    { after: true, sql: `INSERT INTO accounts (email) VALUES ('a@x.io');`, why: 'Duplicate e-mail: the UNIQUE constraint refuses it.', error: 'duplicate key value violates unique constraint "accounts_email_key"' },
    { after: true, sql: `INSERT INTO accounts (email, age) VALUES ('kid@x.io', 10);`, why: 'Age 10 makes the CHECK FALSE.', error: 'violates check constraint "accounts_age_check"' },
    { after: true, sql: `INSERT INTO accounts (id, email) VALUES (99, 'c@x.io');`, why: '<code>GENERATED ALWAYS</code> refuses explicit ids (use <code>BY DEFAULT</code> if you need to load ids, or <code>OVERRIDING SYSTEM VALUE</code>).', error: 'cannot insert a non-DEFAULT value into column "id"' },
    { after: true, sql: `INSERT INTO accounts (age) VALUES (20);`, why: 'email is NOT NULL and has no default.', error: 'null value in column "email"' },
  ],
  mistakes: [`<code>serial</code> is the old way to auto-number (it is a sequence + default). Prefer <code>GENERATED … AS IDENTITY</code> (SQL standard).`,
    `<code>TRUNCATE</code> vs <code>DELETE</code>: TRUNCATE empties the table instantly (no per-row work, no WHERE, resets identity with <code>RESTART IDENTITY</code>); DELETE removes rows one by one, fires row triggers and can be filtered. Both are transactional in PostgreSQL (TRUNCATE is not in MySQL).`],
  dialects: [`Auto-numbering: MySQL <code>AUTO_INCREMENT</code>, SQL Server <code>IDENTITY(1,1)</code>, SQLite <code>INTEGER PRIMARY KEY</code>, Oracle 12c+ <code>GENERATED AS IDENTITY</code>, Snowflake <code>AUTOINCREMENT</code>/<code>IDENTITY</code>. MySQL before 8.0.16 parsed CHECK constraints but ignored them! Snowflake and BigQuery accept PRIMARY KEY / UNIQUE / FOREIGN KEY but <b>do not enforce</b> them (only NOT NULL) — Tier 8.`],
  tryit: [{ q: 'Add a column <code>created</code> of type <code>date</code> with default <code>DATE \'2024-01-01\'</code> to the finished table, then show <code>id, created</code>.', sql: `CREATE TABLE accounts (id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, email text NOT NULL UNIQUE);\nINSERT INTO accounts (email) VALUES ('a@x.io'), ('b@x.io');\nALTER TABLE accounts ADD COLUMN created date DEFAULT DATE '2024-01-01';\nSELECT id, created FROM accounts ORDER BY id;`, expected: `id | created\n1 | 2024-01-01\n2 | 2024-01-01`, hint: '<code>ALTER TABLE … ADD COLUMN … DEFAULT …</code> fills existing rows with the default (instantly, without rewriting the table, since PostgreSQL 11).' }],
});
