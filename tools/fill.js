#!/usr/bin/env node
// Authoring helper: fill placeholder expected outputs with what PostgreSQL returns.
//   node tools/fill.js assets/data/t4.js
// In a problem, write `?main` (solution), `?t1`, `?t2` … (try-its), `?w1` … (wrong queries)
// or `?c1` … (checks) as the expected value. Each placeholder is replaced by the real output of
// that query, and the filled values are printed so a person can check them before verify runs.
// It writes what the database returns, which is not proof the answer is right: read every value.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const SQC = require('../assets/js/core.js');

const file = path.resolve(process.argv[2]);
const pipe = r => [r.cols.join(' | '), ...r.rows.map(row => row.map(v => v === null ? 'NULL' : (v === '' ? "''" : v)).join(' | '))].join('\n');
const lit = (s, multi) => (multi ? s : s.replace(/\n/g, '\\n')).replace(/\\(?!n)/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${');

(async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const SQ = {};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../assets/data/shared.js'), 'utf8'), { SQ });
  const items = [];
  SQ.add = d => items.push(SQC.useShared(d, SQ.SHARED));
  let text = fs.readFileSync(file, 'utf8');
  vm.runInNewContext(text, { SQ, String, console });
  const db = new PGlite({ parsers: SQC.PARSERS });
  await db.exec(`SET TimeZone = 'UTC'; SET DateStyle = 'ISO, MDY'; SET IntervalStyle = 'postgres'`);
  for (const p of items) {
    const jobs = [];
    if (p.expected === '?main') jobs.push(['?main', p.sql, {}, true]);
    (p.tryit || []).forEach((t, i) => t.expected === `?t${i + 1}` && jobs.push([t.expected, t.sql, {}]));
    (p.wrong || []).forEach((w, i) => w.expected === `?w${i + 1}` && jobs.push([w.expected, w.sql, { after: w.after }]));
    (p.checks || []).forEach((c, i) => c.expected === `?c${i + 1}` && jobs.push([c.expected, c.sql, { before: c.before }]));
    if (!jobs.length) continue;
    const start = text.indexOf(`id: '${p.id}'`);
    let end = text.indexOf('SQ.add(', start); if (end < 0) end = text.length;
    let span = text.slice(start, end);
    for (const [tok, sql, o, multi] of jobs) {
      await db.exec(SQC.setupSQL('p_fill', p.schema + '\n' + p.data));
      if (o.before) await db.exec(o.before);
      if (o.after) await db.exec(p.sql);
      let out;
      try { out = pipe(SQC.toResult(await db.exec(sql, { rowMode: 'array' }))); } catch (e) { console.log(`${p.id} ${tok}: ERROR ${e.message}`); continue; }
      console.log(`--- ${p.id} ${tok}\n${out}`);
      span = span.replace('`' + tok + '`', '`' + lit(out, multi) + '`');
    }
    text = text.slice(0, start) + span + text.slice(end);
  }
  fs.writeFileSync(file, text);
})();
