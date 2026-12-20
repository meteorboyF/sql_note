#!/usr/bin/env node
// tools/verify.js — the publish gate. Nothing is committed unless this passes.
//
// For every problem in assets/data/*.js it:
//   1. checks that every solution line has a "--> note" (only bare ")" / ";" lines are exempt)
//   2. builds the problem's tables in a fresh schema in PGlite (real PostgreSQL, WASM, under Node)
//   3. runs the solution and compares it with the stored expected output
//      (order-sensitive when the problem says `ordered` or the query ends in ORDER BY)
//   4. runs every pipeline stage (automatic or authored); every stage needs a note, and the
//      last automatic stage must equal the real result
//   5. runs the join view / NULL view queries, every "try it" answer, every extra check,
//      and every "wrong query" that is supposed to fail (it must fail with the stated error)
//   6. checks that every page references only problems that exist, and every problem is on a page
//
// Usage: node tools/verify.js [filter]      (filter = substring of a problem id)
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const SQC = require('../assets/js/core.js');

const ROOT = path.join(__dirname, '..');
const filter = process.argv[2] || '';

function loadItems() {
  const items = [];
  const SQ = {}; SQ.add = d => items.push(SQC.useShared(d, SQ.SHARED));
  const dir = path.join(ROOT, 'assets/data');
  for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.js')).sort()) {
    const code = fs.readFileSync(path.join(dir, f), 'utf8');
    const before = items.length;
    vm.runInNewContext(code, { SQ, window: { SQ }, String, console }, { filename: f });
    for (let i = before; i < items.length; i++) items[i]._file = f;
  }
  return items;
}

function fmtRows(r) { return r.map(x => '      ' + JSON.stringify(x)).join('\n'); }

(async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const t0 = Date.now();
  const db = new PGlite({ parsers: SQC.PARSERS });
  await db.exec(`SET TimeZone = 'UTC'; SET DateStyle = 'ISO, MDY'; SET IntervalStyle = 'postgres'`);
  const items = loadItems();
  const ids = new Set();
  let fail = 0, pass = 0, stagesRun = 0, queriesRun = 0;
  const errs = [];

  // Transaction timelines need several real sessions: a throwaway PostgreSQL server (tools/sessions.js).
  let srv = null, txnSkipped = 0, txnRun = 0;
  if (items.some(p => p.txns && (!filter || p.id.includes(filter)))) {
    srv = await require('./sessions.js').start();
    if (srv) process.on('exit', () => { if (srv) srv.stop(); });
    if (!srv) console.warn('WARNING: no PostgreSQL server binaries found: transaction timelines are NOT re-checked (set PG_BIN).');
  }
  for (const p of items) {
    if (filter && !p.id.includes(filter)) continue;
    const problems = [];
    const bad = m => problems.push(m);
    if (ids.has(p.id)) bad('duplicate id');
    ids.add(p.id);
    for (const f of ['id', 'group', 'title', 'prompt', 'idea', 'sql']) if (!p[f]) bad(`missing field "${f}"`);
    if (!p.expected && !p.noExpected) bad('missing expected output');

    // 1. every line explained
    const lines = SQC.splitNotes(p.sql || '');
    for (const l of lines) if (l.missing) bad(`line ${l.n} has no "-->" explanation: ${l.code.trim()}`);
    for (const s of p.stages || []) if (!s.note) bad(`stage "${s.name}" has no note`);

    const schema = 'p_' + p.id.replace(/\W/g, '_');
    const setup = (p.schema || '') + '\n' + (p.data || '');
    const run = async (sql, opts = {}) => {
      queriesRun++;
      await SQC.execSetup(db, schema, setup);
      if (opts.tx) {
        await db.exec('BEGIN');
        try { if (opts.before) await db.exec(opts.before); return SQC.toResult(await db.exec(sql, { rowMode: 'array' })); }
        finally { await db.exec('ROLLBACK'); }
      }
      if (opts.before) await db.exec(opts.before);
      if (opts.after) await db.exec(p.sql);
      return SQC.toResult(await db.exec(sql, { rowMode: 'array' }));
    };
    const tryRun = async (label, fn) => { try { return await fn(); } catch (e) { bad(`${label}: ${e.message}`); return null; } };

    // 3. solution vs expected
    const expected = SQC.parseExpected(p.expected);
    const ordered = p.ordered !== undefined ? p.ordered : SQC.endsWithOrderBy(p.sql || '');
    const res = await tryRun('solution failed', () => run(p.sql));
    if (res && expected) {
      const c = SQC.compare(res, expected, ordered);
      if (!c.ok) bad(`solution output differs from expected${c.msg ? ' — ' + c.msg : ''}\n    missing:\n${fmtRows(c.missing)}\n    extra:\n${fmtRows(c.extra)}`);
    }
    // 4. pipeline
    if (res && p.pipeline !== false) {
      const pl = await tryRun('pipeline failed', () => SQC.pipeline(p, p.sql, run));
      if (pl) {
        if (pl.unsupported) bad(`no pipeline: ${pl.unsupported} Add stages: [...] or pipeline: false.`);
        for (const st of pl.stages) {
          stagesRun++;
          if (!st.note) bad(`stage ${st.name} has no note`);
          if (st.key === 'distinct' && st.check !== SQC.liveRows(st).length) bad(`DISTINCT stage kept ${SQC.liveRows(st).length} rows, real DISTINCT gives ${st.check}`);
        }
        if (!pl.unsupported && !pl.authored && pl.final) {
          const fin = { cols: pl.final.cols, rows: SQC.liveRows(pl.final) };
          const c = SQC.compare(fin, res, ordered && pl.final.key !== 'select');
          if (!c.ok) bad(`last pipeline stage (${pl.final.name}) does not equal the real result${c.msg ? ' — ' + c.msg : ''}\n    missing:\n${fmtRows(c.missing)}\n    extra:\n${fmtRows(c.extra)}`);
        }
      }
    }
    // 5. views, try-its, checks, wrong queries
    if (p.join !== false) {
      const a = SQC.analyze(p.sql || '');
      for (let ji = 0; a.joins && ji < a.joins.length; ji++) if (SQC.joinPlan(p.sql, ji)) await tryRun(`join view ${ji + 1} failed`, () => SQC.joinView(p.sql, run, ji));
    }
    if (p.recursive) {
      const rv = await tryRun('recursion view failed', () => SQC.recursionView(p.sql, run, p.recursive));
      if (rv === null && !problems.length) bad('recursion view: no recursive CTE found');
      if (rv && rv.li < 0) bad(`recursion view: column "${p.recursive.level}" not in the CTE`);
      if (rv && !rv.parts) bad('recursion view: could not split anchor / recursive part');
    }
    if (p.rows) await tryRun('per-row view failed', () => run(SQC.rowSql(p.rows)));
    // Transaction timelines: replay on real PostgreSQL with concurrent sessions, compare with the recording.
    for (const [ti, t] of (p.txns || []).entries()) {
      for (const [i, st] of t.steps.entries()) if (!st.note) bad(`timeline ${ti + 1} step ${i + 1} has no note`);
      if (!t.recorded || t.recorded === '?txn') { bad(`timeline ${ti + 1} (${t.label}) not recorded: run node tools/txn.js`); continue; }
      if (!srv) { txnSkipped++; continue; }
      txnRun++;
      const got = await tryRun(`timeline ${ti + 1} (${t.label}) failed`, () => require('./sessions.js').runTimeline(srv, t.setup || setup, t.steps));
      if (!got) continue;
      got.forEach((g, i) => {
        const r = t.recorded.steps[i] || {};
        if ((g.out || '') !== (r.out || '') || !!g.blocked !== !!r.blocked || g.released !== r.released)
          bad(`timeline ${ti + 1} (${t.label}) step ${i + 1} [T${t.steps[i].s}] differs from the recording:\n    recorded: ${JSON.stringify(r)}\n    now:      ${JSON.stringify(g)}`);
      });
    }
    // Plan view: every variant runs EXPLAIN ANALYZE, and the node types it claims are really there.
    for (const [vi, v] of (p.plans || []).entries()) {
      if (!v.note) bad(`plan ${vi + 1} (${v.label}) has no note`);
      const pv = await tryRun(`plan ${vi + 1} (${v.label}) failed`, () => SQC.planView(run, { sql: v.sql || SQC.cleanCode(p.sql), before: v.before }));
      if (!pv) continue;
      const types = SQC.planTypes(pv);
      for (const e of v.expect || []) if (!types.includes(e)) bad(`plan ${vi + 1} (${v.label}): expected a "${e}" node, got ${types.join(' → ')}`);
      for (const e of v.absent || []) if (types.includes(e)) bad(`plan ${vi + 1} (${v.label}): has a "${e}" node it says is absent`);
      for (const re of v.match || []) if (!new RegExp(re).test(pv.text)) bad(`plan ${vi + 1} (${v.label}): text plan does not match /${re}/\n${pv.text}`);
    }
    // Index view: the seek part must be a contiguous range of the key order containing every match.
    for (const [li, lk] of ((p.index && p.index.lookups) || []).entries()) {
      const iv = await tryRun(`index view ${li + 1} failed`, () => SQC.indexView(p.index, run, li));
      if (!iv) continue;
      if (!iv.matched) bad(`index view ${li + 1} (${lk.label}): no entry matches`);
      if (iv.seek && !iv.contiguous) bad(`index view ${li + 1} (${lk.label}): seek "${lk.seek}" is not a contiguous range of the index order`);
      if (iv.seek && iv.entries.some(e => e.m && !e.s)) bad(`index view ${li + 1} (${lk.label}): rows match "${lk.where}" outside the seek range`);
    }
    // Window view: every solution with a window function needs one, and each call it draws must
    // really be in the problem's SQL (solution, try-its or wrong queries), qualifiers aside.
    if (p.window === undefined && /\bOVER\s*\(/i.test(SQC.blankComments(p.sql || ''))) bad('the solution uses a window function but has no window view (add window: {…} or window: false)');
    if (p.window) {
      const pool = SQC.normWin([p.sql, ...(p.tryit || []).map(t => t.sql || ''), ...(p.wrong || []).map(w => w.sql)].join(' '));
      for (const [ci, c] of p.window.calls.entries()) {
        if (!c.free && !pool.includes(SQC.normWin(`${c.fn} OVER (${c.over})`))) bad(`window view call ${ci + 1} "${c.fn} OVER (${c.over})" does not appear in the problem's SQL`);
        const wv = await tryRun(`window view ${ci + 1} failed`, () => SQC.windowView(p.window, run, ci));
        if (wv && !wv.rows.length) bad(`window view ${ci + 1}: no input rows`);
      }
    }
    for (const [i, d] of (p.demos || []).entries()) await tryRun(`demo ${i + 1} (${d.label}) failed`, () => run(d.sql, { after: !!d.after }));
    if (p.nulls) await tryRun('NULL view failed', () => run(SQC.nullSql(p.nulls)));
    for (const [i, t] of (p.tryit || []).entries()) {
      if (!t.sql) continue;
      const r = await tryRun(`try-it ${i + 1} failed`, () => run(t.sql));
      if (r && t.expected) {
        const o = t.ordered !== undefined ? t.ordered : SQC.endsWithOrderBy(t.sql);
        const c = SQC.compare(r, SQC.parseExpected(t.expected), o);
        if (!c.ok) bad(`try-it ${i + 1} output differs${c.msg ? ' — ' + c.msg : ''}\n    missing:\n${fmtRows(c.missing)}\n    extra:\n${fmtRows(c.extra)}`);
      } else if (r && !t.expected) bad(`try-it ${i + 1} has sql but no expected output`);
    }
    for (const [i, c] of (p.checks || []).entries()) {
      const r = await tryRun(`check ${i + 1} (${c.label || ''}) failed`, () => run(c.sql, { before: c.before }));
      if (r && c.expected) {
        const o = c.ordered !== undefined ? c.ordered : SQC.endsWithOrderBy(c.sql);
        const cmp = SQC.compare(r, SQC.parseExpected(c.expected), o);
        if (!cmp.ok) bad(`check ${i + 1} (${c.label || ''}) output differs${cmp.msg ? ' — ' + cmp.msg : ''}\n    missing:\n${fmtRows(cmp.missing)}\n    extra:\n${fmtRows(cmp.extra)}`);
      }
    }
    for (const [i, w] of (p.wrong || []).entries()) {
      if (w.expected) { // a wrong query that runs but gives a wrong answer
        const r = await tryRun(`wrong query ${i + 1} failed to run`, () => run(w.sql, { after: !!w.after }));
        if (r) { const cmp = SQC.compare(r, SQC.parseExpected(w.expected), SQC.endsWithOrderBy(w.sql)); if (!cmp.ok) bad(`wrong query ${i + 1}: its stated (wrong) output is not what PostgreSQL returns\n    missing:\n${fmtRows(cmp.missing)}\n    extra:\n${fmtRows(cmp.extra)}`); }
      } else {
        try { queriesRun++; await run(w.sql, { after: !!w.after }); bad(`wrong query ${i + 1} was supposed to fail but ran`); }
        catch (e) { if (w.error && !new RegExp(w.error, 'i').test(e.message)) bad(`wrong query ${i + 1} failed with "${e.message}", expected /${w.error}/`); }
      }
    }
    if (problems.length) { fail++; errs.push(`✗ ${p.id} (${p._file})\n  - ${problems.join('\n  - ')}`); }
    else pass++;
  }

  // 6. pages ↔ problems
  if (!filter) {
    const used = new Set();
    for (const f of fs.readdirSync(ROOT).filter(f => f.endsWith('.html'))) {
      const html = fs.readFileSync(path.join(ROOT, f), 'utf8');
      for (const m of html.matchAll(/data-id="([^"]+)"/g)) { used.add(m[1]); if (!ids.has(m[1])) { fail++; errs.push(`✗ ${f}: data-id="${m[1]}" does not exist`); } }
      for (const m of html.matchAll(/data-group="([^"]+)"/g)) {
        const inG = items.filter(p => p.group === m[1]);
        if (!inG.length) { fail++; errs.push(`✗ ${f}: data-group="${m[1]}" has no problems`); }
        inG.forEach(p => used.add(p.id));
      }
      for (const m of html.matchAll(/<(?:link|script)[^>]+(?:href|src)="(assets\/[^"?]+)(\?v=\d+)?"/g)) {
        if (!fs.existsSync(path.join(ROOT, m[1]))) { fail++; errs.push(`✗ ${f}: missing asset ${m[1]}`); }
        if (!m[2]) { fail++; errs.push(`✗ ${f}: asset ${m[1]} has no ?v= cache-buster`); }
      }
    }
    for (const p of items) if (!used.has(p.id)) { fail++; errs.push(`✗ ${p.id}: not shown on any page (group "${p.group}")`); }
  }

  if (errs.length) console.log(errs.join('\n\n') + '\n');
  const srvVer = srv ? srv.version.split(' ')[0] : '';
  if (srv) { srv.stop(); srv = null; }
  const txnMsg = txnRun || txnSkipped ? `, ${txnRun} timelines on PostgreSQL ${srvVer}${txnSkipped ? ` (${txnSkipped} NOT re-checked)` : ''}` : '';
  console.log(`${fail ? 'FAILED' : 'OK'} — ${pass} problems passed, ${fail} failure(s); ${stagesRun} stages, ${queriesRun} queries${txnMsg} in ${((Date.now() - t0) / 1000).toFixed(1)}s (PGlite ${(await db.query('show server_version')).rows[0].server_version})`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
