#!/usr/bin/env node
// Authoring helper: record transaction timelines on a real PostgreSQL server.
//   node tools/txn.js assets/data/t7.js          fill every `recorded: '?txn'`
//   node tools/txn.js assets/data/t7.js --all    re-record every timeline in the file
// The browser cannot open two sessions, so it replays these recorded results; tools/verify.js
// replays every timeline again on each commit and fails if PostgreSQL behaves differently.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const SQC = require('../assets/js/core.js');
const S = require('./sessions.js');

const file = path.resolve(process.argv[2]);
const all = process.argv.includes('--all');
const REC = /recorded: (\{"pg":.*?\]\}|'\?txn')/;

(async () => {
  const SQ = {};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../assets/data/shared.js'), 'utf8'), { SQ });
  const items = [];
  SQ.add = d => items.push(SQC.useShared(d, SQ.SHARED));
  let text = fs.readFileSync(file, 'utf8');
  vm.runInNewContext(text, { SQ, String, console });
  const srv = await S.start();
  if (!srv) { console.error('No PostgreSQL server binaries found (set PG_BIN).'); process.exit(1); }
  try {
    for (const p of items) {
      for (const [ti, t] of (p.txns || []).entries()) {
        if (!all && t.recorded !== '?txn') continue;
        const steps = await S.runTimeline(srv, t.setup || (p.schema + '\n' + p.data), t.steps);
        const rec = JSON.stringify({ pg: srv.version.split(' ')[0], steps });
        console.log(`--- ${p.id} timeline ${ti + 1} (${t.label})`);
        steps.forEach((r, i) => console.log(`  ${i + 1}. [T${t.steps[i].s}] ${t.steps[i].sql.replace(/\s+/g, ' ').slice(0, 60)}  →  ${r.blocked ? 'BLOCKED → ' : ''}${(r.out || '').replace(/\n/g, ' / ')}${r.released !== undefined ? `  (released by step ${r.released + 1})` : ''}`));
        // replace the ti-th recorded field inside this problem
        const start = text.indexOf(`id: '${p.id}'`);
        let end = text.indexOf('SQ.add(', start); if (end < 0) end = text.length;
        let span = text.slice(start, end), k = -1, pos = 0;
        for (let c = 0; c <= ti; c++) { const m = REC.exec(span.slice(pos)); if (!m) throw new Error(`${p.id}: recorded field ${ti + 1} not found`); k = pos + m.index; pos = k + m[0].length; if (c === ti) span = span.slice(0, k) + 'recorded: ' + rec + span.slice(pos); }
        text = text.slice(0, start) + span + text.slice(end);
      }
    }
  } finally { srv.stop(); }
  fs.writeFileSync(file, text);
})();
