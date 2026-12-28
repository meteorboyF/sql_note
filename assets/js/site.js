// site.js — top bar, "On this page" sidebar, SQL highlighting, problem cards.
//
// Data files call SQ.add({...}) once per problem / worked example. Fields:
//   id, group ('t1:nulls'), title, level ('easy'|'medium'|'hard'), example (true = worked example)
//   links {lc: {n, slug}, dl: 'url', ss: 'url', other: [{label, url}]}
//   prompt (html), idea (html)
//   schema (CREATE TABLE …), data (INSERT …)      — editable together in the page
//   sql (String.raw, each line ends with "--> explanation")
//   expected (pipe table "a | b\n1 | x"), ordered (bool; default: true iff the query ends in ORDER BY)
//   stages [{name, sql, note, after?, lines?: [from, to], hl?: [cols]}]  — when automatic stages are not possible
//   pipeline: false  — no pipeline tab (rare; must say why in the idea)
//   nulls {from, exprs: [..], show?, note}  — NULL tab with live truth values
//   wrong [{sql, why, error? (regex) | expected?}]  — mistakes that PostgreSQL actually rejects / gets wrong
//   mistakes [html], dialects [html], tryit [{q, sql?, expected?, hint?}], perf (html)
//   checks [{label, sql, expected}]  — extra queries verify.js runs (demos used in the notes)
(function () {
  'use strict';
  const SQ = window.SQ = window.SQ || {};
  SQ.items = SQ.items || [];
  SQ.byId = SQ.byId || {};
  SQ.add = def => { SQC.useShared(def, SQ.SHARED); SQ.items.push(def); SQ.byId[def.id] = def; };
  const esc = SQ.esc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  const PAGES = [
    { href: 'index.html', label: 'Home' },
    { href: 'data.html', label: 'Dataset' },
    { href: 't0-foundations.html', label: '0 · Foundations' },
    { href: 't1-core.html', label: '1 · Core & traps' },
    { href: 't2-joins.html', label: '2 · Joins' },
    { href: 't3-subqueries.html', label: '3 · Subqueries & CTEs' },
    { href: 't4-windows.html', label: '4 · Windows' },
    { href: 't5-patterns.html', label: '5 · Patterns' },
    { href: 't6-performance.html', label: '6 · Performance' },
    { href: 't7-internals.html', label: '7 · Internals' },
    { href: 't8-modeling.html', label: '8 · Modeling' },
    { href: 't9-approaches.html', label: '9 · Approaches' },
    { href: 'dialects.html', label: 'Dialects' },
    { href: 'playbook.html', label: 'Playbook' },
    { href: 'practice.html', label: 'Practice' },
  ];
  SQ.PAGES = PAGES;

  // ---------------------------------------------------------------- highlighting
  const KW = new Set(('SELECT FROM WHERE GROUP BY HAVING ORDER LIMIT OFFSET FETCH FIRST NEXT ROWS ROW ONLY TIES JOIN INNER LEFT RIGHT FULL OUTER CROSS NATURAL LATERAL ON USING AS ' +
    'AND OR NOT IN IS NULL LIKE ILIKE SIMILAR BETWEEN EXISTS ANY ALL SOME DISTINCT CASE WHEN THEN ELSE END UNION INTERSECT EXCEPT WITH RECURSIVE MATERIALIZED ' +
    'INSERT INTO VALUES UPDATE SET DELETE RETURNING MERGE MATCHED CONFLICT DO NOTHING CREATE TABLE VIEW INDEX DROP ALTER ADD COLUMN CONSTRAINT PRIMARY KEY FOREIGN REFERENCES ' +
    'UNIQUE CHECK DEFAULT CASCADE TRUNCATE BEGIN COMMIT ROLLBACK OVER PARTITION WINDOW RANGE GROUPS PRECEDING FOLLOWING CURRENT UNBOUNDED EXCLUDE FILTER WITHIN ' +
    'ASC DESC NULLS LAST ROLLUP CUBE GROUPING SETS IF TEMP TEMPORARY EXPLAIN ANALYZE CAST INTERVAL ESCAPE COLLATE GENERATED ALWAYS IDENTITY SCHEMA SEARCH TO FOR OF TABLESAMPLE').split(' '));
  const LIT = new Set(['NULL', 'TRUE', 'FALSE', 'UNKNOWN']);
  const TY = new Set(('INT INTEGER BIGINT SMALLINT SERIAL BIGSERIAL NUMERIC DECIMAL REAL FLOAT DOUBLE PRECISION TEXT VARCHAR CHAR CHARACTER VARYING BOOLEAN BOOL DATE TIME TIMESTAMP TIMESTAMPTZ ' +
    'JSON JSONB UUID BYTEA MONEY INT4 INT8 FLOAT8').split(' '));
  SQ.hl = function (code) {
    const toks = SQC.tokenize(code);
    return toks.map((t, i) => {
      const v = esc(t.v);
      if (t.t === 'com') return '<span class="tk-com">' + v + '</span>';
      if (t.t === 'str') return '<span class="tk-str">' + v + '</span>';
      if (t.t === 'num') return '<span class="tk-num">' + v + '</span>';
      if (t.t === 'word') {
        const u = t.v.toUpperCase();
        let k = i + 1; while (toks[k] && toks[k].t === 'ws') k++;
        if (LIT.has(u)) return '<span class="tk-null">' + v + '</span>';
        if (TY.has(u)) return '<span class="tk-ty">' + v + '</span>';
        if (toks[k] && toks[k].t === '(' && !KW.has(u)) return '<span class="tk-fn">' + v + '</span>';
        if (KW.has(u)) return '<span class="tk-kw">' + v + '</span>';
        if (toks[k] && toks[k].t === '(') return '<span class="tk-fn">' + v + '</span>';
      }
      return v;
    }).join('');
  };
  // Highlight every <pre class="sql"> / <code class="sql"> written in the HTML notes.
  function hlStatic(root) {
    root.querySelectorAll('pre.sql, code.sql').forEach(el => {
      if (el.dataset.hl) return;
      el.dataset.hl = 1;
      const txt = el.textContent.replace(/^\n/, '').replace(/\s+$/, '');
      el.innerHTML = SQ.hl(txt);
      if (el.tagName === 'PRE') el.classList.add('codeblock');
    });
  }

  // ---------------------------------------------------------------- result tables
  // opts: {keep, grp, gkey, hl (bool per col), cur (row idx), maxRows, cls(i) → extra row class, cellCls(i, j)}
  SQ.table = function (res, opts = {}) {
    if (!res || !res.cols) return '';
    if (!res.cols.length) return `<div class="rt-empty">${res.affected != null ? 'Statement ran — ' + res.affected + ' row(s) affected, no result set.' : 'no columns'}</div>`;
    const hl = opts.hl || [];
    const grouped = !!opts.grp;
    let h = '<div class="rt-wrap"><table class="rt"><thead><tr>';
    if (grouped) h += `<th>${esc(opts.gname || 'group')}</th>`;
    h += res.cols.map((c, j) => `<th class="${hl[j] ? 'new' : ''}">${esc(c)}</th>`).join('');
    if (opts.keep) h += '<th></th>';
    h += '</tr></thead><tbody>';
    if (!res.rows.length) h += `<tr><td colspan="${res.cols.length + (grouped ? 1 : 0) + (opts.keep ? 1 : 0)}" class="null">(no rows)</td></tr>`;
    res.rows.forEach((r, i) => {
      const k = opts.keep ? opts.keep[i] : null;
      let cls = k === 'false' || k === 'dup' || k === 'offset' ? 'gone' : k === 'unknown' ? 'unk' : '';
      if (opts.cur === i) cls += ' cur';
      if (opts.cls) cls += ' ' + (opts.cls(i) || '');
      let style = '';
      if (grouped) { const g = (opts.grp[i] - 1) % 8; style = ` style="background:var(--g${g});box-shadow:inset 4px 0 0 var(--gb${g})"`; }
      h += `<tr class="${cls}"${style} data-i="${i}">`;
      if (grouped) h += `<td class="gk">${i === 0 || opts.grp[i] !== opts.grp[i - 1] ? esc(opts.gkey ? opts.gkey[i] : opts.grp[i]) : ''}</td>`;
      h += r.map((v, j) => `<td class="${v === null ? 'null' : ''}${hl[j] ? ' new' : ''}${opts.cellCls ? ' ' + (opts.cellCls(i, j, v) || '') : ''}">${v === null ? 'NULL' : esc(v)}</td>`).join('');
      if (opts.keep) {
        const lab = { keep: ['✓', 'ok'], false: ['✗ removed', ''], unknown: ['✗ NULL → removed', ''], dup: ['✗ duplicate', ''], offset: ['✗ skipped by OFFSET', ''] }[k] || [k, ''];
        h += `<td class="why ${lab[1]}">${lab[0]}</td>`;
      }
      h += '</tr>';
    });
    return h + '</tbody></table></div>';
  };
  SQ.errHTML = e => `<div class="err">ERROR: ${esc(e && e.message || e)}</div>`;

  // ---------------------------------------------------------------- cards
  function linksHTML(p) {
    const L = p.links || {}; const out = [];
    if (L.lc) out.push(`<a href="https://leetcode.com/problems/${L.lc.slug}/" target="_blank" rel="noopener">LeetCode ${L.lc.n} ↗</a>`);
    if (L.dl) out.push(`<a href="${esc(L.dl)}" target="_blank" rel="noopener">DataLemur ↗</a>`);
    if (L.ss) out.push(`<a href="${esc(L.ss)}" target="_blank" rel="noopener">StrataScratch ↗</a>`);
    (L.other || []).forEach(o => out.push(`<a href="${esc(o.url)}" target="_blank" rel="noopener">${esc(o.label)} ↗</a>`));
    // Problems run on our shared tables; a link is the original for extra practice, not the same data.
    const how = L.lc && L.lc.label === 'similar' ? 'A similar idea on another site' : 'The same pattern on its original site';
    return out.length ? `<div class="links"><span class="muted small">${p.shared ? how + ' (with its own tables):' : ''}</span>${out.join('')}</div>` : '';
  }
  function pills(p) {
    let h = '';
    if (p.example) h += '<span class="pill ex">worked example</span>';
    if (p.level) h += `<span class="pill ${p.level}">${p.level}</span>`;
    if (p.links && p.links.lc) h += `<span class="pill lc">LC ${p.links.lc.n}</span>`;
    if (p.links && p.links.dl) h += '<span class="pill dl">DataLemur</span>';
    return h;
  }
  const doneKey = id => 'sqlnote:done:' + id;

  function cardHTML(p, no) {
    const done = localStorage.getItem(doneKey(p.id)) === '1';
    return `<div class="prob${done ? ' solved' : ''}" id="p-${esc(p.id)}" data-pid="${esc(p.id)}">
      <div class="prob-head"><span class="pno">${esc(no)}</span><span class="ptitle">${esc(p.title)}</span>
      <span class="ptags">${pills(p)}</span>
      <label class="done-box" title="Mark as solved"><input type="checkbox"${done ? ' checked' : ''}> done</label><span class="chev">▶</span></div>
      <div class="prob-body"></div></div>`;
  }

  function bodyHTML(p) {
    const lines = SQC.splitNotes(p.sql);
    const exp = SQC.parseExpected(p.expected);
    let h = '';
    h += `<div class="sec-h">Problem</div>${p.prompt}${linksHTML(p)}`;
    h += p.shared
      ? `<div class="sec-h">Tables used <span class="muted small">· from the <a href="data.html">shared dataset</a></span></div><details class="schema-ddl"><summary>CREATE TABLE statements</summary><pre class="codeblock">${SQ.hl(SQC.schemaFor(p.schema, p.uses))}</pre></details>`
      : `<div class="sec-h">Schema &amp; sample data</div><pre class="codeblock">${SQ.hl(p.schema.trim())}</pre>`;
    if (p.extra) h += `<div class="sec-h">${p.extraTitle || 'Big tables for this tier <span class="muted small">· generated, so plans look like a real database</span>'}</div><details class="schema-ddl"><summary>How they are built</summary><pre class="codeblock">${SQ.hl(p.extra.trim())}</pre></details>`;
    h += `<div class="schema-tables" data-role="samples"><span class="loading">Loading the tables from PostgreSQL…</span></div>`;
    h += `<div class="sec-h">How to think about it</div><div class="callout idea"><div class="callout-title">Pattern &amp; trick</div>${p.idea}</div>`;
    h += `<div class="sec-h">Solution</div><pre class="codeblock"><button class="copy" data-role="copy">copy</button>${SQ.hl(SQC.cleanCode(p.sql))}</pre>`;
    h += `<div class="sec-h">Every line explained</div><div class="table-scroll"><table class="tbl explained"><tbody>${lines.filter(l => l.code.trim()).map(l => `<tr><td>${l.n}</td><td>${SQ.hl(l.code)}</td><td>${l.note}</td></tr>`).join('')}</tbody></table></div>`;
    if (p.demos && p.demos.length) {
      h += `<div class="sec-h">See it on PostgreSQL</div>`;
      p.demos.forEach((d, i) => {
        h += `<div class="tryit"><div class="q">${d.label}</div><pre class="codeblock">${SQ.hl(d.sql.trim())}</pre>${d.note ? `<p class="small">${d.note}</p>` : ''}<button class="btn sm" data-role="demo" data-i="${i}">▶ Run</button><div data-role="demo-out-${i}"></div></div>`;
      });
    }
    if (p.approaches) h += approachesHTML(p);
    h += `<div class="sec-h">${p.pipeline === false ? 'See how PostgreSQL runs it' : 'Run it clause by clause'}</div><div data-role="viz"></div>`;
    if (exp) h += `<div class="sec-h">Expected output</div>${SQ.table(exp)}<div class="rt-cap">${exp.rows.length} row(s)${(p.ordered !== undefined ? p.ordered : SQC.endsWithOrderBy(p.sql)) ? ' · order matters' : ' · any row order is accepted'}</div>`;
    if ((p.mistakes && p.mistakes.length) || (p.wrong && p.wrong.length)) {
      h += `<div class="sec-h">Common mistakes</div><ul class="mistakes">${(p.mistakes || []).map(m => `<li>${m}</li>`).join('')}</ul>`;
      (p.wrong || []).forEach((w, i) => {
        h += `<div class="callout trap"><div class="callout-title">Wrong query ${p.wrong.length > 1 ? i + 1 : ''}</div><pre class="codeblock">${SQ.hl(w.sql.trim())}</pre><p>${w.why}</p>
        <button class="btn sm" data-role="wrong" data-i="${i}">▶ Run it on PostgreSQL</button><div data-role="wrong-out-${i}"></div></div>`;
      });
    }
    if (p.dialects && p.dialects.length) h += `<div class="sec-h">Dialect notes</div><div class="callout dialect"><div class="callout-title">Other databases</div><ul class="dialects">${p.dialects.map(m => `<li>${m}</li>`).join('')}</ul></div>`;
    if (p.tryit && p.tryit.length) {
      h += `<div class="sec-h">Try it yourself</div>`;
      p.tryit.forEach((t, i) => {
        h += `<div class="tryit"><div class="q">${i + 1}. ${t.q}</div>`;
        if (t.sql) h += `<textarea class="ed" data-role="try-ed-${i}" spellcheck="false" style="min-height:90px" placeholder="Write your query here…"></textarea>
          <div class="ed-row"><button class="btn sm primary" data-role="try-run" data-i="${i}">Check my answer</button>${t.hint ? `<details><summary>Hint</summary>${t.hint}</details>` : ''}</div><div data-role="try-out-${i}"></div>
          <details><summary>Show an answer</summary><pre class="codeblock">${SQ.hl(SQC.cleanCode(t.sql))}</pre></details>`;
        else if (t.hint) h += `<details><summary>Hint / answer</summary>${t.hint}</details>`;
        h += `</div>`;
      });
    }
    if (p.perf) h += `<div class="sec-h">Performance note</div><div class="perf">${p.perf}</div>`;
    return h;
  }

  // ---------------------------------------------------------------- several ways to solve it
  // approaches: [{name, sql?, verdict: best|good|situational|avoid, why, before?}]. The first one
  // without sql is the solution above. Every approach is checked by tools/verify.js: same answer as
  // the solution on the shop data AND on the scaled copy; and a 'best' approach must do no more
  // plan work than any 'avoid' one at scale.
  const VERDICT = { best: ['best choice', 'v-best'], good: ['fine', 'v-good'], situational: ['depends', 'v-sit'], avoid: ['avoid at scale', 'v-avoid'] };
  const apSql = (p, a) => a.sql || p.sql;
  // Display-only layout for one-line SQL: a new line before each clause of a query or subquery,
  // indented by subquery depth. Clauses inside OVER (…) or function calls stay on their line.
  const CLAUSE = /^(SELECT|FROM|WHERE|GROUP BY|HAVING|ORDER BY|LIMIT|FETCH FIRST|LEFT JOIN|CROSS JOIN LATERAL|CROSS JOIN|JOIN|UNION ALL|UNION|EXCEPT|INTERSECT|WINDOW)\b/i;
  function layoutSql(sql) {
    sql = sql.trim();
    if (sql.includes('\n') || sql.length < 90) return sql;
    const stack = []; let out = '', q = false;
    for (let i = 0; i < sql.length; i++) {
      const ch = sql[i];
      if (ch === "'") q = !q;
      if (!q) {
        if (ch === '(') { stack.push(/^\(\s*(SELECT|WITH)\b/i.test(sql.slice(i))); out += ch; if (stack[stack.length - 1]) { out += '\n' + '  '.repeat(stack.length); while (sql[i + 1] === ' ') i++; } continue; }
        if (ch === ')') { const sub = stack.pop(); if (sub) out = out.replace(/\s*$/, '') + '\n' + '  '.repeat(stack.length); out += ch; continue; }
        if (ch === ' ' && (!stack.length || stack[stack.length - 1])) {
          const m = sql.slice(i + 1).match(CLAUSE);
          if (m && !(m[1].toUpperCase() === 'SELECT' && /\($/.test(out))) { out += '\n' + '  '.repeat(stack.length) + m[1]; i += m[1].length; continue; }
          if (!stack.length && /^\w+ AS \(/i.test(sql.slice(i + 1)) && /,$/.test(out)) { out += '\n'; continue; }
        }
      }
      out += ch;
    }
    // Long column lists: one column per line (split at commas outside parentheses and strings).
    return out.split('\n').map(line => {
      if (line.length <= 100) return line;
      const pad = line.match(/^ */)[0] + '  '; let r = '', d = 0, str = false;
      for (const c of line) {
        if (c === "'") str = !str; else if (!str && c === '(') d++; else if (!str && c === ')') d--;
        if (c === ' ' && !str && d === 0 && r.endsWith(',')) r += '\n' + pad; else r += c;
      }
      return r;
    }).join('\n');
  }
  function approachesHTML(p) {
    const A = p.approaches;
    let h = `<div class="sec-h">${A.length} ways to solve it, compared</div><div class="ap">`;
    h += `<div class="ap-chips" role="tablist">${A.map((a, i) => `<button class="ap-chip${i ? '' : ' on'}" data-role="ap-tab" data-i="${i}" role="tab"><span>${esc(a.name)}</span><span class="vpill ${VERDICT[a.verdict][1]}">${VERDICT[a.verdict][0]}</span></button>`).join('')}</div>`;
    A.forEach((a, i) => {
      h += `<div class="ap-panel" data-ap="${i}"${i ? ' hidden' : ''}>`;
      h += a.sql ? `<pre class="codeblock">${SQ.hl(layoutSql(SQC.cleanCode(a.sql)))}</pre>` : `<p class="small muted" style="margin:.2rem 0">This is the solution above.</p>`;
      if (a.before) h += `<p class="small">Needs: <code>${esc(a.before.trim())}</code></p>`;
      h += `<div class="ap-why">${a.why}</div>`;
      if (a.sql) h += `<button class="btn sm" data-role="ap-run" data-i="${i}">▶ Run on the shop data</button><div data-role="ap-out-${i}"></div>`;
      h += `</div>`;
    });
    const rec = p.bench && p.bench.rows;
    const slow = rec ? rec.filter(r => r.work > SLOW).length : 0;
    h += `<div class="sec-h small-h">Measured on bigger data</div><div class="ap-bench"><div data-role="ap-bench-out">${rec ? benchHTML(p, rec, null) : ''}</div>
      <button class="btn sm" data-role="ap-bench" data-slow="0">⏱ Re-measure in your browser</button>${slow ? `<button class="btn sm" data-role="ap-bench" data-slow="1">…including the ${slow} slow one${slow > 1 ? 's' : ''}</button>` : ''}
      <span class="small muted">The first run builds the bigger tables (a few seconds).${slow ? ' Slow approaches are skipped unless you ask: they freeze the page while they run.' : ''}</span></div>`;
    if (p.verdict) h += `<div class="callout idea"><div class="callout-title">Which one to use</div>${p.verdict}</div>`;
    return h + '</div>';
  }
  const fmtN = n => n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e4 ? Math.round(n / 1e3) + 'k' : String(n);
  const SLOW = 1e6; // rows of work above which a live re-run takes seconds in the browser
  function benchHTML(p, rec, live) {
    const max = Math.max(...rec.map(s => s.work || 0), 1);
    const ms = x => x < 10 ? x.toFixed(1) : String(Math.round(x));
    let h = `<div class="table-scroll"><table class="tbl ap-tbl"><tr><th>Approach</th><th>Rows of work <span class="muted">(fewer is better)</span></th><th>Planner cost</th><th>Time when recorded</th>${live ? '<th>Time in your browser</th>' : ''}<th>Plan</th></tr>`;
    rec.forEach((s, i) => {
      const a = p.approaches[i], v = VERDICT[a.verdict];
      const w = Math.max(1.5, 100 * s.work / max);
      let lv = '';
      if (live) {
        const L = live[i];
        lv = `<td class="mono small">${!L ? '<span class="muted">skipped</span>' : L.err ? SQ.errHTML(L.err) : ms(L.ms) + ' ms' + (L.work === s.work ? ' <span class="ok-msg" title="same rows of work as recorded">✓</span>' : ` <span class="bad-msg">work ${fmtN(L.work)}, differs from the recording</span>`)}</td>`;
      }
      h += `<tr><td><b>${esc(a.name)}</b><br><span class="vpill ${v[1]}">${v[0]}</span></td>
        <td><div class="ap-bar"><span class="${v[1]}" style="width:${w.toFixed(1)}%"></span></div><span class="mono small">${fmtN(s.work)}</span></td>
        <td class="mono small">${Math.round(s.cost).toLocaleString('en')}</td><td class="mono small">${ms(s.ms)} ms</td>${lv}
        <td class="small"><details><summary>${esc(s.types[0])}${s.types.length > 1 ? ' …' : ''}</summary>${s.types.map(t => esc(t)).join('<br>')}</details></td></tr>`;
    });
    return h + `</table></div><p class="small muted">Each approach ran with <code>EXPLAIN ANALYZE</code> on a generated copy of the six tables about 270 times bigger (29,000 rows instead of 108; orders 6,000, order lines 9,000, events 12,000; same columns and the same kinds of NULLs and duplicates). Every approach returned exactly the solution's rows there too. <b>Rows of work</b> adds up, for every node of the real plan, the rows it produced plus the rows it read and threw away, times how often it ran. It is exact and repeatable, so <code>tools/verify.js</code> re-measures it before every commit and fails if it changes. It counts rows, not the effort per row: a sort, or one index descent per outer row, costs more than its row count suggests. <b>Planner cost</b>, PostgreSQL's own estimate, does weigh that, so read the two together. Times were recorded with PGlite ${esc(p.bench.pg)} under Node and vary by machine; treat gaps of a few milliseconds as ties. The gaps of 100 times and more are the ones that matter, and they grow with the table.</p>`;
  }

  // A card's live state: editable setup + query shared by every tab.
  function makeCard(p, el) {
    const card = { p, el, setup: (p.schema || '').trim() + '\n\n' + (p.data || '').trim(), sql: SQC.cleanCode(p.sql).trim(), origSql: p.sql, schemaName: 'p_' + p.id.replace(/\W/g, '_') };
    card.run = SQ.engine.runner(card);
    return card;
  }

  function fillSamples(card) {
    const host = card.el.querySelector('[data-role=samples]');
    const tables = card.p.shared && card.p.uses.length ? card.p.uses : SQC.tablesIn(card.setup);
    if (!tables.length) { host.innerHTML = '<span class="muted small">(no tables)</span>'; return; }
    const big = card.p.extra ? SQC.tablesIn(card.p.extra) : [];
    Promise.all(tables.concat(big).map(t => card.run(big.includes(t) ? `SELECT *, COUNT(*) OVER () AS "(rows in table)" FROM ${t} ORDER BY 1 LIMIT 5` : `SELECT * FROM ${t}`).then(r => [t, r]).catch(e => [t, e]))).then(list => {
      host.innerHTML = list.map(([t, r]) => `<div class="st"><div class="st-name">${esc(t)}${big.includes(t) ? ' <span class="muted small">(first 5 rows)</span>' : ''}</div>${r instanceof Error ? SQ.errHTML(r) : SQ.table(r)}</div>`).join('');
    });
  }
  SQ.fillSamples = fillSamples;
  SQ.layoutSql = layoutSql;

  function openCard(el, scroll, lazy) {
    const p = SQ.byId[el.dataset.pid];
    const body = el.querySelector('.prob-body');
    el.classList.add('open');
    if (!el._card) {
      body.innerHTML = bodyHTML(p);
      const card = el._card = makeCard(p, el);
      wireBody(card);
      fillSamples(card);
      SQ.viz(body.querySelector('[data-role=viz]'), card, { lazy: !!lazy });
    }
    if (scroll) el.scrollIntoView({ block: 'start' });
  }
  SQ.openCard = openCard;

  function wireBody(card) {
    const { p, el } = card;
    el.addEventListener('click', e => {
      const b = e.target.closest('[data-role]'); if (!b) return;
      const role = b.dataset.role;
      if (role === 'copy') { navigator.clipboard && navigator.clipboard.writeText(SQC.cleanCode(p.sql)); b.textContent = 'copied'; setTimeout(() => b.textContent = 'copy', 1200); }
      if (role === 'wrong') {
        const w = p.wrong[+b.dataset.i], out = el.querySelector(`[data-role=wrong-out-${b.dataset.i}]`);
        out.innerHTML = '<span class="loading">running…</span>';
        card.run(w.sql, { after: !!w.after }).then(r => {
          const exp = SQC.parseExpected(p.expected);
          const c = exp ? SQC.compare(r, exp, SQC.endsWithOrderBy(w.sql)) : null;
          out.innerHTML = `<div class="rt-cap">PostgreSQL returned ${r.rows.length} row(s)${c && !c.ok ? ' — <b class="bad-msg">not the expected answer</b>' : ''}:</div>` + SQ.table(r);
        }).catch(err => { out.innerHTML = SQ.errHTML(err); });
      }
      if (role === 'ap-tab') {
        el.querySelectorAll('.ap-chip').forEach(c => c.classList.toggle('on', c === b));
        el.querySelectorAll('.ap-panel').forEach(x => { x.hidden = x.dataset.ap !== b.dataset.i; });
      }
      if (role === 'ap-run') {
        const a = p.approaches[+b.dataset.i], out = el.querySelector(`[data-role=ap-out-${b.dataset.i}]`);
        out.innerHTML = '<span class="loading">running…</span>';
        card.run(a.sql, { before: a.before, tx: !!a.before }).then(r => {
          const exp = SQC.parseExpected(p.expected);
          out.innerHTML = SQ.diffHTML(r, exp, SQC.endsWithOrderBy(a.sql));
        }).catch(err => { out.innerHTML = SQ.errHTML(err); });
      }
      if (role === 'ap-bench') {
        const out = el.querySelector('[data-role=ap-bench-out]');
        const rec = p.bench.rows, withSlow = b.dataset.slow === '1';
        el.querySelectorAll('[data-role=ap-bench]').forEach(x => { x.disabled = true; });
        const live = [];
        const step = i => {
          if (i >= p.approaches.length) { el.querySelectorAll('[data-role=ap-bench]').forEach(x => { x.disabled = false; }); out.innerHTML = benchHTML(p, rec, live); return; }
          const a = p.approaches[i];
          if (!withSlow && rec[i].work > SLOW) { live.push(null); step(i + 1); return; }
          out.innerHTML = `<div class="loading">${SQ.engine.scaleBuilt ? '' : 'Building the bigger tables, then '}measuring approach ${i + 1} of ${p.approaches.length}: ${esc(a.name)}${rec[i].work > SLOW ? ' (slow on purpose)' : ''}…</div>`;
          SQ.engine.scale(SQC.benchSql(apSql(p, a)), a.before)
            .then(r => { const st = SQC.benchStats(r); live.push({ work: st.work, ms: r.ms }); }, err => live.push({ err }))
            .then(() => setTimeout(() => step(i + 1), 0));
        };
        step(0);
      }
      if (role === 'demo') {
        const d = p.demos[+b.dataset.i], out = el.querySelector(`[data-role=demo-out-${b.dataset.i}]`);
        out.innerHTML = '<span class="loading">running…</span>';
        card.run(d.sql, { after: !!d.after }).then(r => { out.innerHTML = SQ.table(r); }).catch(err => { out.innerHTML = SQ.errHTML(err); });
      }
      if (role === 'try-run') {
        const i = +b.dataset.i, t = p.tryit[i];
        const sql = el.querySelector(`[data-role=try-ed-${i}]`).value, out = el.querySelector(`[data-role=try-out-${i}]`);
        if (!sql.trim()) { out.innerHTML = '<span class="muted small">Write a query first.</span>'; return; }
        out.innerHTML = '<span class="loading">running…</span>';
        card.run(sql).then(r => { out.innerHTML = SQ.diffHTML(r, SQC.parseExpected(t.expected), t.ordered !== undefined ? t.ordered : SQC.endsWithOrderBy(t.sql)); })
          .catch(err => { out.innerHTML = SQ.errHTML(err); });
      }
    });
  }

  // Result vs expected, with a row diff.
  SQ.diffHTML = function (r, exp, ordered) {
    if (!exp) return SQ.table(r);
    const c = SQC.compare(r, exp, ordered);
    if (c.ok) return `<div class="diff-ok">✓ Correct — matches the expected ${exp.rows.length} row(s)${ordered ? ' in the right order' : ''}.</div>` + SQ.table(r);
    let h = `<div class="diff-bad">✗ Not yet. ${c.msg ? SQ.esc(c.msg) + '. ' : ''}${c.missing.length} row(s) missing, ${c.extra.length} unexpected row(s).</div>`;
    const cols = c.colsOk ? exp.cols : r.cols;
    const rows = [...c.missing.map(x => ['missing', x]), ...c.extra.map(x => ['extra', x])];
    if (rows.length) h += `<div class="rt-cap">Row diff (red = expected but missing, yellow = in your result but not expected):</div>` +
      SQ.table({ cols: ['', ...cols], rows: rows.map(([t, x]) => [t === 'missing' ? '− missing' : '+ extra', ...x]) }, { cls: i => rows[i][0] === 'missing' ? 'miss' : 'extra' });
    h += `<div class="rt-cap">Your full result (${r.rows.length} rows):</div>` + SQ.table(r);
    return h;
  };

  // ---------------------------------------------------------------- page boot
  function renderLists() {
    const pageNo = { n: 0 };
    document.querySelectorAll('[data-group], [data-id]').forEach(host => {
      let list;
      if (host.dataset.id) list = [SQ.byId[host.dataset.id]].filter(Boolean);
      else list = SQ.items.filter(p => p.group === host.dataset.group);
      host.classList.add(host.dataset.id ? 'example-wrap' : 'plist');
      host.innerHTML = list.map(p => cardHTML(p, host.dataset.id ? 'EX' : (host.dataset.prefix || '') + (++pageNo.n))).join('');
      if (host.dataset.id && host.dataset.open !== 'false') host.querySelectorAll('.prob').forEach(el => openCard(el, false, true));
      host.dataset.count = list.length;
    });
    document.addEventListener('click', e => {
      const head = e.target.closest('.prob-head'); if (!head) return;
      if (e.target.closest('.done-box')) return;
      const el = head.parentElement;
      if (el.classList.contains('open')) el.classList.remove('open'); else openCard(el);
    });
    document.addEventListener('change', e => {
      const cb = e.target.closest('.done-box input'); if (!cb) return;
      const el = cb.closest('.prob');
      localStorage.setItem(doneKey(el.dataset.pid), cb.checked ? '1' : '0');
      el.classList.toggle('solved', cb.checked);
    });
  }

  function topbar() {
    const here = location.pathname.split('/').pop() || 'index.html';
    const top = document.querySelector('header.top');
    if (!top) return;
    top.innerHTML = `<a class="brand" href="index.html"><span class="logo">SQL</span><span class="bt">SQL Notes</span></a>
      <nav class="nav">${PAGES.map(p => `<a href="${p.href}" class="${p.href === here ? 'on' : ''}${p.soon ? ' soon' : ''}" ${p.soon ? 'aria-disabled="true" tabindex="-1"' : ''}>${esc(p.label)}${p.soon ? '<span class="sr"> (coming soon)</span>' : ''}</a>`).join('')}</nav>
      <button class="tocbtn" type="button">☰ Contents</button>`;
    top.querySelector('.tocbtn').addEventListener('click', () => document.body.classList.toggle('toc-open'));
    const on = top.querySelector('.nav a.on'); if (on) on.scrollIntoView({ inline: 'center', block: 'nearest' });
  }

  function toc() {
    const aside = document.querySelector('aside.toc'); if (!aside) return;
    const heads = [...document.querySelectorAll('main h2[id], main h3.group-h[id]')];
    if (!heads.length) { aside.remove(); return; }
    aside.innerHTML = '<div class="toc-title">On this page</div>' + heads.map(h => {
      const sub = h.tagName === 'H3';
      let cnt = '';
      if (sub) { const list = h.parentElement.querySelector(`[data-group][data-anchor="${h.id}"]`) || nextList(h); if (list) cnt = `<span class="cnt">${list.dataset.count}</span>`; }
      const label = h.dataset.toc || [...h.childNodes].filter(n => !(n.classList && n.classList.contains('secnum'))).map(n => n.textContent).join('').trim();
      return `<a href="#${h.id}" class="${sub ? 'sub' : ''}">${esc(label)}${cnt}</a>`;
    }).join('');
    aside.addEventListener('click', e => { if (e.target.closest('a')) document.body.classList.remove('toc-open'); });
    const links = [...aside.querySelectorAll('a')];
    const obs = new IntersectionObserver(entries => {
      entries.forEach(en => { if (en.isIntersecting) { links.forEach(a => a.classList.toggle('on', a.getAttribute('href') === '#' + en.target.id)); } });
    }, { rootMargin: '-60px 0px -70% 0px' });
    heads.forEach(h => obs.observe(h));
  }
  function nextList(h) { let n = h.nextElementSibling; while (n && !n.matches('[data-group]') && !n.matches('h2, h3')) n = n.nextElementSibling; return n && n.matches('[data-group]') ? n : null; }

  // The dataset page: every shared table live from PostgreSQL, plus a free query box.
  function renderDataset(host) {
    const D = SQ.SHARED;
    const card = { p: { id: 'dataset', sql: '' }, setup: D.schema + '\n\n' + D.data, schemaName: 'p_dataset' };
    card.run = SQ.engine.runner(card);
    host.innerHTML = D.tables.map(t => `<h2 id="t-${t}">${t}</h2><p>${D.about[t]}</p>
      <details class="schema-ddl"><summary>CREATE TABLE ${t}</summary><pre class="codeblock">${SQ.hl(SQC.schemaFor(D.schema, [t]))}</pre></details>
      <div data-tbl="${t}"><span class="loading">Loading from PostgreSQL…</span></div>`).join('') +
      `<h2 id="quirks">Planted on purpose</h2><p>The data is small, but it contains each trap that interviews test. Lessons point back to these:</p>
      <div class="table-scroll"><table class="tbl">${D.quirks.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('')}</table></div>
      <h2 id="sandbox">Sandbox</h2><p>Run any query against a fresh copy of the six tables (changes are thrown away on the next run).</p>
      <textarea class="ed" data-role="sb" spellcheck="false" style="min-height:110px">SELECT c.name, COUNT(o.order_id) AS orders
FROM customers c
LEFT JOIN orders o ON o.customer_id = c.customer_id
GROUP BY c.customer_id, c.name
ORDER BY orders DESC, c.name;</textarea>
      <div class="ed-row"><button class="btn sm primary" data-role="sb-run">▶ Run</button></div><div data-role="sb-out"></div>`;
    D.tables.forEach(t => card.run(`SELECT * FROM ${t} ORDER BY 1`).then(r => {
      host.querySelector(`[data-tbl="${t}"]`).innerHTML = `<div class="rt-wrap">${SQ.table(r)}</div><div class="rt-cap">${r.rows.length} rows</div>`;
    }).catch(e => { host.querySelector(`[data-tbl="${t}"]`).innerHTML = SQ.errHTML(e); }));
    host.querySelector('[data-role=sb-run]').addEventListener('click', () => {
      const out = host.querySelector('[data-role=sb-out]');
      out.innerHTML = '<span class="loading">Running…</span>';
      card.run(host.querySelector('[data-role=sb]').value).then(r => { out.innerHTML = `<div class="rt-wrap">${SQ.table(r)}</div><div class="rt-cap">${r.rows.length} row(s)</div>`; })
        .catch(e => { out.innerHTML = SQ.errHTML(e); });
    });
  }

  SQ.boot = function () {
    const ds = document.querySelector('[data-dataset]'); if (ds) renderDataset(ds);
    topbar();
    hlStatic(document);
    renderLists();
    toc();
    const fromHash = () => { const m = location.hash.match(/^#p-(.+)$/); if (m) { const el = document.getElementById('p-' + decodeURIComponent(m[1])); if (el) openCard(el, true); } };
    fromHash();
    window.addEventListener('hashchange', fromHash);
    // progress for the index page
    document.querySelectorAll('[data-progress]').forEach(el => {
      const ids = SQ.items.filter(p => p.group.startsWith(el.dataset.progress + ':')).map(p => p.id);
      const d = ids.filter(id => localStorage.getItem(doneKey(id)) === '1').length;
      el.textContent = ids.length ? `${d} / ${ids.length} solved` : '';
    });
  };
})();
