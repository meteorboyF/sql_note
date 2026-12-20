// tools/sessions.js — run transaction timelines on a REAL PostgreSQL server with several
// concurrent sessions (PGlite has a single connection, so concurrency cannot be shown in the
// browser). Used by tools/txn.js (records the results into the data files) and by
// tools/verify.js (replays every timeline and fails if PostgreSQL now behaves differently).
//
// A throwaway cluster is created in a temp directory with initdb, listens on a Unix socket only
// (listen_addresses = ''), and is deleted afterwards. Needs PostgreSQL server binaries:
// $PG_BIN, or /usr/lib/postgresql/<version>/bin, or initdb on the PATH.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

function findBin() {
  const cands = [];
  if (process.env.PG_BIN) cands.push(process.env.PG_BIN);
  try { for (const v of fs.readdirSync('/usr/lib/postgresql').sort((a, b) => b - a)) cands.push(`/usr/lib/postgresql/${v}/bin`); } catch (e) { /* none */ }
  try { cands.push(path.dirname(execFileSync('which', ['initdb']).toString().trim())); } catch (e) { /* none */ }
  return cands.find(d => fs.existsSync(path.join(d, 'initdb')) && fs.existsSync(path.join(d, 'pg_ctl'))) || null;
}

async function start() {
  const bin = findBin();
  if (!bin) return null;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sqlnote-pg-'));
  const port = String(54000 + Math.floor(Math.random() * 900));
  execFileSync(path.join(bin, 'initdb'), ['-D', path.join(dir, 'data'), '-A', 'trust', '-U', 'postgres', '--no-sync', '-E', 'UTF8', '--locale=C'], { stdio: 'ignore' });
  execFileSync(path.join(bin, 'pg_ctl'), ['-D', path.join(dir, 'data'), '-l', path.join(dir, 'log'), '-w', 'start', '-o',
    `-k ${dir} -p ${port} -c listen_addresses='' -c fsync=off -c deadlock_timeout=200ms -c TimeZone=UTC -c DateStyle='ISO, MDY'`], { stdio: 'ignore' });
  const psqlBin = fs.existsSync(path.join(bin, 'psql')) ? path.join(bin, 'psql') : 'psql';
  const version = execFileSync(psqlBin, ['-X', '-h', dir, '-p', port, '-U', 'postgres', '-Atc', 'SHOW server_version']).toString().trim();
  let n = 0;
  return {
    version, dir, port, psqlBin,
    stop() {
      try { execFileSync(path.join(bin, 'pg_ctl'), ['-D', path.join(dir, 'data'), '-m', 'immediate', 'stop'], { stdio: 'ignore' }); } catch (e) { /* already down */ }
      fs.rmSync(dir, { recursive: true, force: true });
    },
    // a fresh database with the given setup SQL
    freshDb(setup) {
      const db = 't' + (++n);
      execFileSync(psqlBin, ['-X', '-q', '-h', dir, '-p', port, '-U', 'postgres', '-c', `CREATE DATABASE ${db}`]);
      execFileSync(psqlBin, ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-h', dir, '-p', port, '-U', 'postgres', '-d', db], { input: setup, stdio: ['pipe', 'ignore', 'pipe'] });
      return db;
    },
  };
}

// One interactive psql session. Output of each statement is collected up to an echo marker.
class Session {
  constructor(srv, db) {
    this.buf = '';
    this.p = spawn(srv.psqlBin, ['-X', '-A', '-F', ' | ', '-P', 'null=NULL', '-P', 'footer=off', '-v', 'ON_ERROR_STOP=0', '-v', 'VERBOSITY=terse', '-h', srv.dir, '-p', srv.port, '-U', 'postgres', '-d', db]);
    this.p.stdout.on('data', d => { this.buf += d; });
    this.p.stderr.on('data', d => { this.buf += d; });
  }
  send(sql, tag) { this.p.stdin.write(`${sql.trim()}\n\\echo @@${tag}@@\n`); }
  // resolves with the output once the marker appears, or null after `ms`
  async wait(tag, ms) {
    const mark = `@@${tag}@@`;
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      const i = this.buf.indexOf(mark);
      if (i >= 0) {
        await new Promise(r => setTimeout(r, 20)); // let stderr catch up
        const j = this.buf.indexOf(mark);
        const out = this.buf.slice(0, j); this.buf = this.buf.slice(j + mark.length).replace(/^\n/, '');
        return clean(out);
      }
      await new Promise(r => setTimeout(r, 10));
    }
    return null;
  }
  close() { try { this.p.stdin.end('\\q\n'); } catch (e) { /* gone */ } setTimeout(() => { try { this.p.kill(); } catch (e) { /* gone */ } }, 300); }
}
function clean(out) {
  return out.split('\n').map(l => l.replace(/^psql:[^:]*:\d+:\s*/, '').replace(/\s+$/, '')).filter(l => l !== '').join('\n');
}

// Run a timeline: steps [{s: 1|2|…, sql}] in order. A step whose statement has not finished
// after `waitMs` is recorded as blocked; when a later step releases it, its output is recorded
// with `released` = the index of that step.
async function runTimeline(srv, setup, steps, waitMs = 600) {
  const db = srv.freshDb(setup);
  const sess = {}, pending = {};
  const res = steps.map(() => ({}));
  const checkPending = async (by) => {
    for (const s of Object.keys(pending)) {
      const k = pending[s];
      const out = await sess[s].wait(k, 50);
      if (out !== null) { res[k].out = out; res[k].released = by; delete pending[s]; }
    }
  };
  for (const [i, st] of steps.entries()) {
    if (!sess[st.s]) sess[st.s] = new Session(srv, db);
    if (pending[st.s] !== undefined) throw new Error(`step ${i + 1}: session ${st.s} is still blocked by step ${pending[st.s] + 1}`);
    sess[st.s].send(st.sql, i);
    const out = await sess[st.s].wait(i, waitMs);
    await checkPending(i);
    if (out === null) { res[i].blocked = true; pending[st.s] = i; } else res[i].out = out;
  }
  const t0 = Date.now();
  while (Object.keys(pending).length && Date.now() - t0 < 3000) await checkPending(steps.length);
  for (const s of Object.keys(pending)) res[pending[s]].out = '(still waiting when the timeline ended)';
  Object.values(sess).forEach(x => x.close());
  return res;
}

module.exports = { findBin, start, runTimeline };
