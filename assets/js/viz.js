// viz.js — the clause-by-clause visualiser. SQ.viz(host, card)
//
// Tabs (each one is a "pane" with its own steps; the shared bar steps the active pane):
//   Pipeline — the logical execution order, one stage per step, each stage a real query
//              (rows removed in red, computed columns highlighted, groups as colour bands)
//   Join     — left table, right table, a line per matched pair, fan-out counts, NULL-filled rows,
//              and the ON-vs-WHERE trap when the query has it
//   NULLs    — three-valued logic tables plus live TRUE/FALSE/NULL values for the problem's predicates
//   Edit & run — editable data + query, "Run my query" with a row diff against the expected output
(function () {
  'use strict';
  const SQ = window.SQ;
  const esc = SQ.esc;
  const ORDER = ['WITH', 'FROM', 'JOIN', 'WHERE', 'GROUP BY', 'HAVING', 'SELECT', 'DISTINCT', 'ORDER BY', 'LIMIT'];
  const KEYMAP = { cte: 'WITH', from: 'FROM', join: 'JOIN', where: 'WHERE', group: 'GROUP BY', having: 'HAVING', select: 'SELECT', distinct: 'DISTINCT', order: 'ORDER BY', limit: 'LIMIT' };

  SQ.viz = function (host, card, opts = {}) {
    const { p } = card;
    host.innerHTML = `<div class="viz">
      <div class="viz-bar">
        <button class="btn primary" data-a="play">▶ Run</button><button class="btn" data-a="back">◀ Back</button><button class="btn" data-a="step">Step ▶</button>
        <button class="btn sm" data-a="reset">↺ Reset</button><span class="lbl">speed</span><input type="range" class="spd" min="1" max="5" value="3">
        <button class="btn sm" data-a="quiz">🎯 Trace it myself</button><span class="stepc"></span>
      </div>
      <div class="viz-scrub"><input type="range" class="scrub" min="0" max="0" value="0"></div>
      <div class="viz-tabs"></div>
      <div class="viz-panes"></div>
    </div>`;
    const $ = s => host.querySelector(s);
    const panesEl = $('.viz-panes'), tabsEl = $('.viz-tabs');
    const V = { card, panes: [], cur: null, quiz: false, timer: null };

    const panes = p.pipeline === false ? [] : [pipelinePane(V)];
    if (p.txns) panes.push(txnPane(V));
    if (p.plans) panes.push(planPane(V));
    if (p.index) panes.push(indexPane(V));
    if (p.window) panes.push(windowPane(V));
    if (p.join !== false && SQC.joinPlan(card.sql)) panes.push(joinPane(V));
    if (p.recursive) panes.push(recursionPane(V));
    if (p.rows) panes.push(rowPane(V));
    if (p.nulls || (p.tabs || []).includes('null')) panes.push(nullPane(V));
    panes.push(editPane(V));
    V.panes = panes;
    tabsEl.innerHTML = panes.map((pn, i) => `<button class="viz-tab${i ? '' : ' on'}" data-t="${i}">${pn.label}</button>`).join('');
    panes.forEach((pn, i) => { const d = document.createElement('div'); d.className = 'viz-pane'; d.hidden = i > 0; panesEl.appendChild(d); pn.el = d; });

    const sync = () => {
      const pn = V.cur, n = pn.count ? pn.count() : 0;
      const stepUI = n > 0;
      host.querySelectorAll('.viz-bar .btn, .viz-bar .spd').forEach(b => { if (b.dataset.a !== 'quiz') b.disabled = !stepUI; });
      $('.scrub').max = Math.max(0, n - 1); $('.scrub').value = pn.idx || 0; $('.scrub').disabled = !stepUI;
      $('.stepc').textContent = !stepUI ? '' : (pn.summaryLast && (pn.idx || 0) === n - 1) ? `all ${n - 1} ${pn.unit}s` : `${pn.unit || 'step'} ${(pn.idx || 0) + 1} / ${pn.summaryLast ? n - 1 : n}`;
      $('[data-a=play]').textContent = V.timer ? '⏸ Pause' : '▶ Run';
    };
    V.sync = sync;
    const go = i => { const pn = V.cur; if (!pn.count) return; const n = pn.count(); pn.idx = Math.max(0, Math.min(n - 1, i)); pn.show(pn.idx); sync(); };
    V.go = go;
    const stop = () => { clearInterval(V.timer); V.timer = null; sync(); };
    const select = i => {
      stop();
      tabsEl.querySelectorAll('.viz-tab').forEach((t, k) => t.classList.toggle('on', k === i));
      panes.forEach((pn, k) => pn.el.hidden = k !== i);
      V.cur = panes[i];
      V.cur.activate().then(() => { if (V.cur.count) go(V.cur.idx || 0); sync(); });
      sync();
    };
    V.select = select;
    tabsEl.addEventListener('click', e => { const t = e.target.closest('.viz-tab'); if (t) select(+t.dataset.t); });
    host.querySelector('.viz-bar').addEventListener('click', e => {
      const b = e.target.closest('[data-a]'); if (!b) return;
      const a = b.dataset.a, pn = V.cur;
      if (a === 'step') { stop(); go((pn.idx || 0) + 1); }
      if (a === 'back') { stop(); go((pn.idx || 0) - 1); }
      if (a === 'reset') { stop(); go(0); }
      if (a === 'quiz') { V.quiz = !V.quiz; b.classList.toggle('on', V.quiz); stop(); if (pn.count) go(pn.idx || 0); }
      if (a === 'play') {
        if (V.timer) { stop(); return; }
        if ((pn.idx || 0) >= pn.count() - 1) go(0);
        const spd = +$('.spd').value;
        V.timer = setInterval(() => { if ((V.cur.idx || 0) >= V.cur.count() - 1) { stop(); return; } go((V.cur.idx || 0) + 1); }, [0, 2600, 1800, 1200, 800, 450][spd]);
        sync();
      }
    });
    $('.scrub').addEventListener('input', e => { stop(); go(+e.target.value); });
    // Recompute everything after the data or query was edited.
    V.refresh = () => { panes.forEach(pn => { pn.ready = null; pn.idx = 0; }); SQ.fillSamples(card); select(0); };

    // Start when the visualiser scrolls into view (examples are open on page load).
    V.cur = panes[0]; sync();
    panes[0].el.innerHTML = '<div class="loading">Waiting to load PostgreSQL…</div>';
    if (!opts.lazy) select(0);
    else { const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) { io.disconnect(); select(0); } }, { rootMargin: '300px' }); io.observe(host); }
    return V;
  };

  function engineMsg() {
    const E = SQ.engine;
    return E.state === 'ready' ? 'Running the stage queries…' : `Loading PostgreSQL ${E.state === 'loading' ? '(PGlite WASM, about 3 MB, cached after the first load)' : ''}…`;
  }
  function onceReady(pn, fn) {
    if (!pn.ready) { pn.el.innerHTML = `<div class="loading">${engineMsg()}</div>`; pn.ready = fn().catch(e => { pn.el.innerHTML = SQ.errHTML(e); pn.failed = true; }); }
    return pn.ready;
  }

  // Code panel with highlighted line ranges
  function codeHTML(sql, cur, past) {
    return '<div class="viz-code">' + sql.split('\n').map((l, i) => {
      const n = i + 1;
      const c = cur && n >= cur[0] && n <= cur[1] ? 'cur' : (past && past.some(r => r && n >= r[0] && n <= r[1]) ? 'past' : '');
      return `<div class="row ${c}"><span class="n">${n}</span><span class="c">${SQ.hl(l) || ' '}</span></div>`;
    }).join('') + '</div>';
  }

  // ---------------------------------------------------------------- Pipeline
  function pipelinePane(V) {
    const pn = { label: 'Pipeline', unit: 'stage', idx: 0 };
    pn.count = () => (pn.res && pn.res.stages.length) || 0;
    pn.activate = () => onceReady(pn, async () => {
      const card = V.card;
      pn.notes = card.sql === SQC.cleanCode(card.p.sql).trim() ? SQC.splitNotes(card.p.sql) : null;
      pn.res = await SQC.pipeline(card.p.stages && card.sql !== SQC.cleanCode(card.p.sql).trim() ? Object.assign({}, card.p, { stages: null }) : card.p, card.sql, card.run);
      if (pn.res.unsupported) { pn.el.innerHTML = `<div class="callout"><div class="callout-title">No pipeline for this query</div>${esc(pn.res.unsupported)}</div>`; return; }
      pn.el.innerHTML = `<div class="stages"></div><div class="viz-main"><div data-r="code"></div><div data-r="now"></div></div><div class="stage-out"></div>`;
      pn.el.querySelector('.stages').addEventListener('click', e => { const c = e.target.closest('.stage-chip[data-i]'); if (c) V.go(+c.dataset.i); });
      pn.el.addEventListener('click', e => {
        const b = e.target.closest('[data-q]'); if (!b) return;
        const st = pn.res.stages[pn.idx];
        if (b.dataset.q === 'reveal') { pn.revealed = pn.idx; pn.show(pn.idx); }
        if (b.dataset.q === 'check') {
          const v = +pn.el.querySelector('.quiz input').value, ans = quizAnswer(st);
          const msg = pn.el.querySelector('.quiz .m');
          if (v === ans) { msg.innerHTML = '<span class="ok-msg">✓ Right!</span>'; pn.revealed = pn.idx; setTimeout(() => pn.show(pn.idx), 500); }
          else msg.innerHTML = `<span class="bad-msg">✗ Not ${v}. Look at the clause again.</span>`;
        }
      });
    });
    const quizAnswer = st => st.groups != null ? st.groups : SQC.liveRows(st).length;
    pn.show = i => {
      if (!pn.res || pn.res.unsupported) return;
      const S = pn.res.stages, st = S[i];
      // chips
      let chips;
      if (pn.res.authored) chips = S.map((s, k) => `<span class="stage-chip ${k === i ? 'cur' : k < i ? 'done' : ''}" data-i="${k}">${esc(s.name)}</span>`).join('<i>→</i>');
      else {
        chips = ORDER.map(name => {
          const ks = S.map((s, k) => KEYMAP[s.key] === name ? k : -1).filter(k => k >= 0);
          if (!ks.length) return name === 'WITH' ? '' : `<span class="stage-chip skip" title="this query has no ${name}">${name}</span>`;
          return ks.map(k => `<span class="stage-chip ${k === i ? 'cur' : k < i ? 'done' : ''}" data-i="${k}" title="${esc(S[k].name)}">${esc(S[k].name)}</span>`).join('<i>→</i>');
        }).filter(Boolean).join('<i>→</i>');
      }
      pn.el.querySelector('.stages').innerHTML = chips;
      pn.el.querySelector('[data-r=code]').innerHTML = codeHTML(V.card.sql, st.range, S.slice(0, i).map(s => s.range));
      // now box
      let why = '';
      if (pn.notes && st.range) {
        const ls = pn.notes.filter(l => l.n >= st.range[0] && l.n <= st.range[1] && l.note && !l.auto);
        if (ls.length) why = `<div class="now-why"><b>Why this line:</b> ${ls.map(l => l.note).join(' ')}</div>`;
      }
      const clause = st.range ? V.card.sql.split('\n').slice(st.range[0] - 1, st.range[1]).join(' ').replace(/\s+/g, ' ').trim() : '';
      pn.el.querySelector('[data-r=now]').innerHTML = `<div class="viz-now"><div class="now-line"><b>${esc(st.name)}</b>${clause ? ' · ' + esc(SQC.short(clause, 80)) : ''}</div><div class="now-note">${st.note || ''}</div>${why}</div>`;
      // table
      const hidden = V.quiz && pn.revealed !== i;
      let out = '';
      const legend = [];
      if (st.keep) legend.push('<span class="l-gone">removed by this stage</span>');
      if (st.keep && st.keep.includes('unknown')) legend.push('<span class="l-unk">removed: condition was NULL</span>');
      if (st.hl && st.hl.some(Boolean)) legend.push('<span class="l-new">new / computed column</span>');
      if (st.grp) legend.push('<span class="l-grp">one band = one group</span>');
      if (legend.length) out += `<div class="legend">${legend.join('')}</div>`;
      if (st.grp && !hidden) {
        const g = new Map(); st.grp.forEach((x, k) => { if (!g.has(x)) g.set(x, { key: st.gkey ? st.gkey[k] : x, n: 0 }); g.get(x).n++; });
        out += `<div class="groups-legend">${[...g].map(([x, v]) => `<span style="background:var(--g${(x - 1) % 8});border-color:var(--gb${(x - 1) % 8})">${esc(v.key)} · ${v.n} row${v.n > 1 ? 's' : ''}</span>`).join('')}</div>`;
      }
      if (V.quiz && pn.revealed !== i) out += `<div class="quiz">🎯 ${st.groups != null ? 'How many groups does this stage make?' : 'How many rows come out of this stage?'} <input type="number" min="0"> <button class="btn sm" data-q="check">Check</button> <button class="btn sm" data-q="reveal">Reveal</button> <span class="m"></span></div>`;
      out += `<div class="${hidden ? 'blurred' : ''}">${SQ.table(st, { keep: st.keep, grp: st.grp, gkey: st.gkey, hl: st.hl })}</div>`;
      const live = SQC.liveRows(st).length;
      out += `<div class="rt-cap">${hidden ? '' : `${st.rows.length} row(s) in, ${live} row(s) out${st.groups != null ? ` · ${st.groups} group(s)` : ''}`} · <a href="#" data-sql="1">show the stage query</a></div><pre class="codeblock" hidden>${SQ.hl(st.sql.trim())}</pre>`;
      const so = pn.el.querySelector('.stage-out');
      so.innerHTML = out;
      so.querySelector('[data-sql]').addEventListener('click', e => { e.preventDefault(); const pre = so.querySelector('pre'); pre.hidden = !pre.hidden; });
    };
    return pn;
  }

  // ---------------------------------------------------------------- Join view
  function joinPane(V) {
    const pn = { label: 'Join view', unit: 'left row', summaryLast: true, idx: 0, ji: (V.card.p.join && V.card.p.join.index) || 0 };
    pn.count = () => pn.jv ? pn.jv.left.rows.length + 1 : 0;
    const build = async () => {
      pn.jv = await SQC.joinView(V.card.sql, V.card.run, pn.ji);
      if (!pn.jv) { pn.el.innerHTML = '<div class="muted">This query has no join that can be drawn.</div>'; return; }
      const { plan, left, right, trap } = pn.jv;
      const typeTxt = plan.j.type === 'INNER' ? 'INNER' : plan.j.type;
      let h = '';
      if (plan.joins.length > 1) h += `<div class="stages">${plan.joins.map(x => `<span class="stage-chip ${x.i === pn.ji ? 'cur' : ''}" data-ji="${x.i}">join ${x.i + 1}: ${esc(SQC.short(x.text, 38))}</span>`).join('')}</div>`;
      h += `<div class="now-line"><b>${esc(typeTxt)} JOIN${plan.lateral ? ' LATERAL' : ''}</b>${plan.j.cond ? ' · <code>' + esc(SQC.short(plan.j.cond, 70)) + '</code>' : ''}</div>`;
      if (plan.idx > 0) h += `<p class="small muted">The left side of join ${plan.idx + 1} is the <b>result of everything before it</b> (${esc(plan.L.alias)}), one row per combination produced so far.</p>`;
      if (plan.lateral) h += `<p class="small muted">LATERAL: the right side is a subquery that may refer to the current left row, so it is re-run <b>for every left row</b>. There is no fixed right table — each step shows what it returned for that row.</p>`;
      h += `<div class="viz-now" data-r="note" style="margin:.4rem 0 .7rem"></div>`;
      if (plan.lateral) h += `<div class="grid2"><div><div class="st-name">${esc(plan.L.alias)} (left)</div><div class="side l">${SQ.table(left)}</div></div><div><div class="st-name">${esc(plan.R.alias)} — rows for the current left row</div><div data-r="lat"></div></div></div>`;
      else h += `<div class="jv"><div class="side l"><div class="st-name">${esc(plan.L.alias)} (left)</div>${SQ.table(left)}</div><svg></svg>
        <div class="side r"><div class="st-name">${esc(plan.R.alias)} (right)</div>${SQ.table(right)}</div></div>`;
      h += `<div class="jv-sum" data-r="sum"></div>`;
      if (trap) {
        const same = SQC.compare(trap.whereRes, trap.onRes, false).ok;
        h += `<div class="callout ${same ? 'tip' : 'trap'}"><div class="callout-title">ON vs WHERE — ${same ? 'same rows either way here' : 'the placement changes the result here'}</div>
          <p>The WHERE clause <code>${esc(SQC.short(trap.where, 60))}</code> tests columns of <b>${esc(plan.R.alias)}</b>, the right side of a LEFT JOIN. For a left row with no match those columns are NULL, so a plain test on them is NULL (not TRUE) and WHERE throws the row away — the LEFT JOIN quietly becomes an INNER JOIN. ${same ? 'Here both versions give the same rows (the condition copes with the NULL-filled rows), but check the comparison:' : '<b>Here the two versions really differ</b> — make sure yours answers the question:'}</p>${V.card.p.join && V.card.p.join.trapNote ? `<p><b>In this problem:</b> ${V.card.p.join.trapNote}</p>` : ''}
          <div class="grid2"><div><div class="rt-cap"><b>Filter in WHERE</b> → ${trap.whereRes.rows.length} row(s)</div>${SQ.table(trap.whereRes)}</div>
          <div><div class="rt-cap"><b>Filter moved into ON</b> → ${trap.onRes.rows.length} row(s)</div>${SQ.table(trap.onRes)}</div></div>
          <p class="small muted">Which one is right depends on the question: “customers with a paid order” wants WHERE (or an INNER JOIN); “every customer, plus their paid orders if any” wants ON. If you did mean to filter, write <code>INNER JOIN</code> so the intent is visible.</p></div>`;
      }
      pn.el.innerHTML = h;
      pn.el.querySelectorAll('[data-ji]').forEach(c => c.addEventListener('click', () => { pn.ji = +c.dataset.ji; pn.idx = 0; pn.el.innerHTML = `<div class="loading">${engineMsg()}</div>`; build().then(() => V.go(0)); }));
    };
    pn.activate = () => onceReady(pn, async () => { await build(); if (!pn.bound) { pn.bound = true; window.addEventListener('resize', () => drawLines(pn)); } });
    pn.show = i => {
      if (!pn.jv) return;
      const { left, pairs, plan } = pn.jv;
      const right = pn.jv.right || { rows: [] };
      const keepsLeft = /LEFT|FULL/.test(plan.j.type), keepsRight = /RIGHT|FULL/.test(plan.j.type);
      const nL = left.rows.length, all = i >= nL;
      const lr = [...pn.el.querySelectorAll('.side.l tbody tr')], rr = [...pn.el.querySelectorAll('.side.r tbody tr')];
      const matchesOf = k => pairs.map((x, n) => [x, n]).filter(([x]) => x[0] === k && x[1] !== null);
      const matchedR = new Set(pairs.filter(x => x[0] !== null && x[1] !== null).map(x => x[1]));
      lr.forEach((tr, k) => {
        const m = matchesOf(k + 1).length;
        tr.classList.toggle('hot', !all && k === i);
        tr.classList.toggle('nomatch', m === 0);
        if (!tr.querySelector('.fan')) { const td = document.createElement('td'); td.className = 'fan'; tr.appendChild(td); }
        tr.querySelector('.fan').textContent = (all || k <= i) ? (m === 0 ? (keepsLeft ? '→ NULLs' : '✗ dropped') : m > 1 ? `×${m}` : '×1') : '';
      });
      const curR = new Set(all ? [] : matchesOf(i + 1).map(([x]) => x[1]));
      rr.forEach((tr, k) => { tr.classList.toggle('hot', curR.has(k + 1)); tr.classList.toggle('nomatch', all && !matchedR.has(k + 1)); });
      if (plan.lateral) {
        const host = pn.el.querySelector('[data-r=lat]');
        const rows = all ? [] : matchesOf(i + 1).map(([x, n]) => pn.jv.lateralRows[n]);
        host.innerHTML = all ? '<div class="rt-empty">Step through the left rows to see what the subquery returned for each.</div>' : SQ.table({ cols: pn.jv.lateralCols, rows });
      }
      const note = pn.el.querySelector('[data-r=note]');
      const total = pairs.length;
      if (all) {
        const unL = lr.filter(tr => tr.classList.contains('nomatch')).length;
        const unR = plan.lateral ? 0 : right.rows.length - matchedR.size;
        note.innerHTML = `<b>All pairs.</b> ${total} output row(s) from ${nL} left row(s)${plan.lateral ? '' : ` and ${right.rows.length} right row(s)`}. ` +
          (unL ? `${unL} left row(s) had no match → ${keepsLeft ? 'kept once with NULLs on the right' : 'dropped'}. ` : '') +
          (unR ? `${unR} right row(s) never matched → ${keepsRight ? 'kept with NULLs on the left' : 'not in the result'}.` : '');
      } else {
        const m = matchesOf(i + 1).map(([x]) => x[1]);
        const vals = left.rows[i].map(v => v === null ? 'NULL' : v).join(', ');
        note.innerHTML = `Left row ${i + 1} <code>(${esc(SQC.short(vals, 70))})</code>: ` + (m.length === 0
          ? `${plan.lateral ? 'the subquery returned no row' : 'no right row makes the ON condition TRUE'} → ${keepsLeft ? '<b>kept once, with NULLs</b> in every right-side column.' : '<b>dropped</b>.'}`
          : `${plan.lateral ? 'the subquery returned' : 'matches right row' + (m.length > 1 ? 's' : '')} ${plan.lateral ? m.length + ' row(s)' : m.join(', ')} → <b>${m.length} output row${m.length > 1 ? 's' : ''}</b>${m.length > 1 ? ' (fan-out: this left row is repeated)' : ''}.`);
      }
      pn.el.querySelector('[data-r=sum]').innerHTML = `Result of this join: <b>${total}</b> row(s).`;
      pn.cur = all ? null : i + 1;
      requestAnimationFrame(() => drawLines(pn));
    };
    return pn;
  }
  function drawLines(pn) {
    if (!pn.jv || pn.jv.plan.lateral || pn.el.hidden) return;
    const box = pn.el.querySelector('.jv'); if (!box) return;
    const svg = box.querySelector('svg');
    const b = box.getBoundingClientRect();
    const lr = [...box.querySelectorAll('.side.l tbody tr')], rr = [...box.querySelectorAll('.side.r tbody tr')];
    const lSide = box.querySelector('.side.l').getBoundingClientRect(), rSide = box.querySelector('.side.r').getBoundingClientRect();
    const x1 = Math.min(lSide.right, lSide.left + box.querySelector('.side.l table').getBoundingClientRect().width) - b.left, x2 = rSide.left - b.left;
    let s = '';
    for (const [l, r] of pn.jv.pairs) {
      if (l === null || r === null || !lr[l - 1] || !rr[r - 1]) continue;
      const a = lr[l - 1].getBoundingClientRect(), c = rr[r - 1].getBoundingClientRect();
      const y1 = a.top + a.height / 2 - b.top, y2 = c.top + c.height / 2 - b.top;
      const on = pn.cur === l, dim = pn.cur != null && !on;
      s += `<path d="M${x1},${y1} C${x1 + 30},${y1} ${x2 - 30},${y2} ${x2},${y2}" fill="none" stroke="${on ? '#4f46e5' : '#9aa3b8'}" stroke-width="${on ? 2.4 : 1.3}" opacity="${dim ? 0.25 : 0.9}"/>`;
      s += `<circle cx="${x1}" cy="${y1}" r="2.5" fill="${on ? '#4f46e5' : '#9aa3b8'}" opacity="${dim ? 0.25 : 1}"/><circle cx="${x2}" cy="${y2}" r="2.5" fill="${on ? '#4f46e5' : '#9aa3b8'}" opacity="${dim ? 0.25 : 1}"/>`;
    }
    svg.innerHTML = s;
  }

  // ---------------------------------------------------------------- Sessions (transactions)
  // Concurrent sessions cannot run in PGlite (one connection), so this replays a timeline that
  // tools/txn.js recorded on a real PostgreSQL server and tools/verify.js re-checks on every commit.
  const TX_TAG = /^(BEGIN|COMMIT|ROLLBACK|START TRANSACTION|SET|SAVEPOINT|RELEASE|LOCK TABLE|PREPARE TRANSACTION|(UPDATE|DELETE|MERGE|SELECT|COPY) \d+|INSERT \d+ \d+)$/;
  function outHTML(out) {
    if (!out) return '<div class="tx-tag">(no output)</div>';
    const lines = out.split('\n');
    let h = '';
    const tags = [], rest = [];
    lines.forEach(l => (TX_TAG.test(l) ? tags : rest).push(l));
    const errs = rest.filter(l => /^(ERROR|FATAL|WARNING|NOTICE|DETAIL|HINT):/.test(l));
    const data = rest.filter(l => !errs.includes(l));
    if (data.length >= 2) { const t = SQC.parseExpected(data.join('\n')); h += t ? SQ.table(t) : `<pre class="tx-out">${esc(data.join('\n'))}</pre>`; }
    else if (data.length) h += `<div class="tx-tag">${esc(data[0])}</div>`;
    h += errs.map(e => `<div class="${/^(ERROR|FATAL)/.test(e) ? 'tx-err' : 'tx-tag'}">${esc(e)}</div>`).join('');
    h += tags.map(x => `<div class="tx-tag">${esc(x)}</div>`).join('');
    return h;
  }
  function txnPane(V) {
    const ts = V.card.p.txns;
    const pn = { label: 'Sessions', unit: 'step', summaryLast: true, idx: 0, ti: 0 };
    pn.count = () => ts[pn.ti].steps.length + 1;
    const build = async () => {
      const t = ts[pn.ti];
      const ss = [...new Set(t.steps.map(x => x.s))].sort();
      pn.el.innerHTML = (ts.length > 1 ? `<div class="stages">${ts.map((x, i) => `<span class="stage-chip ${i === pn.ti ? 'cur' : ''}" data-ti="${i}">${esc(x.label)}</span>`).join('')}</div>` : '') +
        (t.note ? `<p class="small">${t.note}</p>` : '') +
        `<div class="viz-now" data-r="note" style="margin:.4rem 0 .7rem"></div>
        <div class="tx-scroll"><table class="tx"><thead><tr><th>#</th>${ss.map(s => `<th>Session T${s}</th>`).join('')}</tr></thead><tbody data-r="rows"></tbody></table></div>
        <p class="small muted"><b>Recorded, not live:</b> your browser's PostgreSQL (PGlite) has a single connection, so it cannot run two sessions at once. These results were recorded with ${ss.length === 1 ? 'a real <code>psql</code> session' : ss.length + ' real concurrent <code>psql</code> sessions'} on PostgreSQL ${esc(t.recorded.pg)} by <code>tools/txn.js</code>, and <code>tools/verify.js</code> replays the timeline on a real server before every commit and fails if the behaviour changes.</p>`;
      pn.ss = ss;
      pn.el.querySelectorAll('[data-ti]').forEach(c => c.addEventListener('click', () => { pn.ti = +c.dataset.ti; pn.idx = 0; build().then(() => V.go(0)); }));
    };
    pn.activate = () => onceReady(pn, build);
    pn.show = i => {
      const t = ts[pn.ti], R = t.recorded.steps, n = t.steps.length, all = i >= n;
      const upto = all ? n - 1 : i;
      let h = '';
      t.steps.forEach((st, k) => {
        const cells = pn.ss.map(s => {
          let c = '';
          if (st.s === s) {
            c = `<pre class="tx-sql">${SQ.hl(st.sql.trim())}</pre>`;
            if (k <= upto) c += R[k].blocked ? (R[k].released !== undefined && R[k].released <= upto ? '<div class="tx-wait">⏳ waited for a lock…</div>' : '<div class="tx-wait">⏳ blocked: waiting for a lock held by another session</div>') : outHTML(R[k].out);
          }
          // a statement released by this step shows its (late) result here
          R.forEach((r, j) => { if (r.blocked && r.released === k && t.steps[j].s === s && k <= upto) c += `<div class="tx-rel">↳ step ${j + 1} finishes now:</div>${outHTML(r.out)}`; });
          return `<td>${c}</td>`;
        }).join('');
        h += `<tr class="${k === i ? 'cur' : k > upto ? 'todo' : ''}"><td class="tx-n">${k + 1}</td>${cells}</tr>`;
      });
      pn.el.querySelector('[data-r=rows]').innerHTML = h;
      const note = pn.el.querySelector('[data-r=note]');
      if (all) { note.innerHTML = `<b>End of the timeline.</b> ${t.summary || ''}`; return; }
      const st = t.steps[i], r = R[i];
      const rel = R.map((x, j) => x.blocked && x.released === i ? j : -1).filter(j => j >= 0);
      note.innerHTML = `<b>Step ${i + 1} · T${st.s}.</b> ${st.note || ''}` + (r.blocked ? ' <b>It blocks</b>: another session holds a lock it needs, so T' + st.s + ' waits.' : '') +
        (rel.length ? ` This releases step ${rel.map(j => j + 1).join(', ')}, which was waiting.` : '');
    };
    return pn;
  }

  // ---------------------------------------------------------------- Plan
  // EXPLAIN ANALYZE tree, one step per node in execution order (leaves first), then a summary.
  const fmtN = x => x === undefined ? '?' : (Math.round(x * 100) / 100).toLocaleString('en-US');
  function planPane(V) {
    const vs = V.card.p.plans;
    const pn = { label: 'Plan', unit: 'node', summaryLast: true, idx: 0, vi: 0 };
    pn.count = () => pn.pv ? pn.pv.nodes.length + 1 : 0;
    const chips = () => vs.length > 1 ? `<div class="stages">${vs.map((v, i) => `<span class="stage-chip ${i === pn.vi ? 'cur' : ''}" data-vi="${i}">${esc(v.label)}</span>`).join('')}</div>` : '';
    const build = async () => {
      const v = vs[pn.vi];
      pn.pv = await SQC.planView(V.card.run, { sql: v.sql || V.card.sql, before: v.before });
      pn.el.innerHTML = chips() +
        (v.before ? `<div class="small muted" style="margin:.3rem 0">First, inside a transaction that is rolled back afterwards:</div><pre class="codeblock">${SQ.hl(v.before.trim())}</pre>` : '') +
        `<div class="small muted" style="margin:.3rem 0">Query being explained:</div><pre class="codeblock">${SQ.hl((v.sql || V.card.sql).trim())}</pre>` +
        (v.note ? `<p class="small">${v.note}</p>` : '') +
        `<div class="viz-now" data-r="note" style="margin:.4rem 0 .7rem"></div><div class="plan-tree" data-r="tree"></div>
        <details class="small"><summary>EXPLAIN (ANALYZE) as text</summary><pre class="codeblock">${esc(pn.pv.text)}</pre></details>
        <p class="small muted">Real output of <code>EXPLAIN (ANALYZE, COSTS, TIMING OFF)</code> on PostgreSQL ${esc(SQ.engine.version || '')} (PGlite). Times are left out because they change on every run; rows and costs are what the planner really estimated and the executor really produced. PGlite runs in one process, so there are no parallel workers.</p>`;
      pn.el.querySelectorAll('[data-vi]').forEach(c => c.addEventListener('click', () => { pn.vi = +c.dataset.vi; pn.idx = 0; pn.el.innerHTML = `<div class="loading">${engineMsg()}</div>`; build().then(() => V.go(0)); }));
    };
    pn.activate = () => onceReady(pn, build);
    pn.show = i => {
      if (!pn.pv) return;
      const { nodes, root } = pn.pv, all = i >= nodes.length, cur = all ? null : nodes[i];
      const tree = []; (function pre(x) { tree.push(x); x.kids.forEach(pre); })(nodes[nodes.length - 1]);
      pn.el.querySelector('[data-r=tree]').innerHTML = tree.map(x => {
        const n = x.n, mis = SQC.misestimate(n), loops = n['Actual Loops'] || 1;
        const st = all ? 'done' : x.order < i ? 'done' : x.order === i ? 'cur' : 'todo';
        return `<div class="pn ${st}" style="margin-left:${x.depth * 1.1}rem"><div class="pn-t"><span class="pn-o">${x.order + 1}</span>${esc(SQC.nodeTitle(n))}</div>
          <div class="pn-m">est. ${fmtN(n['Plan Rows'])} row(s) · actual ${fmtN(n['Actual Rows'])}${loops > 1 ? ` × ${fmtN(loops)} loops` : ''} · cost ${fmtN(n['Total Cost'])}${mis >= 10 ? ` <span class="pn-bad">estimate off ×${Math.round(mis)}</span>` : ''}</div>
          ${SQC.nodeDetails(n).map(([k, v]) => `<div class="pn-d"><b>${esc(k)}:</b> ${esc(v)}</div>`).join('')}</div>`;
      }).join('');
      const note = pn.el.querySelector('[data-r=note]');
      if (all) {
        const scans = nodes.filter(x => /Scan/.test(x.n['Node Type']));
        const bad = nodes.filter(x => SQC.misestimate(x.n) >= 10);
        const disk = nodes.filter(x => x.n['Sort Space Type'] === 'Disk' || x.n['Disk Usage'] > 0 || (x.n['Hash Batches'] || 1) > 1);
        note.innerHTML = `<b>Whole plan.</b> Read it bottom-up: the numbered order is the order rows start flowing. Total estimated cost ${fmtN(root['Total Cost'])} (abstract units, roughly "page reads"), ${fmtN(root['Actual Rows'])} row(s) returned. ` +
          `Table access: ${scans.map(x => esc(x.n['Node Type'] + (x.n['Relation Name'] ? ' on ' + x.n['Relation Name'] : ''))).join(', ') || 'none'}.` +
          (bad.length ? ` <b>${bad.length} node(s) misestimated by 10× or more</b>: the planner chose this plan believing wrong row counts.` : ' Row estimates are within 10× everywhere.') +
          (disk.length ? ` <b>Spilled to disk</b>: ${disk.map(x => esc(x.n['Node Type'])).join(', ')} did not fit in work_mem.` : '');
        return;
      }
      const n = cur.n, type = n['Node Type'];
      let t = `<b>Step ${i + 1}: ${esc(SQC.nodeTitle(n))}</b> ${SQC.NODE_NOTES[type] || ''}`;
      if (cur.kids.length) t += ` It consumes the output of step${cur.kids.length > 1 ? 's' : ''} ${cur.kids.map(k => k.order + 1).join(' and ')}.`;
      if (n['Rows Removed by Filter']) t += ` It read ${fmtN(n['Actual Rows'] + n['Rows Removed by Filter'])} row(s) and threw away ${fmtN(n['Rows Removed by Filter'])} of them with the filter${n['Rows Removed by Filter'] > 10 * Math.max(1, n['Actual Rows']) ? ': an index on the filtered column could skip them' : ''}.`;
      if (n['Actual Loops'] > 1) t += ` It ran <b>${fmtN(n['Actual Loops'])} times</b> (once per outer row), ${fmtN(n['Actual Rows'])} row(s) each on average.`;
      const mis = SQC.misestimate(n);
      if (mis >= 10) t += ` <b>The planner expected ${fmtN(n['Plan Rows'])} row(s) but got ${fmtN(n['Actual Rows'])}</b>: plans built on wrong estimates pick the wrong join method or scan. Stale statistics (run ANALYZE) or correlated columns are the usual causes.`;
      if (n['Sort Space Type'] === 'Disk') t += ` It <b>spilled to disk</b> (${esc(n['Sort Method'])}, ${fmtN(n['Sort Space Used'])} kB): raise work_mem, sort fewer rows, or read them presorted from an index.`;
      else if (n['Sort Method']) t += ` Sort method: ${esc(n['Sort Method'])}, in memory.`;
      if ((n['Hash Batches'] || 1) > 1) t += ` The hash table needed ${n['Hash Batches']} batches: it did not fit in memory and spilled.`;
      if (type === 'Index Only Scan' && n['Heap Fetches']) t += ` ${fmtN(n['Heap Fetches'])} heap fetch(es): pages not yet marked all-visible still had to be checked in the table (VACUUM fixes that).`;
      note.innerHTML = t;
    };
    return pn;
  }

  // ---------------------------------------------------------------- Index
  // The index entries in key order, cut into small pages so the shape fits on screen.
  function indexPane(V) {
    const cfg = V.card.p.index;
    const pn = { label: 'Index', unit: 'step', summaryLast: true, idx: 0, li: 0 };
    pn.count = () => pn.iv ? (pn.iv.seek ? 4 : 1) + 1 : 0;
    const build = async () => {
      pn.iv = await SQC.indexView(cfg, V.card.run, pn.li);
      const lk = pn.iv.lk;
      pn.el.innerHTML = (cfg.lookups.length > 1 ? `<div class="stages">${cfg.lookups.map((l, i) => `<span class="stage-chip ${i === pn.li ? 'cur' : ''}" data-li="${i}">${esc(l.label)}</span>`).join('')}</div>` : '') +
        `<div class="now-line">Index on <code>${esc(cfg.table)} (${esc(cfg.cols.join(', '))})</code> · lookup <code>WHERE ${esc(lk.where)}</code></div>` +
        (lk.note ? `<p class="small">${lk.note}</p>` : '') +
        `<div class="viz-now" data-r="note" style="margin:.4rem 0 .7rem"></div><div class="bt" data-r="tree"></div>
        <p class="small muted">The entries are the real rows of <code>${esc(cfg.table)}</code>, sorted by PostgreSQL in index order (<code>ORDER BY ${esc(cfg.cols.join(', '))}</code>). The page layout is <b>illustrative</b>: a real B-tree page holds hundreds of entries and this table would fit in one page. What carries over is the rule: the tree can only jump to a <b>contiguous range of the key order</b>.</p>`;
      pn.el.querySelectorAll('[data-li]').forEach(c => c.addEventListener('click', () => { pn.li = +c.dataset.li; pn.idx = 0; pn.el.innerHTML = `<div class="loading">${engineMsg()}</div>`; build().then(() => V.go(0)); }));
    };
    pn.activate = () => onceReady(pn, build);
    pn.show = i => {
      const iv = pn.iv; if (!iv) return;
      const last = pn.count() - 1, all = i >= last;
      const ek = e => e.key.map(k => k === null ? 'NULL' : k).join(', ');
      // what is lit at this step
      const litRoot = iv.seek && (all || i >= 0), litInner = iv.seek && (all || i >= 1), litLeaf = iv.seek && (all || i >= 2);
      const scanAll = !iv.seek;
      const showRange = all || (iv.seek ? i >= 3 : true);
      const entry = e => {
        let c = '';
        if (showRange && (scanAll || e.s)) c = e.m ? 'hit' : 'checked';
        return `<span class="bt-e ${c}">${esc(ek(e))}</span>`;
      };
      const sep = li => esc(ek(iv.leaves[li][0]));
      let h = `<div class="bt-row"><div class="bt-node ${litRoot ? 'path' : ''}">root: ${iv.inner.slice(1).map(g => '≥ ' + sep(g.leaves[0])).join(' | ') || '(one child)'}</div></div>`;
      h += `<div class="bt-row">${iv.inner.map((g, gi) => `<div class="bt-node ${litInner && gi === iv.firstInner ? 'path' : ''}">${g.leaves.slice(1).map(l => '≥ ' + sep(l)).join(' | ') || '·'}</div>`).join('')}</div>`;
      h += `<div class="bt-row leaves">${iv.leaves.map((lf, li) => `<div class="bt-leaf ${litLeaf && li === iv.firstLeaf ? 'path' : ''}">${lf.map(entry).join('')}</div>`).join('<span class="bt-arrow">→</span>')}</div>`;
      pn.el.querySelector('[data-r=tree]').innerHTML = h;
      const note = pn.el.querySelector('[data-r=note]'), lk = iv.lk;
      if (all) {
        note.innerHTML = iv.seek
          ? `<b>Index can seek.</b> One descent (root → inner page → leaf) lands on the first entry with <code>${esc(lk.seek)}</code>; the scan then walks right through ${iv.scanned} entr${iv.scanned === 1 ? 'y' : 'ies'} (shaded) and stops. ${iv.matched} of them satisfy the whole condition (green)${iv.scanned > iv.matched ? '; the others are checked and rejected' : ''}. ${iv.entries.length - iv.scanned} entries are never touched.`
          : `<b>Index cannot seek.</b> The matching entries (green) are not one contiguous range of the key order, or the condition does not compare the leading index column directly, so there is no place to jump to. The only options are reading all ${iv.entries.length} entries or the whole table; PostgreSQL usually picks a Seq Scan.`;
        return;
      }
      if (!iv.seek) { note.innerHTML = `<code>${esc(lk.where)}</code> gives the tree nothing to descend on. All entries are scanned (shaded); ${iv.matched} match (green), scattered through the key order.`; return; }
      note.innerHTML = [
        `<b>Root page.</b> Compare the search key with the separators and follow the child whose range can contain <code>${esc(lk.seek)}</code>.`,
        `<b>Inner page.</b> Same again, one level down: pick the leaf whose key range contains the first match.`,
        `<b>Leaf page.</b> Binary search inside the page finds the first entry with <code>${esc(lk.seek)}</code>. That took ${iv.inner.length > 1 ? 3 : 2} page reads, and it would still be 3–4 for millions of rows: that is the whole point of a B-tree.`,
        `<b>Range scan.</b> Leaves are linked left to right, so the scan walks forward until the seek condition stops holding: ${iv.scanned} entr${iv.scanned === 1 ? 'y' : 'ies'} read, ${iv.matched} kept.`,
      ][i];
    };
    return pn;
  }

  // ---------------------------------------------------------------- Window
  // One step per input row: the row's partition, its frame (or peers / target row) and the value.
  const FRAME_DEFAULT = 'RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW';
  function windowPane(V) {
    const cfg = V.card.p.window;
    const pn = { label: 'Window', unit: 'row', summaryLast: true, idx: 0, ci: 0 };
    pn.count = () => pn.wv ? pn.wv.rows.length + 1 : 0;
    const build = async () => {
      pn.wv = await SQC.windowView(cfg, V.card.run, pn.ci);
      const { call, kind, parts, rows } = pn.wv;
      const nParts = new Set(rows.map(r => r.part)).size;
      let frameTxt;
      if (kind === 'rank') frameTxt = `<b>no frame</b>: ${esc(pn.wv.name)} only looks at the row's position in the ordered partition (and at ties).`;
      else if (kind === 'offset') frameTxt = `<b>no frame</b>: ${esc(pn.wv.name)} reads one other row of the partition, a fixed number of rows away in ORDER BY order.`;
      else if (parts.frame) frameTxt = `<code>${esc(parts.frame)}</code> (written explicitly).`;
      else if (parts.order) frameTxt = `<b>default</b> <code>${FRAME_DEFAULT}</code>, because the window has ORDER BY. RANGE means rows that <b>tie</b> with the current row on the ORDER BY columns are inside the frame too.`;
      else frameTxt = `<b>the whole partition</b> (no ORDER BY, so every row sees every row of its partition).`;
      let h = '';
      if (cfg.calls.length > 1) h += `<div class="stages">${cfg.calls.map((c, i) => `<span class="stage-chip ${i === pn.ci ? 'cur' : ''}" data-ci="${i}">${esc(c.label || SQC.short(c.fn + ' OVER (' + c.over + ')', 44))}</span>`).join('')}</div>`;
      h += `<div class="now-line"><code>${esc(call.fn)} OVER (${esc(call.over)})</code></div>
        <ul class="wv-spec"><li><b>PARTITION BY</b> ${parts.partition ? `<code>${esc(parts.partition)}</code> → ${nParts} partition(s), drawn as colour bands. Rows never look across a band.` : 'none: the whole input is one partition.'}</li>
        <li><b>ORDER BY</b> ${parts.order ? `<code>${esc(parts.order)}</code>: the order rows are visited in inside each partition (it does not sort the query's output).` : 'none: rows of a partition have no order.'}</li>
        <li><b>Frame</b>: ${frameTxt}</li></ul>`;
      if (cfg.note) h += `<p class="small">${cfg.note}</p>`;
      h += `<div class="viz-now" data-r="note" style="margin:.4rem 0 .7rem"></div><div data-r="tbl"></div>
        <p class="small muted">The highlighted rows are computed by PostgreSQL: <code>array_agg(row) OVER (the same window)</code> returns exactly the rows in each frame${kind === 'offset' || kind === 'value' ? `, and <code>${esc(pn.wv.name)}(row …)</code> the row the value came from` : ''}. The input rows come from <code>${esc(SQC.short(cfg.from, 90))}</code>.</p>`;
      pn.el.innerHTML = h;
      pn.el.querySelectorAll('[data-ci]').forEach(c => c.addEventListener('click', () => { pn.ci = +c.dataset.ci; pn.idx = 0; pn.el.innerHTML = `<div class="loading">${engineMsg()}</div>`; build().then(() => V.go(0)); }));
    };
    pn.activate = () => onceReady(pn, build);
    pn.show = i => {
      if (!pn.wv) return;
      const { rows, cols, kind, call, name } = pn.wv;
      const all = i >= rows.length, cur = all ? null : rows[i];
      const label = call.label || SQC.short(call.fn, 28);
      const posIn = r => rows.filter(x => x.part === r.part && x.rn <= r.rn).length;
      const lit = new Set(cur ? (kind === 'rank' || kind === 'offset' ? cur.peers : cur.frame) : []);
      const tbl = { cols: cols.concat([label]), rows: rows.map((r, k) => r.cells.concat([all || k <= i ? r.val : ''])) };
      const hl = tbl.cols.map((c, j) => j === cols.length);
      pn.el.querySelector('[data-r=tbl]').innerHTML = SQ.table(tbl, {
        grp: rows.map(r => r.part), gname: 'partition', gkey: rows.map(r => r.pk === null ? 'NULL' : r.pk), hl,
        cls: k => { if (all) return ''; const r = rows[k]; return [k === i ? 'cur' : '', r.part !== cur.part ? 'outpart' : '', lit.has(r.rn) && k !== i ? (kind === 'rank' || kind === 'offset' ? 'peer' : 'inframe') : '', kind !== 'rank' && cur.target === r.rn ? 'target' : ''].join(' '); } });
      const note = pn.el.querySelector('[data-r=note]');
      if (all) { note.innerHTML = `<b>All ${rows.length} rows.</b> The window function produced one value <b>per row</b>: ${rows.length} rows in, ${rows.length} rows out. Unlike GROUP BY, nothing was collapsed; each row only <i>looked at</i> other rows.`; return; }
      const v = cur.val === null ? 'NULL' : cur.val;
      const pos = posIn(cur), pTxt = cur.pk === 'whole table' ? '' : ` of partition <b>${esc(cur.pk === null ? 'NULL' : cur.pk)}</b>`;
      const ties = cur.peers.length - 1;
      let t = `Row ${pos}${pTxt}: `;
      if (kind === 'rank') t += (ties ? `it <b>ties</b> with ${ties} other row(s) on ORDER BY (outlined). ` : 'no ties on ORDER BY. ') + `${esc(name)} = <b>${esc(v)}</b>.` +
        (ties && name === 'ROW_NUMBER' ? ' ROW_NUMBER still gives tied rows different numbers, and which tied row gets which number is not defined.' : '') +
        (ties && name === 'RANK' ? ' Tied rows share a rank, and the next rank skips ahead.' : '') + (ties && name === 'DENSE_RANK' ? ' Tied rows share a rank, and the next rank does not skip.' : '');
      else if (kind === 'offset') t += cur.target ? `${esc(name)} reads row ${posIn(rows.find(x => x.rn === cur.target))} of this partition (outlined) → <b>${esc(v)}</b>.` : `there is no row that far ${name === 'LAG' ? 'back' : 'ahead'} in this partition, so ${esc(name)} returns its default: <b>${esc(v)}</b>.`;
      else {
        const fpos = cur.frame.map(rn => posIn(rows.find(x => x.rn === rn)));
        t += cur.frame.length === 1 ? `the frame is 1 row (row ${fpos[0]}, shaded)` : cur.frame.length ? `the frame is ${cur.frame.length} rows (rows ${fpos.length > 1 && fpos[fpos.length - 1] - fpos[0] === fpos.length - 1 ? fpos[0] + '–' + fpos[fpos.length - 1] : fpos.join(', ')}, shaded)` : 'the frame is empty';
        t += kind === 'value' ? ` and ${esc(name)} picks ${cur.target ? `row ${posIn(rows.find(x => x.rn === cur.target))} (outlined)` : 'no row'} → <b>${esc(v)}</b>.` : ` → ${esc(SQC.short(call.fn, 40))} = <b>${esc(v)}</b>.`;
        const pw = pn.wv.parts;
        if (ties && !pw.frame && pw.order) t += ` Its ORDER BY value ties with ${ties} other row(s), and the default RANGE frame includes all of them, so ${ties > 1 ? 'they all' : 'both'} get the same value.`;
        if (name === 'LAST_VALUE' && !pw.frame && pw.order) t += ' The default frame ends at the current row (and its ties), which is why LAST_VALUE looks like it returns the row itself.';
      }
      note.innerHTML = t;
    };
    return pn;
  }

  // ---------------------------------------------------------------- Recursion
  function recursionPane(V) {
    const pn = { label: 'Recursion', unit: 'round', idx: 0 };
    const cfg = V.card.p.recursive;
    pn.count = () => pn.rv ? pn.rv.levels.length + 1 : 0;
    pn.activate = () => onceReady(pn, async () => {
      pn.rv = await SQC.recursionView(V.card.sql, V.card.run, cfg);
      if (!pn.rv) { pn.el.innerHTML = '<div class="muted">No recursive CTE found.</div>'; return; }
      const parts = pn.rv.parts;
      pn.el.innerHTML = (parts ? `<div class="grid2"><div><div class="st-name">anchor (runs once → round ${esc(pn.rv.levels[0])})</div><pre class="codeblock">${SQ.hl(parts.anchor)}</pre></div>
        <div><div class="st-name">recursive part (re-runs on the previous round's rows) · joined with ${parts.op}</div><pre class="codeblock">${SQ.hl(parts.step)}</pre></div></div>` : '') +
        `<div class="viz-now" data-r="note" style="margin:.5rem 0"></div><div data-r="tbl"></div>
        <p class="small muted">Rounds are read from the <code>${esc(cfg.level)}</code> column the query itself computes (anchor = ${esc(pn.rv.levels[0])}, +1 per round), so every row here is real output of the CTE.</p>`;
    });
    pn.show = i => {
      if (!pn.rv) return;
      const { res, li, levels } = pn.rv;
      const done = i >= levels.length;
      const upto = new Set(levels.slice(0, Math.min(i + 1, levels.length)));
      const cur = done ? null : levels[i];
      const rows = res.rows.filter(r => upto.has(r[li]));
      const grp = rows.map(r => levels.indexOf(r[li]) + 1);
      const n = cur === null ? 0 : res.rows.filter(r => r[li] === cur).length;
      pn.el.querySelector('[data-r=tbl]').innerHTML = SQ.table({ cols: res.cols, rows }, { grp, gkey: rows.map(r => 'round ' + r[li]), cls: k => rows[k][li] === cur ? 'cur' : '' });
      pn.el.querySelector('[data-r=note]').innerHTML = done
        ? `<b>Round ${(() => { const l = Number(levels[levels.length - 1]); return Number.isFinite(l) ? l + 1 : levels.length; })()}: the recursive part returned no rows</b>, so the recursion stops. The CTE's result is every row from every round: ${res.rows.length} in total.${cfg.stopNote ? ' ' + cfg.stopNote : ''}`
        : i === 0 ? `<b>Anchor:</b> the non-recursive part runs once and produces ${n} row(s) (round ${esc(cur)}). These become the "previous round" for the first recursive step.`
          : `<b>Round ${esc(cur)}:</b> the recursive part ran with <b>only the ${res.rows.filter(r => r[li] === levels[i - 1]).length} row(s) from round ${esc(levels[i - 1])}</b> as its input (not the whole table) and produced ${n} new row(s), highlighted.`;
    };
    return pn;
  }

  // ---------------------------------------------------------------- Per row (correlated subqueries etc.)
  function rowPane(V) {
    const cfg = V.card.p.rows;
    const pn = { label: cfg.label || 'Per row', unit: 'row', idx: 0 };
    pn.count = () => pn.res ? pn.res.rows.length : 0;
    pn.activate = () => onceReady(pn, async () => {
      pn.res = await V.card.run(SQC.rowSql(cfg));
      pn.nx = cfg.exprs.length;
      pn.el.innerHTML = `${cfg.note ? `<p style="margin-top:0">${cfg.note}</p>` : ''}<div class="viz-now" data-r="note" style="margin-bottom:.6rem"></div><div data-r="tbl"></div>`;
    });
    pn.show = i => {
      const first = pn.res.cols.length - pn.nx;
      pn.el.querySelector('[data-r=tbl]').innerHTML = SQ.table(pn.res, { cur: i, hl: pn.res.cols.map((c, j) => j >= first) });
      const row = pn.res.rows[i];
      pn.el.querySelector('[data-r=note]').innerHTML = `Outer row ${i + 1} <code>(${esc(SQC.short(row.slice(0, first).map(v => v === null ? 'NULL' : v).join(', '), 70))})</code>: ` +
        cfg.exprs.map((e, k) => `<code>${esc(SQC.short(e.label || e.sql || e, 50))}</code> = <b>${esc(row[first + k] === null ? 'NULL' : row[first + k])}</b>`).join('; ') + (cfg.stepNote ? '. ' + cfg.stepNote : '.');
    };
    return pn;
  }

  // ---------------------------------------------------------------- NULL view
  const T = v => `<td class="${v === 'TRUE' ? 'T' : v === 'FALSE' ? 'F' : 'U'}">${v}</td>`;
  function truthTables() {
    const vals = ['TRUE', 'FALSE', 'NULL'];
    const and = (a, b) => a === 'FALSE' || b === 'FALSE' ? 'FALSE' : a === 'TRUE' && b === 'TRUE' ? 'TRUE' : 'NULL';
    const or = (a, b) => a === 'TRUE' || b === 'TRUE' ? 'TRUE' : a === 'FALSE' && b === 'FALSE' ? 'FALSE' : 'NULL';
    const grid = (name, f) => `<table><tr><th>${name}</th>${vals.map(v => `<th>${v}</th>`).join('')}</tr>${vals.map(a => `<tr><th>${a}</th>${vals.map(b => T(f(a, b))).join('')}</tr>`).join('')}</table>`;
    return `<div class="tv">${grid('AND', and)}${grid('OR', or)}<table><tr><th>x</th><th>NOT x</th></tr>${vals.map(v => `<tr><th>${v}</th>${T(v === 'NULL' ? 'NULL' : v === 'TRUE' ? 'FALSE' : 'TRUE')}</tr>`).join('')}</table>
      <table><tr><th>expression</th><th>result</th></tr><tr><td>NULL = NULL</td>${T('NULL')}</tr><tr><td>NULL &lt;&gt; 1</td>${T('NULL')}</tr><tr><td>NULL IS NULL</td>${T('TRUE')}</tr><tr><td>NULL IS DISTINCT FROM 1</td>${T('TRUE')}</tr><tr><td>1 IN (1, NULL)</td>${T('TRUE')}</tr><tr><td>2 IN (1, NULL)</td>${T('NULL')}</tr><tr><td>2 NOT IN (1, NULL)</td>${T('NULL')}</tr></table></div>
      <p class="small muted">WHERE, HAVING, JOIN … ON and CASE WHEN keep a row only when the condition is <b>TRUE</b>. FALSE and NULL (unknown) both drop it. CHECK constraints are the odd one out: they reject only FALSE, so NULL passes.</p>`;
  }
  function nullPane(V) {
    const pn = { label: 'NULLs', unit: 'row', idx: 0 };
    const cfg = V.card.p.nulls;
    pn.count = () => pn.res ? pn.res.rows.length : 0;
    pn.activate = () => onceReady(pn, async () => {
      let h = `<div class="sec-h" style="margin-top:0">Three-valued logic</div>${truthTables()}`;
      if (cfg) {
        pn.res = await V.card.run(SQC.nullSql(cfg));
        pn.nx = cfg.exprs.length;
        h += `<div class="sec-h">This problem's conditions, evaluated by PostgreSQL row by row</div>${cfg.note ? `<p>${cfg.note}</p>` : ''}<div class="viz-now" data-r="note" style="margin-bottom:.6rem"></div><div data-r="tbl"></div>`;
      }
      pn.el.innerHTML = h;
    });
    pn.show = i => {
      if (!pn.res) return;
      const n = pn.res.cols.length, first = n - pn.nx;
      pn.el.querySelector('[data-r=tbl]').innerHTML = SQ.table(pn.res, { cur: i, cellCls: (r, j, v) => j >= first ? (v === 'TRUE' ? 'T' : v === 'FALSE' ? 'F' : 'U') : '' });
      const row = pn.res.rows[i];
      pn.el.querySelector('[data-r=note]').innerHTML = `Row ${i + 1} <code>(${esc(row.slice(0, first).map(v => v === null ? 'NULL' : v).join(', '))})</code>: ` +
        cfg.exprs.map((e, k) => `<code>${esc(SQC.short(e, 60))}</code> → <b class="${row[first + k] === 'TRUE' ? 'ok-msg' : 'bad-msg'}">${row[first + k]}</b>`).join('; ') +
        '. A filter keeps the row only where the value is TRUE.';
    };
    return pn;
  }

  // ---------------------------------------------------------------- SQLite (sql.js), loaded on demand
  // A dialect comparison only: results are shown as SQLite returns them and are not checked anywhere.
  const SQLITE = { url: 'https://cdn.jsdelivr.net/npm/sql.js@1.10.3/dist/' };
  function loadSqlite() {
    if (!SQLITE.p) SQLITE.p = new Promise((ok, bad) => {
      const s = document.createElement('script');
      s.src = SQLITE.url + 'sql-wasm.js'; s.crossOrigin = 'anonymous';
      s.onload = () => window.initSqlJs({ locateFile: f => SQLITE.url + f }).then(ok, bad);
      s.onerror = () => { SQLITE.p = null; bad(new Error('Could not load sql.js from the CDN (offline?)')); };
      document.head.appendChild(s);
    });
    return SQLITE.p;
  }
  function runSqlite(setup, sql) {
    return loadSqlite().then(S => {
      const db = new S.Database(); SQLITE.db = true;
      try {
        const version = db.exec('SELECT sqlite_version()')[0].values[0][0];
        db.exec(setup);
        const rs = db.exec(sql);
        const last = rs[rs.length - 1];
        const fmt = v => v === null ? null : v instanceof Uint8Array ? '(blob)' : String(v);
        const res = last ? { cols: last.columns, rows: last.values.map(r => r.map(fmt)) } : { cols: [], rows: [], affected: db.getRowsModified() };
        return { version, res };
      } finally { db.close(); }
    });
  }

  // ---------------------------------------------------------------- Edit & run
  function editPane(V) {
    const pn = { label: '✎ Edit & run', idx: 0 };
    pn.activate = () => {
      if (pn.built) return Promise.resolve();
      pn.built = true;
      const card = V.card;
      pn.el.innerHTML = `<p class="small muted" style="margin-top:0">Change the data or the query, then run it. The result is checked against the expected output (row order is ignored unless the problem needs ORDER BY). “Visualise” rebuilds every tab from your version.</p>
        <div class="grid2"><div><div class="st-name">Data (CREATE + INSERT)</div><textarea class="ed" data-e="setup" spellcheck="false" style="min-height:200px"></textarea></div>
        <div><div class="st-name">Query</div><textarea class="ed" data-e="sql" spellcheck="false" style="min-height:200px"></textarea></div></div>
        <div class="ed-row"><button class="btn primary" data-e="run">▶ Run my query</button><button class="btn" data-e="viz">Visualise my version</button><button class="btn sm" data-e="reset">↺ Restore original</button><button class="btn sm" data-e="sqlite" title="Run the same data and query on SQLite (sql.js) to see dialect differences">Try on SQLite</button></div>
        <div data-e="out"></div>`;
      const ta = k => pn.el.querySelector(`[data-e=${k}]`);
      ta('setup').value = card.setup; ta('sql').value = card.sql;
      pn.el.addEventListener('click', e => {
        const b = e.target.closest('button[data-e]'); if (!b) return;
        const out = ta('out');
        if (b.dataset.e === 'run') {
          card.setup = ta('setup').value;
          out.innerHTML = `<div class="loading">${engineMsg()}</div>`;
          const sql = ta('sql').value;
          const changedData = card.setup.trim() !== ((card.p.schema || '').trim() + '\n\n' + (card.p.data || '').trim()).trim();
          card.run(sql).then(r => {
            const ordered = card.p.ordered !== undefined ? card.p.ordered : SQC.endsWithOrderBy(card.p.sql);
            out.innerHTML = (changedData ? '<p class="small muted">You changed the data, so the stored expected output may no longer apply — here is the comparison anyway.</p>' : '') + SQ.diffHTML(r, SQC.parseExpected(card.p.expected), ordered);
          }).catch(err => { out.innerHTML = SQ.errHTML(err); });
        }
        if (b.dataset.e === 'sqlite') {
          out.innerHTML = `<div class="loading">${SQLITE.db ? 'Running on SQLite…' : 'Loading SQLite (sql.js WASM, about 1 MB)…'}</div>`;
          runSqlite(ta('setup').value, ta('sql').value).then(r => {
            out.innerHTML = `<div class="callout dialect"><div class="callout-title">SQLite ${esc(r.version)} — dialect comparison, not checked</div><p class="small">Same data and query, run by SQLite in your browser. Nothing here is verified by the site's tests: errors and different results are the point (SQLite has no <code>::</code> casts, no <code>DATE_TRUNC</code>, no <code>FILTER</code> before 3.30, stores <code>numeric(10,2)</code> as plain numbers, and compares text case-sensitively).</p></div>` + SQ.table(r.res);
          }).catch(err => { out.innerHTML = `<div class="callout dialect"><div class="callout-title">SQLite refused it</div><p class="small">This is a dialect difference (or a load failure), not a bug in the lesson. The PostgreSQL version above is the checked one.</p></div>` + SQ.errHTML(err); });
        }
        if (b.dataset.e === 'viz') { card.setup = ta('setup').value; card.sql = ta('sql').value.trim(); V.refresh(); }
        if (b.dataset.e === 'reset') {
          card.setup = (card.p.schema || '').trim() + '\n\n' + (card.p.data || '').trim(); card.sql = SQC.cleanCode(card.p.sql).trim();
          ta('setup').value = card.setup; ta('sql').value = card.sql; out.innerHTML = ''; V.refresh(); V.select(V.panes.length - 1);
        }
      });
      return Promise.resolve();
    };
    return pn;
  }
})();
