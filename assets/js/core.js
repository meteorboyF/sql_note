// core.js — shared by the browser (window.SQC) and tools/verify.js (require).
//
// Holds everything that must behave identically in both places:
//   * the SQL tokenizer and clause splitter (analyze)
//   * the automatic logical-pipeline decomposition (pipeline): FROM → JOIN → WHERE →
//     GROUP BY → HAVING → SELECT → DISTINCT → ORDER BY → LIMIT, each stage built as a
//     real query that runs on PostgreSQL (PGlite)
//   * the join-view and NULL-view query builders
//   * result normalisation, the expected-output parser and the result comparer
//   * the `-->` note parser for "every line explained"
// Nothing here talks to a database directly: callers pass run(sql, opts) -> {cols, rows}.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SQC = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ------------------------------------------------------------------ tokenizer
  const OPCH = '+-*/<>=~!@#%^&|`?:';
  function tokenize(s) {
    const out = []; let i = 0; const n = s.length;
    const push = (t, st) => out.push({ t, v: s.slice(st, i), s: st, e: i });
    while (i < n) {
      const c = s[i], st = i;
      if (c === ' ' || c === '\t' || c === '\n' || c === '\r') { while (i < n && /\s/.test(s[i])) i++; push('ws', st); continue; }
      if (c === '-' && s[i + 1] === '-') { while (i < n && s[i] !== '\n') i++; push('com', st); continue; }
      if (c === '/' && s[i + 1] === '*') { const j = s.indexOf('*/', i + 2); i = j < 0 ? n : j + 2; push('com', st); continue; }
      if (c === "'") { i++; while (i < n) { if (s[i] === "'") { if (s[i + 1] === "'") { i += 2; continue; } i++; break; } i++; } push('str', st); continue; }
      if (c === '"') { i++; while (i < n && s[i] !== '"') i++; i++; push('qid', st); continue; }
      if (c === '$') {
        const m = /^\$([A-Za-z_]\w*)?\$/.exec(s.slice(i));
        if (m) { const tag = m[0]; const j = s.indexOf(tag, i + tag.length); i = j < 0 ? n : j + tag.length; push('str', st); continue; }
      }
      if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(s[i + 1] || ''))) {
        const m = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(s.slice(i)); i += m[0].length; push('num', st); continue;
      }
      if (/[A-Za-z_À-￿]/.test(c)) { while (i < n && /[A-Za-z0-9_$À-￿]/.test(s[i])) i++; push('word', st); continue; }
      if ('(),;.[]'.includes(c)) { i++; push(c, st); continue; }
      if (OPCH.includes(c)) { while (i < n && OPCH.includes(s[i]) && !(s[i] === '-' && s[i + 1] === '-')) i++; push('op', st); continue; }
      i++; push('other', st);
    }
    return out;
  }

  // Replace comments by spaces (same length, newlines kept) so offsets still line up.
  function blankComments(s) {
    return tokenize(s).map(t => t.t === 'com' ? t.v.replace(/[^\n]/g, ' ') : t.v).join('');
  }

  // Significant tokens with paren depth and upper-cased words.
  function sigTokens(s) {
    const sig = []; let d = 0;
    for (const t of tokenize(s)) {
      if (t.t === 'ws' || t.t === 'com') continue;
      if (t.t === '(') { t.d = d++; } else if (t.t === ')') { t.d = --d; } else t.d = d;
      if (t.t === 'word') t.u = t.v.toUpperCase();
      sig.push(t);
    }
    return sig;
  }

  const AGG = new Set(['COUNT', 'SUM', 'AVG', 'MIN', 'MAX', 'STRING_AGG', 'ARRAY_AGG', 'BOOL_AND', 'BOOL_OR', 'EVERY', 'JSON_AGG', 'JSONB_AGG',
    'JSON_OBJECT_AGG', 'JSONB_OBJECT_AGG', 'PERCENTILE_CONT', 'PERCENTILE_DISC', 'MODE', 'STDDEV', 'STDDEV_POP', 'STDDEV_SAMP', 'VARIANCE',
    'VAR_POP', 'VAR_SAMP', 'CORR', 'COVAR_POP', 'COVAR_SAMP', 'BIT_AND', 'BIT_OR', 'XMLAGG', 'REGR_SLOPE', 'ANY_VALUE', 'GROUPING']);
  const JOINMOD = new Set(['NATURAL', 'LEFT', 'RIGHT', 'FULL', 'INNER', 'CROSS', 'OUTER']);
  const CLAUSE_STOP = new Set(['FROM', 'WHERE', 'GROUP', 'HAVING', 'WINDOW', 'ORDER', 'LIMIT', 'OFFSET', 'FETCH', 'UNION', 'INTERSECT', 'EXCEPT', 'FOR']);

  function matchParen(sig, i) { // sig[i] is '(' → index of matching ')'
    const d = sig[i].d;
    for (let j = i + 1; j < sig.length; j++) if (sig[j].t === ')' && sig[j].d === d) return j;
    return sig.length - 1;
  }

  // Find aggregate / window calls in sig[a..b) at the outer query level (skips scalar subqueries).
  function calls(sig, a, b) {
    const res = { agg: [], win: [] };
    for (let i = a; i < b; i++) {
      const t = sig[i];
      if (t.t === '(' && sig[i + 1] && sig[i + 1].u === 'SELECT') { i = matchParen(sig, i); continue; }
      if (t.t === 'word' && sig[i + 1] && sig[i + 1].t === '(' && (AGG.has(t.u) || ['ROW_NUMBER', 'RANK', 'DENSE_RANK', 'NTILE', 'LAG', 'LEAD', 'FIRST_VALUE', 'LAST_VALUE', 'NTH_VALUE', 'PERCENT_RANK', 'CUME_DIST'].includes(t.u))) {
        const close = matchParen(sig, i + 1);
        let k = close + 1;
        if (sig[k] && sig[k].u === 'WITHIN' && sig[k + 2] && sig[k + 2].t === '(') k = matchParen(sig, k + 2) + 1;
        if (sig[k] && sig[k].u === 'FILTER' && sig[k + 1] && sig[k + 1].t === '(') k = matchParen(sig, k + 1) + 1;
        const item = { name: t.u, s: t.s, e: sig[close].e };
        if (sig[k] && sig[k].u === 'OVER') res.win.push(item); else if (AGG.has(t.u)) res.agg.push(item);
      }
    }
    return res;
  }

  // Split sig[a..b) on depth-`d` commas → [[startIdx, endIdx), ...]
  function splitCommas(sig, a, b, d) {
    const parts = []; let st = a;
    for (let i = a; i < b; i++) if (sig[i].t === ',' && sig[i].d === d) { parts.push([st, i]); st = i + 1; }
    if (st < b) parts.push([st, b]);
    return parts;
  }

  // ------------------------------------------------------------------ analyze
  // Splits one SELECT statement into its clauses. Returns {kind, ...}.
  //   kind 'select'  — usable for automatic stages
  //   kind 'setop'   — top-level UNION/INTERSECT/EXCEPT (needs authored stages)
  //   kind 'dml'     — INSERT/UPDATE/DELETE/MERGE/DDL
  //   kind 'multi'   — several statements
  function analyze(sql) {
    const src = blankComments(sql);
    let sig = sigTokens(src);
    while (sig.length && sig[sig.length - 1].t === ';') sig.pop();
    if (!sig.length) return { kind: 'empty' };
    if (sig.some(t => t.t === ';' && t.d === 0)) return { kind: 'multi' };
    let k = 0, withS = null;
    if (sig[0].u === 'WITH') {
      withS = sig[0].s;
      k = 1;
      while (k < sig.length && !(sig[k].d === 0 && ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'MERGE', 'VALUES', 'TABLE'].includes(sig[k].u))) k++;
      if (k >= sig.length) return { kind: 'other' };
    }
    const head = sig[k];
    if (head.u !== 'SELECT') return { kind: head.u === 'INSERT' || head.u === 'UPDATE' || head.u === 'DELETE' || head.u === 'MERGE' ? 'dml' : 'other', stmt: head.u };
    const a = { kind: 'select', src, sig, W: withS === null ? '' : src.slice(withS, head.s), withS, selS: head.s, clauses: {} };
    // locate depth-0 clause keywords
    const marks = [{ name: 'SELECT', i: k, s: head.s }];
    for (let i = k + 1; i < sig.length; i++) {
      const t = sig[i]; if (t.d !== 0 || t.t !== 'word') continue;
      if (t.u === 'FROM') { // skip IS [NOT] DISTINCT FROM
        if (sig[i - 1] && sig[i - 1].u === 'DISTINCT' && sig[i - 2] && (sig[i - 2].u === 'IS' || sig[i - 2].u === 'NOT')) continue;
        marks.push({ name: 'FROM', i, s: t.s });
      } else if (t.u === 'WHERE' || t.u === 'HAVING' || t.u === 'WINDOW' || t.u === 'LIMIT' || t.u === 'OFFSET' || t.u === 'FETCH') marks.push({ name: t.u, i, s: t.s });
      else if ((t.u === 'GROUP' || t.u === 'ORDER') && sig[i + 1] && sig[i + 1].u === 'BY') marks.push({ name: t.u === 'GROUP' ? 'GROUP BY' : 'ORDER BY', i, s: t.s, kwLen: 2 });
      else if (t.u === 'UNION' || t.u === 'INTERSECT' || t.u === 'EXCEPT') return { kind: 'setop', op: t.u };
      else if (t.u === 'FOR') return { kind: 'other' };
    }
    marks.forEach((m, j) => {
      const next = marks[j + 1];
      const bi = m.i + (m.kwLen || 1);
      const ei = next ? next.i : sig.length;
      const bodyS = sig[bi] ? sig[bi].s : src.length;
      const bodyE = ei > bi ? sig[ei - 1].e : bodyS;
      a.clauses[m.name] = { s: m.s, e: bodyE, bi, ei, text: src.slice(bodyS, bodyE).trim() };
    });
    const sel = a.clauses.SELECT;
    // DISTINCT / DISTINCT ON
    let si = sel.bi;
    if (sig[si] && sig[si].u === 'DISTINCT') {
      if (sig[si + 1] && sig[si + 1].u === 'ON') { const c = matchParen(sig, si + 2); a.distinctOn = src.slice(sig[si + 2].s, sig[c].e); si = c + 1; }
      else { a.distinct = true; si++; }
    } else if (sig[si] && sig[si].u === 'ALL') si++;
    a.selectList = splitCommas(sig, si, sel.ei, 0).map(([x, y]) => item(sig, src, x, y));
    a.selectText = sig[si] ? src.slice(sig[si].s, sig[sel.ei - 1].e).trim() : '*';
    const sc = calls(sig, si, sel.ei);
    a.windows = sc.win; a.aggs = sc.agg;
    if (a.clauses.HAVING) a.aggs = a.aggs.concat(calls(sig, a.clauses.HAVING.bi, a.clauses.HAVING.ei).agg);
    // FROM and joins
    const fr = a.clauses.FROM;
    if (fr) {
      a.from = fr.text;
      const joinIdx = [];
      for (let i = fr.bi; i < fr.ei; i++) {
        if (sig[i].d !== 0) continue;
        if (sig[i].t === ',') a.commaJoin = true;
        if (sig[i].u === 'JOIN') { let st = i; while (st - 1 >= fr.bi && JOINMOD.has(sig[st - 1].u)) st--; joinIdx.push({ st, j: i }); }
      }
      a.joins = [];
      a.firstItem = joinIdx.length ? src.slice(sig[fr.bi].s, sig[joinIdx[0].st - 1].e).trim() : a.from;
      joinIdx.forEach((J, n) => {
        const endI = n + 1 < joinIdx.length ? joinIdx[n + 1].st : fr.ei;
        const mods = sig.slice(J.st, J.j).map(t => t.u).filter(u => u !== 'OUTER');
        let type = mods.join(' ') || 'INNER';
        let ri = J.j + 1, lateral = false;
        if (sig[ri] && sig[ri].u === 'LATERAL') { lateral = true; ri++; }
        let ci = endI;
        for (let i = ri; i < endI; i++) if (sig[i].d === 0 && (sig[i].u === 'ON' || sig[i].u === 'USING')) { ci = i; break; }
        const rel = src.slice(sig[ri].s, sig[ci - 1].e).trim();
        const cond = ci < endI ? src.slice(sig[ci].s, sig[endI - 1].e).trim() : '';
        a.joins.push({ type, lateral, natural: mods.includes('NATURAL'), rel, cond, text: src.slice(sig[J.st].s, sig[endI - 1].e).trim(),
          s: sig[J.st].s, e: sig[endI - 1].e, upTo: src.slice(sig[fr.bi].s, sig[endI - 1].e).trim() });
      });
    }
    if (a.clauses.WHERE) a.where = a.clauses.WHERE.text;
    if (a.clauses['GROUP BY']) {
      const g = a.clauses['GROUP BY'];
      a.groupBy = g.text;
      a.groupingSets = sig.slice(g.bi, g.ei).some(t => ['ROLLUP', 'CUBE', 'GROUPING'].includes(t.u));
      a.groupItems = splitCommas(sig, g.bi, g.ei, 0).map(([x, y]) => src.slice(sig[x].s, sig[y - 1].e).trim());
    }
    if (a.clauses.HAVING) a.having = a.clauses.HAVING.text;
    if (a.clauses.WINDOW) a.window = a.clauses.WINDOW.text;
    if (a.clauses['ORDER BY']) a.orderBy = a.clauses['ORDER BY'].text;
    const lim = a.clauses.LIMIT && a.clauses.LIMIT.text, off = a.clauses.OFFSET && a.clauses.OFFSET.text, fe = a.clauses.FETCH && a.clauses.FETCH.text;
    if (lim) a.limit = /^\d+$/.test(lim) ? +lim : (lim.toUpperCase() === 'ALL' ? null : NaN);
    if (off) { const m = /^(\d+)(\s+rows?)?$/i.exec(off); a.offset = m ? +m[1] : NaN; }
    if (fe) { const m = /^(first|next)\s+(\d+)\s+rows?\s+only$/i.exec(fe); a.limit = m ? +m[2] : NaN; if (/ties/i.test(fe)) a.limit = NaN; }
    a.limitText = [lim && 'LIMIT ' + lim, off && 'OFFSET ' + off, fe && 'FETCH ' + fe].filter(Boolean).join(' ');
    return a;
  }

  function item(sig, src, x, y) {
    const text = src.slice(sig[x].s, sig[y - 1].e).trim();
    let expr = text, alias = null;
    const last = sig[y - 1], prev = sig[y - 2];
    if (y - x >= 3 && prev && prev.u === 'AS' && (last.t === 'word' || last.t === 'qid')) { alias = last.v; expr = src.slice(sig[x].s, prev.s).trim(); }
    else if (y - x >= 2 && (last.t === 'word' || last.t === 'qid') && !KW_END.has(last.u) && prev && (prev.t === ')' || prev.t === 'word' || prev.t === 'qid' || prev.t === 'num' || prev.t === 'str') && !(prev.t === 'word' && KW_PRE.has(prev.u))) {
      alias = last.v; expr = src.slice(sig[x].s, prev.e).trim();
    }
    let name = alias;
    if (!name) { // output column name PostgreSQL would give
      if (last.t === 'word' && (y - x === 1 || (prev && prev.t === '.'))) name = last.v.toLowerCase();
      else if (last.t === 'qid' && (y - x === 1 || (prev && prev.t === '.'))) name = last.v;
      else if (sig[x].t === 'word' && sig[x + 1] && sig[x + 1].t === '(') name = sig[x].v.toLowerCase();
    }
    if (name && name[0] === '"') name = name.slice(1, -1); else if (name && alias) name = name.toLowerCase();
    return { text, expr, alias, name };
  }
  const KW_END = new Set(['END', 'NULL', 'TRUE', 'FALSE', 'ASC', 'DESC', 'FIRST', 'LAST']);
  const KW_PRE = new Set(['CASE', 'WHEN', 'THEN', 'ELSE', 'AND', 'OR', 'NOT', 'IS', 'IN', 'DISTINCT', 'BETWEEN', 'LIKE', 'ILIKE']);

  // ------------------------------------------------------------------ values
  function fmtVal(v) {
    if (v === null || v === undefined) return null;
    if (typeof v === 'boolean') return v ? 'true' : 'false';
    if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(+v.toPrecision(15));
    if (typeof v === 'bigint') return v.toString();
    if (v instanceof Date) return isNaN(v) ? 'Invalid Date' : v.toISOString().replace('T', ' ').replace(/\.000Z$/, '').replace(/ 00:00:00$/, '');
    if (Array.isArray(v) && v.some(x => x && typeof x === 'object' && !Array.isArray(x) && !(x instanceof Date))) return JSON.stringify(v); // JSON, e.g. EXPLAIN (FORMAT JSON)
    if (Array.isArray(v)) return '{' + v.map(x => { const f = fmtVal(x); return f === null ? 'NULL' : (/[,{}\s"]/.test(f) ? JSON.stringify(f) : f); }).join(',') + '}';
    if (typeof v === 'object') return JSON.stringify(v);
    return String(v);
  }
  // PGlite exec/query results → {cols, rows (strings|null), types}
  function toResult(results) {
    const list = Array.isArray(results) ? results : [results];
    let r = null;
    for (const x of list) if (x && x.fields && x.fields.length) r = x;
    if (!r) { const last = list[list.length - 1] || {}; return { cols: [], rows: [], affected: last.affectedRows || 0, nores: true }; }
    return { cols: r.fields.map(f => f.name), types: r.fields.map(f => f.dataTypeID), rows: r.rows.map(row => (Array.isArray(row) ? row : r.fields.map(f => row[f.name])).map(fmtVal)) };
  }
  // PGlite parsers: keep dates/timestamps as the text PostgreSQL prints.
  const PARSERS = { 1082: v => v, 1114: v => v, 1184: v => v, 1083: v => v, 1266: v => v };

  // Expected output, written as a pipe table:  "name | total\nJoe | 3\nAmy | NULL"
  function parseExpected(text) {
    if (!text) return null;
    const lines = text.replace(/^\s*\n/, '').replace(/\n\s*$/, '').split('\n').map(l => l.trim()).filter(l => l !== '');
    const cell = c => { c = c.trim(); return c === 'NULL' ? null : c === "''" ? '' : c; };
    const cols = lines[0].split('|').map(c => c.trim());
    return { cols, rows: lines.slice(1).map(l => { const cs = l.split('|').map(cell); return cs; }) };
  }
  const key = row => JSON.stringify(row);
  // Compare an actual result with the expected one. Order matters only when `ordered`.
  function compare(actual, expected, ordered) {
    const res = { ok: true, missing: [], extra: [], colsOk: true, msg: '' };
    if (!expected) { res.ok = false; res.msg = 'no expected output'; return res; }
    if (actual.cols.length !== expected.cols.length) { res.ok = false; res.colsOk = false; res.msg = `expected ${expected.cols.length} column(s) (${expected.cols.join(', ')}), got ${actual.cols.length} (${actual.cols.join(', ')})`; }
    if (ordered) {
      const n = Math.max(actual.rows.length, expected.rows.length);
      for (let i = 0; i < n; i++) {
        const a = actual.rows[i], e = expected.rows[i];
        if (!a) { res.missing.push(e); continue; }
        if (!e) { res.extra.push(a); continue; }
        if (key(a) !== key(e)) { res.missing.push(e); res.extra.push(a); res.orderIssue = true; }
      }
    } else {
      const bag = new Map();
      for (const e of expected.rows) bag.set(key(e), (bag.get(key(e)) || 0) + 1);
      for (const a of actual.rows) { const k = key(a); if (bag.get(k)) bag.set(k, bag.get(k) - 1); else res.extra.push(a); }
      for (const [k, c] of bag) for (let i = 0; i < c; i++) res.missing.push(JSON.parse(k));
    }
    if (res.missing.length || res.extra.length) res.ok = false;
    if (ordered && res.orderIssue) {
      const s = r => r.map(key).sort().join('\n');
      if (s(actual.rows) === s(expected.rows)) res.msg = 'right rows, wrong order (this problem needs ORDER BY)';
    }
    return res;
  }
  function endsWithOrderBy(sql) { const a = analyze(sql); return !!(a.kind === 'select' && a.orderBy); }

  // ------------------------------------------------------------------ notes
  // Each code line may end with  "--> explanation". Returns [{n, code, note, auto}]
  function splitNotes(sql) {
    const lines = sql.replace(/^\s*\n/, '').replace(/\s+$/, '').split('\n');
    const ind = Math.min(...lines.filter(l => l.trim()).map(l => l.match(/^ */)[0].length));
    return lines.map((l, i) => {
      const j = l.indexOf('-->');
      let code = (j >= 0 ? l.slice(0, j) : l).replace(/\s+$/, '').slice(ind);
      const note = j >= 0 ? l.slice(j + 3).trim() : '';
      let auto = null;
      if (!note) {
        const c = code.trim();
        if (c === '') auto = '';
        else if (/^[)\];,]+$/.test(c)) auto = c.startsWith(')') ? 'Closes the bracket opened above.' : 'Ends the statement.';
      }
      return { n: i + 1, code, note: note || auto || '', auto: auto !== null && !note, missing: !note && auto === null };
    });
  }
  function cleanCode(sql) { return splitNotes(sql).map(l => l.code).join('\n'); }
  function lineOf(sql, off) { // 1-based line in the (leading-blank-trimmed) source
    const lead = sql.match(/^\s*\n/); const base = lead ? lead[0].length : 0;
    let n = 1; for (let i = base; i < off && i < sql.length; i++) if (sql[i] === '\n') n++;
    return n;
  }

  // ------------------------------------------------------------------ setup
  function setupSQL(schemaName, setup) {
    return `DROP SCHEMA IF EXISTS ${schemaName} CASCADE; CREATE SCHEMA ${schemaName}; SET search_path TO ${schemaName}, public;\n${setup || ''}`;
  }
  // VACUUM cannot run inside the implicit transaction of a multi-statement call, so the setup is cut
  // into chunks: each VACUUM statement runs on its own.
  function setupChunks(schemaName, setup) {
    return setupSQL(schemaName, setup).split(/^(VACUUM\b[^;]*;)[ \t]*$/im).map(x => x.trim()).filter(Boolean);
  }
  async function execSetup(db, schemaName, setup) { for (const c of setupChunks(schemaName, setup)) await db.exec(c); }
  function tablesIn(setup) {
    const out = []; const re = /create\s+(?:temp(?:orary)?\s+)?table\s+(?:if\s+not\s+exists\s+)?("?[\w.]+"?)/gi; let m;
    while ((m = re.exec(blankComments(setup || '')))) if (!out.includes(m[1])) out.push(m[1]);
    return out;
  }

  // ------------------------------------------------------------------ shared dataset
  // Problems without their own schema run on the shared dataset. `uses` = the shared tables the
  // problem's queries mention (shown in the card instead of all six).
  function useShared(p, shared) {
    if (p.schema || !shared) return p;
    p.schema = shared.schema; p.data = shared.data + (p.extra ? '\n' + p.extra : ''); p.shared = true;
    const text = blankComments([p.sql, ...(p.tryit || []).map(t => t.sql || ''), ...(p.wrong || []).map(w => w.sql)].join('\n')).toLowerCase();
    p.uses = p.uses || shared.tables.filter(t => new RegExp('\\b' + t + '\\b').test(text));
    return p;
  }
  function schemaFor(schema, tables) { // the CREATE TABLE statements of just these tables
    return schema.split(/;\s*\n/).map(x => x.replace(/;\s*$/, '')).filter(st => {
      const m = /create\s+table\s+(\w+)/i.exec(st); return m && tables.includes(m[1].toLowerCase());
    }).join(';\n') + ';';
  }

  // ------------------------------------------------------------------ pipeline
  const KEEP = { keep: 1, false: 1, unknown: 1 };
  const kc = p => `CASE WHEN (${p}) THEN 'keep' WHEN NOT (${p}) THEN 'false' ELSE 'unknown' END`;
  const short = (s, n = 70) => { s = s.replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
  const plural = (n, w, ws) => n + ' ' + (n === 1 ? w : (ws || w + 's'));

  // Pull the special marker columns (_keep, _grp, _key) out of a result.
  function extract(res) {
    const out = { cols: [], rows: [], keep: null, grp: null, gkey: null };
    const idx = { _keep: res.cols.indexOf('_keep'), _grp: res.cols.indexOf('_grp'), _key: res.cols.indexOf('_key') };
    const skip = new Set(Object.values(idx).filter(i => i >= 0));
    out.cols = res.cols.filter((c, i) => !skip.has(i));
    out.rows = res.rows.map(r => r.filter((c, i) => !skip.has(i)));
    if (idx._keep >= 0) out.keep = res.rows.map(r => { const v = r[idx._keep]; return v === 'true' ? 'keep' : v === 'false' ? 'false' : v === null ? 'unknown' : v; });
    if (idx._grp >= 0) out.grp = res.rows.map(r => +r[idx._grp]);
    if (idx._key >= 0) out.gkey = res.rows.map(r => r[idx._key]);
    return out;
  }

  // Build and run every stage. run(sql, {after}) must rebuild the problem's tables first.
  async function pipeline(p, sql, run) {
    if (p.stages) return authoredStages(p, sql, run);
    const a = analyze(sql);
    if (a.kind !== 'select') {
      return { unsupported: a.kind === 'setop' ? `This query uses ${a.op} at the top level, which cannot be split into stages automatically.` :
        a.kind === 'dml' ? 'This is a data-changing statement; it has no SELECT pipeline.' : 'This statement cannot be split into stages automatically.', stages: [] };
    }
    const W = a.W, stages = [];
    const lines = (s, e) => [lineOf(sql, s), lineOf(sql, e)];
    const add = async (st) => {
      const raw = await run(st.sql);
      Object.assign(st, extract(raw));
      st.prev = stages.length ? stages[stages.length - 1] : null;
      if (st.prev && st.hlNew !== false) st.hl = st.cols.map(c => !st.prev.cols.includes(c));
      stages.push(st);
      return st;
    };
    const live = st => st.keep ? st.keep.filter(k => k === 'keep').length : st.rows.length;
    if (!a.from) {
      const st = await add({ key: 'select', name: 'SELECT', sql: sql, range: lines(a.clauses.SELECT.s, a.clauses.SELECT.e) });
      st.note = `There is no FROM, so SELECT evaluates its expressions once and returns a single row.`;
      return { stages, final: st };
    }
    const fromC = a.clauses.FROM;
    // 0. WITH: every (non data-changing) CTE as its own stage
    for (const c of parseCTEs(a)) {
      if (c.dml) continue;
      const st = await add({ key: 'cte', name: 'WITH ' + c.name, sql: `${W}SELECT * FROM ${c.name}`, range: lines(c.s, c.e), hlNew: false });
      st.note = c.recursive
        ? `<b>Recursive CTE</b> <code>${esc(c.name)}</code>: the anchor part runs once, then the recursive part runs again and again on the rows the previous round produced, until a round produces nothing. All ${plural(st.rows.length, 'row')} it produced are shown${'' }. Open the <b>Recursion</b> tab (when present) to see the rounds one by one.`
        : `CTE <code>${esc(c.name)}</code> is a named subquery: ${plural(st.rows.length, 'row')}. Later CTEs and the main query can read it like a table. Building a query CTE by CTE lets you check each step on its own — exactly what this stage shows.`;
    }
    // 1. FROM
    {
      const st = await add({ key: 'from', name: 'FROM', sql: `${W}SELECT * FROM ${a.firstItem}`, range: lines(fromC.s, a.joins.length ? a.joins[0].s - 1 : fromC.e) });
      st.note = a.commaJoin
        ? `FROM lists several tables separated by commas: that is a CROSS JOIN, every row of one with every row of the other (${plural(st.rows.length, 'row')}). Any WHERE condition linking them is applied in the WHERE stage.`
        : /^\(/.test(a.firstItem)
          ? `FROM is a <b>subquery</b>: it runs completely first, and its result (${plural(st.rows.length, 'row')}, shown here) is treated as an ordinary table by the outer query. Anything it computed — even window functions or aggregates — is now a plain column the outer WHERE can filter.`
          : `FROM reads <code>${esc(short(a.firstItem))}</code>: ${plural(st.rows.length, 'row')}, every column. Nothing is filtered yet; every later clause works on this row set.`;
    }
    // 2. JOINs
    for (const j of a.joins) {
      const before = stages[stages.length - 1].rows.length;
      const st = await add({ key: 'join', name: j.type === 'INNER' ? 'JOIN' : j.type + ' JOIN', sql: `${W}SELECT * FROM ${j.upTo}`, range: lines(j.s, j.e), join: j });
      const n = st.rows.length;
      let why = '';
      if (j.type.includes('CROSS')) why = `A CROSS JOIN pairs every row with every row: ${before} × (right side) = ${n}.`;
      else if (j.type.includes('LEFT')) why = `LEFT JOIN keeps every row from the left side. A left row with no match gets one row with NULLs in the right side's columns; a left row with several matches is repeated once per match.`;
      else if (j.type.includes('RIGHT')) why = `RIGHT JOIN keeps every row from the right side; unmatched right rows get NULLs for the left side's columns.`;
      else if (j.type.includes('FULL')) why = `FULL JOIN keeps unmatched rows from both sides, NULL-filling the missing half.`;
      else why = `INNER JOIN keeps only pairs where <code>${esc(short(j.cond.replace(/^(on|using)\s+/i, ''), 60))}</code> is TRUE. Rows with no partner disappear, and rows with several partners are repeated.`;
      st.note = `<code>${esc(short(j.text, 60))}</code>: ${before} rows → ${plural(n, 'row')}. ${why}` + (n > before && !j.type.includes('CROSS') ? ` <b>Fan-out:</b> the row count grew, so at least one row matched more than once — watch out if you SUM or COUNT after this.` : '');
    }
    // 3. WHERE
    const Wc = a.where ? ` WHERE ${a.where}` : '';
    if (a.where) {
      const st = await add({ key: 'where', name: 'WHERE', sql: `${W}SELECT *, ${kc(a.where)} AS _keep FROM ${a.from}`, range: lines(a.clauses.WHERE.s, a.clauses.WHERE.e) });
      const unk = st.keep.filter(k => k === 'unknown').length, kept = live(st);
      st.note = `WHERE <code>${esc(short(a.where, 70))}</code> is checked on each row and kept ${kept} of ${st.rows.length} rows.` +
        (unk ? ` <b>${plural(unk, 'row')} ${unk === 1 ? 'was' : 'were'} dropped because the condition was NULL (unknown)</b>, not FALSE: WHERE keeps only rows where it is TRUE.` : '') +
        ` WHERE runs before GROUP BY and SELECT, so it cannot see aggregates or column aliases.`;
    }
    // 4. GROUP BY
    const grouped = !!a.groupBy || a.aggs.length > 0;
    let keys = [];
    if (a.groupBy && !a.groupingSets) {
      const inputCols = stages[stages.length - 1].cols.map(c => c.toLowerCase());
      keys = a.groupItems.map(g => {
        if (/^\d+$/.test(g)) { const it = a.selectList[+g - 1]; return it ? it.expr : g; }
        const bare = g.replace(/^"|"$/g, '');
        if (/^[\w"]+$/.test(g) && !inputCols.includes(bare.toLowerCase())) { const it = a.selectList.find(s => s.alias && s.name === (g[0] === '"' ? bare : bare.toLowerCase())); if (it) return it.expr; }
        return g;
      });
      const keyExpr = `concat_ws(' · ', ${keys.map(k => `coalesce((${k})::text, 'NULL')`).join(', ')})`;
      const st = await add({ key: 'group', name: 'GROUP BY', sql: `${W}SELECT *, dense_rank() OVER (ORDER BY ${keys.join(', ')}) AS _grp, ${keyExpr} AS _key FROM ${a.from}${Wc} ORDER BY _grp`, range: lines(a.clauses['GROUP BY'].s, a.clauses['GROUP BY'].e), hlNew: false });
      const g = new Set(st.grp).size;
      st.note = `GROUP BY <code>${esc(short(a.groupBy, 50))}</code> sorts the ${st.rows.length} surviving rows into <b>${plural(g, 'group')}</b> (one colour band per group). Rows with equal keys share a band — and all NULL keys share one band. From here on, each group will become exactly one output row, so SELECT may only use the group keys and aggregates.`;
      st.groups = g;
    } else if (a.groupBy && a.groupingSets) {
      const st = await add({ key: 'group', name: 'GROUP BY', sql: `${W}SELECT * FROM ${a.from}${Wc}`, range: lines(a.clauses['GROUP BY'].s, a.clauses['GROUP BY'].e), hlNew: false });
      st.note = `<code>${esc(short(a.groupBy, 60))}</code> asks for several groupings at once (like running a few GROUP BYs and UNION-ing them). These are the input rows; in the SELECT stage, NULL in a key column marks a subtotal or grand-total row.`;
    } else if (grouped) {
      const st = await add({ key: 'group', name: 'GROUP BY', implicit: true, sql: `${W}SELECT *, 1 AS _grp, 'all rows' AS _key FROM ${a.from}${Wc}`, range: lines(a.clauses.SELECT.s, a.clauses.SELECT.e), hlNew: false });
      st.note = `There is no GROUP BY, but the query uses an aggregate (${[...new Set(a.aggs.map(x => x.name))].join(', ')}). So all ${plural(st.rows.length, 'row')} form <b>one single group</b> and the result has exactly one row — even if no rows survived.`;
      st.groups = 1;
    }
    // 5. HAVING
    const Gc = a.groupBy ? ` GROUP BY ${a.groupBy}` : '';
    if (a.having) {
      const names = a.groupBy && !a.groupingSets ? keys.map((k, i) => { const it = a.selectList.find(s => s.expr === k && s.name); return `${k} AS "${it ? it.name : short(a.groupItems[i], 30).replace(/"/g, '')}"`; }) : [];
      const hc = calls(a.sig, a.clauses.HAVING.bi, a.clauses.HAVING.ei).agg.map(c => a.src.slice(c.s, c.e));
      const extra = [...new Set(hc)].filter(x => x.toLowerCase() !== 'count(*)').map(x => `${x} AS "${short(x, 40).replace(/"/g, '')}"`);
      const colsSql = [...names, 'count(*) AS rows_in_group', ...extra, `${kc(a.having)} AS _keep`].join(', ');
      const st = await add({ key: 'having', name: 'HAVING', sql: `${W}SELECT ${colsSql} FROM ${a.from}${Wc}${Gc}`, range: lines(a.clauses.HAVING.s, a.clauses.HAVING.e), hlNew: false });
      st.hl = st.cols.map((c, i) => i >= names.length);
      const unk = st.keep.filter(k => k === 'unknown').length;
      st.note = `HAVING <code>${esc(short(a.having, 60))}</code> is checked once per <b>group</b> (one row per group here) and kept ${live(st)} of ${plural(st.rows.length, 'group')}.` + (unk ? ` ${unk} group(s) gave NULL and were dropped.` : '') + ` Unlike WHERE, HAVING runs after grouping, so it can use aggregates.`;
    }
    // 6. SELECT (window functions run here)
    const base = `${a.from}${Wc}${Gc}${a.having ? ' HAVING ' + a.having : ''}${a.window ? ' WINDOW ' + a.window : ''}`;
    let selSt;
    if (a.distinctOn) {
      selSt = await add({ key: 'select', name: 'SELECT + DISTINCT ON', sql: `${W}SELECT DISTINCT ON ${a.distinctOn} ${a.selectText} FROM ${base}${a.orderBy ? ' ORDER BY ' + a.orderBy : ''}`, range: lines(a.clauses.SELECT.s, a.clauses.SELECT.e) });
      selSt.note = `DISTINCT ON <code>${esc(a.distinctOn)}</code> keeps the <b>first row of each key</b>, where "first" is decided by ORDER BY (which must start with the same expressions). Result: ${plural(selSt.rows.length, 'row')}.`;
    } else {
      selSt = await add({ key: 'select', name: a.windows.length ? 'SELECT + window' : 'SELECT', sql: `${W}SELECT ${a.selectText} FROM ${base}`, range: lines(a.clauses.SELECT.s, a.clauses.SELECT.e) });
      const newCols = selSt.cols.filter((c, i) => selSt.hl && selSt.hl[i]);
      let n = `SELECT now computes the output columns`;
      n += grouped ? ` — one row per group (${plural(selSt.rows.length, 'row')}).` : ` for each of the ${plural(selSt.rows.length, 'row')}.`;
      if (newCols.length) n += ` Computed / renamed columns are highlighted: <code>${newCols.map(esc).join('</code>, <code>')}</code>.`;
      if (a.windows.length) n += ` <b>Window functions (${[...new Set(a.windows.map(w => w.name))].join(', ')}) run in this stage</b>, after WHERE/GROUP BY/HAVING, looking across the surviving rows without collapsing them. That is why they cannot appear in WHERE.`;
      n += ` Aliases defined here (AS …) only exist from now on — ORDER BY can use them, WHERE could not.`;
      selSt.note = n;
    }
    // 7. DISTINCT
    if (a.distinct) {
      const seen = new Set();
      const keep = selSt.rows.map(r => { const k = key(r); if (seen.has(k)) return 'dup'; seen.add(k); return 'keep'; });
      const st = { key: 'distinct', name: 'DISTINCT', sql: `-- duplicates marked on the SELECT-stage rows\n${W}SELECT DISTINCT ${a.selectText} FROM ${base}`, cols: selSt.cols, rows: selSt.rows, keep, range: lines(a.clauses.SELECT.s, a.clauses.SELECT.s + 15), prev: selSt };
      const check = await run(st.sql);
      st.check = check.rows.length;
      const d = keep.filter(k => k === 'dup').length;
      st.note = `DISTINCT removes rows that are identical in <b>every</b> output column: ${plural(d, 'duplicate')} struck out, ${check.rows.length} left. NULLs count as equal to each other here (unlike in =).`;
      stages.push(st);
    }
    // 8. ORDER BY
    let last = stages[stages.length - 1];
    if (a.orderBy && !a.distinctOn) {
      const st = await add({ key: 'order', name: 'ORDER BY', sql: `${W}SELECT ${a.distinct ? 'DISTINCT ' : ''}${a.selectText} FROM ${base} ORDER BY ${a.orderBy}`, range: lines(a.clauses['ORDER BY'].s, a.clauses['ORDER BY'].e), hlNew: false });
      st.note = `ORDER BY <code>${esc(short(a.orderBy, 60))}</code> sorts the final rows. It runs after SELECT, so it may use column aliases. Without ORDER BY the row order is <b>not guaranteed</b>. In PostgreSQL, NULLs sort last in ASC and first in DESC unless you write NULLS FIRST/LAST.`;
      last = st;
    }
    // 9. LIMIT / OFFSET
    if (a.limitText) {
      const ok = (a.limit === undefined || a.limit === null || Number.isInteger(a.limit)) && (a.offset === undefined || Number.isInteger(a.offset));
      if (ok) {
        const off = a.offset || 0, lim = a.limit == null ? Infinity : a.limit;
        const keep = last.rows.map((r, i) => i < off ? 'offset' : i >= off + lim ? 'false' : 'keep');
        const st = { key: 'limit', name: 'LIMIT/OFFSET', sql: sql, cols: last.cols, rows: last.rows, keep, range: lines(a.clauses.LIMIT ? a.clauses.LIMIT.s : (a.clauses.OFFSET || a.clauses.FETCH).s, sql.length), prev: last };
        st.note = `<code>${esc(a.limitText)}</code>${off ? ` skips the first ${off} row(s) and then` : ''} keeps at most ${lim === Infinity ? 'all' : lim} row(s). It is applied last, after ORDER BY${a.orderBy ? '' : ' — and this query has no ORDER BY, so <b>which</b> rows you get is arbitrary'}.`;
        stages.push(st);
        last = st;
      } else {
        const st = await add({ key: 'limit', name: 'LIMIT/FETCH', sql: sql, range: lines((a.clauses.LIMIT || a.clauses.OFFSET || a.clauses.FETCH).s, sql.length), hlNew: false });
        st.note = `<code>${esc(a.limitText)}</code> trims the sorted rows to the final answer.`;
        last = st;
      }
    }
    return { stages, final: stages[stages.length - 1] };
  }

  async function authoredStages(p, sql, run) {
    const stages = [];
    for (const s of p.stages) {
      const raw = await run(s.sql, { after: !!s.after, before: s.before });
      const st = Object.assign({ key: s.key || 'custom', name: s.name, sql: s.sql, note: s.note, range: s.lines || null, authored: true }, extract(raw));
      st.prev = stages[stages.length - 1] || null;
      if (s.hl) st.hl = st.cols.map(c => s.hl.includes(c));
      else if (st.prev && s.hlNew !== false) st.hl = st.cols.map(c => !st.prev.cols.includes(c));
      stages.push(st);
    }
    return { stages, final: stages[stages.length - 1], authored: true };
  }

  // rows that survive a stage
  function liveRows(st) { return st.keep ? st.rows.filter((r, i) => st.keep[i] === 'keep') : st.rows; }

  // ------------------------------------------------------------------ join view
  function relAlias(rel) {
    const sig = sigTokens(rel);
    const last = sig[sig.length - 1], prev = sig[sig.length - 2];
    if (!last) return null;
    if (sig.length >= 2 && (last.t === 'word' || last.t === 'qid') && (prev.t === 'word' || prev.t === 'qid' || prev.t === ')')) {
      const body = prev.u === 'AS' ? rel.slice(0, prev.s).trim() : rel.slice(0, prev.e).trim();
      return { body, alias: last.v };
    }
    if (sig.length === 1 || (sig.length === 3 && sig[1].t === '.')) return { body: rel, alias: last.v };
    return null;
  }
  // Join view for join number idx of a FROM chain. Every relation is wrapped so it carries its own
  // row number (alias._rn); the left side of join idx is the result of everything before it, and each
  // left row is identified by the tuple of its relations' _rn values. LATERAL joins have no fixed
  // right table, so their right-hand rows are shown per left row.
  function joinPlan(sql, idx = 0) {
    const a = analyze(sql);
    if (a.kind !== 'select' || !a.joins || !a.joins.length || a.commaJoin) return null;
    const rels = [relAlias(a.firstItem)];
    for (const jj of a.joins) { if (jj.natural) return null; rels.push(relAlias(jj.rel)); }
    if (rels.some(r => !r)) return null;
    const j = a.joins[idx]; if (!j) return null;
    const W = a.W;
    const num = (r, lateral) => `${lateral ? 'LATERAL ' : ''}(SELECT row_number() OVER () AS _rn, * FROM ${r.body} ${r.alias}) ${r.alias}`;
    const upTo = k => {
      let t = num(rels[0]);
      for (let i = 0; i <= k; i++) { const jj = a.joins[i]; t += ` ${jj.type === 'INNER' ? '' : jj.type + ' '}JOIN ${num(rels[i + 1], jj.lateral)} ${jj.cond}`; }
      return t;
    };
    const prev = rels.slice(0, idx + 1).map(r => r.alias), R = rels[idx + 1];
    return {
      a, j, idx, prev, R, L: { alias: prev.length === 1 ? prev[0] : prev.join(' ⋈ ') }, lateral: j.lateral,
      joins: a.joins.map((x, i) => ({ i, text: x.text, type: x.type })),
      leftSql: `${W}SELECT ${prev.map(x => x + '.*').join(', ')} FROM ${upTo(idx - 1)}`,
      rightSql: j.lateral ? null : `${W}SELECT * FROM ${num(R)} ORDER BY _rn`,
      pairsSql: `${W}SELECT ${prev.map(x => x + '._rn').join(', ')}, ${R.alias}._rn${j.lateral ? ', ' + R.alias + '.*' : ''} FROM ${upTo(idx)}`,
    };
  }
  const hideRn = r => { const keep = r.cols.map((c, i) => c !== '_rn'); return { cols: r.cols.filter((c, i) => keep[i]), rows: r.rows.map(x => x.filter((v, i) => keep[i])) }; };
  async function joinView(sql, run, idx = 0) {
    const jp = joinPlan(sql, idx); if (!jp) return null;
    const left = await run(jp.leftSql), pr = await run(jp.pairsSql);
    const rnIdx = left.cols.map((c, i) => c === '_rn' ? i : -1).filter(i => i >= 0);
    const lkey = row => rnIdx.map(i => row[i]).join('|');
    const lmap = new Map(left.rows.map((r, i) => [lkey(r), i + 1]));
    const np = jp.prev.length;
    const pairs = pr.rows.map(r => { const k = r.slice(0, np).join('|'); const l = r.slice(0, np).every(v => v === null) ? null : (lmap.get(k) || null); return [l, r[np] === null ? null : +r[np]]; });
    const out = { plan: jp, left: hideRn(left), pairs };
    if (jp.lateral) {
      out.lateralCols = pr.cols.slice(np + 2);
      out.lateralRows = pr.rows.map(r => r.slice(np + 2));
    } else out.right = hideRn(await run(jp.rightSql));
    // The ON-vs-WHERE trap: a LEFT JOIN whose WHERE filters on the right table's columns.
    const { a, j, R } = jp;
    if (j.type === 'LEFT' && !j.lateral && a.where && /^on\b/i.test(j.cond) && new RegExp('\\b' + R.alias.replace(/"/g, '') + '\\.').test(a.where)) {
      const trap = { where: a.where, whereSql: `${a.W}SELECT * FROM ${a.from} WHERE ${a.where}`, onSql: `${a.W}SELECT * FROM ${a.from.replace(j.text, j.text + ' AND (' + a.where + ')')}` };
      try { trap.whereRes = await run(trap.whereSql); trap.onRes = await run(trap.onSql); out.trap = trap; } catch (e) { /* WHERE also mentions later tables: no side-by-side */ }
    }
    return out;
  }

  // ------------------------------------------------------------------ CTEs and recursion
  function parseCTEs(a) {
    if (!a || !a.W) return [];
    const sig = a.sig, src = a.src, out = [];
    let i = 1, recursive = false;
    if (sig[i] && sig[i].u === 'RECURSIVE') { recursive = true; i++; }
    while (i < sig.length && sig[i].s < a.selS) {
      const nameTok = sig[i++];
      if (sig[i] && sig[i].t === '(') i = matchParen(sig, i) + 1;
      if (sig[i] && sig[i].u === 'AS') i++;
      if (sig[i] && sig[i].u === 'NOT') i++;
      if (sig[i] && sig[i].u === 'MATERIALIZED') i++;
      if (!sig[i] || sig[i].t !== '(') break;
      const close = matchParen(sig, i);
      const body = src.slice(sig[i].e, sig[close].s).trim();
      let k = close + 1;
      while (k < sig.length && sig[k].s < a.selS && !(sig[k].t === ',' && sig[k].d === 0)) k++;
      out.push({ name: nameTok.v, body, s: nameTok.s, e: sig[k - 1].e, recursive: recursive && new RegExp('\\b' + nameTok.v + '\\b', 'i').test(body), dml: /^\s*(insert|update|delete|merge)\b/i.test(body) });
      i = k + 1;
    }
    return out;
  }
  // Split "anchor UNION [ALL] recursive" at the top-level UNION.
  function splitUnion(body) {
    const sig = sigTokens(body);
    const u = sig.findIndex(t => t.d === 0 && t.u === 'UNION');
    if (u < 0) return null;
    const all = sig[u + 1] && sig[u + 1].u === 'ALL';
    return { anchor: body.slice(0, sig[u].s).trim(), op: all ? 'UNION ALL' : 'UNION', step: body.slice(sig[u + (all ? 2 : 1)].s).trim() };
  }
  // cfg {cte, level, order?}: the recursive CTE's rows, by iteration (level column = iteration number).
  function recursiveSql(sql, cfg) {
    const a = analyze(sql);
    if (a.kind !== 'select' || !a.W) return null;
    return `${a.W}SELECT * FROM ${cfg.cte} ORDER BY ${cfg.level}${cfg.order ? ', ' + cfg.order : ''}`;
  }
  async function recursionView(sql, run, cfg) {
    const q = recursiveSql(sql, cfg); if (!q) return null;
    const res = await run(q);
    const li = res.cols.indexOf(cfg.level);
    const cte = parseCTEs(analyze(sql)).find(c => c.name.toLowerCase() === cfg.cte.toLowerCase());
    return { res, li, parts: cte ? splitUnion(cte.body) : null, levels: [...new Set(res.rows.map(r => r[li]))] };
  }

  // Per-row view: evaluate expressions (e.g. correlated subqueries) for every row of `from`.
  function rowSql(cfg) {
    const from = /^\s*(select|with|values)\b/i.test(cfg.from) ? `(${cfg.from}) AS s` : cfg.from;
    return `SELECT ${cfg.show || '*'}, ${cfg.exprs.map(e => `(${e.sql || e}) AS "${short(e.label || e.sql || e, 60).replace(/"/g, "'")}"`).join(', ')} FROM ${from}${cfg.order ? ' ORDER BY ' + cfg.order : ''}`;
  }

  // ------------------------------------------------------------------ Window view
  // cfg {from, calls:[{fn, over, label?}], note?}: `from` returns the rows the window function sees
  // (columns unqualified), fn is the call without OVER, over is the text inside OVER ( … ).
  // Frame membership is not simulated: PostgreSQL computes array_agg(_rn) over the same window.
  const RANKING = ['ROW_NUMBER', 'RANK', 'DENSE_RANK', 'NTILE', 'PERCENT_RANK', 'CUME_DIST'];
  function overParts(over) {
    const src = blankComments(over), sig = sigTokens(src);
    const at = {};
    sig.forEach((t, i) => {
      if (t.d !== 0) return;
      if (t.u === 'PARTITION' && sig[i + 1] && sig[i + 1].u === 'BY') at.p = i;
      else if (t.u === 'ORDER' && sig[i + 1] && sig[i + 1].u === 'BY') at.o = i;
      else if ((t.u === 'ROWS' || t.u === 'RANGE' || t.u === 'GROUPS') && at.f === undefined) at.f = i;
    });
    const seg = (k, skip) => {
      if (at[k] === undefined) return '';
      const nexts = Object.values(at).filter(v => v > at[k]);
      const e = nexts.length ? Math.min(...nexts) : sig.length;
      const b = at[k] + skip;
      return b < e ? src.slice(sig[b].s, sig[e - 1].e).trim() : '';
    };
    return { partition: seg('p', 2), order: seg('o', 2), frame: seg('f', 0) };
  }
  function fnParts(fn) {
    const src = blankComments(fn), sig = sigTokens(src);
    const name = sig[0] ? sig[0].u : '';
    const open = sig.findIndex(t => t.t === '(');
    const args = open < 0 ? [] : splitCommas(sig, open + 1, matchParen(sig, open), sig[open].d + 1).map(([x, y]) => src.slice(sig[x].s, sig[y - 1].e).trim());
    return { name, args };
  }
  function windowKind(name) {
    if (RANKING.includes(name)) return 'rank';
    if (name === 'LAG' || name === 'LEAD') return 'offset';
    if (name === 'FIRST_VALUE' || name === 'LAST_VALUE' || name === 'NTH_VALUE') return 'value';
    return 'agg';
  }
  function windowSql(cfg, call) {
    const { partition, order } = overParts(call.over);
    const { name, args } = fnParts(call.fn);
    const kind = windowKind(name);
    const sortKeys = [partition, order].filter(Boolean).join(', ') || 'true';
    const inner = `SELECT s.*, row_number() OVER (ORDER BY ${sortKeys}) AS _rn FROM (${cfg.from}) s`;
    const pw = partition ? `PARTITION BY ${partition}` : '';
    const peers = order ? `array_agg(_rn) OVER (${pw} ORDER BY ${order} RANGE BETWEEN CURRENT ROW AND CURRENT ROW)` : `array_agg(_rn) OVER (${pw})`;
    const ex = [`${call.fn} OVER (${call.over}) AS _val`, `${partition ? `dense_rank() OVER (ORDER BY ${partition})` : '1'} AS _part`,
      `${partition ? (partition.includes(',') ? `ROW(${partition})::text` : `(${partition})::text`) : `'whole table'`} AS _pk`, `${peers} AS _peers`];
    if (kind === 'agg' || kind === 'value') ex.push(`array_agg(_rn) OVER (${call.over}) AS _frame`);
    if (kind === 'offset') ex.push(`${name}(_rn${args[1] ? ', ' + args[1] : ''}) OVER (${call.over}) AS _target`);
    if (kind === 'value') ex.push(`${name}(_rn${name === 'NTH_VALUE' && args[1] ? ', ' + args[1] : ''}) OVER (${call.over}) AS _target`);
    return `SELECT t.*, ${ex.join(', ')} FROM (${inner}) t ORDER BY _rn`;
  }
  const intArr = v => v == null ? [] : String(v).replace(/[{}]/g, '').split(',').filter(x => x !== '' && x !== 'NULL').map(Number);
  async function windowView(cfg, run, ci = 0) {
    const call = cfg.calls[ci]; if (!call) return null;
    const res = await run(windowSql(cfg, call));
    const ix = c => res.cols.indexOf(c);
    const meta = ['_rn', '_val', '_part', '_pk', '_peers', '_frame', '_target'];
    const keep = res.cols.map((c, j) => meta.includes(c) ? -1 : j).filter(j => j >= 0);
    const rows = res.rows.map(r => {
      const g = c => ix(c) >= 0 ? r[ix(c)] : undefined;
      return { rn: +g('_rn'), val: g('_val'), part: +g('_part'), pk: g('_pk'), peers: intArr(g('_peers')),
        frame: g('_frame') === undefined ? null : intArr(g('_frame')), target: g('_target') == null ? null : +g('_target'), cells: keep.map(j => r[j]) };
    });
    const { name } = fnParts(call.fn);
    return { call, kind: windowKind(name), name, parts: overParts(call.over), cols: keep.map(j => res.cols[j]), rows };
  }
  // Text of `fn OVER (over)` with table qualifiers and spacing removed — used by verify to check that a
  // Window view describes a call that really is in the problem's SQL.
  const normWin = s => blankComments(s).replace(/\b[a-z_][a-z0-9_]*\./gi, '').replace(/\s+/g, '').toLowerCase();

  // ------------------------------------------------------------------ NULL view
  function nullSql(cfg) {
    const from = /^\s*(select|with|values)\b/i.test(cfg.from) ? `(${cfg.from}) AS s` : cfg.from;
    const cols = cfg.exprs.map(e => `CASE WHEN (${e}) THEN 'TRUE' WHEN NOT (${e}) THEN 'FALSE' ELSE 'NULL' END AS "${short(e, 60).replace(/"/g, "'")}"`);
    return `SELECT ${cfg.show || '*'}, ${cols.join(', ')} FROM ${from}`;
  }

  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

  // ------------------------------------------------------------------ Plan view
  // EXPLAIN ANALYZE on the real engine. Timing is left out (it changes every run); row counts and
  // cost estimates are what PostgreSQL really reports. Each variant runs inside a transaction that
  // is rolled back, so a variant's `before` (CREATE INDEX, SET work_mem …) affects only itself.
  const PLAN_OPTS = 'ANALYZE, COSTS, TIMING OFF, SUMMARY OFF, BUFFERS OFF';
  const planSql = (sql, json) => `EXPLAIN (${PLAN_OPTS}${json ? ', FORMAT JSON' : ''}) ${sql.trim().replace(/;\s*$/, '')}`;
  const NODE_NOTES = {
    'Seq Scan': 'reads <b>every row</b> of the table, page by page, and tests the filter on each. Cheapest when most rows qualify or the table is small; a red flag when it removes almost everything.',
    'Index Scan': 'walks the B-tree to the first matching key, then follows each index entry to its table row. Good for a <b>few</b> rows; each match costs a random page read.',
    'Index Only Scan': 'answers from the index alone, never touching the table, because every column the query needs is <b>in the index</b> (and the visibility map says the pages are all-visible).',
    'Bitmap Index Scan': 'collects the locations of all matching rows from the index into a bitmap (in memory), without reading the table yet.',
    'Bitmap Heap Scan': 'reads the table pages flagged by the bitmap <b>in physical order</b>, each page once. The middle ground between an Index Scan (few rows) and a Seq Scan (many rows).',
    'Nested Loop': 'for <b>each row</b> of the outer (first) child, runs the inner child. Great when the outer side is small and the inner side has an index; terrible when both are big.',
    'Hash Join': 'builds a hash table from the inner (second) child, then streams the outer child and probes it. The default for big equality joins; needs memory for the hash table.',
    'Merge Join': 'walks two inputs that are <b>sorted on the join key</b> side by side, like merging two sorted lists. Good when both sides are already sorted (indexes) or must be sorted anyway.',
    'Hash': 'loads its input into an in-memory hash table for the Hash Join above it.',
    'Sort': 'sorts its input. In memory (quicksort, or top-N heapsort under a LIMIT) when it fits in <code>work_mem</code>; otherwise it <b>spills to disk</b> (external merge).',
    'Incremental Sort': 'its input is already sorted on the leading keys, so it only sorts each group of equal leading keys.',
    'Aggregate': 'computes aggregates. Plain = one result row; Sorted = input arrives grouped (sorted); Hashed = groups kept in a hash table (HashAggregate).',
    'Limit': 'stops pulling rows from its child once it has enough. Everything below can stop early, unless something must see all rows first (a Sort).',
    'Materialize': 'keeps its child\'s rows in memory so they can be re-read cheaply (often the inner side of a Nested Loop).',
    'Memoize': 'caches inner-side results per parameter value for a Nested Loop, so repeated lookups for the same key are free.',
    'Append': 'concatenates the results of its children: one per partition (or per UNION ALL branch). Pruned partitions do not appear at all.',
    'Unique': 'removes adjacent duplicates from sorted input (DISTINCT, UNION).',
    'WindowAgg': 'computes window functions over its (sorted) input.',
    'CTE Scan': 'reads the stored rows of a materialized CTE.',
    'Subquery Scan': 'reads the output of a subquery in FROM.',
    'Result': 'computes a value without reading a table (or applies a one-time filter).',
    'Gather': 'collects rows from parallel workers.',
  };
  function planNodes(root) { // execution order = post-order: children before parents
    const out = []; let id = 0;
    (function walk(n, depth, parent) {
      const me = { id: id++, n, depth, parent, kids: [] };
      if (parent) parent.kids.push(me);
      for (const k of n.Plans || []) walk(k, depth + 1, me);
      me.order = out.length; out.push(me);
      return me;
    })(root, 0, null);
    return out;
  }
  function nodeTitle(n) {
    let t = n['Node Type'];
    if (n['Node Type'] === 'Aggregate' && n.Strategy && n.Strategy !== 'Plain') t = (n.Strategy === 'Hashed' ? 'HashAggregate' : 'GroupAggregate');
    if (n['Join Type'] && n['Join Type'] !== 'Inner') t += ` (${n['Join Type']})`;
    if (n['Relation Name']) t += ` on ${n['Relation Name']}${n.Alias && n.Alias !== n['Relation Name'] ? ' ' + n.Alias : ''}`;
    if (n['Index Name'] && !n['Relation Name']) t += ` on ${n['Index Name']}`;
    else if (n['Index Name']) t += ` using ${n['Index Name']}`;
    if (n['CTE Name']) t += ` on ${n['CTE Name']}`;
    return t;
  }
  const DETAIL_KEYS = ['Index Cond', 'Recheck Cond', 'Filter', 'Join Filter', 'Hash Cond', 'Merge Cond', 'Sort Key', 'Group Key', 'Rows Removed by Filter', 'Rows Removed by Join Filter', 'Rows Removed by Index Recheck', 'Heap Fetches', 'Sort Method', 'Sort Space Used', 'Sort Space Type', 'Hash Batches', 'Original Hash Batches', 'Peak Memory Usage', 'Disk Usage', 'HashAgg Batches', 'Subplans Removed', 'Cache Hits', 'Cache Misses', 'Subplan Name'];
  function nodeDetails(n) {
    const d = [];
    for (const k of DETAIL_KEYS) if (n[k] !== undefined && (n[k] !== 0 || k === 'Heap Fetches') && !(k === 'Disk Usage' && !n[k]) && !(Array.isArray(n[k]) && !n[k].length)) d.push([k, Array.isArray(n[k]) ? n[k].join(', ') : String(n[k])]);
    return d;
  }
  function misestimate(n) { // how far off the row estimate was (per loop), as a factor ≥ 1
    const e = n['Plan Rows'], a = n['Actual Rows'];
    if (e === undefined || a === undefined) return 1;
    return Math.max(e, a) / Math.max(1, Math.min(e, a));
  }
  async function planView(run, v) {
    const r = await run(planSql(v.sql, true), { before: v.before, tx: true });
    let j = r.rows[0][0]; if (typeof j === 'string') j = JSON.parse(j);
    const t = await run(planSql(v.sql, false), { before: v.before, tx: true });
    const root = j[0].Plan;
    return { root, nodes: planNodes(root), text: t.rows.map(x => x[0]).join('\n') };
  }
  const planTypes = pv => pv.nodes.map(x => x.n['Node Type']);

  // ------------------------------------------------------------------ Approaches at scale
  // A bigger copy of the six shared tables (same names, same columns, same kinds of quirks: NULL
  // customers, guest orders, unpriced products, mixed-case duplicate emails, a manager who left),
  // generated without random() so every run and every reader gets the same rows and plans. It
  // lives in schema "scale" and is built once per page / verify run. Every table stays under
  // 30 000 rows, so ANALYZE reads all of them and statistics are exact and repeatable.
  const SCALE_SQL = String.raw`
CREATE TABLE employees (emp_id int PRIMARY KEY, name text NOT NULL, dept text, manager_id int, salary int NOT NULL, hired_on date NOT NULL);
INSERT INTO employees
SELECT g, 'Emp ' || g,
       CASE WHEN g % 97 = 0 THEN NULL ELSE (ARRAY['Eng','Sales','Support','Ops','Finance','Exec'])[1 + g % 6] END,
       CASE WHEN g = 1 THEN NULL WHEN g % 250 = 0 THEN 99999 ELSE 1 + (g - 2) / 5 END,
       40000 + (g * 7919 % 150) * 1000,
       DATE '2015-01-01' + (g * 37 % 3650)
FROM generate_series(1, 600) AS g;
CREATE TABLE customers (customer_id int PRIMARY KEY, name text NOT NULL, email text, city text, signup_date date NOT NULL);
INSERT INTO customers
SELECT g, 'Customer ' || g,
       CASE WHEN g % 50 = 0 THEN NULL WHEN g % 170 = 0 THEN 'C' || (g - 1) || '@Mail.com' ELSE 'c' || g || '@mail.com' END,
       CASE WHEN g % 40 = 0 THEN NULL ELSE (ARRAY['Lisbon','Porto','Paris','Berlin','Tokyo','Lagos','Rome','Oslo','Seoul','Austin'])[1 + g % 10] END,
       DATE '2024-01-01' + (g * 13 % 366)
FROM generate_series(1, 1200) AS g;
CREATE TABLE products (product_id int PRIMARY KEY, name text NOT NULL, category text NOT NULL, price numeric(8,2));
INSERT INTO products
SELECT g, 'Product ' || g, (ARRAY['Electronics','Furniture','Stationery','Garden','Toys'])[1 + g % 5],
       CASE WHEN g % 60 = 0 THEN NULL ELSE 1 + (g * 37 % 900) END
FROM generate_series(1, 240) AS g;
CREATE TABLE orders (order_id int PRIMARY KEY, customer_id int REFERENCES customers, ordered_at timestamp NOT NULL, status text NOT NULL);
INSERT INTO orders
SELECT g, CASE WHEN g % 200 = 0 THEN NULL ELSE 1 + (g * 7919 % 1100) END,
       TIMESTAMP '2024-01-01' + (g * 1571 % 525600) * INTERVAL '1 minute',
       CASE WHEN g % 50 = 0 THEN 'cancelled' WHEN g % 20 = 0 THEN 'returned' WHEN g % 7 = 0 THEN 'shipped' ELSE 'delivered' END
FROM generate_series(1, 6000) AS g;
CREATE TABLE order_items (order_id int REFERENCES orders, product_id int REFERENCES products, qty int NOT NULL, unit_price numeric(8,2) NOT NULL, PRIMARY KEY (order_id, product_id));
INSERT INTO order_items
SELECT o, pid, qty, 1 + (pid * 37 % 900)
FROM (SELECT o, 1 + ((o * 31 + o / 7) % 240) AS pid, 1 + o % 4 AS qty FROM generate_series(1, 6000) AS o
      UNION ALL
      SELECT o, 1 + ((o * 31 + o / 7 + 121) % 240), 1 + o % 3 FROM generate_series(2, 6000, 2) AS o) AS x;
CREATE TABLE events (event_id int PRIMARY KEY, customer_id int REFERENCES customers, event_time timestamp NOT NULL, event_type text NOT NULL);
INSERT INTO events
SELECT g, CASE WHEN g % 30 = 0 THEN NULL ELSE 1 + (g * 101 % 1200) END,
       TIMESTAMP '2024-01-01' + (g * 997 % 525600) * INTERVAL '1 minute',
       (ARRAY['visit','visit','visit','visit','view','view','view','cart','cart','purchase'])[1 + g % 10]
FROM generate_series(1, 12000) AS g;
VACUUM ANALYZE employees;
VACUUM ANALYZE customers;
VACUUM ANALYZE products;
VACUUM ANALYZE orders;
VACUUM ANALYZE order_items;
VACUUM ANALYZE events;`;
  const SCALE_SCHEMA = 'scale';
  const BENCH_OPTS = 'ANALYZE, COSTS, TIMING OFF, SUMMARY OFF, BUFFERS OFF, FORMAT JSON';
  const benchSql = sql => `EXPLAIN (${BENCH_OPTS}) ${sql.trim().replace(/;\s*$/, '')}`;
  // Work a plan really did: every row a node produced or looked at and threw away, times its loops.
  // Deterministic (no timing), so it can be stored, compared and re-checked.
  function benchStats(r) {
    let j = r.rows[0][0]; if (typeof j === 'string') j = JSON.parse(j);
    const root = j[0].Plan;
    let work = 0; const types = [];
    (function walk(n) {
      const loops = n['Actual Loops'] || 0;
      work += ((n['Actual Rows'] || 0) + (n['Rows Removed by Filter'] || 0) + (n['Rows Removed by Join Filter'] || 0) + (n['Rows Removed by Index Recheck'] || 0)) * loops;
      types.push(nodeTitle(n));
      (n.Plans || []).forEach(walk);
    })(root);
    return { cost: root['Total Cost'], work: Math.round(work), rows: root['Actual Rows'], types };
  }
  // Measure every approach of a problem on the scaled tables. scaleRun(sql, before) → result.
  // Used by tools/bench.js (records), tools/verify.js (re-checks) and the page (re-measures).
  const nowMs = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  async function measureApproaches(p, scaleRun, skip) {
    const out = [];
    for (const [i, a] of p.approaches.entries()) {
      if (skip && skip(a, i)) { out.push(null); continue; }
      const t = nowMs();
      const r = await scaleRun(benchSql(a.sql || p.sql), a.before);
      const st = benchStats(r);
      out.push({ work: st.work, cost: Math.round(st.cost * 100) / 100, ms: Math.round(r.ms !== undefined ? r.ms : nowMs() - t), types: st.types });
    }
    return out;
  }

  // ------------------------------------------------------------------ Index view
  // The index's entries in key order (the real rows of the table, sorted the way the B-tree keeps
  // them), cut into small illustrative pages. `seek` is the part of the predicate the tree can
  // jump to (a range of the key order); `where` is the whole predicate.
  async function indexView(cfg, run, li = 0) {
    const lk = cfg.lookups[li];
    const keys = cfg.cols.join(', ');
    const res = await run(`SELECT ${keys}, (${lk.where}) AS _m, ${lk.seek ? `(${lk.seek})` : 'false'} AS _s FROM ${cfg.table} ORDER BY ${keys}, ctid`);
    const n = cfg.cols.length;
    const entries = res.rows.map((r, i) => ({ i, key: r.slice(0, n), m: r[n] === 'true', s: r[n + 1] === 'true' }));
    const per = cfg.perLeaf || 4;
    const leaves = [];
    for (let i = 0; i < entries.length; i += per) leaves.push(entries.slice(i, i + per));
    const fan = cfg.fanout || 3;
    const inner = [];
    for (let i = 0; i < leaves.length; i += fan) inner.push({ leaves: leaves.slice(i, i + fan).map((_, k) => i + k) });
    const sIdx = entries.filter(e => e.s).map(e => e.i);
    const contiguous = sIdx.length > 0 && sIdx[sIdx.length - 1] - sIdx[0] === sIdx.length - 1;
    const firstLeaf = sIdx.length ? Math.floor(sIdx[0] / per) : -1;
    return { lk, cols: cfg.cols, entries, leaves, inner, per, seek: !!lk.seek, contiguous, firstLeaf, firstInner: firstLeaf < 0 ? -1 : Math.floor(firstLeaf / fan),
      matched: entries.filter(e => e.m).length, scanned: lk.seek ? sIdx.length : entries.length };
  }

  return { tokenize, blankComments, sigTokens, analyze, fmtVal, toResult, PARSERS, parseExpected, compare, endsWithOrderBy,
    splitNotes, cleanCode, lineOf, setupSQL, setupChunks, execSetup, tablesIn, useShared, schemaFor, pipeline, liveRows, joinPlan, joinView, nullSql, esc, short, key,
    parseCTEs, splitUnion, recursiveSql, recursionView, rowSql, overParts, fnParts, windowKind, windowSql, windowView, normWin,
    SCALE_SQL, SCALE_SCHEMA, benchSql, benchStats, measureApproaches, planSql, planView, planNodes, nodeTitle, nodeDetails, misestimate, planTypes, NODE_NOTES, indexView };
});
