#!/usr/bin/env node
// Authoring helper: run queries against the shared dataset and print them in the
// pipe format used by `expected:` fields.
//   node tools/q.js "SELECT …"            one query
//   node tools/q.js < queries.sql         several queries separated by lines of ---
// Output still has to be checked by a person: it shows what PostgreSQL returns, not what is correct.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const SQC = require('../assets/js/core.js');

(async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const SQ = {};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../assets/data/shared.js'), 'utf8'), { SQ });
  const db = new PGlite({ parsers: SQC.PARSERS });
  await db.exec(`SET TimeZone = 'UTC'; SET DateStyle = 'ISO, MDY'; SET IntervalStyle = 'postgres'`);
  const input = process.argv[2] || fs.readFileSync(0, 'utf8');
  for (const q of input.split(/^---\s*$/m).map(x => x.trim()).filter(Boolean)) {
    await db.exec(SQC.setupSQL('p_q', SQ.SHARED.schema + '\n' + SQ.SHARED.data));
    console.log('### ' + q.replace(/\s+/g, ' ').slice(0, 150));
    try {
      const r = SQC.toResult(await db.exec(q, { rowMode: 'array' }));
      console.log([r.cols.join(' | '), ...r.rows.map(row => row.map(v => v === null ? 'NULL' : SQC.fmtVal(v)).join(' | '))].join('\n'));
    } catch (e) { console.log('ERROR: ' + e.message); }
    console.log();
  }
})();
