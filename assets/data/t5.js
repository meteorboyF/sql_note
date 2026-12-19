// Tier 5 — Interview patterns. All problems run on the shared dataset.

// ===================================================================== examples
SQ.add({
  id: 't5-top-per-category', group: 't5:ex', example: true, title: 'Best-selling product in each category (top-N per group)', level: 'medium',
  links: { lc: { n: 184, slug: 'department-highest-salary', label: 'similar' } },
  prompt: `<p>For each product category, return the product with the highest total revenue (sum of <code>qty * unit_price</code> over all order lines): <code>category, name, revenue</code>, ordered by category. If two products tie, return both.</p>`,
  idea: `<p>The most common interview pattern has three steps: <b>aggregate</b> to the level you rank (one row per product), <b>rank inside each group</b> with a window function, <b>filter</b> on the rank one level up.</p>
    <p>"Return both on a tie" decides the function: RANK or DENSE_RANK keep ties at 1, ROW_NUMBER would silently pick one. Products that never sold (the Lamp) have no lines, so the inner join leaves them out.</p>`,
  sql: String.raw`
WITH rev AS (                                         --> Step 1: one row per product.
  SELECT p.category, p.name,                          --> The product and its category …
         SUM(oi.qty * oi.unit_price) AS revenue       --> … and the value of all its order lines.
  FROM products p                                     --> Every product …
  JOIN order_items oi ON oi.product_id = p.product_id --> … with its lines (unsold products drop out).
  GROUP BY p.category, p.name                         --> Collapse to one row per product.
), ranked AS (                                        --> Step 2: rank inside each category.
  SELECT category, name, revenue,                     --> Every product stays a row …
         RANK() OVER (PARTITION BY category ORDER BY revenue DESC) AS rnk  --> … 1 = highest revenue of its category; ties share 1.
  FROM rev                                            --> Read step 1.
)
SELECT category, name, revenue                        --> Step 3: keep the winners.
FROM ranked                                           --> Read step 2 …
WHERE rnk = 1                                         --> … rank 1 only (all of them, if tied).
ORDER BY category;                                    --> One line per category.
`,
  expected: `category | name | revenue
Electronics | Laptop | 4700.00
Furniture | Chair | 1200.00
Stationery | Notebook | 100.00`,
  window: { from: `SELECT p.category, p.name, SUM(oi.qty * oi.unit_price) AS revenue FROM products p JOIN order_items oi ON oi.product_id = p.product_id GROUP BY p.category, p.name`, calls: [{ fn: 'RANK()', over: 'PARTITION BY category ORDER BY revenue DESC' }] },
  mistakes: [`<code>SELECT category, name, MAX(revenue) … GROUP BY category</code> is an error in PostgreSQL (name is not grouped) and returns an <b>arbitrary</b> name in old MySQL. MAX gives the value, not the row it came from.`,
    `Ranking the raw order lines instead of the per-product totals finds the biggest single line, not the best-selling product.`],
  dialects: [`PostgreSQL also has <code>SELECT DISTINCT ON (category) … ORDER BY category, revenue DESC</code>: one row per category, the first in that order (no ties). Snowflake/BigQuery/DuckDB: <code>QUALIFY RANK() OVER (…) = 1</code>.`],
  tryit: [{ q: 'The same with <code>DISTINCT ON</code> (one product per category even on ties).', sql: `SELECT DISTINCT ON (p.category) p.category, p.name, SUM(oi.qty * oi.unit_price) AS revenue FROM products p JOIN order_items oi ON oi.product_id = p.product_id GROUP BY p.category, p.name ORDER BY p.category, revenue DESC, p.name;`, expected: `category | name | revenue\nElectronics | Laptop | 4700.00\nFurniture | Chair | 1200.00\nStationery | Notebook | 100.00`, hint: 'DISTINCT ON keeps the first row of each category in the ORDER BY order, so the ORDER BY must start with the DISTINCT ON columns.' }],
  perf: `For "top 1 per group" over a large table, an index on <code>(group, value DESC)</code> lets PostgreSQL read each group's first row directly (DISTINCT ON or LATERAL … LIMIT 1) instead of ranking every row.`,
});

SQ.add({
  id: 't5-streak-days', group: 't5:ex', example: true, title: 'Streaks of consecutive order days (gaps and islands)', level: 'hard',
  links: { lc: { n: 1285, slug: 'find-the-start-and-end-number-of-continuous-ranges', label: 'same pattern' } },
  prompt: `<p>Find every run of <b>at least two consecutive calendar days</b> on which the shop received orders: <code>start_day, end_day, days</code>, ordered by start_day.</p>`,
  idea: `<p>The "islands" trick: number the days in order with ROW_NUMBER, and subtract the number from the date. Inside a run of consecutive days, date and number both go up by 1, so <b>date − row number is the same</b> for every day of the run; after a gap it jumps. That constant is a group key: GROUP BY it and each group is one island.</p>
    <p>1–4 March: row numbers 8, 9, 10, 11 → date − n = 22 February for all four. Open the Window tab to see the numbering.</p>`,
  sql: String.raw`
WITH d AS (                                            --> Step 1: each day with orders, once.
  SELECT DISTINCT ordered_at::date AS day              --> DISTINCT matters: two orders on one day must not count twice.
  FROM orders                                          --> From all orders.
), g AS (                                              --> Step 2: the island key.
  SELECT day,                                          --> Every day …
         day - ROW_NUMBER() OVER (ORDER BY day)::int AS grp  --> … minus its position: constant within a run of consecutive days.
  FROM d                                               --> Read step 1.
)
SELECT MIN(day) AS start_day, MAX(day) AS end_day,     --> First and last day of the island …
       COUNT(*) AS days                                --> … and its length.
FROM g                                                 --> Read step 2.
GROUP BY grp                                           --> One group per island.
HAVING COUNT(*) >= 2                                   --> Only runs of two days or more.
ORDER BY start_day;                                    --> Chronological.
`,
  expected: `start_day | end_day | days
2024-03-01 | 2024-03-04 | 4`,
  window: { from: `SELECT DISTINCT ordered_at::date AS day FROM orders`, calls: [{ fn: 'ROW_NUMBER()', over: 'ORDER BY day' }] },
  mistakes: [`Forgetting DISTINCT: a day with two orders (10 March) gets two row numbers on the same date, so its rows get <b>different</b> keys. Inside a run that splits the island in two, and COUNT(*) would count orders, not days.`,
    `The opposite question, the <b>gaps</b> (missing days or ids), is LEAD: <code>WHERE LEAD(x) OVER (ORDER BY x) &gt; x + 1</code>, or a calendar/series anti-join (Tier 3).`,
    `For per-user streaks, add PARTITION BY user to the ROW_NUMBER and group by (user, grp).`],
  tryit: [{ q: 'All islands, including single days, longest first.', sql: `WITH d AS (SELECT DISTINCT ordered_at::date AS day FROM orders), g AS (SELECT day, day - ROW_NUMBER() OVER (ORDER BY day)::int AS grp FROM d)\nSELECT MIN(day) AS start_day, COUNT(*) AS days FROM g GROUP BY grp ORDER BY days DESC, start_day LIMIT 4;`, expected: `start_day | days\n2024-03-01 | 4\n2024-01-05 | 1\n2024-01-16 | 1\n2024-01-28 | 1` }],
});

// ===================================================================== top-N, latest, dedup
SQ.add({
  id: 't5-latest-order', group: 't5:topn', title: 'Each customer\'s latest order and its status', level: 'easy',
  prompt: `<p>For every customer with orders, return their <b>most recent</b> order: <code>customer_id, order_id, ordered_at, status</code>, ordered by customer_id.</p>`,
  idea: `<p>"The latest row per key" is ROW_NUMBER partitioned by the key, ordered newest first, keeping row 1. Add a unique tie-breaker (order_id) so the answer is deterministic even if two orders share a timestamp.</p>`,
  sql: String.raw`
SELECT customer_id, order_id, ordered_at, status       --> Final columns.
FROM (                                                 --> Inner query: number each customer's orders.
  SELECT o.*,                                          --> Every order …
         ROW_NUMBER() OVER (PARTITION BY customer_id   --> … numbered within its customer …
                            ORDER BY ordered_at DESC, order_id DESC) AS rn  --> … newest = 1, order_id breaks ties.
  FROM orders o                                        --> All orders …
  WHERE customer_id IS NOT NULL                        --> … except the guest order.
) t                                                    --> rn is a plain column now.
WHERE rn = 1                                           --> The newest order of each customer.
ORDER BY customer_id;                                  --> Required order.
`,
  expected: `customer_id | order_id | ordered_at | status
1 | 120 | 2024-06-02 09:45:00 | shipped
2 | 107 | 2024-02-20 14:10:00 | returned
3 | 114 | 2024-03-10 19:00:00 | delivered
4 | 108 | 2024-03-01 11:00:00 | delivered
5 | 118 | 2024-04-11 17:25:00 | delivered
6 | 113 | 2024-03-10 13:30:00 | delivered
7 | 121 | 2024-06-05 21:10:00 | delivered
9 | 117 | 2024-04-02 10:00:00 | delivered
10 | 119 | 2024-04-15 12:40:00 | delivered`,
  window: { from: `SELECT customer_id, order_id, ordered_at, status FROM orders WHERE customer_id IS NOT NULL`, calls: [{ fn: 'ROW_NUMBER()', over: 'PARTITION BY customer_id ORDER BY ordered_at DESC, order_id DESC' }] },
  wrong: [{ sql: `SELECT customer_id, MAX(ordered_at) AS ordered_at, MAX(status) AS status FROM orders WHERE customer_id IS NOT NULL GROUP BY customer_id ORDER BY customer_id;`, why: 'Each MAX is computed on its own: MAX(status) is the alphabetically largest status of any of the customer\'s orders. Customer 3\'s latest order (114) was delivered, but this says "shipped" (from order 112).', expected: `customer_id | ordered_at | status\n1 | 2024-06-02 09:45:00 | shipped\n2 | 2024-02-20 14:10:00 | returned\n3 | 2024-03-10 19:00:00 | shipped\n4 | 2024-03-01 11:00:00 | delivered\n5 | 2024-04-11 17:25:00 | delivered\n6 | 2024-03-10 13:30:00 | delivered\n7 | 2024-06-05 21:10:00 | delivered\n9 | 2024-04-02 10:00:00 | delivered\n10 | 2024-04-15 12:40:00 | delivered` }],
  dialects: [`PostgreSQL: <code>SELECT DISTINCT ON (customer_id) * FROM orders ORDER BY customer_id, ordered_at DESC</code>. Portable alternative without windows: join to <code>(SELECT customer_id, MAX(ordered_at) …)</code> (returns several rows on a timestamp tie).`],
  tryit: [{ q: 'The same with DISTINCT ON.', sql: `SELECT DISTINCT ON (customer_id) customer_id, order_id, ordered_at, status FROM orders WHERE customer_id IS NOT NULL ORDER BY customer_id, ordered_at DESC, order_id DESC;`, expected: `customer_id | order_id | ordered_at | status\n1 | 120 | 2024-06-02 09:45:00 | shipped\n2 | 107 | 2024-02-20 14:10:00 | returned\n3 | 114 | 2024-03-10 19:00:00 | delivered\n4 | 108 | 2024-03-01 11:00:00 | delivered\n5 | 118 | 2024-04-11 17:25:00 | delivered\n6 | 113 | 2024-03-10 13:30:00 | delivered\n7 | 121 | 2024-06-05 21:10:00 | delivered\n9 | 117 | 2024-04-02 10:00:00 | delivered\n10 | 119 | 2024-04-15 12:40:00 | delivered` }],
});

SQ.add({
  id: 't5-dedup-customers', group: 't5:topn', title: 'Find duplicate customer accounts to remove (dedup with ROW_NUMBER)', level: 'medium',
  links: { lc: { n: 196, slug: 'delete-duplicate-emails', label: 'same pattern' } },
  prompt: `<p>Two customer rows are duplicates if their emails match <b>ignoring case</b>. Keep the account that signed up first and list the others: <code>customer_id, name, email, keep_id</code> (the id of the account being kept).</p>`,
  idea: `<p>Partition by the normalised key (<code>lower(email)</code>), order by "which one wins" (earliest signup, then lowest id), and number the rows: row 1 is kept, rows 2+ are duplicates. <code>FIRST_VALUE(customer_id)</code> over the same window names the survivor, which you need to repoint the duplicates' orders.</p>
    <p>Customers 5 and 9 are both Eve: "eve@mail.com" and "Eve@Mail.com".</p>`,
  sql: String.raw`
SELECT customer_id, name, email, keep_id                --> Final columns.
FROM (                                                  --> Inner query: number the accounts per email.
  SELECT customer_id, name, email,                      --> Every customer …
         ROW_NUMBER() OVER (PARTITION BY lower(email)   --> … numbered within its case-insensitive email …
                            ORDER BY signup_date, customer_id) AS rn,  --> … earliest signup = 1.
         FIRST_VALUE(customer_id) OVER (PARTITION BY lower(email)  --> The id of row 1 of the same email …
                            ORDER BY signup_date, customer_id) AS keep_id  --> … is the account to keep.
  FROM customers                                        --> All customers …
  WHERE email IS NOT NULL                               --> … with an email (NULLs are not duplicates of each other).
) t                                                     --> rn is a plain column.
WHERE rn > 1;                                           --> Everything but the first account per email.
`,
  expected: `customer_id | name | email | keep_id
9 | eve martin | Eve@Mail.com | 5`,
  window: { from: `SELECT customer_id, name, email, signup_date FROM customers WHERE email IS NOT NULL`, calls: [
    { fn: 'ROW_NUMBER()', over: 'PARTITION BY lower(email) ORDER BY signup_date, customer_id', label: 'ROW_NUMBER()' },
    { fn: 'FIRST_VALUE(customer_id)', over: 'PARTITION BY lower(email) ORDER BY signup_date, customer_id', label: 'FIRST_VALUE(customer_id)' }] },
  mistakes: [`<code>DELETE FROM customers WHERE customer_id IN (…)</code> fails here: order 117 and two events reference customer 9 (foreign keys). Repoint the child rows first (<code>UPDATE orders SET customer_id = keep_id …</code>, same for events), then delete.`,
    `Partitioning by <code>email</code> instead of <code>lower(email)</code> finds no duplicates at all.`],
  checks: [{ label: 'Repoint the duplicate\'s orders and events, delete it, count customers', before: `UPDATE orders SET customer_id = 5 WHERE customer_id = 9; UPDATE events SET customer_id = 5 WHERE customer_id = 9; DELETE FROM customers WHERE customer_id = 9;`, sql: `SELECT COUNT(*) AS customers, (SELECT COUNT(*) FROM orders WHERE customer_id = 5) AS eve_orders FROM customers;`, expected: `customers | eve_orders\n11 | 3` }],
  tryit: [{ q: 'Which emails have duplicates, and how many accounts each? (GROUP BY version)', sql: `SELECT lower(email) AS email, COUNT(*) AS accounts FROM customers WHERE email IS NOT NULL GROUP BY lower(email) HAVING COUNT(*) > 1;`, expected: `email | accounts\neve@mail.com | 2` }],
});

// ===================================================================== islands and sessions
SQ.add({
  id: 't5-id-ranges', group: 't5:islands', title: 'Contiguous ranges of order ids', level: 'medium',
  links: { lc: { n: 1285, slug: 'find-the-start-and-end-number-of-continuous-ranges', label: 'same pattern' } },
  prompt: `<p>Order ids should be consecutive but some are missing. Return the contiguous ranges that exist: <code>first_id, last_id</code>, in order.</p>`,
  idea: `<p>The same islands trick on integers: <code>order_id − ROW_NUMBER()</code> is constant along a run of consecutive ids and jumps by the size of each gap. Ids 109 and 115 are missing, so there are three ranges.</p>`,
  sql: String.raw`
SELECT MIN(order_id) AS first_id, MAX(order_id) AS last_id  --> Ends of each island.
FROM (                                                 --> Inner query: the island key.
  SELECT order_id,                                     --> Every order id …
         order_id - ROW_NUMBER() OVER (ORDER BY order_id) AS grp  --> … minus its position: constant inside a run.
  FROM orders                                          --> All orders.
) t                                                    --> grp is a plain column.
GROUP BY grp                                           --> One group per run.
ORDER BY first_id;                                     --> In id order.
`,
  expected: `first_id | last_id
101 | 108
110 | 114
116 | 122`,
  window: { from: `SELECT order_id FROM orders`, calls: [{ fn: 'ROW_NUMBER()', over: 'ORDER BY order_id' }] },
  tryit: [{ q: 'The gaps instead: each missing range, with LEAD.', sql: `SELECT order_id + 1 AS gap_from, next_id - 1 AS gap_to FROM (SELECT order_id, LEAD(order_id) OVER (ORDER BY order_id) AS next_id FROM orders) t WHERE next_id > order_id + 1 ORDER BY gap_from;`, expected: `gap_from | gap_to\n109 | 109\n115 | 115` }],
});

SQ.add({
  id: 't5-sessions', group: 't5:islands', title: 'Sessionize events with a 30-minute timeout', level: 'hard',
  prompt: `<p>A <b>session</b> is a customer's run of events where each event follows the previous one by at most 30 minutes. For every customer, number their sessions and return <code>customer_id, session_no, started, ended, events</code>, ordered by customer and session.</p>`,
  idea: `<p>Sessionization is gaps-and-islands where the gap rule is a time threshold:</p>
    <ol><li><b>Flag</b> each event that starts a new session: no previous event, or the previous one (LAG) is more than 30 minutes earlier.</li>
    <li>A <b>running sum</b> of the flags numbers the sessions: it goes up by one at every session start.</li>
    <li><b>Group</b> by customer and session number.</li></ol>
    <p>Customer 1 visited again at 14:00 on 5 January, almost 4 hours after buying: a second session. Customer 7 came back 70 minutes after buying.</p>`,
  sql: String.raw`
WITH flagged AS (                                         --> Step 1: does this event start a session?
  SELECT customer_id, event_time,                         --> Every event of a known customer …
         CASE WHEN event_time - LAG(event_time) OVER (PARTITION BY customer_id ORDER BY event_time)  --> … time since their previous event …
                   <= INTERVAL '30 minutes' THEN 0 ELSE 1 END AS new_session  --> … 0 = same session; 1 = new (also when LAG is NULL).
  FROM events                                             --> All events …
  WHERE customer_id IS NOT NULL                           --> … except the anonymous one.
), numbered AS (                                          --> Step 2: running count of session starts.
  SELECT customer_id, event_time,                         --> Every event …
         SUM(new_session) OVER (PARTITION BY customer_id ORDER BY event_time ROWS UNBOUNDED PRECEDING) AS session_no  --> … gets the number of session starts so far.
  FROM flagged                                            --> Read step 1.
)
SELECT customer_id, session_no,                           --> Step 3: one row per session …
       MIN(event_time) AS started, MAX(event_time) AS ended,  --> … its first and last event …
       COUNT(*) AS events                                 --> … and how many events it had.
FROM numbered                                             --> Read step 2.
GROUP BY customer_id, session_no                          --> Collapse each session.
ORDER BY customer_id, session_no;                         --> In order.
`,
  expected: `customer_id | session_no | started | ended | events
1 | 1 | 2024-01-05 09:50:00 | 2024-01-05 10:15:00 | 4
1 | 2 | 2024-01-05 14:00:00 | 2024-01-05 14:00:00 | 1
1 | 3 | 2024-02-10 08:00:00 | 2024-02-10 08:30:00 | 3
2 | 1 | 2024-01-16 08:40:00 | 2024-01-16 09:00:00 | 5
3 | 1 | 2024-02-03 11:30:00 | 2024-02-03 12:00:00 | 3
4 | 1 | 2024-02-05 19:00:00 | 2024-02-05 19:20:00 | 3
5 | 1 | 2024-02-15 19:50:00 | 2024-02-15 20:05:00 | 2
6 | 1 | 2024-03-10 13:00:00 | 2024-03-10 13:30:00 | 2
7 | 1 | 2024-03-22 14:30:00 | 2024-03-22 15:00:00 | 3
7 | 2 | 2024-03-22 16:10:00 | 2024-03-22 16:10:00 | 1
9 | 1 | 2024-04-02 09:30:00 | 2024-04-02 10:00:00 | 2`,
  window: { from: `SELECT customer_id, event_time, CASE WHEN event_time - LAG(event_time) OVER (PARTITION BY customer_id ORDER BY event_time) <= INTERVAL '30 minutes' THEN 0 ELSE 1 END AS new_session FROM events WHERE customer_id IS NOT NULL`, calls: [
    { fn: 'SUM(new_session)', over: 'PARTITION BY customer_id ORDER BY event_time ROWS UNBOUNDED PRECEDING', label: 'running SUM of flags' },
    { fn: 'LAG(event_time)', over: 'PARTITION BY customer_id ORDER BY event_time', label: 'LAG(event_time)' }],
    note: 'The input rows already carry <code>new_session</code> (step 1); pick the second call to see where LAG found each previous event.' },
  mistakes: [`Flipping the test to <code>CASE WHEN gap &gt; INTERVAL '30 minutes' THEN 1 ELSE 0 END</code> gives each customer's first event 0 (the gap is NULL and NULL &gt; x is not TRUE). Grouping still works, but session numbers start at 0 and "number of sessions = SUM(flags)" comes out one short. Decide explicitly what a NULL gap means.`,
    `Without PARTITION BY in both windows, sessions run across customers.`],
  tryit: [{ q: 'Sessions per customer with a 10-minute timeout instead (customers 1–2).', sql: `WITH f AS (SELECT customer_id, event_time, CASE WHEN event_time - LAG(event_time) OVER (PARTITION BY customer_id ORDER BY event_time) <= INTERVAL '10 minutes' THEN 0 ELSE 1 END AS new_session FROM events WHERE customer_id IN (1, 2))\nSELECT customer_id, SUM(new_session) AS sessions FROM f GROUP BY customer_id ORDER BY customer_id;`, expected: `customer_id | sessions\n1 | 4\n2 | 1`, hint: 'Customer 1\'s 2024-02-10 visit is 20 minutes before the cart: with 10 minutes it splits.' }],
});

// ===================================================================== funnels and retention
SQ.add({
  id: 't5-funnel', group: 't5:funnel', title: 'An ordered conversion funnel: visit → view → cart → purchase', level: 'hard',
  prompt: `<p>Count the known customers who reached each step of the funnel <b>in order</b>: visited; then viewed after visiting; then carted after viewing; then purchased after carting. Return one row: <code>visited, viewed, carted, purchased</code>.</p>`,
  idea: `<p>Counting each event type separately is not a funnel: 7 customers purchased but only 3 ever carted (some bought straight from a view). A funnel requires each step to happen <b>after</b> the previous one.</p>
    <p>Collapse to one row per customer with the <b>first time</b> of each step (<code>MIN(…) FILTER</code>), then count customers whose times are in increasing order. A missing step is NULL, and any comparison with NULL is not TRUE, so the customer drops out of all later steps automatically.</p>`,
  sql: String.raw`
WITH f AS (                                                     --> Step 1: one row per customer.
  SELECT customer_id,                                           --> The customer …
         MIN(event_time) FILTER (WHERE event_type = 'visit')    AS v,  --> … first visit …
         MIN(event_time) FILTER (WHERE event_type = 'view')     AS vw, --> … first view …
         MIN(event_time) FILTER (WHERE event_type = 'cart')     AS c,  --> … first cart …
         MIN(event_time) FILTER (WHERE event_type = 'purchase') AS p   --> … first purchase (NULL if never).
  FROM events                                                   --> All events …
  WHERE customer_id IS NOT NULL                                 --> … of known customers.
  GROUP BY customer_id                                          --> Collapse per customer.
)
SELECT COUNT(v) AS visited,                                     --> Customers with a visit.
       COUNT(*) FILTER (WHERE vw > v) AS viewed,                --> … who viewed after it.
       COUNT(*) FILTER (WHERE c > vw AND vw > v) AS carted,     --> … then carted.
       COUNT(*) FILTER (WHERE p > c AND c > vw AND vw > v) AS purchased  --> … then purchased.
FROM f;                                                         --> One row for the whole funnel.
`,
  expected: `visited | viewed | carted | purchased
8 | 5 | 3 | 2`,
  wrong: [{ sql: `SELECT COUNT(DISTINCT customer_id) FILTER (WHERE event_type = 'visit') AS visited, COUNT(DISTINCT customer_id) FILTER (WHERE event_type = 'view') AS viewed, COUNT(DISTINCT customer_id) FILTER (WHERE event_type = 'cart') AS carted, COUNT(DISTINCT customer_id) FILTER (WHERE event_type = 'purchase') AS purchased FROM events WHERE customer_id IS NOT NULL;`, why: 'Each step is counted on its own, so "purchased" (7) is larger than "carted" (3). That is event reach, not a funnel.', expected: `visited | viewed | carted | purchased\n8 | 5 | 3 | 7` }],
  mistakes: [`Using first times can misjudge customers who repeat steps (a view after their first cart). For strict per-session funnels, sessionize first and run the funnel per session.`],
  dialects: [`<code>FILTER (WHERE …)</code> is PostgreSQL/SQLite/DuckDB. Elsewhere: <code>MIN(CASE WHEN event_type = 'visit' THEN event_time END)</code> and <code>SUM(CASE WHEN … THEN 1 ELSE 0 END)</code>.`],
  tryit: [{ q: 'Conversion rate of each step from the previous one, in percent.', sql: `WITH f AS (SELECT customer_id, MIN(event_time) FILTER (WHERE event_type = 'visit') AS v, MIN(event_time) FILTER (WHERE event_type = 'view') AS vw, MIN(event_time) FILTER (WHERE event_type = 'cart') AS c, MIN(event_time) FILTER (WHERE event_type = 'purchase') AS p FROM events WHERE customer_id IS NOT NULL GROUP BY customer_id), n AS (SELECT COUNT(v) AS s1, COUNT(*) FILTER (WHERE vw > v) AS s2, COUNT(*) FILTER (WHERE c > vw AND vw > v) AS s3, COUNT(*) FILTER (WHERE p > c AND c > vw AND vw > v) AS s4 FROM f)\nSELECT ROUND(100.0 * s2 / s1) AS view_pct, ROUND(100.0 * s3 / s2) AS cart_pct, ROUND(100.0 * s4 / s3) AS buy_pct FROM n;`, expected: `view_pct | cart_pct | buy_pct\n63 | 60 | 67` }],
});

SQ.add({
  id: 't5-retention', group: 't5:funnel', title: 'Monthly cohorts: who came back the next month?', level: 'hard',
  links: { lc: { n: 1645, slug: 'hopper-company-queries-ii', label: 'similar' } },
  prompt: `<p>Put each customer in the <b>cohort</b> of the month of their first order. For each cohort return <code>cohort, customers</code> and <code>back_next_month</code>: how many of them ordered again in the calendar month right after their first.</p>`,
  idea: `<p>Retention in three moves: reduce activity to <b>(customer, month)</b> pairs; attach each customer's <b>first month</b> with <code>MIN(month) OVER (PARTITION BY customer_id)</code> (a window, so every activity row keeps its own month); then count, per cohort, the customers with activity at cohort + 1 month.</p>`,
  sql: String.raw`
WITH m AS (                                                  --> Step 1: active months per customer.
  SELECT DISTINCT customer_id,                               --> Each customer …
         date_trunc('month', ordered_at)::date AS month      --> … and each month they ordered in, once.
  FROM orders                                                --> From all orders …
  WHERE customer_id IS NOT NULL                              --> … of known customers.
), c AS (                                                    --> Step 2: attach the cohort.
  SELECT customer_id, month,                                 --> Every active month …
         MIN(month) OVER (PARTITION BY customer_id) AS cohort  --> … with the customer's first month on the same row.
  FROM m                                                     --> Read step 1.
)
SELECT cohort,                                               --> One row per cohort.
       COUNT(DISTINCT customer_id) AS customers,             --> Cohort size.
       COUNT(DISTINCT customer_id) FILTER (WHERE month = cohort + INTERVAL '1 month') AS back_next_month  --> Active the month after.
FROM c                                                       --> Read step 2.
GROUP BY cohort                                              --> Per cohort.
ORDER BY cohort;                                             --> Chronological.
`,
  expected: `cohort | customers | back_next_month
2024-01-01 | 2 | 2
2024-02-01 | 2 | 1
2024-03-01 | 3 | 0
2024-04-01 | 2 | 0`,
  window: { from: `SELECT DISTINCT customer_id, date_trunc('month', ordered_at)::date AS month FROM orders WHERE customer_id IS NOT NULL`, calls: [{ fn: 'MIN(month)', over: 'PARTITION BY customer_id' }] },
  mistakes: [`Counting rows instead of DISTINCT customers double-counts anyone with several orders in a month (step 1 already removes that, but only because of DISTINCT).`,
    `"Came back within 30 days" and "ordered in the next calendar month" are different questions. Ask which one is meant.`],
  tryit: [{ q: 'The full cohort grid: customers active at each month offset (0, 1, 2 …) since their cohort.', sql: `WITH m AS (SELECT DISTINCT customer_id, date_trunc('month', ordered_at)::date AS month FROM orders WHERE customer_id IS NOT NULL), c AS (SELECT customer_id, month, MIN(month) OVER (PARTITION BY customer_id) AS cohort FROM m)\nSELECT cohort, (EXTRACT(YEAR FROM age(month, cohort)) * 12 + EXTRACT(MONTH FROM age(month, cohort)))::int AS month_offset, COUNT(*) AS active FROM c GROUP BY 1, 2 ORDER BY 1, 2;`, expected: `cohort | month_offset | active\n2024-01-01 | 0 | 2\n2024-01-01 | 1 | 2\n2024-01-01 | 5 | 1\n2024-02-01 | 0 | 2\n2024-02-01 | 1 | 1\n2024-02-01 | 2 | 1\n2024-03-01 | 0 | 3\n2024-03-01 | 3 | 1\n2024-04-01 | 0 | 2` }],
});

// ===================================================================== statistics and division
SQ.add({
  id: 't5-median', group: 't5:stats', title: 'Median salary per department (PERCENTILE_CONT vs AVG)', level: 'medium',
  links: { lc: { n: 569, slug: 'median-employee-salary', label: 'similar' } },
  prompt: `<p>For every department with at least two employees, return <code>dept, employees, avg_salary, median_salary</code> (both rounded to whole numbers), ordered by department.</p>`,
  idea: `<p><code>PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY salary)</code> is an <b>ordered-set aggregate</b>: it sorts the group and interpolates the middle value (the mean of the two middle values when the count is even). In Sales one high salary (Cara, 150000) pulls the average to 100000 while the median stays at 90000. That gap is why "typical" questions want the median.</p>`,
  sql: String.raw`
SELECT dept,                                                    --> One row per department.
       COUNT(*) AS employees,                                   --> Head count.
       ROUND(AVG(salary)) AS avg_salary,                        --> Mean: sensitive to one big salary.
       ROUND(PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY salary)::numeric) AS median_salary  --> Middle value, interpolated.
FROM employees                                                  --> All employees …
WHERE dept IS NOT NULL                                          --> … with a department.
GROUP BY dept                                                   --> Per department.
HAVING COUNT(*) >= 2                                            --> Skip one-person departments.
ORDER BY dept;                                                  --> Alphabetical.
`,
  expected: `dept | employees | avg_salary | median_salary
Eng | 5 | 129000 | 120000
Sales | 4 | 100000 | 90000`,
  mistakes: [`<code>PERCENTILE_DISC(0.5)</code> returns an actual value from the data (the first one at or above the 50% mark) instead of interpolating. For even counts the two can differ.`],
  dialects: [`PERCENTILE_CONT … WITHIN GROUP: PostgreSQL, Oracle, Snowflake, SQL Server (only as a <b>window</b> function: <code>PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY salary) OVER (PARTITION BY dept)</code>). MySQL has none: use the ROW_NUMBER/COUNT method (try it). BigQuery: <code>PERCENTILE_CONT(salary, 0.5) OVER ()</code> or <code>APPROX_QUANTILES</code>.`],
  tryit: [{ q: 'Median without a percentile function: average the middle row(s) found with ROW_NUMBER and COUNT.', sql: `SELECT dept, AVG(salary) AS median_salary FROM (SELECT dept, salary, ROW_NUMBER() OVER (PARTITION BY dept ORDER BY salary) AS rn, COUNT(*) OVER (PARTITION BY dept) AS n FROM employees WHERE dept IN ('Eng', 'Sales')) t WHERE rn IN ((n + 1) / 2, (n + 2) / 2) GROUP BY dept ORDER BY dept;`, expected: `dept | median_salary\nEng | 120000.000000000000\nSales | 90000.000000000000`, hint: 'Integer division: for n = 5 both expressions give 3; for n = 4 they give 2 and 3.' }],
});

SQ.add({
  id: 't5-division', group: 't5:stats', title: 'Customers who bought every electronics product (relational division)', level: 'hard',
  links: { lc: { n: 1045, slug: 'customers-who-bought-all-products', label: 'same pattern' } },
  prompt: `<p>Return the customers who have bought <b>every</b> product in the Electronics category (in any orders): <code>customer_id</code>.</p>`,
  idea: `<p>"For all" questions are <b>relational division</b>. The counting version: restrict to the target set, group by customer, and keep customers whose count of <b>distinct</b> products equals the size of the set. Electronics are Laptop, Mouse and Monitor; customer 1 bought two of them, customer 4 bought all three in one order.</p>`,
  sql: String.raw`
SELECT o.customer_id                                         --> Candidate customers …
FROM orders o                                                --> … from their orders …
JOIN order_items oi ON oi.order_id = o.order_id              --> … and the lines …
JOIN products p ON p.product_id = oi.product_id              --> … and the products on them.
WHERE p.category = 'Electronics'                             --> Only lines in the target set.
  AND o.customer_id IS NOT NULL                              --> Known customers only.
GROUP BY o.customer_id                                       --> One group per customer.
HAVING COUNT(DISTINCT p.product_id) =                        --> Distinct electronics they bought …
       (SELECT COUNT(*) FROM products WHERE category = 'Electronics');  --> … equals all electronics.
`,
  expected: `customer_id
4`,
  wrong: [{ sql: `SELECT o.customer_id FROM orders o JOIN order_items oi ON oi.order_id = o.order_id JOIN products p ON p.product_id = oi.product_id WHERE p.category = 'Electronics' AND o.customer_id IS NOT NULL GROUP BY o.customer_id HAVING COUNT(*) = 3;`, why: 'COUNT(*) counts order lines, not distinct products: customer 1 has three electronics lines (two laptops on different orders and a mouse) but only two different products.', expected: `customer_id\n1\n4` }],
  mistakes: [`Hard-coding 3 breaks the day a product is added; take the size of the set from a subquery.`],
  tryit: [{ q: 'The double NOT EXISTS version: customers for whom no electronics product exists that they did not buy.', sql: `SELECT c.customer_id FROM customers c WHERE NOT EXISTS (SELECT 1 FROM products p WHERE p.category = 'Electronics' AND NOT EXISTS (SELECT 1 FROM orders o JOIN order_items oi ON oi.order_id = o.order_id WHERE o.customer_id = c.customer_id AND oi.product_id = p.product_id));`, expected: `customer_id\n4`, hint: 'If the target set were empty, this version would return every customer ("for all" over nothing is true); the counting version would return none.' }],
});

// ===================================================================== growth and balances
SQ.add({
  id: 't5-mom-growth', group: 't5:growth', title: 'Month-over-month revenue growth, including a month with no orders', level: 'hard',
  prompt: `<p>For every month from January to June 2024 return <code>month, revenue</code> (0 when there were no orders), the previous month's revenue <code>prev</code>, and the growth in percent rounded to 1 decimal (<code>growth_pct</code>, NULL when there is no previous month or it was 0).</p>`,
  idea: `<p>LAG compares with the previous <b>row</b>, so a month without orders must still have a row: build the months with <code>generate_series</code> and LEFT JOIN the revenue, COALESCE to 0. Without that, June would be compared with April.</p>
    <p>Growth = (this − prev) / prev; <code>NULLIF(prev, 0)</code> turns a division by zero into NULL (June after an empty May).</p>`,
  sql: String.raw`
WITH months AS (                                                --> Step 1: the calendar.
  SELECT generate_series(DATE '2024-01-01', DATE '2024-06-01', INTERVAL '1 month')::date AS month  --> Jan … Jun, one row each.
), rev AS (                                                     --> Step 2: revenue per month that had orders.
  SELECT date_trunc('month', o.ordered_at)::date AS month,      --> The month …
         SUM(oi.qty * oi.unit_price) AS revenue                 --> … and its revenue.
  FROM orders o JOIN order_items oi ON oi.order_id = o.order_id --> From every order line …
  GROUP BY 1                                                    --> … per month.
), m AS (                                                       --> Step 3: every month, 0 if empty.
  SELECT months.month, COALESCE(rev.revenue, 0) AS revenue      --> Missing revenue becomes 0 …
  FROM months LEFT JOIN rev ON rev.month = months.month         --> … keeping every calendar month.
)
SELECT month, revenue,                                          --> Every month …
       LAG(revenue) OVER (ORDER BY month) AS prev,              --> … the month before …
       ROUND(100.0 * (revenue - LAG(revenue) OVER (ORDER BY month))  --> … the change …
             / NULLIF(LAG(revenue) OVER (ORDER BY month), 0), 1) AS growth_pct  --> … relative to it; NULL if it was 0.
FROM m                                                          --> Read step 3.
ORDER BY month;                                                 --> Chronological.
`,
  expected: `month | revenue | prev | growth_pct
2024-01-01 | 1540.00 | NULL | NULL
2024-02-01 | 2425.00 | 1540.00 | 57.5
2024-03-01 | 2630.00 | 2425.00 | 8.5
2024-04-01 | 1275.00 | 2630.00 | -51.5
2024-05-01 | 0 | 1275.00 | -100.0
2024-06-01 | 495.00 | 0 | NULL`,
  window: { from: `WITH months AS (SELECT generate_series(DATE '2024-01-01', DATE '2024-06-01', INTERVAL '1 month')::date AS month), rev AS (SELECT date_trunc('month', o.ordered_at)::date AS month, SUM(oi.qty * oi.unit_price) AS revenue FROM orders o JOIN order_items oi ON oi.order_id = o.order_id GROUP BY 1) SELECT months.month, COALESCE(rev.revenue, 0) AS revenue FROM months LEFT JOIN rev ON rev.month = months.month`, calls: [{ fn: 'LAG(revenue)', over: 'ORDER BY month' }] },
  wrong: [{ sql: `WITH rev AS (SELECT date_trunc('month', o.ordered_at)::date AS month, SUM(oi.qty * oi.unit_price) AS revenue FROM orders o JOIN order_items oi ON oi.order_id = o.order_id GROUP BY 1)\nSELECT month, revenue, LAG(revenue) OVER (ORDER BY month) AS prev FROM rev ORDER BY month;`, why: 'Without the calendar there is no May row, so June\'s "previous month" is April.', expected: `month | revenue | prev\n2024-01-01 | 1540.00 | NULL\n2024-02-01 | 2425.00 | 1540.00\n2024-03-01 | 2630.00 | 2425.00\n2024-04-01 | 1275.00 | 2630.00\n2024-06-01 | 495.00 | 1275.00` }],
  mistakes: [`Integer division: with integer revenue, <code>(a - b) / b</code> truncates to 0. Multiply by <code>100.0</code> first.`],
  tryit: [{ q: 'Year-to-date revenue next to each month (running SUM).', sql: `WITH rev AS (SELECT date_trunc('month', o.ordered_at)::date AS month, SUM(oi.qty * oi.unit_price) AS revenue FROM orders o JOIN order_items oi ON oi.order_id = o.order_id GROUP BY 1)\nSELECT month, revenue, SUM(revenue) OVER (ORDER BY month) AS ytd FROM rev ORDER BY month;`, expected: `month | revenue | ytd\n2024-01-01 | 1540.00 | 1540.00\n2024-02-01 | 2425.00 | 3965.00\n2024-03-01 | 2630.00 | 6595.00\n2024-04-01 | 1275.00 | 7870.00\n2024-06-01 | 495.00 | 8365.00` }],
});

SQ.add({
  id: 't5-headcount', group: 't5:growth', title: 'Running headcount and payroll after each hire (a balance over time)', level: 'easy',
  prompt: `<p>List the employees in hiring order with the <b>head count</b> and the <b>total payroll</b> of the company right after each hire: <code>hired_on, name, headcount, payroll</code>.</p>`,
  idea: `<p>A balance is a running sum of changes: every hire adds 1 to the head count and the salary to the payroll. <code>COUNT(*)</code> and <code>SUM(salary)</code> with <code>OVER (ORDER BY hired_on)</code> compute both in one pass. (With departures you would add −1 rows and sum signed amounts the same way.)</p>`,
  sql: String.raw`
SELECT hired_on, name,                                      --> Each hire, in order …
       COUNT(*) OVER (ORDER BY hired_on) AS headcount,      --> … how many people have been hired so far …
       SUM(salary) OVER (ORDER BY hired_on) AS payroll      --> … and their total salary.
FROM employees                                              --> All employees (nobody has left).
ORDER BY hired_on;                                          --> Chronological.
`,
  expected: `hired_on | name | headcount | payroll
2015-03-01 | Ada | 1 | 250000
2016-06-15 | Ben | 2 | 430000
2017-01-10 | Cara | 3 | 580000
2018-04-02 | Dev | 4 | 700000
2019-09-23 | Eli | 5 | 820000
2019-12-01 | Lou | 6 | 875000
2020-07-07 | Hana | 7 | 965000
2020-08-17 | Gus | 8 | 1095000
2021-02-01 | Fay | 9 | 1190000
2022-11-30 | Ivan | 10 | 1280000
2023-05-15 | Jo | 11 | 1350000
2024-01-08 | Kim | 12 | 1415000`,
  window: { from: `SELECT hired_on, name, salary FROM employees`, calls: [{ fn: 'SUM(salary)', over: 'ORDER BY hired_on' }, { fn: 'COUNT(*)', over: 'ORDER BY hired_on' }] },
  mistakes: [`Two hires on the same day would get the same (end-of-day) balance under the default RANGE frame. That is usually what a daily balance should show; use ROWS and a tie-breaker for a per-transaction balance.`],
  tryit: [{ q: 'Head count at the end of each year (last balance of the year).', sql: `SELECT EXTRACT(YEAR FROM hired_on)::int AS year, MAX(headcount) AS headcount FROM (SELECT hired_on, COUNT(*) OVER (ORDER BY hired_on) AS headcount FROM employees) t GROUP BY 1 ORDER BY 1;`, expected: `year | headcount\n2015 | 1\n2016 | 2\n2017 | 3\n2018 | 4\n2019 | 6\n2020 | 8\n2021 | 9\n2022 | 10\n2023 | 11\n2024 | 12` }],
});
