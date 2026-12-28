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
// Without a filter the problems are shared out over 4 processes (each with its own PGlite); the
// parent fails unless every process reports and together they covered every problem.
// VERIFY_JOBS=1 runs everything in one process.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const SQC = require('../assets/js/core.js');

const ROOT = path.join(__dirname, '..');
const filter = process.argv[2] || '';
const PART = process.env.VERIFY_PART ? process.env.VERIFY_PART.split('/').map(Number) : null; // "i/n"
const JOBS = Math.max(1, Number(process.env.VERIFY_JOBS) || 4);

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

// Which part checks which problem: heaviest first (by recorded approach times), each to the lightest part.
function shareOut(items, n) {
  const weight = p => 100 + 300 * (p.txns || []).length + 2 * ((p.bench && p.bench.rows) || []).reduce((a, r) => a + r.ms, 0);
  const load = Array(n).fill(0), part = Array(items.length);
  items.map((p, i) => [weight(p), i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]).forEach(([w, i]) => {
    const k = load.indexOf(Math.min(...load)); load[k] += w; part[i] = k;
  });
  return part;
}
async function parallel(n) {
  const t0 = Date.now(), total = loadItems().length;
  const parts = await Promise.all(Array.from({ length: n }, (_, i) => new Promise(done => {
    const c = require('child_process').spawn(process.execPath, [__filename], { env: { ...process.env, VERIFY_PART: `${i}/${n}` }, stdio: ['ignore', 'pipe', 'inherit'] });
    let out = ''; c.stdout.on('data', d => { out += d; });
    c.on('close', code => {
      const m = out.match(/^@@(\{.*\})$/m);
      done({ code, sum: m ? JSON.parse(m[1]) : null, text: out.replace(/^@@.*\n?/m, '') });
    });
  })));
  const T = { pass: 0, fail: 0, stages: 0, queries: 0, approaches: 0, txn: 0, skipped: 0, srv: '', pg: '' };
  let broken = 0;
  parts.forEach((p, i) => {
    if (p.text.trim()) console.log(p.text.trim() + '\n');
    if (!p.sum) { broken++; console.log(`✗ part ${i + 1} of ${n} ended without a report (exit code ${p.code})`); return; }
    if (p.code && !p.sum.fail) { broken++; console.log(`✗ part ${i + 1} of ${n} exited with code ${p.code}`); }
    for (const k of Object.keys(T)) if (typeof T[k] === 'number') T[k] += p.sum[k]; else T[k] = T[k] || p.sum[k];
  });
  const seen = parts.reduce((a, p) => a + (p.sum ? p.sum.seen : 0), 0);
  if (seen !== total) { broken++; console.log(`✗ only ${seen} of ${total} problems were checked`); }
  report(T, broken, t0, ` with ${n} processes`);
  process.exit(T.fail || broken ? 1 : 0);
}
function report(T, broken, t0, how) {
  const txn = T.txn || T.skipped ? `, ${T.txn} timelines on PostgreSQL ${T.srv}${T.skipped ? ` (${T.skipped} NOT re-checked)` : ''}` : '';
  console.log(`${T.fail || broken ? 'FAILED' : 'OK'} — ${T.pass} problems passed, ${T.fail + broken} failure(s); ${T.stages} stages, ${T.queries} queries${T.approaches ? `, ${T.approaches} approaches compared at scale` : ''}${txn} in ${((Date.now() - t0) / 1000).toFixed(1)}s${how} (PGlite ${T.pg})`);
}

(async () => {
  if (!filter && !PART && JOBS > 1) return parallel(JOBS);
  const { PGlite } = await import('@electric-sql/pglite');
  const t0 = Date.now();
  const db = new PGlite({ parsers: SQC.PARSERS });
  await db.exec(`SET TimeZone = 'UTC'; SET DateStyle = 'ISO, MDY'; SET IntervalStyle = 'postgres'`);
  const items = loadItems();
  const ids = new Set();
  const share = PART ? shareOut(items, PART[1]) : null;
  const mine = (p, i) => (filter ? p.id.includes(filter) : !PART || share[i] === PART[0]);
  const allIds = items.map(p => p.id);
  let seen = 0;
  let fail = 0, pass = 0, stagesRun = 0, queriesRun = 0;
  const errs = [];

  // Transaction timelines need several real sessions: a throwaway PostgreSQL server (tools/sessions.js).
  let srv = null, txnSkipped = 0, txnRun = 0;
  if (items.some(p => p.txns && mine(p, items.indexOf(p)))) {
    srv = await require('./sessions.js').start();
    if (srv) process.on('exit', () => { if (srv) srv.stop(); });
    if (!srv) console.warn('WARNING: no PostgreSQL server binaries found: transaction timelines are NOT re-checked (set PG_BIN).');
  }
  // Approaches are also compared on a scaled copy of the shared tables (schema "scale"), built once.
  let scaleReady = false, approachesRun = 0;
  const bench = [];
  const scaleRun = async (sql, before) => {
    if (!scaleReady) { await SQC.execSetup(db, SQC.SCALE_SCHEMA, SQC.SCALE_SQL); scaleReady = true; }
    queriesRun++;
    await db.exec(`SET search_path TO ${SQC.SCALE_SCHEMA}, public`);
    await db.exec('BEGIN');
    try { if (before) await db.exec(before); return SQC.toResult(await db.exec(sql, { rowMode: 'array' })); }
    finally { await db.exec('ROLLBACK'); }
  };
  for (const [pi, p] of items.entries()) {
    if (!mine(p, pi)) continue;
    seen++;
    const problems = [];
    const bad = m => problems.push(m);
    if (allIds.indexOf(p.id) !== pi) bad('duplicate id');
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
    // 7. several approaches: each must give the solution's answer on the shop data and at scale, and a
    //    'best' approach must not do more plan work at scale than any approach marked 'avoid'.
    if (p.approaches) {
      const A = p.approaches;
      if (A[0].sql) bad('approaches[0] must be the solution itself (no sql)');
      if (!A.some(a => a.verdict === 'best')) bad('no approach has verdict "best"');
      if (!p.verdict) bad('approaches need a "verdict" summary');
      const mainScale = await tryRun('solution failed at scale', () => scaleRun(p.sql));
      if (mainScale && !mainScale.rows.length) bad('solution returns no rows at scale, so the comparison proves nothing');
      for (const [i, a] of A.entries()) {
        approachesRun++;
        const label = `approach ${i + 1} (${a.name})`;
        if (!['best', 'good', 'situational', 'avoid'].includes(a.verdict)) bad(`${label}: bad verdict "${a.verdict}"`);
        if (!a.why) bad(`${label}: no "why"`);
        if (a.sql) {
          const r = await tryRun(`${label} failed`, () => run(a.sql, { before: a.before, tx: !!a.before }));
          if (r && expected) { const c = SQC.compare(r, expected, ordered && SQC.endsWithOrderBy(a.sql)); if (!c.ok) bad(`${label}: output differs from expected${c.msg ? ' — ' + c.msg : ''}\n    missing:\n${fmtRows(c.missing)}\n    extra:\n${fmtRows(c.extra)}`); }
          const rs = await tryRun(`${label} failed at scale`, () => scaleRun(a.sql, a.before));
          if (rs && mainScale) { const c = SQC.compare(rs, mainScale, false); if (!c.ok) bad(`${label}: at scale it gives a different answer from the solution (${c.missing.length} missing, ${c.extra.length} extra), e.g.\n${fmtRows(c.missing.slice(0, 3))}\n${fmtRows(c.extra.slice(0, 3))}`); }
        }
      }
      const st = await tryRun('measuring approaches at scale failed', () => SQC.measureApproaches(p, scaleRun));
      const rec = p.bench && p.bench.rows;
      if (!rec) bad(`approaches are not measured yet: add bench: '?bench' and run node tools/bench.js ${'assets/data/' + p._file}`);
      if (st && rec) {
        bench.push([p.id, A.map((a, i) => `${a.name} [${a.verdict}] work=${st[i].work} cost=${st[i].cost} ${st[i].ms}ms`)]);
        st.forEach((x, i) => {
          const r = rec[i];
          if (!r) { bad(`approach ${i + 1} (${A[i].name}) has no recorded measurement: re-run tools/bench.js`); return; }
          if (r.work !== x.work || Math.abs(r.cost - x.cost) > 0.01 || r.types.join('|') !== x.types.join('|'))
            bad(`approach ${i + 1} (${A[i].name}): recorded measurement changed (work ${r.work} → ${x.work}, cost ${r.cost} → ${x.cost}${r.types.join('|') !== x.types.join('|') ? ', plan shape changed' : ''}); re-run tools/bench.js --all and re-read the verdicts`);
        });
        if (rec.length !== A.length) bad(`${rec.length} recorded measurements for ${A.length} approaches`);
        const worst = Math.min(...A.map((a, i) => a.verdict === 'avoid' ? st[i].work : Infinity));
        A.forEach((a, i) => { if (a.verdict === 'best' && st[i].work > worst) bad(`approach "${a.name}" is marked best but does more work at scale (${st[i].work}) than an approach marked avoid (${worst})`); });
      }
    }
    if (problems.length) { fail++; errs.push(`✗ ${p.id} (${p._file})\n  - ${problems.join('\n  - ')}`); }
    else pass++;
  }

  // 6. pages ↔ problems
  if (!filter && (!PART || PART[0] === 0)) {
    allIds.forEach(id => ids.add(id));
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

  if (process.env.SHOW_BENCH) for (const [id, lines] of bench) console.log(`· ${id}\n    ${lines.join('\n    ')}`);
  if (errs.length) console.log(errs.join('\n\n') + '\n');
  const srvVer = srv ? srv.version.split(' ')[0] : '';
  if (srv) { srv.stop(); srv = null; }
  const T = { pass, fail, stages: stagesRun, queries: queriesRun, approaches: approachesRun, txn: txnRun, skipped: txnSkipped, srv: srvVer, pg: (await db.query('show server_version')).rows[0].server_version };
  if (PART) await new Promise(r => process.stdout.write('@@' + JSON.stringify({ ...T, seen }) + '\n', r));
  else report(T, 0, t0, '');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
