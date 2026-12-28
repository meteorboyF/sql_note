#!/usr/bin/env node
// Authoring helper: measure every approach of a problem on the scaled tables and store the numbers.
//   node tools/bench.js assets/data/t9.js          fill every `bench: '?bench'`
//   node tools/bench.js assets/data/t9.js --all    re-measure every problem in the file
// Rows of work and planner cost are deterministic (fixed data, exact statistics, no timing), so
// tools/verify.js re-measures them on every commit and fails if any differs. The times are
// informational only (PGlite under Node on the machine that recorded them).
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const SQC = require('../assets/js/core.js');

const file = path.resolve(process.argv[2]);
const all = process.argv.includes('--all');
const REC = /bench: (\{"pg":.*?"end":1\}|'\?bench')/;

(async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite({ parsers: SQC.PARSERS });
  await db.exec(`SET TimeZone = 'UTC'; SET DateStyle = 'ISO, MDY'; SET IntervalStyle = 'postgres'`);
  await SQC.execSetup(db, SQC.SCALE_SCHEMA, SQC.SCALE_SQL);
  const pg = (await db.query('show server_version')).rows[0].server_version.split(' ')[0];
  const scaleRun = async (sql, before) => {
    await db.exec(`SET search_path TO ${SQC.SCALE_SCHEMA}, public`);
    await db.exec('BEGIN');
    try { if (before) await db.exec(before); const t = performance.now(); const r = SQC.toResult(await db.exec(sql, { rowMode: 'array' })); r.ms = performance.now() - t; return r; } // the query only, not building the index
    finally { await db.exec('ROLLBACK'); }
  };
  const SQ = {};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../assets/data/shared.js'), 'utf8'), { SQ });
  const items = [];
  SQ.add = d => items.push(SQC.useShared(d, SQ.SHARED));
  let text = fs.readFileSync(file, 'utf8');
  vm.runInNewContext(text, { SQ, String, console });
  for (const p of items) {
    if (!p.approaches || (!all && p.bench !== '?bench')) continue;
    const rows = await SQC.measureApproaches(p, scaleRun);
    console.log(`--- ${p.id}`);
    rows.forEach((r, i) => console.log(`  ${p.approaches[i].name} [${p.approaches[i].verdict}]  work=${r.work}  cost=${r.cost}  ${r.ms} ms  ${r.types[0]}`));
    const start = text.indexOf(`id: '${p.id}'`);
    let end = text.indexOf('SQ.add(', start); if (end < 0) end = text.length;
    const span = text.slice(start, end);
    if (!REC.test(span)) throw new Error(`${p.id}: no bench field (add bench: '?bench')`);
    text = text.slice(0, start) + span.replace(REC, 'bench: ' + JSON.stringify({ pg, rows, end: 1 })) + text.slice(end);
  }
  fs.writeFileSync(file, text);
})();
