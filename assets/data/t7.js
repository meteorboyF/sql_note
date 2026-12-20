// Tier 7 — Internals & concurrency. Single-session lessons run live in PGlite. Concurrency needs
// several sessions, which PGlite cannot open, so those lessons carry `txns`: timelines recorded on
// a real PostgreSQL server by tools/txn.js and replayed there again by tools/verify.js.
const T7X = String.raw`
CREATE TABLE accounts (
  account_id int PRIMARY KEY,
  owner      text NOT NULL,
  balance    numeric(10,2) NOT NULL CHECK (balance >= 0),
  version    int NOT NULL DEFAULT 1          -- for optimistic locking
);
INSERT INTO accounts VALUES (1, 'Ana Silva', 500, 1), (2, 'Ben Okafor', 300, 1), (3, 'Chen Wei', 50, 1);
CREATE TABLE on_call (
  doctor  text PRIMARY KEY,
  on_call boolean NOT NULL                   -- rule: at least one doctor on call
);
INSERT INTO on_call VALUES ('Dr. Ada', true), ('Dr. Ben', true);
CREATE TABLE jobs (
  job_id int PRIMARY KEY,
  task   text NOT NULL,
  status text NOT NULL DEFAULT 'queued',     -- queued, running, done
  worker text
);
INSERT INTO jobs (job_id, task) VALUES (1, 'send invoice 101'), (2, 'send invoice 102'), (3, 'resize photo'), (4, 'email report');
CREATE TABLE page_views (
  product_id int,
  day        date,
  views      int NOT NULL,
  PRIMARY KEY (product_id, day)
);
INSERT INTO page_views VALUES (1, '2024-03-01', 5);`;

const T7 = { pipeline: false, join: false, extra: T7X, extraTitle: 'Extra tables for this tier <span class="muted small">· accounts, on_call, jobs, page_views</span>' };

// ===================================================================== ACID
SQ.add({ ...T7,
  id: 't7-transfer', group: 't7:ex', example: true, title: 'A money transfer as one transaction (atomicity) and the lost update', level: 'easy',
  prompt: `<p>Move 100.00 from account 1 to account 2 so that either both changes happen or neither does, then show all balances.</p>`,
  idea: `<p><b>ACID</b>: a transaction is <b>A</b>tomic (all or nothing), keeps the database <b>C</b>onsistent (constraints hold after it), runs <b>I</b>solated from others to the degree the isolation level promises, and is <b>D</b>urable once committed (it is in the write-ahead log, WAL, on disk before COMMIT returns).</p>
    <p>Wrap both UPDATEs in <code>BEGIN … COMMIT</code>. If anything fails in between, the whole transaction rolls back. Write the change <b>relative</b> to the current value (<code>balance = balance - 100</code>): the <b>Sessions</b> tab shows how reading a balance and writing back an absolute number loses another session's update.</p>`,
  sql: String.raw`
BEGIN;                                                              --> Start a transaction: nothing is visible to others until COMMIT.
UPDATE accounts SET balance = balance - 100 WHERE account_id = 1;   --> Take 100 from Ana (relative to the current value).
UPDATE accounts SET balance = balance + 100 WHERE account_id = 2;   --> Give 100 to Ben.
COMMIT;                                                             --> Both changes become visible (and durable) together.
SELECT account_id, owner, balance FROM accounts ORDER BY account_id; --> Check the result.
`,
  expected: `account_id | owner | balance
1 | Ana Silva | 400.00
2 | Ben Okafor | 400.00
3 | Chen Wei | 50.00`,
  wrong: [{ sql: `UPDATE accounts SET balance = balance + CASE account_id WHEN 2 THEN 100 WHEN 3 THEN -100 END WHERE account_id IN (2, 3);`, why: 'Chen only has 50.00: the CHECK (balance >= 0) constraint rejects the statement, and <b>neither</b> row changes. A single statement is always atomic; a transaction extends that to several statements.', error: 'violates check constraint' }],
  txns: [
    { label: 'Failed transfer rolls back', note: 'One session. A transfer from Chen (50.00) fails halfway; see what happens to the half that succeeded.', summary: 'Ben\'s +100 was undone: the failed statement aborted the transaction, and COMMIT on an aborted transaction is a ROLLBACK.',
      steps: [
        { s: 1, sql: `BEGIN;`, note: 'Start a transaction.' },
        { s: 1, sql: `UPDATE accounts SET balance = balance + 100 WHERE account_id = 2;`, note: 'Give Ben 100 first. This succeeds (inside the transaction).' },
        { s: 1, sql: `UPDATE accounts SET balance = balance - 100 WHERE account_id = 3;`, note: 'Take 100 from Chen, who has 50: the CHECK constraint fails.' },
        { s: 1, sql: `SELECT balance FROM accounts WHERE account_id = 2;`, note: 'After an error PostgreSQL refuses every statement until the transaction ends.' },
        { s: 1, sql: `COMMIT;`, note: 'Committing an aborted transaction rolls it back. Look at the command tag.' },
        { s: 1, sql: `SELECT account_id, balance FROM accounts ORDER BY account_id;`, note: 'Ben is back at 300: all or nothing.' }],
      recorded: {"pg":"18.7","steps":[{"out":"BEGIN"},{"out":"UPDATE 1"},{"out":"ERROR:  new row for relation \"accounts\" violates check constraint \"accounts_balance_check\""},{"out":"ERROR:  current transaction is aborted, commands ignored until end of transaction block"},{"out":"ROLLBACK"},{"out":"account_id | balance\n1 | 500.00\n2 | 300.00\n3 | 50.00"}]} },
    { label: 'Lost update (read, then write a number)', note: 'Two sessions withdraw from Ana\'s 500.00 at the same time, the way a naive application does it: read the balance, compute the new one in code, write it back.', summary: 'Ana should have 350 (500 − 100 − 50) but has 450: T1\'s withdrawal was overwritten. READ COMMITTED does not prevent this.',
      steps: [
        { s: 1, sql: `BEGIN;`, note: 'T1 starts (default isolation: READ COMMITTED).' },
        { s: 2, sql: `BEGIN;`, note: 'T2 starts.' },
        { s: 1, sql: `SELECT balance FROM accounts WHERE account_id = 1;`, note: 'T1 reads 500 and will withdraw 100.' },
        { s: 2, sql: `SELECT balance FROM accounts WHERE account_id = 1;`, note: 'T2 also reads 500 and will withdraw 50.' },
        { s: 1, sql: `UPDATE accounts SET balance = 400 WHERE account_id = 1;`, note: 'T1 writes its computed result, 500 − 100. The row is now locked by T1.' },
        { s: 2, sql: `UPDATE accounts SET balance = 450 WHERE account_id = 1;`, note: 'T2 writes 500 − 50 and must wait for T1\'s row lock.' },
        { s: 1, sql: `COMMIT;`, note: 'T1 commits 400; T2\'s UPDATE can now proceed and overwrites it.' },
        { s: 2, sql: `COMMIT;`, note: 'T2 commits 450.' },
        { s: 1, sql: `SELECT balance FROM accounts WHERE account_id = 1;`, note: 'The 100 withdrawal is lost.' }],
      recorded: {"pg":"18.7","steps":[{"out":"BEGIN"},{"out":"BEGIN"},{"out":"balance\n500.00"},{"out":"balance\n500.00"},{"out":"UPDATE 1"},{"blocked":true,"out":"UPDATE 1","released":6},{"out":"COMMIT"},{"out":"COMMIT"},{"out":"balance\n450.00"}]} },
    { label: 'Fixed: relative UPDATE', note: 'Same race, but each session writes balance = balance − x in one statement.', summary: '350: after T1 commits, T2\'s blocked UPDATE re-reads the row\'s new version (400) and subtracts from that. Alternatives: SELECT … FOR UPDATE before computing, or optimistic locking with a version column.',
      steps: [
        { s: 1, sql: `BEGIN;`, note: 'T1 starts.' },
        { s: 2, sql: `BEGIN;`, note: 'T2 starts.' },
        { s: 1, sql: `UPDATE accounts SET balance = balance - 100 WHERE account_id = 1;`, note: 'T1 subtracts 100 from whatever the balance is.' },
        { s: 2, sql: `UPDATE accounts SET balance = balance - 50 WHERE account_id = 1;`, note: 'T2 waits for T1\'s row lock.' },
        { s: 1, sql: `COMMIT;`, note: 'T1 commits; T2 re-evaluates its UPDATE against the committed row (400).' },
        { s: 2, sql: `COMMIT;`, note: 'T2 commits.' },
        { s: 1, sql: `SELECT balance FROM accounts WHERE account_id = 1;`, note: 'Both withdrawals counted.' }],
      recorded: {"pg":"18.7","steps":[{"out":"BEGIN"},{"out":"BEGIN"},{"out":"UPDATE 1"},{"blocked":true,"out":"UPDATE 1","released":4},{"out":"COMMIT"},{"out":"COMMIT"},{"out":"balance\n350.00"}]} }],
  mistakes: [`Autocommit: outside BEGIN … COMMIT every statement is its own transaction, so two separate UPDATEs can be half-applied if the second fails or the app crashes between them.`,
    `Long transactions hold locks and keep old row versions alive (VACUUM cannot remove them). Keep transactions short; never wait for user input inside one.`],
  dialects: [`SQL Server: <code>BEGIN TRANSACTION … COMMIT</code>, and by default an error does <b>not</b> abort the transaction unless <code>SET XACT_ABORT ON</code>. MySQL: InnoDB is transactional, MyISAM is not; <code>START TRANSACTION</code>. Oracle: a transaction starts implicitly; DDL commits it.`],
  tryit: [{ q: 'Move 30.00 from Chen to Ana in one transaction and show the total of all balances (it must not change).', sql: `BEGIN; UPDATE accounts SET balance = balance - 30 WHERE account_id = 3; UPDATE accounts SET balance = balance + 30 WHERE account_id = 1; COMMIT; SELECT SUM(balance) AS total FROM accounts;`, expected: `total\n850.00` }],
});

// ===================================================================== isolation levels
SQ.add({ ...T7,
  id: 't7-read-phenomena', group: 't7:iso', title: 'Isolation levels: non-repeatable reads, no dirty reads, serialization failures', level: 'medium',
  prompt: `<p>Report the total of all balances. Then watch the same report inside a transaction while another session changes data, under different isolation levels.</p>`,
  idea: `<div class="table-scroll"><table class="tbl"><tr><th>Level</th><th>Dirty read</th><th>Non-repeatable read</th><th>Phantom</th><th>In PostgreSQL</th></tr>
    <tr><td>READ UNCOMMITTED</td><td>allowed by the standard</td><td>yes</td><td>yes</td><td>behaves as READ COMMITTED: never dirty</td></tr>
    <tr><td>READ COMMITTED (default)</td><td>no</td><td>yes</td><td>yes</td><td>each <b>statement</b> sees a fresh snapshot</td></tr>
    <tr><td>REPEATABLE READ</td><td>no</td><td>no</td><td>allowed by the standard</td><td>one snapshot per <b>transaction</b>; no phantoms either; updating a row changed since the snapshot fails</td></tr>
    <tr><td>SERIALIZABLE</td><td>no</td><td>no</td><td>no</td><td>as if transactions ran one at a time; may abort with a serialization failure: retry</td></tr></table></div>`,
  sql: String.raw`
SELECT SUM(balance) AS total     --> One number …
FROM accounts;                   --> … over all accounts.
`,
  expected: `total
850.00`,
  txns: [
    { label: 'READ COMMITTED: non-repeatable read', note: 'T1 runs the same report twice in one transaction; T2 deposits in between.', summary: 'Same query, same transaction, two answers (850 then 950): each statement takes a new snapshot under READ COMMITTED.',
      steps: [
        { s: 1, sql: `BEGIN;`, note: 'T1 starts in READ COMMITTED.' },
        { s: 1, sql: `SELECT SUM(balance) AS total FROM accounts;`, note: 'First read: 850.' },
        { s: 2, sql: `UPDATE accounts SET balance = balance + 100 WHERE account_id = 3;`, note: 'T2 deposits 100 for Chen, in autocommit mode (committed at once).' },
        { s: 1, sql: `SELECT SUM(balance) AS total FROM accounts;`, note: 'Second read in the same transaction sees T2\'s committed change.' },
        { s: 1, sql: `COMMIT;`, note: 'End of T1.' }],
      recorded: {"pg":"18.7","steps":[{"out":"BEGIN"},{"out":"total\n850.00"},{"out":"UPDATE 1"},{"out":"total\n950.00"},{"out":"COMMIT"}]} },
    { label: 'REPEATABLE READ: stable snapshot', note: 'The same scenario under REPEATABLE READ.', summary: 'Both reads return 850: the snapshot is taken at the first query and kept for the whole transaction. After COMMIT, a new statement sees 950.',
      steps: [
        { s: 1, sql: `BEGIN ISOLATION LEVEL REPEATABLE READ;`, note: 'T1 starts in REPEATABLE READ.' },
        { s: 1, sql: `SELECT SUM(balance) AS total FROM accounts;`, note: 'The snapshot is taken here: 850.' },
        { s: 2, sql: `UPDATE accounts SET balance = balance + 100 WHERE account_id = 3;`, note: 'T2 deposits 100 and commits (autocommit). It is not blocked: readers never block writers.' },
        { s: 1, sql: `SELECT SUM(balance) AS total FROM accounts;`, note: 'Still 850: T1 keeps reading its snapshot.' },
        { s: 1, sql: `COMMIT;`, note: 'End of T1.' },
        { s: 1, sql: `SELECT SUM(balance) AS total FROM accounts;`, note: 'A new transaction: 950.' }],
      recorded: {"pg":"18.7","steps":[{"out":"BEGIN"},{"out":"total\n850.00"},{"out":"UPDATE 1"},{"out":"total\n850.00"},{"out":"COMMIT"},{"out":"total\n950.00"}]} },
    { label: 'READ UNCOMMITTED: still no dirty read', note: 'T2 changes a balance but has not committed. Can T1 see it?', summary: 'No: PostgreSQL treats READ UNCOMMITTED as READ COMMITTED. Uncommitted changes are never visible to other sessions. (SQL Server and MySQL do allow dirty reads at this level.)',
      steps: [
        { s: 2, sql: `BEGIN;`, note: 'T2 starts.' },
        { s: 2, sql: `UPDATE accounts SET balance = 0 WHERE account_id = 1;`, note: 'T2 sets Ana to 0, not committed.' },
        { s: 1, sql: `BEGIN ISOLATION LEVEL READ UNCOMMITTED;`, note: 'T1 asks for the weakest level.' },
        { s: 1, sql: `SELECT balance FROM accounts WHERE account_id = 1;`, note: 'T1 still sees the committed value, 500.' },
        { s: 2, sql: `ROLLBACK;`, note: 'T2 changes its mind. A dirty read would have shown a value that never existed.' },
        { s: 1, sql: `COMMIT;`, note: 'End of T1.' }],
      recorded: {"pg":"18.7","steps":[{"out":"BEGIN"},{"out":"UPDATE 1"},{"out":"BEGIN"},{"out":"balance\n500.00"},{"out":"ROLLBACK"},{"out":"COMMIT"}]} },
    { label: 'REPEATABLE READ: concurrent update fails', note: 'T1 (REPEATABLE READ) wants to update a row that T2 changed after T1\'s snapshot.', summary: 'Instead of silently overwriting T2\'s change (a lost update), PostgreSQL aborts T1 with a serialization error. The application must retry the whole transaction.',
      steps: [
        { s: 1, sql: `BEGIN ISOLATION LEVEL REPEATABLE READ;`, note: 'T1 starts.' },
        { s: 1, sql: `SELECT balance FROM accounts WHERE account_id = 1;`, note: 'Snapshot taken: 500.' },
        { s: 2, sql: `UPDATE accounts SET balance = balance - 50 WHERE account_id = 1;`, note: 'T2 withdraws 50 and commits.' },
        { s: 1, sql: `UPDATE accounts SET balance = balance - 100 WHERE account_id = 1;`, note: 'T1 tries to update the same row, which changed after its snapshot.' },
        { s: 1, sql: `ROLLBACK;`, note: 'T1 must roll back (and the app retries).' }],
      recorded: {"pg":"18.7","steps":[{"out":"BEGIN"},{"out":"balance\n500.00"},{"out":"UPDATE 1"},{"out":"ERROR:  could not serialize access due to concurrent update"},{"out":"ROLLBACK"}]} }],
  mistakes: [`Assuming REPEATABLE READ or SERIALIZABLE "just works": both can abort transactions (SQLSTATE 40001), and code must retry them.`],
  dialects: [`Defaults: PostgreSQL, SQL Server and Oracle use READ COMMITTED; <b>MySQL InnoDB uses REPEATABLE READ</b> (with gap locks against phantoms). SQL Server's RCSI / SNAPSHOT options give PostgreSQL-like MVCC reads. Oracle has no REPEATABLE READ; its SERIALIZABLE is snapshot isolation.`],
  tryit: [{ q: 'Which isolation level is this session using?', sql: `SELECT current_setting('transaction_isolation') AS level;`, expected: `level\nread committed` }],
});

SQ.add({ ...T7,
  id: 't7-write-skew', group: 't7:iso', title: 'Write skew: two doctors go off call at once', level: 'hard',
  prompt: `<p>A doctor may leave the on-call list only if <b>at least one other</b> doctor stays on call. Write the statement that takes Dr. Ada off call when that rule allows it, returning the changed row.</p>`,
  idea: `<p>Alone, the statement is correct. Concurrently, two doctors run it at the same time: each one checks that the <b>other</b> is still on call, each updates <b>its own</b> row, and both succeed. Nobody is on call. No row was written by both, so there is no lock conflict: this anomaly is called <b>write skew</b>, and REPEATABLE READ (snapshot isolation) does not prevent it.</p>
    <p>SERIALIZABLE does: PostgreSQL tracks what each transaction read and aborts one of them. Other fixes: lock the rows you base the decision on (<code>SELECT … FOR UPDATE</code> on both doctors), or turn the rule into a constraint.</p>`,
  sql: String.raw`
UPDATE on_call SET on_call = false                           --> Take a doctor off call …
WHERE doctor = 'Dr. Ada'                                     --> … Dr. Ada …
  AND (SELECT COUNT(*) FROM on_call WHERE on_call) >= 2      --> … only if someone else would remain.
RETURNING doctor, on_call;                                   --> Show what changed.
`,
  expected: `doctor | on_call
Dr. Ada | false`,
  txns: [
    { label: 'REPEATABLE READ: write skew', note: 'Both doctors go off call at the same time under REPEATABLE READ.', summary: 'Both updates succeeded and nobody is on call: each transaction saw two doctors on call in its snapshot, and they wrote different rows.',
      steps: [
        { s: 1, sql: `BEGIN ISOLATION LEVEL REPEATABLE READ;`, note: 'Dr. Ada\'s transaction.' },
        { s: 2, sql: `BEGIN ISOLATION LEVEL REPEATABLE READ;`, note: 'Dr. Ben\'s transaction.' },
        { s: 1, sql: `SELECT COUNT(*) AS on_call FROM on_call WHERE on_call;`, note: 'Ada checks: 2 on call, so she may leave.' },
        { s: 2, sql: `SELECT COUNT(*) AS on_call FROM on_call WHERE on_call;`, note: 'Ben checks: 2 on call, so he may leave.' },
        { s: 1, sql: `UPDATE on_call SET on_call = false WHERE doctor = 'Dr. Ada';`, note: 'Ada updates her row.' },
        { s: 2, sql: `UPDATE on_call SET on_call = false WHERE doctor = 'Dr. Ben';`, note: 'Ben updates his row: a different row, so no waiting.' },
        { s: 1, sql: `COMMIT;`, note: 'Ada commits.' },
        { s: 2, sql: `COMMIT;`, note: 'Ben commits too.' },
        { s: 1, sql: `SELECT * FROM on_call ORDER BY doctor;`, note: 'The rule is broken.' }],
      recorded: {"pg":"18.7","steps":[{"out":"BEGIN"},{"out":"BEGIN"},{"out":"on_call\n2"},{"out":"on_call\n2"},{"out":"UPDATE 1"},{"out":"UPDATE 1"},{"out":"COMMIT"},{"out":"COMMIT"},{"out":"doctor | on_call\nDr. Ada | f\nDr. Ben | f"}]} },
    { label: 'SERIALIZABLE: one is aborted', note: 'The same two transactions under SERIALIZABLE.', summary: 'The second COMMIT fails with a serialization failure: there is no serial order in which both checks would have passed. Ben\'s transaction is rolled back; retried, it would see only one doctor on call and not leave.',
      steps: [
        { s: 1, sql: `BEGIN ISOLATION LEVEL SERIALIZABLE;`, note: 'Ada\'s transaction.' },
        { s: 2, sql: `BEGIN ISOLATION LEVEL SERIALIZABLE;`, note: 'Ben\'s transaction.' },
        { s: 1, sql: `SELECT COUNT(*) AS on_call FROM on_call WHERE on_call;`, note: 'Ada checks: 2.' },
        { s: 2, sql: `SELECT COUNT(*) AS on_call FROM on_call WHERE on_call;`, note: 'Ben checks: 2.' },
        { s: 1, sql: `UPDATE on_call SET on_call = false WHERE doctor = 'Dr. Ada';`, note: 'Ada updates.' },
        { s: 2, sql: `UPDATE on_call SET on_call = false WHERE doctor = 'Dr. Ben';`, note: 'Ben updates.' },
        { s: 1, sql: `COMMIT;`, note: 'Ada commits first and wins.' },
        { s: 2, sql: `COMMIT;`, note: 'Ben\'s commit is refused.' },
        { s: 1, sql: `SELECT * FROM on_call ORDER BY doctor;`, note: 'Ben is still on call.' }],
      recorded: {"pg":"18.7","steps":[{"out":"BEGIN"},{"out":"BEGIN"},{"out":"on_call\n2"},{"out":"on_call\n2"},{"out":"UPDATE 1"},{"out":"UPDATE 1"},{"out":"COMMIT"},{"out":"ERROR:  could not serialize access due to read/write dependencies among transactions"},{"out":"doctor | on_call\nDr. Ada | f\nDr. Ben | t"}]} }],
  mistakes: [`Check-then-act across separate statements (SELECT, then decide in the app, then UPDATE) has the same problem under READ COMMITTED and REPEATABLE READ.`],
  dialects: [`SQL Server SERIALIZABLE uses range locks (blocking instead of aborting); MySQL SERIALIZABLE turns plain SELECTs into locking reads. Oracle's SERIALIZABLE is snapshot isolation and <b>allows</b> write skew.`],
  tryit: [{ q: 'The locking fix in one statement: lock both doctors\' rows first. Which rows does it lock?', sql: `SELECT doctor FROM on_call WHERE on_call ORDER BY doctor FOR UPDATE;`, expected: `doctor\nDr. Ada\nDr. Ben`, hint: 'In a transaction, a second session running the same SELECT … FOR UPDATE waits until the first commits, then re-checks.' }],
});

// ===================================================================== MVCC
SQ.add({ ...T7,
  id: 't7-mvcc', group: 't7:mvcc', title: 'MVCC: an UPDATE writes a new row version', level: 'medium',
  prompt: `<p>Deposit 10.00 for account 3, then list every account with its physical location <code>ctid</code> (page, slot). What happened to the updated row's location?</p>`,
  idea: `<p>PostgreSQL never changes a row in place. An UPDATE writes a <b>new version</b> of the row (here in slot 4 of page 0) and marks the old one as deleted by this transaction (its <code>xmax</code>). Each version carries <code>xmin</code> (the transaction that created it) and <code>xmax</code> (the one that deleted it); a snapshot decides which versions it may see. That is <b>MVCC</b> (multi-version concurrency control): readers see old versions instead of waiting for writers.</p>
    <p>Dead versions stay in the table until <b>VACUUM</b> (normally autovacuum) marks their space reusable. Heavy updates without enough vacuuming cause table <b>bloat</b>.</p>`,
  sql: String.raw`
UPDATE accounts SET balance = balance + 10 WHERE account_id = 3;  --> Writes a new version of Chen's row.
SELECT ctid, account_id, balance                                  --> Physical location of each visible row …
FROM accounts                                                     --> … in the accounts table …
ORDER BY account_id;                                              --> … by id.
`,
  expected: `ctid | account_id | balance
(0,1) | 1 | 500.00
(0,2) | 2 | 300.00
(0,4) | 3 | 60.00`,
  demos: [{ label: 'xmin / xmax: which transaction wrote each version', sql: `SELECT xmin, xmax, ctid, account_id, balance FROM accounts ORDER BY account_id;`, after: true, note: 'The updated row has a newer xmin than the others. (Transaction numbers differ on every run, so they are not in the expected output.)' }],
  txns: [{ label: 'Readers do not block writers', note: 'T1 reads Chen\'s balance under REPEATABLE READ while T2 updates it.', summary: 'T2 was never blocked, and T1 kept seeing the old version (50) until it finished: two versions of the row existed at the same time.',
    steps: [
      { s: 1, sql: `BEGIN ISOLATION LEVEL REPEATABLE READ;`, note: 'T1 starts.' },
      { s: 1, sql: `SELECT ctid, balance FROM accounts WHERE account_id = 3;`, note: 'T1 sees version (0,3) with 50.' },
      { s: 2, sql: `UPDATE accounts SET balance = 999 WHERE account_id = 3;`, note: 'T2 writes a new version and commits at once.' },
      { s: 2, sql: `SELECT ctid, balance FROM accounts WHERE account_id = 3;`, note: 'T2 sees the new version in a new slot.' },
      { s: 1, sql: `SELECT ctid, balance FROM accounts WHERE account_id = 3;`, note: 'T1 still sees the old version: it is not deleted, just invisible to newer snapshots.' },
      { s: 1, sql: `COMMIT;`, note: 'Once no transaction can still see the old version, VACUUM may reclaim it.' }],
    recorded: {"pg":"18.7","steps":[{"out":"BEGIN"},{"out":"ctid | balance\n(0,3) | 50.00"},{"out":"UPDATE 1"},{"out":"ctid | balance\n(0,4) | 999.00"},{"out":"ctid | balance\n(0,3) | 50.00"},{"out":"COMMIT"}]} }],
  mistakes: [`"UPDATE is cheaper than DELETE + INSERT" is not really true in PostgreSQL: both leave a dead version behind. HOT updates (no indexed column changed, room on the page) at least avoid touching the indexes.`],
  dialects: [`Oracle and MySQL InnoDB also use MVCC, but update rows in place and keep old versions in an undo log; SQL Server uses locking by default and row versions in tempdb with snapshot isolation.`],
  tryit: [{ q: 'Delete account 3, then count rows. Is the space free yet?', sql: `DELETE FROM accounts WHERE account_id = 3; SELECT COUNT(*) AS visible_rows FROM accounts;`, expected: `visible_rows\n2`, hint: 'The row is invisible, but its space stays occupied until VACUUM processes the table.' }],
});

// ===================================================================== locking
SQ.add({ ...T7,
  id: 't7-skip-locked', group: 't7:lock', title: 'A job queue with FOR UPDATE SKIP LOCKED', level: 'hard',
  prompt: `<p>Several workers take jobs from the <code>jobs</code> table. Write the statement a worker (<code>'w1'</code>) runs to claim the oldest queued job and mark it running, returning <code>job_id, task</code>, so that two workers never get the same job and never wait for each other.</p>`,
  idea: `<p><b>Pessimistic locking</b>: <code>SELECT … FOR UPDATE</code> locks the rows it returns until the transaction ends; anyone else who wants to lock or update them waits. For a queue, waiting is wasteful: <code>SKIP LOCKED</code> makes the second worker simply skip rows already locked and take the next one.</p>
    <p>The Sessions tab compares the two. Without SKIP LOCKED the second worker gets the right job in the end, but only after <b>waiting</b> for the first worker's whole transaction: the workers effectively run one at a time.</p>`,
  sql: String.raw`
UPDATE jobs SET status = 'running', worker = 'w1'       --> Claim a job for worker w1 …
WHERE job_id = (                                        --> … namely the job chosen by the subquery:
  SELECT job_id FROM jobs                               --> from the jobs …
  WHERE status = 'queued'                               --> … still queued …
  ORDER BY job_id LIMIT 1                               --> … the oldest one …
  FOR UPDATE SKIP LOCKED                                --> … locked, skipping any another worker holds.
)
RETURNING job_id, task;                                 --> Which job we got.
`,
  expected: `job_id | task
1 | send invoice 101`,
  txns: [
    { label: 'FOR UPDATE: the second worker waits', note: 'Two workers claim a job inside transactions, with FOR UPDATE but without SKIP LOCKED.', summary: 'W2 had to wait for W1\'s whole transaction. When W1 committed, PostgreSQL re-checked the row W2 was waiting for (job 1, no longer queued) and W2 went on to claim job 2. Correct, but the workers were serialised.',
      steps: [
        { s: 1, sql: `BEGIN;`, note: 'Worker 1 starts.' },
        { s: 1, sql: `UPDATE jobs SET status = 'running', worker = 'w1' WHERE job_id = (SELECT job_id FROM jobs WHERE status = 'queued' ORDER BY job_id LIMIT 1 FOR UPDATE) RETURNING job_id;`, note: 'W1 locks and claims job 1.' },
        { s: 2, sql: `BEGIN;`, note: 'Worker 2 starts.' },
        { s: 2, sql: `UPDATE jobs SET status = 'running', worker = 'w2' WHERE job_id = (SELECT job_id FROM jobs WHERE status = 'queued' ORDER BY job_id LIMIT 1 FOR UPDATE) RETURNING job_id;`, note: 'W2 also wants job 1 and waits for W1\'s lock.' },
        { s: 1, sql: `COMMIT;`, note: 'W1 commits; W2 wakes up, re-checks job 1 (now running) and moves on to job 2.' },
        { s: 2, sql: `COMMIT;`, note: 'W2 commits its claim on job 2.' }],
      recorded: {"pg":"18.7","steps":[{"out":"BEGIN"},{"out":"job_id\n1\nUPDATE 1"},{"out":"BEGIN"},{"blocked":true,"out":"job_id\n2\nUPDATE 1","released":4},{"out":"COMMIT"},{"out":"COMMIT"}]} },
    { label: 'SKIP LOCKED: no waiting', note: 'The same with SKIP LOCKED.', summary: 'W2 skipped the locked job 1 and claimed job 2 immediately: no waiting, no double processing.',
      steps: [
        { s: 1, sql: `BEGIN;`, note: 'Worker 1 starts.' },
        { s: 1, sql: `UPDATE jobs SET status = 'running', worker = 'w1' WHERE job_id = (SELECT job_id FROM jobs WHERE status = 'queued' ORDER BY job_id LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING job_id;`, note: 'W1 claims job 1.' },
        { s: 2, sql: `BEGIN;`, note: 'Worker 2 starts.' },
        { s: 2, sql: `UPDATE jobs SET status = 'running', worker = 'w2' WHERE job_id = (SELECT job_id FROM jobs WHERE status = 'queued' ORDER BY job_id LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING job_id;`, note: 'W2 skips the locked job 1 and takes job 2.' },
        { s: 1, sql: `COMMIT;`, note: 'W1 commits.' },
        { s: 2, sql: `COMMIT;`, note: 'W2 commits.' },
        { s: 1, sql: `SELECT job_id, status, worker FROM jobs ORDER BY job_id;`, note: 'Two jobs claimed by two workers.' }],
      recorded: {"pg":"18.7","steps":[{"out":"BEGIN"},{"out":"job_id\n1\nUPDATE 1"},{"out":"BEGIN"},{"out":"job_id\n2\nUPDATE 1"},{"out":"COMMIT"},{"out":"COMMIT"},{"out":"job_id | status | worker\n1 | running | w1\n2 | running | w2\n3 | queued | NULL\n4 | queued | NULL"}]} },
    { label: 'Optimistic locking with a version column', note: 'No locks held while the user thinks: each writer checks that the version it read is still current.', summary: 'T2\'s update matched no row (UPDATE 0) because the version had moved on: the application detects the conflict and reloads instead of overwriting T1\'s change.',
      steps: [
        { s: 1, sql: `SELECT balance, version FROM accounts WHERE account_id = 2;`, note: 'T1 reads Ben\'s row: version 1.' },
        { s: 2, sql: `SELECT balance, version FROM accounts WHERE account_id = 2;`, note: 'T2 reads the same version 1.' },
        { s: 1, sql: `UPDATE accounts SET balance = 250, version = version + 1 WHERE account_id = 2 AND version = 1;`, note: 'T1 saves, only if the version is still 1. It is: UPDATE 1, version becomes 2.' },
        { s: 2, sql: `UPDATE accounts SET balance = 280, version = version + 1 WHERE account_id = 2 AND version = 1;`, note: 'T2 saves with the version it read (1). No row matches any more.' },
        { s: 1, sql: `SELECT balance, version FROM accounts WHERE account_id = 2;`, note: 'T1\'s change survived.' }],
      recorded: {"pg":"18.7","steps":[{"out":"balance | version\n300.00 | 1"},{"out":"balance | version\n300.00 | 1"},{"out":"UPDATE 1"},{"out":"UPDATE 0"},{"out":"balance | version\n250.00 | 2"}]} }],
  mistakes: [`Forgetting the transaction: the row lock is released at the end of the statement in autocommit mode, so lock, work and mark done must be one transaction (or the UPDATE … RETURNING claim above, which is atomic on its own).`],
  dialects: [`SKIP LOCKED: PostgreSQL 9.5+, MySQL 8.0+, Oracle. SQL Server: <code>WITH (UPDLOCK, READPAST, ROWLOCK)</code> table hints.`],
  tryit: [{ q: 'Worker w2 claims the next job after w1 (run both claims in one go).', sql: `UPDATE jobs SET status = 'running', worker = 'w1' WHERE job_id = (SELECT job_id FROM jobs WHERE status = 'queued' ORDER BY job_id LIMIT 1 FOR UPDATE SKIP LOCKED); UPDATE jobs SET status = 'running', worker = 'w2' WHERE job_id = (SELECT job_id FROM jobs WHERE status = 'queued' ORDER BY job_id LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING job_id, task;`, expected: `job_id | task\n2 | send invoice 102` }],
});

SQ.add({ ...T7,
  id: 't7-deadlock', group: 't7:lock', title: 'Deadlock, and preventing it by locking in a fixed order', level: 'medium',
  prompt: `<p>Before transferring between accounts 1 and 2, lock both rows in a way that cannot deadlock with another transfer between the same accounts in the opposite direction. Return the locked rows.</p>`,
  idea: `<p>A <b>deadlock</b>: T1 holds a lock on A and waits for B; T2 holds B and waits for A. Neither can proceed. PostgreSQL checks for cycles after <code>deadlock_timeout</code> (1 s by default) and aborts one transaction with "deadlock detected".</p>
    <p>Prevention: every transaction acquires its locks <b>in the same order</b> (for example by primary key). Then the second transaction waits for the first instead of forming a cycle. <code>SELECT … ORDER BY id FOR UPDATE</code> does that in one statement.</p>`,
  sql: String.raw`
SELECT account_id, balance            --> The two rows involved …
FROM accounts                         --> … from accounts …
WHERE account_id IN (1, 2)            --> … both sides of the transfer …
ORDER BY account_id                   --> … always in id order …
FOR UPDATE;                           --> … locked until the transaction ends.
`,
  expected: `account_id | balance
1 | 500.00
2 | 300.00`,
  txns: [
    { label: 'Opposite order: deadlock', note: 'T1 transfers 1 → 2, T2 transfers 2 → 1, each updating its source account first.', summary: 'PostgreSQL detected the cycle and aborted T2 ("deadlock detected"); its COMMIT became a ROLLBACK. T1 finished. Applications must catch this error and retry.',
      steps: [
        { s: 1, sql: `BEGIN;`, note: 'T1: transfer from 1 to 2.' },
        { s: 2, sql: `BEGIN;`, note: 'T2: transfer from 2 to 1.' },
        { s: 1, sql: `UPDATE accounts SET balance = balance - 10 WHERE account_id = 1;`, note: 'T1 locks row 1.' },
        { s: 2, sql: `UPDATE accounts SET balance = balance - 10 WHERE account_id = 2;`, note: 'T2 locks row 2.' },
        { s: 1, sql: `UPDATE accounts SET balance = balance + 10 WHERE account_id = 2;`, note: 'T1 needs row 2, held by T2: it waits.' },
        { s: 2, sql: `UPDATE accounts SET balance = balance + 10 WHERE account_id = 1;`, note: 'T2 needs row 1, held by T1: a cycle.' },
        { s: 1, sql: `COMMIT;`, note: 'T1 commits.' },
        { s: 2, sql: `COMMIT;`, note: 'T2 was aborted, so this rolls back.' },
        { s: 1, sql: `SELECT account_id, balance FROM accounts ORDER BY account_id;`, note: 'Only T1\'s transfer happened.' }],
      recorded: {"pg":"18.7","steps":[{"out":"BEGIN"},{"out":"BEGIN"},{"out":"UPDATE 1"},{"out":"UPDATE 1"},{"blocked":true,"out":"UPDATE 1","released":5},{"out":"ERROR:  deadlock detected"},{"out":"COMMIT"},{"out":"ROLLBACK"},{"out":"account_id | balance\n1 | 490.00\n2 | 310.00\n3 | 50.00"}]} },
    { label: 'Same order: no deadlock', note: 'Both transactions first lock both rows in id order.', summary: 'T2 simply waited for T1 to finish, then did its transfer: both succeeded, no deadlock.',
      steps: [
        { s: 1, sql: `BEGIN;`, note: 'T1: transfer from 1 to 2.' },
        { s: 2, sql: `BEGIN;`, note: 'T2: transfer from 2 to 1.' },
        { s: 1, sql: `SELECT account_id FROM accounts WHERE account_id IN (1, 2) ORDER BY account_id FOR UPDATE;`, note: 'T1 locks rows 1 and 2, in that order.' },
        { s: 2, sql: `SELECT account_id FROM accounts WHERE account_id IN (1, 2) ORDER BY account_id FOR UPDATE;`, note: 'T2 also starts with row 1, which is locked: it waits, holding nothing.' },
        { s: 1, sql: `UPDATE accounts SET balance = balance - 10 WHERE account_id = 1;`, note: 'T1 transfers.' },
        { s: 1, sql: `UPDATE accounts SET balance = balance + 10 WHERE account_id = 2;`, note: 'Still T1.' },
        { s: 1, sql: `COMMIT;`, note: 'T1 commits; T2 gets its locks.' },
        { s: 2, sql: `UPDATE accounts SET balance = balance - 10 WHERE account_id = 2;`, note: 'T2 transfers back.' },
        { s: 2, sql: `UPDATE accounts SET balance = balance + 10 WHERE account_id = 1;`, note: 'Still T2.' },
        { s: 2, sql: `COMMIT;`, note: 'T2 commits.' },
        { s: 1, sql: `SELECT account_id, balance FROM accounts ORDER BY account_id;`, note: 'Back to the starting balances: both transfers done.' }],
      recorded: {"pg":"18.7","steps":[{"out":"BEGIN"},{"out":"BEGIN"},{"out":"account_id\n1\n2"},{"blocked":true,"out":"account_id\n1\n2","released":6},{"out":"UPDATE 1"},{"out":"UPDATE 1"},{"out":"COMMIT"},{"out":"UPDATE 1"},{"out":"UPDATE 1"},{"out":"COMMIT"},{"out":"account_id | balance\n1 | 500.00\n2 | 300.00\n3 | 50.00"}]} }],
  mistakes: [`Deadlocks also come from foreign keys and from UPDATEs touching many rows in different orders (e.g. without ORDER BY in a bulk update). Keep transactions short and touch rows in a consistent order.`],
  dialects: [`Every lock-based database detects deadlocks and kills a victim: SQL Server error 1205, MySQL error 1213, Oracle ORA-00060. The fix is the same everywhere.`],
  tryit: [{ q: 'Lock only accounts with more than 100.00, in id order.', sql: `SELECT account_id FROM accounts WHERE balance > 100 ORDER BY account_id FOR UPDATE;`, expected: `account_id\n1\n2` }],
});

// ===================================================================== UPSERT
SQ.add({ ...T7,
  id: 't7-upsert', group: 't7:upsert', title: 'UPSERT: INSERT … ON CONFLICT and MERGE', level: 'medium',
  prompt: `<p>Record one more view of product 1 and one view of product 2 on 2024-03-01 in <code>page_views</code>: add to the count if the row exists, insert it otherwise. Return the resulting rows.</p>`,
  idea: `<p><code>INSERT … ON CONFLICT (key) DO UPDATE</code> inserts, or, if the insert would violate the unique key, updates the existing row instead. <code>EXCLUDED</code> is the row that failed to insert. It is atomic even under concurrency, unlike "SELECT to check, then INSERT or UPDATE" (see the Sessions tab).</p>
    <p><code>MERGE</code> (SQL standard; PostgreSQL 15+) matches a source against a target and can insert, update or delete in one statement, but under concurrency it can still fail with a duplicate key; ON CONFLICT is the safer upsert in PostgreSQL.</p>`,
  sql: String.raw`
INSERT INTO page_views (product_id, day, views)          --> Try to insert …
VALUES (1, '2024-03-01', 1), (2, '2024-03-01', 1)        --> … one view each for products 1 and 2.
ON CONFLICT (product_id, day)                            --> If the key already exists …
DO UPDATE SET views = page_views.views + EXCLUDED.views   --> … add the new views to the stored count instead.
RETURNING product_id, day, views;                        --> Show the stored rows.
`,
  expected: `product_id | day | views
1 | 2024-03-01 | 6
2 | 2024-03-01 | 1`,
  wrong: [{ sql: `INSERT INTO page_views (product_id, day, views) VALUES (1, '2024-03-01', 1);`, why: 'Product 1 already has a row for that day.', error: 'duplicate key value violates unique constraint' }],
  txns: [
    { label: 'Check, then insert: a race', note: 'Two sessions record the first view of product 3 by checking whether the row exists first.', summary: 'Both saw "no row" and both inserted; the unique key made T2 wait for T1 and then fail with a duplicate key error. Without the unique key there would now be two rows.',
      steps: [
        { s: 1, sql: `BEGIN;`, note: 'T1 starts.' },
        { s: 2, sql: `BEGIN;`, note: 'T2 starts.' },
        { s: 1, sql: `SELECT COUNT(*) AS existing FROM page_views WHERE product_id = 3 AND day = '2024-03-01';`, note: 'T1: no row yet, so insert.' },
        { s: 2, sql: `SELECT COUNT(*) AS existing FROM page_views WHERE product_id = 3 AND day = '2024-03-01';`, note: 'T2: no row yet either.' },
        { s: 1, sql: `INSERT INTO page_views VALUES (3, '2024-03-01', 1);`, note: 'T1 inserts.' },
        { s: 2, sql: `INSERT INTO page_views VALUES (3, '2024-03-01', 1);`, note: 'T2 inserts the same key: it must wait to see whether T1 commits.' },
        { s: 1, sql: `COMMIT;`, note: 'T1 commits, so T2\'s insert is a duplicate.' },
        { s: 2, sql: `COMMIT;`, note: 'T2\'s transaction was aborted by the error.' }],
      recorded: {"pg":"18.7","steps":[{"out":"BEGIN"},{"out":"BEGIN"},{"out":"existing\n0"},{"out":"existing\n0"},{"out":"INSERT 0 1"},{"blocked":true,"out":"ERROR:  duplicate key value violates unique constraint \"page_views_pkey\"","released":6},{"out":"COMMIT"},{"out":"ROLLBACK"}]} },
    { label: 'ON CONFLICT: no race', note: 'The same two sessions using INSERT … ON CONFLICT DO UPDATE.', summary: 'T2 waited for T1, then took the DO UPDATE path: one row with 2 views, no error.',
      steps: [
        { s: 1, sql: `BEGIN;`, note: 'T1 starts.' },
        { s: 2, sql: `BEGIN;`, note: 'T2 starts.' },
        { s: 1, sql: `INSERT INTO page_views VALUES (3, '2024-03-01', 1) ON CONFLICT (product_id, day) DO UPDATE SET views = page_views.views + EXCLUDED.views;`, note: 'T1 inserts the row.' },
        { s: 2, sql: `INSERT INTO page_views VALUES (3, '2024-03-01', 1) ON CONFLICT (product_id, day) DO UPDATE SET views = page_views.views + EXCLUDED.views;`, note: 'T2 hits the same key and waits for T1.' },
        { s: 1, sql: `COMMIT;`, note: 'T1 commits; T2 now updates the committed row.' },
        { s: 2, sql: `COMMIT;`, note: 'T2 commits.' },
        { s: 1, sql: `SELECT * FROM page_views WHERE product_id = 3;`, note: 'One row, two views.' }],
      recorded: {"pg":"18.7","steps":[{"out":"BEGIN"},{"out":"BEGIN"},{"out":"INSERT 0 1"},{"blocked":true,"out":"INSERT 0 1","released":4},{"out":"COMMIT"},{"out":"COMMIT"},{"out":"product_id | day | views\n3 | 2024-03-01 | 2"}]} }],
  mistakes: [`ON CONFLICT needs a unique index or constraint on exactly the conflict columns. <code>DO NOTHING</code> silently skips duplicates (and returns no row for them with RETURNING).`],
  dialects: [`MySQL: <code>INSERT … ON DUPLICATE KEY UPDATE views = views + VALUES(views)</code>. SQLite: <code>ON CONFLICT … DO UPDATE</code> (same as PostgreSQL). SQL Server, Oracle, Snowflake, BigQuery: <code>MERGE</code> (in SQL Server add <code>WITH (HOLDLOCK)</code> to avoid races).`],
  tryit: [{ q: 'The same upsert with <code>MERGE</code>.', sql: `MERGE INTO page_views AS t USING (VALUES (1, DATE '2024-03-01', 1), (2, DATE '2024-03-01', 1)) AS s(product_id, day, views) ON t.product_id = s.product_id AND t.day = s.day WHEN MATCHED THEN UPDATE SET views = t.views + s.views WHEN NOT MATCHED THEN INSERT VALUES (s.product_id, s.day, s.views) RETURNING t.product_id, t.day, t.views;`, expected: `product_id | day | views\n1 | 2024-03-01 | 6\n2 | 2024-03-01 | 1` }],
});

// ===================================================================== views
SQ.add({ ...T7,
  id: 't7-matview', group: 't7:views', title: 'Views vs materialized views: live vs stored results', level: 'easy',
  prompt: `<p>Create a view and a materialized view of revenue per month. Then a new order line (a 1200.00 laptop on June order 122) arrives. Compare the two side by side.</p>`,
  idea: `<p>A <b>view</b> is a stored query: every SELECT from it runs the query again, so it is always current and costs the full query each time. A <b>materialized view</b> stores the result like a table: fast to read (and indexable), but <b>stale</b> until <code>REFRESH MATERIALIZED VIEW</code>.</p>`,
  sql: String.raw`
CREATE VIEW v_revenue AS                                                --> A named query, nothing stored.
  SELECT date_trunc('month', o.ordered_at)::date AS month,              --> Month …
         SUM(oi.qty * oi.unit_price) AS revenue                         --> … and its revenue …
  FROM orders o JOIN order_items oi ON oi.order_id = o.order_id         --> … from every order line …
  GROUP BY 1;                                                           --> … per month.
CREATE MATERIALIZED VIEW mv_revenue AS SELECT * FROM v_revenue;         --> Runs it once and stores the rows.
INSERT INTO order_items VALUES (122, 1, 1, 1200.00);                    --> A new line in June.
SELECT v.month, v.revenue AS view_now, m.revenue AS stored              --> Compare live and stored …
FROM v_revenue v JOIN mv_revenue m USING (month)                        --> … month by month.
ORDER BY v.month;                                                       --> Chronological.
`,
  expected: `month | view_now | stored
2024-01-01 | 1540.00 | 1540.00
2024-02-01 | 2425.00 | 2425.00
2024-03-01 | 2630.00 | 2630.00
2024-04-01 | 1275.00 | 1275.00
2024-06-01 | 1695.00 | 495.00`,
  mistakes: [`<code>REFRESH MATERIALIZED VIEW</code> locks out readers while it runs; <code>REFRESH … CONCURRENTLY</code> does not, but needs a unique index on the materialized view.`],
  dialects: [`SQL Server: indexed views (kept up to date automatically, with many restrictions). Oracle: materialized views with fast/incremental refresh. MySQL has no materialized views. Snowflake/BigQuery: materialized views refreshed automatically in the background.`],
  tryit: [{ q: 'Refresh the materialized view and compare June again.', sql: `CREATE VIEW v_revenue AS SELECT date_trunc('month', o.ordered_at)::date AS month, SUM(oi.qty * oi.unit_price) AS revenue FROM orders o JOIN order_items oi ON oi.order_id = o.order_id GROUP BY 1; CREATE MATERIALIZED VIEW mv_revenue AS SELECT * FROM v_revenue; INSERT INTO order_items VALUES (122, 1, 1, 1200.00); REFRESH MATERIALIZED VIEW mv_revenue; SELECT v.revenue AS view_now, m.revenue AS stored FROM v_revenue v JOIN mv_revenue m USING (month) WHERE v.month = DATE '2024-06-01';`, expected: `view_now | stored\n1695.00 | 1695.00` }],
});

// ===================================================================== security and server-side code
SQ.add({ ...T7,
  id: 't7-injection', group: 't7:security', title: 'SQL injection and parameterised queries', level: 'easy',
  prompt: `<p>A login form looks up a customer by email. Write the lookup so that the input <code>x' OR '1'='1</code> cannot change the query.</p>`,
  idea: `<p><b>SQL injection</b> happens when user input is pasted into the SQL text: the quote in <code>x' OR '1'='1</code> ends the string literal and the rest becomes SQL (see the wrong query: every customer is returned).</p>
    <p>A <b>parameterised</b> (prepared) query sends the SQL and the values separately: <code>$1</code> is always a value, never code, whatever it contains. In application code that is <code>cursor.execute("… WHERE email = %s", (email,))</code> or a <code>?</code> placeholder; <code>PREPARE</code>/<code>EXECUTE</code> is the SQL-level equivalent shown here.</p>`,
  sql: String.raw`
DEALLOCATE ALL;                                        --> Forget earlier prepared statements (re-runs in this session).
PREPARE find_customer(text) AS                         --> The SQL is sent once, with a typed parameter …
  SELECT customer_id, name FROM customers              --> … the lookup …
  WHERE email = $1;                                    --> … $1 is a value, never code.
EXECUTE find_customer('x'' OR ''1''=''1');             --> The whole input is compared as one string: no customer has that email.
`,
  expected: `customer_id | name`,
  wrong: [{ sql: `SELECT customer_id, name FROM customers WHERE email = 'x' OR '1'='1';`, why: 'What string concatenation produces from the same input: the condition is now "email = \'x\' OR TRUE", and every customer is returned.', expected: `customer_id | name\n1 | Ana Silva\n2 | Ben Okafor\n3 | Chen Wei\n4 | Dana Cruz\n5 | Eve Martin\n6 | Finn Berg\n7 | Gia Rossi\n8 | Hugo Lima\n9 | eve martin\n10 | Jon Park\n11 | Kai Mori\n12 | Lena Vogt` }],
  mistakes: [`Escaping quotes by hand, or "sanitising" input with a blocklist. Use parameters. Identifiers (table or column names) cannot be parameters: pick them from a fixed allowlist in code (or <code>format('%I', …)</code> in PL/pgSQL).`,
    `Least privilege limits the damage: the application's database role should not own the tables or be able to DROP them.`],
  dialects: [`Placeholders: PostgreSQL <code>$1</code> (drivers often use <code>%s</code>), MySQL/SQLite <code>?</code>, SQL Server <code>@name</code>, Oracle <code>:name</code>.`],
  tryit: [{ q: 'Run the prepared statement with a real email (watch the case: it is an exact match).', sql: `DEALLOCATE ALL; PREPARE find_customer(text) AS SELECT customer_id, name FROM customers WHERE email = $1; EXECUTE find_customer('gia@shop.io');`, expected: `customer_id | name\n7 | Gia Rossi` }],
});

SQ.add({ ...T7,
  id: 't7-trigger', group: 't7:security', title: 'An audit trigger on salary changes', level: 'medium',
  prompt: `<p>Every salary change must be logged in <code>salary_audit (emp_id, old_salary, new_salary)</code> automatically, whoever makes it. Then give the Sales department a 10% raise and show the audit log.</p>`,
  idea: `<p>A <b>trigger</b> runs a function automatically on INSERT/UPDATE/DELETE. <code>AFTER UPDATE OF salary … FOR EACH ROW</code> fires once per changed row, with <code>OLD</code> and <code>NEW</code> holding the row before and after. The <code>WHEN</code> clause skips updates that did not really change the salary.</p>
    <p>Triggers are good for audit logs and invariants the database must enforce regardless of which application writes. They are invisible in the calling code, so keep them small; complex business logic in triggers or stored procedures is hard to test and to follow.</p>`,
  sql: String.raw`
CREATE TABLE salary_audit (emp_id int, old_salary int, new_salary int);  --> The log table.
CREATE FUNCTION log_salary() RETURNS trigger LANGUAGE plpgsql AS $$      --> A trigger function in PL/pgSQL …
BEGIN                                                                    --> … its body:
  INSERT INTO salary_audit VALUES (OLD.emp_id, OLD.salary, NEW.salary);  --> … write one log row per changed row …
  RETURN NEW;                                                            --> … (the return value is ignored for AFTER triggers).
END $$;                                                                  --> End of the function.
CREATE TRIGGER trg_salary AFTER UPDATE OF salary ON employees            --> Fire after salary updates …
  FOR EACH ROW WHEN (OLD.salary IS DISTINCT FROM NEW.salary)             --> … per row, only if it really changed …
  EXECUTE FUNCTION log_salary();                                         --> … by calling the function.
UPDATE employees SET salary = salary * 1.1 WHERE dept = 'Sales';         --> The raise (int column: rounded).
SELECT * FROM salary_audit ORDER BY emp_id;                              --> The log the trigger wrote.
`,
  expected: `emp_id | old_salary | new_salary
3 | 150000 | 165000
8 | 90000 | 99000
9 | 90000 | 99000
10 | 70000 | 77000`,
  mistakes: [`A trigger that updates the table it fires on can recurse. Statement-level triggers (<code>FOR EACH STATEMENT</code>, with transition tables) are cheaper for bulk changes.`],
  dialects: [`SQL Server triggers are statement-level only, with <code>inserted</code>/<code>deleted</code> pseudo-tables. MySQL: <code>FOR EACH ROW</code> only, <code>OLD</code>/<code>NEW</code>. Snowflake and BigQuery have no triggers (use streams/tasks or scheduled jobs).`],
  tryit: [{ q: 'Does a no-op update get logged? Set every salary to itself, then count audit rows.', sql: `CREATE TABLE salary_audit (emp_id int, old_salary int, new_salary int); CREATE FUNCTION log_salary() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN INSERT INTO salary_audit VALUES (OLD.emp_id, OLD.salary, NEW.salary); RETURN NEW; END $$; CREATE TRIGGER trg_salary AFTER UPDATE OF salary ON employees FOR EACH ROW WHEN (OLD.salary IS DISTINCT FROM NEW.salary) EXECUTE FUNCTION log_salary(); UPDATE employees SET salary = salary; SELECT COUNT(*) AS logged FROM salary_audit;`, expected: `logged\n0`, hint: 'The WHEN clause filters out rows whose salary did not change.' }],
});
