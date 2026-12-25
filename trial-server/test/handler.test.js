import test from 'node:test';
import assert from 'node:assert/strict';
import { RULES } from '../../trial/rules.js';
import { handle, memoryStore } from '../../trial/handler.js';
import { playOrder, MIN } from '../../trial/engine.js';
import { localTime, parseClock } from '../../trial/field.js';

const at = (s) => localTime('2027-02-25', parseClock(s), RULES.course.timezone);
const KEY = 'secret-key';
const TEES = ['6:45', '6:45', '6:56', '6:56', '7:07', '7:07', '7:18', '7:18', '7:29', '7:40', '7:51', '8:02', '8:13', '8:24', '8:33'];
const LIST = TEES.map((t, i) => `Golfer ${i + 1}, ${t}, ${i % 2 ? 10 : 1}, ${i + 1}`).join('\n');
const code = (n) => `CODE${String(n).padStart(6, '0')}`;

export async function setup(store = memoryStore()) {
  const T = { now: at('6:00'), store };
  const raw = (req) => handle(req, { store, now: T.now, rng: () => 0.5, adminKey: KEY });
  const ok = async (req) => { const r = await raw(req); assert.equal(r.error, undefined); return r; };
  const bad = async (req, re) => { const r = await raw(req); assert.equal(r.ok, false); assert.match(r.error, re); };
  let r = await ok({ action: 'keeper.create', key: KEY, date: '2027-02-25', text: LIST });
  T.sid = r.sessions[0].id;
  T.fan = (n, action, x = {}) => ({ action, session: T.sid, code: code(n), ...x });
  T.keep = (action, x = {}) => ({ action: `keeper.${action}`, session: T.sid, key: KEY, ...x });
  T.picks = (n, x = {}) => T.fan(n, 'enter', { name: `Team ${n}`, team: ['g1', 'g4', 'g5', 'g10', 'g11'], wgl: 'g1', trap: 'g4', guess: 66, tookSec: 50, ...x });
  return Object.assign(T, { ok, bad, raw });
}
const par = (h) => RULES.course.pars[h - 1];

test('drafts are private and only the scorekeeper key opens them', async () => {
  const T = await setup();
  assert.equal((await T.ok({ action: 'state' })).sessions.length, 0);
  await T.bad({ action: 'state', session: T.sid }, /not found/);
  await T.bad({ ...T.keep('publish'), key: 'nope' }, /not right/);
  await T.bad({ ...T.keep('publish'), key: undefined }, /Only the scorekeeper/);
  await T.bad(T.fan(1, 'constructor'), /not found/);
  await T.ok(T.keep('publish')); await T.bad(T.fan(1, 'constructor'), /Unknown action/);
  assert.equal((await T.ok({ action: 'state' })).sessions.length, 1);
});

test('entries: edit until the first tee time, then locked; late rules; close at halfway', async () => {
  const T = await setup(); await T.ok(T.keep('publish'));
  await T.ok(T.picks(1)); await T.ok(T.picks(1, { guess: 64 }));
  await T.bad(T.picks(2, { name: 'team 1' }), /taken/); await T.bad(T.picks(2, { team: ['g1', 'g2', 'g5', 'g10', 'g11'] }), /Group A/);
  await T.bad(T.picks(2, { trap: 'g6' }), /one of your five/); await T.bad(T.picks(2, { guess: 90 }), /55 to 80/);
  const other = await T.ok(T.fan(9, 'state')); assert.equal(other.detail.me, null);
  assert.ok(!('wglPick' in other.detail.board[0])); assert.ok(!JSON.stringify(other).includes('CODE000001'));
  T.now = at('6:45');
  await T.bad(T.picks(1), /locked/); await T.bad(T.picks(2), /teed off/);
  await T.bad(T.picks(2, { wgl: null }), /goes low/);
  const r = await T.ok(T.picks(2, { wgl: 'g5' }));
  assert.equal(r.detail.me.late, true); assert.equal(r.detail.me.start, 83); assert.deepEqual(r.detail.me.team.map((s) => s.from), [1, 0, 0, 0, 0]);
  T.now = at('8:33'); await T.bad(T.picks(3), /goes low|teed off/); await T.ok(T.picks(3, { wgl: null }));
  T.now = at('10:01'); await T.bad(T.picks(4, { wgl: null }), /closed/);
});

test('scores go in order, can be fixed, and only the last can be erased', async () => {
  const T = await setup(); await T.ok(T.keep('publish')); T.now = at('7:05');
  await T.bad(T.keep('score', { golfer: 'g15', hole: 1, strokes: 4 }), /not teed off/);
  await T.bad(T.keep('score', { golfer: 'g1', hole: 2, strokes: 4 }), /hole 1 first/);
  await T.ok(T.keep('score', { golfer: 'g1', hole: 1, strokes: 4 })); await T.ok(T.keep('score', { golfer: 'g1', hole: 2, strokes: 4 }));
  await T.bad(T.keep('score', { golfer: 'g1', hole: 1, strokes: null }), /most recent/);
  await T.ok(T.keep('score', { golfer: 'g1', hole: 1, strokes: 3 }));
  const r = await T.ok(T.keep('score', { golfer: 'g1', hole: 2, strokes: null }));
  assert.deepEqual(r.detail.golfers[0].strokes, [3]); assert.equal(r.detail.golfers[0].toPar, -1);
  await T.bad(T.fan(1, 'keeper.score', { golfer: 'g1', hole: 2, strokes: 1 }), /Only the scorekeeper/);
});

test('withdrawal: fan swaps, or the app does it at the deadline', async () => {
  const T = await setup(); await T.ok(T.keep('publish')); await T.ok(T.picks(1)); await T.ok(T.picks(2));
  T.now = at('6:50');
  await T.ok(T.keep('withdraw', { golfer: 'g5' }));                    // tee 7:07, so the deadline is 7:07
  await T.bad(T.fan(1, 'swap', { out: 'g5', in: 'g1' }), /same group/); await T.bad(T.fan(1, 'swap', { out: 'g4', in: 'g6' }), /not need/);
  await T.ok(T.fan(1, 'swap', { out: 'g5', in: 'g7' }));
  await T.bad(T.keep('withdraw', { golfer: 'g5', undo: true }), /already swapped/);
  T.now = at('7:07');
  const a = await T.ok(T.fan(1, 'state')), b = await T.ok(T.fan(2, 'state'));
  assert.equal(a.detail.me.team[2].g, 'g7'); assert.equal(b.detail.me.team[2].g, 'g7');  // g6 tees off at 7:07 too
  assert.equal(b.detail.me.swaps[0].auto, true);
  await T.ok(T.keep('withdraw', { golfer: 'g1', teed: true }));
  assert.equal((await T.ok(T.fan(1, 'state'))).detail.me.team[0].g, 'g1');
});

test('a delay moves tee times still to come and the closing time; no windows while suspended', async () => {
  const T = await setup(); await T.ok(T.keep('publish')); T.now = at('7:00');
  const r = await T.ok(T.keep('delay', { minutes: 60 }));
  assert.equal(r.detail.golfers[0].tee, at('6:45')); assert.equal(r.detail.golfers[14].tee, at('9:33')); assert.equal(r.detail.session.closes, at('11:01'));
  await T.ok(T.keep('suspend', { on: true })); T.now = at('7:15'); assert.equal((await T.ok(T.fan(1, 'state'))).detail.window, null);
  await T.ok(T.keep('suspend', { on: false })); T.now = at('7:35'); assert.ok((await T.ok(T.fan(1, 'state'))).detail.window);
});

export async function fullSession(T) {
  await T.ok(T.keep('publish'));
  for (let n = 1; n <= 12; n++) await T.ok(T.picks(n, { team: [`g${1 + (n % 3)}`, 'g4', `g${5 + (n % 4)}`, 'g10', `g${11 + (n % 5)}`], wgl: 'g10', trap: 'g4', guess: 60 + n }));
  let windows = 0, picks = 0;
  const done = {};
  for (T.now = at('6:45'); T.now < at('2:30 PM'); T.now += 2 * MIN) {
    for (let i = 1; i <= 15; i++) {
      const tee = at(TEES[i - 1]), n = done[i] || 0;
      if (n < 18 && T.now >= tee + (n + 1) * 16 * MIN) {
        const hole = playOrder(i % 2 ? 1 : 10)[n];
        await T.ok(T.keep('score', { golfer: `g${i}`, hole, strokes: par(hole) + [0, -1, 0, 1, 0, 0, -1][(i * 7 + n * 3) % 7] }));
        done[i] = n + 1;
      }
    }
    if (T.now === at('8:15')) await T.ok(T.picks(20, { name: 'Late Larry', team: ['g1', 'g4', 'g5', 'g13', 'g14'], wgl: 'g14', trap: 'g5' }));
    const w = (await T.ok(T.fan(1, 'state'))).detail.window;
    if (w && !w.mine) {
      windows++;
      for (let n = 1; n <= 12; n++) {
        const o = w.offers.filter((x) => !x.locked)[n % 3]; if (!o) continue;
        await T.ok(T.fan(n, 'pick', { window: w.id, golfer: o.g })); picks++;
        await T.bad(T.fan(n, 'pick', { window: w.id, golfer: o.g }), /already/);
      }
    }
  }
  const r = await T.ok(T.keep('final'));
  return { r, windows, picks };
}

test('a whole morning session, start to finish', async () => {
  const T = await setup(); const { r, windows, picks } = await fullSession(T);
  assert.ok(windows >= 14, `windows ${windows}`); assert.ok(picks > 150);
  const b = r.detail.board; assert.equal(b.length, 13); assert.deepEqual(b.map((x) => x.rank), b.map((_, i) => i + 1));
  for (const x of b) {
    const start = x.name === 'Late Larry' ? (await T.ok(T.fan(20, 'state'))).detail.me.start : 83;
    assert.equal(Math.round(x.total * 100), Math.round((start - x.wgl - x.lowFive - x.trap - x.birdies) * 100));
  }
  const late = (await T.ok(T.fan(20, 'state'))).detail.me; assert.ok(late.start <= 83 && late.late);
  await T.bad(T.keep('score', { golfer: 'g1', hole: 1, strokes: 3 }), /locked/);
  await T.ok(T.fan(1, 'feedback', { again: 5, text: 'fun' }));
  assert.equal((await T.ok({ action: 'state', session: T.sid, key: KEY })).detail.keeper.feedback.length, 1);
  assert.ok(JSON.stringify(r).length < 40000, 'answer stays small');
});

test('the scorekeeper key can be checked from a stored fingerprint', async () => {
  const store = memoryStore(), req = { action: 'state', key: 'abc' };
  assert.equal((await handle(req, { store, now: 1 })).ok, false);
  const { createHash } = await import('node:crypto');
  await store.put('config', 'secret', 'keeper', { hash: createHash('sha256').update('abc').digest('hex') });
  assert.equal((await handle(req, { store, now: 1 })).ok, true);
  assert.equal((await handle({ ...req, key: 'abd' }, { store, now: 1 })).ok, false);
});
