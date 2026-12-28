// engine.js — real PostgreSQL in the browser (PGlite, PostgreSQL compiled to WASM).
// Loaded lazily the first time a visualiser or data table needs it (~3 MB download, cached after).
// PGlite has one connection, so every job runs through a queue; each job rebuilds the
// problem's tables in its own schema first, so problems never see each other's data.
(function () {
  'use strict';
  const SQ = window.SQ = window.SQ || {};
  const PGLITE = 'https://cdn.jsdelivr.net/npm/@electric-sql/pglite@0.6.3/dist/index.js';
  let dbP = null, queue = Promise.resolve();
  const listeners = [];
  const E = SQ.engine = {
    state: 'idle', // idle | loading | ready | failed
    error: null,
    onState(fn) { listeners.push(fn); fn(E.state); },
    load() {
      if (!dbP) {
        set('loading');
        dbP = (async () => {
          const m = await import(PGLITE);
          const db = new m.PGlite({ parsers: SQC.PARSERS });
          await db.waitReady;
          await db.exec(`SET TimeZone = 'UTC'; SET DateStyle = 'ISO, MDY'; SET IntervalStyle = 'postgres'`);
          E.version = (await db.query('show server_version')).rows[0].server_version;
          set('ready');
          return db;
        })().catch(e => { E.error = e; set('failed'); dbP = null; throw e; });
      }
      return dbP;
    },
    exclusive(fn) {
      const job = queue.then(async () => fn(await E.load()));
      queue = job.catch(() => {});
      return job;
    },
    // Run a query on the scaled copy of the shared tables (schema "scale", built once per page).
    // `before` (e.g. CREATE INDEX) runs in a transaction that is rolled back afterwards.
    scale(sql, before) {
      return E.exclusive(async db => {
        if (!E.scaleBuilt) { await SQC.execSetup(db, SQC.SCALE_SCHEMA, SQC.SCALE_SQL); E.scaleBuilt = true; }
        await db.exec(`SET search_path TO ${SQC.SCALE_SCHEMA}, public`);
        await db.exec('BEGIN');
        try {
          if (before) await db.exec(before);
          const t0 = performance.now();
          const r = SQC.toResult(await db.exec(sql, { rowMode: 'array' }));
          r.ms = performance.now() - t0;
          return r;
        } finally { await db.exec('ROLLBACK'); }
      });
    },
    // run(sql, {before, after}) for one problem card: fresh tables, then the query.
    runner(card) {
      return (sql, opts = {}) => E.exclusive(async db => {
        await SQC.execSetup(db, card.schemaName, card.setup);
        if (!opts.tx) {
          if (opts.before) await db.exec(opts.before);
          if (opts.after) await db.exec(card.p.sql);
          return SQC.toResult(await db.exec(sql, { rowMode: 'array' }));
        }
        // tx: run inside a transaction that is rolled back (plan experiments: CREATE INDEX, SET …)
        await db.exec('BEGIN');
        try {
          if (opts.before) await db.exec(opts.before);
          return SQC.toResult(await db.exec(sql, { rowMode: 'array' }));
        } finally { await db.exec('ROLLBACK'); }
      });
    },
  };
  function set(s) { E.state = s; listeners.forEach(f => { try { f(s); } catch (e) { console.error(e); } }); }
})();
