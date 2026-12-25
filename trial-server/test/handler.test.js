import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeRules } from '../../trial/settings.js';
import { COURSES } from '../../trial/courses.js';
import { handle, memoryStore } from '../../trial/handler.js';
import { playOrder, MIN } from '../../trial/engine.js';
import { localTime, parseClock } from '../../trial/field.js';

// A small card with no gap, so the ids in these tests are easy to follow.
const MINE = () => mergeRules({ askEmail: false, 'field.open': false, groups: [[3, 1, 3], [9, 3, 4], [3, 1, 6]].map(([n, pick, goesLow], i) => ({ id: 'ABC'[i], skip: 0, size: [n, n, n, n], pick, goesLow })) });
const at = (s) => localTime('2027-02-25', parseClock(s), COURSES['pga-national'].timezone);
const KEY = 'secret-key';
const TEES = ['6:45', '6:45', '6:56', '6:56', '7:07', '7:07', '7:18', '7:18', '7:29', '7:40', '7:51', '8:02', '8:13', '8:24', '8:33'];
const LIST = TEES.map((t, i) => `Golfer ${i + 1}, ${t}, ${i % 2 ? 10 : 1}, ${i + 1}`).join('\n');
export const DAY = { date: '2027-02-25', text: LIST, round: 1, split: true, course: 'pga-national', event: 'Cognizant Classic' };
const code = (n) => `CODE${String(n).padStart(6, '0')}`;

export async function setup(store = memoryStore()) {
  const T = { now: at('6:00'), store };
  let seed = 0;
  const raw = (req) => handle(req, { store, now: T.now, rng: () => (seed = (seed + 0.137) % 1), adminKey: KEY });
  const ok = async (req) => { const r = await raw(req); assert.equal(r.error, undefined); return r; };
  const bad = async (req, re) => { const r = await raw(req); assert.equal(r.ok, false); assert.match(r.error, re); };
  await ok({ action: 'keeper.saveRules', key: KEY, rules: MINE() });
  let r = await ok({ action: 'keeper.create', key: KEY, ...DAY });
  T.sid = r.sessions[0].id;
  T.fan = (n, action, x = {}) => ({ action, session: T.sid, code: code(n), ...x });
  T.keep = (action, x = {}) => ({ action: `keeper.${action}`, session: T.sid, key: KEY, ...x });
  T.picks = (n, x = {}) => T.fan(n, 'enter', { name: `Team ${n}`, team: ['g1', 'g4', 'g5', 'g10', 'g13'], wgl: 'g1', trap: 'g4', guess: 66, tookSec: 50, ...x });
  return Object.assign(T, { ok, bad, raw });
}
const par = (h) => COURSES['pga-national'].pars[h - 1];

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
  await T.bad(T.picks(2, { name: 'team 1' }), /taken/); await T.bad(T.picks(2, { team: ['g1', 'g2', 'g5', 'g10', 'g13'] }), /Group/);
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
  for (let n = 1; n <= 12; n++) await T.ok(T.picks(n, { team: [`g${1 + (n % 3)}`, 'g4', `g${5 + (n % 4)}`, 'g10', `g${13 + (n % 3)}`], wgl: 'g10', trap: 'g4', guess: 60 + n }));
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
    if (T.now === at('8:15')) await T.ok(T.picks(20, { name: 'Late Larry', team: ['g1', 'g4', 'g5', 'g12', 'g14'], wgl: 'g14', trap: 'g5' }));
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

test('settings change drafts, never open sessions, and a bad change saves nothing', async () => {
  const T = await setup(), rules = MINE(); rules.start = 80;
  const cfg = async () => (await T.ok({ action: 'state', key: KEY, config: true })).config;
  await T.bad({ action: 'keeper.saveRules', rules }, /Only the scorekeeper/);
  await T.ok({ action: 'keeper.saveRules', key: KEY, rules }); assert.equal((await cfg()).rules.start, 80);
  assert.equal((await T.ok(T.keep('publish'))).detail.rules.start, 80);
  rules.start = 90; await T.ok({ action: 'keeper.saveRules', key: KEY, rules });
  assert.equal((await T.ok(T.fan(1, 'state'))).detail.rules.start, 80);
  await T.ok({ action: 'keeper.create', key: KEY, ...DAY });
  rules.start = 70; rules.groups[1].size = [17, 9, 9, 9];
  await T.bad({ action: 'keeper.saveRules', key: KEY, rules }, /needs at least 23/); assert.equal((await cfg()).rules.start, 90);
  rules.groups[1].size = [5, 9, 9, 9]; await T.ok({ action: 'keeper.saveRules', key: KEY, rules });
  const d = (await T.ok({ action: 'state', key: KEY })).sessions.find((s) => s.status === 'draft');
  assert.equal((await T.ok({ action: 'state', key: KEY, session: d.id })).detail.golfers.length, 11);
  assert.ok(!JSON.stringify(await T.ok({ action: 'state', session: T.sid })).includes('config'));
});

test('another course: its own pars, time zone and stretch', async () => {
  const T = await setup();
  await T.ok({ action: 'keeper.saveCourse', key: KEY, course: { ...COURSES['tpc-scottsdale'], name: 'My Scottsdale', trap: { name: 'Party Holes', holes: [15, 16, 17] } } });
  const r = await T.ok({ action: 'keeper.create', key: KEY, ...DAY, date: '2027-02-11', course: 'tpc-scottsdale', event: 'WM Phoenix Open' });
  const s = r.sessions.find((x) => x.course === 'My Scottsdale'); assert.equal(s.event, 'WM Phoenix Open'); assert.equal(new Date(s.firstTee).toISOString(), '2027-02-11T13:45:00.000Z');
  assert.deepEqual((await T.ok({ action: 'state', key: KEY, session: s.id })).detail.rules.trap.holes, [15, 16, 17]);
  await T.bad({ action: 'keeper.create', key: KEY, ...DAY, course: 'nowhere' }, /Choose the course/);
});

test('Tournament Champion, best of several picks', async () => {
  const T = await setup(), rules = MINE(); rules.champion.on = true; rules.champion.live = false;
  await T.ok({ action: 'keeper.saveRules', key: KEY, rules }); await T.ok(T.keep('publish'));
  await T.bad(T.picks(1), /who wins/); await T.bad(T.picks(1, { champ: { g: 'Nobody', guess: -10 } }), /who wins/);
  const pick = (g, guess) => ({ champ: { g, guess } });
  await T.ok(T.picks(1, pick('Golfer 15', -12))); await T.ok(T.picks(2, pick('Golfer 3', -14)));
  await T.ok(T.keep('withdraw', { golfer: 'g15' }));                                     // tees off 8:33
  await T.ok(T.fan(1, 'champion', { golfer: 'Golfer 3' })); await T.bad(T.fan(2, 'champion', { golfer: 'Golfer 4' }), /locked/);
  const r2 = await T.ok({ action: 'keeper.create', key: KEY, ...DAY, text: LIST.replaceAll('\n', ', 0\n') + ', 0', date: '2027-02-26', round: 2 });
  const two = r2.sessions.find((s) => s.round === 2).id; await T.ok({ ...T.keep('publish'), session: two });
  await T.ok({ ...T.picks(3, pick('Golfer 3', -17)), session: two }); await T.ok({ ...T.picks(2, pick('Golfer 9', -17)), session: two });
  const ev = r2.sessions.find((s) => s.round === 2) && (await T.ok({ action: 'state', key: KEY, session: two })).detail.session.event;
  await T.bad({ action: 'keeper.settle', key: KEY, event: ev, winner: 'Golfer 3', score: 'x' }, /winning score/);
  await T.ok({ action: 'keeper.settle', key: KEY, event: ev, winner: 'Golfer 3', score: -17 });
  const c = (await T.ok({ ...T.fan(2, 'state'), champions: true })).champions;
  assert.deepEqual(c.board.map((x) => [x.name, x.points, x.miss]), [['Team 2', 5, 3], ['Team 1', 5, 5], ['Team 3', 3, 0]]);
  assert.equal(c.mine.length, 2); 
  
});

test('Tournament Champion, one live pick: keep it or switch for less', async () => {
  const T = await setup(), rules = MINE(); rules.champion.on = true;
  await T.ok({ action: 'keeper.saveRules', key: KEY, rules }); await T.ok(T.keep('publish'));
  const pick = (g, guess) => ({ champ: { g, guess } }), keep = { champ: { keep: true } };
  await T.bad(T.picks(1, keep), /who wins/);
  for (const n of [1, 2, 4]) await T.ok(T.picks(n, pick('Golfer 3', -12)));
  T.now += MIN; await T.ok(T.picks(3, pick('Golfer 9', -12)));
  T.now += MIN;
  const r2 = await T.ok({ action: 'keeper.create', key: KEY, ...DAY, text: LIST.replaceAll('\n', ', 0\n') + ', 0', date: '2027-02-26', round: 2 }), two = r2.sessions.find((s) => s.round === 2).id;
  await T.ok({ ...T.keep('publish'), session: two });
  const inTwo = (n, x) => T.ok({ ...T.picks(n, x), session: two });
  const p = (await T.ok({ ...T.fan(1, 'state'), session: two })).detail.champion.prior;
  assert.deepEqual([p.golfer, p.points, p.round, p.here], ['Golfer 3', 5, 1, true]);
  assert.equal((await T.ok({ ...T.fan(9, 'state'), session: two })).detail.champion.prior, null);
  await inTwo(1, keep);                                                                  // keeps 5
  await inTwo(2, pick('Golfer 9', -17));                                                 // leaves the winner: 0
  await inTwo(3, pick('Golfer 3', -17));                                                 // joins the winner: 3
  await inTwo(4, pick('Golfer 9', -17)); await inTwo(4, keep);                           // changes their mind before the start: 5
  const ev = (await T.ok({ action: 'state', key: KEY, session: two })).detail.session.event;
  await T.ok({ action: 'keeper.settle', key: KEY, event: ev, winner: 'Golfer 3', score: -17 });
  const c = (await T.ok({ ...T.fan(2, 'state'), session: two, champions: true })).champions;
  assert.deepEqual(c.board.map((x) => [x.name, x.points]), [['Team 1', 5], ['Team 4', 5], ['Team 3', 3]]);
  assert.deepEqual(c.mine.map((x) => [x.golfer, x.counts]), [['Golfer 3', false], ['Golfer 9', true]]); assert.equal(c.fans, 4);
});

test('a replay: scores load by themselves, nobody can see ahead, and it finishes itself', async () => {
  const T = await setup();
  const golfers = Array.from({ length: 30 }, (_, i) => ({ name: `Real Person ${i + 1}`, tee: `${7 + Math.floor(i / 10)}:${10 + (i % 10) * 5}`, start: i % 2 ? 10 : 1, rank: i + 1, score: 0, champ: i === 0,
    strokes: Array.from({ length: 18 }, (_, h) => (i === 4 && h < 6 ? par(h + 1) - 1 : par(h + 1))), done: Array.from({ length: 18 }, (_, h) => ((h - (i % 2 ? 9 : 0) + 18) % 18 + 1) * 15) }));
  const past = { id: 'one', round: 1, course: 'pga-national', golfers }, K = { key: KEY };
  await T.bad({ action: 'keeper.savePast', ...K, past: { ...past, golfers: [{ ...golfers[0], strokes: [4] }] } }, /not complete/);
  await T.bad({ action: 'keeper.savePast', past }, /Only the scorekeeper/); await T.ok({ action: 'keeper.savePast', ...K, past });
  assert.deepEqual((await T.ok({ action: 'state', ...K, config: true })).pasts, ['one']);
  const t0 = T.now, made = await T.ok({ action: 'keeper.replay', ...K, past: 'one', minutes: 30, wait: 10 });
  T.sid = made.sessions.find((s) => s.replay).id;
  let r = await T.ok(T.fan(1, 'state')); assert.equal(r.detail.session.firstTee, t0 + 10 * MIN); assert.equal(r.detail.golfers.length, 15);
  await T.ok(T.keep('startIn', { minutes: 2 }));
  await T.ok(T.picks(1)); await T.ok(T.picks(2, { wgl: 'g5' }));
  await T.bad(T.keep('score', { golfer: 'g1', hole: 1, strokes: 1 }), /runs by itself/);
  const seen = [];
  for (T.now = t0; T.now <= t0 + 33 * MIN; T.now += 5000) {
    r = await T.ok(T.now % 2 ? T.keep('state') : T.fan(1, 'state')); const text = JSON.stringify(r);
    assert.ok(!/Real Person|truth/.test(text), 'nothing leaks');
    seen.push(r.detail.golfers.reduce((a, g) => a + g.strokes.length, 0));
    if (r.detail.window) { assert.ok(r.detail.window.offers.length >= 2); T.wins = (T.wins || new Set()).add(r.detail.window.id); }
  }
  assert.equal(seen[23], 0); assert.ok(seen[100] > 0 && seen[100] < 200); assert.equal(seen.at(-1), 270);
  assert.ok(T.wins.size >= 10, `windows ${T.wins.size}`); assert.equal(r.detail.session.status, 'final');
  assert.deepEqual([r.detail.board[0].name, r.detail.board[0].wgl], ['Team 2', 4]);                // rank 5 went lowest
  await T.bad(T.keep('startIn', { minutes: 5 }), /already started/);
  // With no start time it waits for the scorekeeper.
  const held = (await T.ok({ action: 'keeper.replay', ...K, past: 'one', minutes: 5 })).made; T.now += 60 * MIN;
  r = await T.ok({ ...T.fan(1, 'state'), session: held }); assert.equal(r.detail.session.replay.hold, true); assert.equal(r.detail.golfers[0].teed, false);
  r = await T.ok({ ...T.keep('startIn', { minutes: 0.25 }), session: held }); assert.equal(r.detail.session.replay.hold, undefined); assert.equal(r.detail.session.firstTee, T.now + 15000);
  // One that nobody watched still shows as over, then leaves the list.
  const two = await T.ok({ action: 'keeper.replay', ...K, past: 'one', minutes: 5, wait: 1 });
  const row = async () => (await T.ok({ action: 'state' })).sessions.find((s) => s.id === two.made);
  assert.equal((await row()).status, 'open'); T.now += 8 * MIN; assert.equal((await row()).status, 'final'); T.now += 121 * MIN; assert.equal(await row(), undefined);
});

test('a replay of the whole field: every golfer can be picked, and all of them score', async () => {
  const T = await setup(); await T.ok({ action: 'keeper.saveRules', key: KEY, rules: mergeRules({ askEmail: false }) });
  const golfers = Array.from({ length: 63 }, (_, i) => ({ name: `Real Person ${i + 1}`, tee: `${7 + Math.floor(i / 30)}:${10 + (i % 30)}`, start: i % 2 ? 10 : 1, rank: i + 1, score: 0,
    strokes: Array.from({ length: 18 }, (_, h) => par(h + 1) - (i === 40 && h < 7 ? 1 : 0)), done: Array.from({ length: 18 }, (_, h) => ((h - (i % 2 ? 9 : 0) + 18) % 18 + 1) * 15) }));
  await T.ok({ action: 'keeper.savePast', key: KEY, past: { id: 'all', round: 1, course: 'pga-national', golfers } });
  T.sid = (await T.ok({ action: 'keeper.replay', key: KEY, past: 'all', minutes: 5, wait: 1 })).made;
  let r = await T.ok(T.fan(1, 'state')); const g = r.detail.golfers, B = g.filter((x) => x.group === 'B');
  assert.deepEqual([g.length, B.length, g.filter((x) => x.feat).length, new Set(g.map((x) => x.name)).size], [63, 48, 15, 63]);
  const id = (rank) => g.find((x) => x.rank === rank).id;
  r = await T.ok(T.picks(1, { team: [1, 41, 30, 20, 60].map(id), wgl: id(41), trap: id(30) }));
  T.now += 10 * MIN; r = await T.ok(T.fan(1, 'state'));
  assert.equal(r.detail.session.status, 'final'); assert.ok(r.detail.golfers.every((x) => x.strokes.length === 18)); assert.equal(r.detail.board[0].wgl, 4);
});

test('late game: after the last tee-off, fans are ranked only against each other', async () => {
  const T = await setup(); await T.ok(T.keep('publish')); await T.ok(T.picks(1)); await T.ok(T.picks(2));
  T.now = at('8:20'); await T.ok(T.picks(3, { wgl: 'g14', team: ['g1', 'g4', 'g5', 'g10', 'g14'] }));
  T.now = at('8:33'); const r = await T.ok(T.picks(4, { wgl: null, trap: 'g4' })); await T.ok(T.picks(5, { wgl: null, trap: 'g4' }));
  const b = (await T.ok(T.fan(5, 'state'))).detail.board;
  assert.deepEqual(b.map((x) => [x.name, x.lateGame]), [['Team 1', false], ['Team 2', false], ['Team 3', false], ['Team 4', true], ['Team 5', true]]);
  assert.deepEqual(b.map((x) => x.rank), [1, 1, 1, 1, 1]); assert.equal(r.detail.me.lateGame, true);
});

test('email: asked once, private, and never opens someone else’s picks', async () => {
  const T = await setup(), rules = MINE(); rules.askEmail = true;
  await T.ok({ action: 'keeper.saveRules', key: KEY, rules }); await T.ok(T.keep('publish'));
  assert.equal((await T.ok(T.fan(1, 'state'))).detail.needEmail, true);
  await T.bad(T.picks(1), /email/); await T.bad(T.picks(1, { email: 'nope' }), /email/);
  const one = await T.ok(T.picks(1, { email: ' Ann@Example.com ' })); assert.ok(!one.detail.needEmail);
  await T.ok(T.picks(1, { guess: 64 }));                                                 // not asked again
  // Someone else types Ann's email: refused, and nothing is shown or changed.
  const thief = await T.raw(T.picks(2, { email: 'ann@example.com', guess: 70 }));
  assert.deepEqual([thief.ok, thief.need, thief.detail], [false, 'code', undefined]);
  await T.bad(T.fan(2, 'link', { email: 'ann@example.com', other: 'WRONGCODE1' }), /doesn’t go with/);
  assert.equal((await T.ok(T.fan(2, 'state'))).detail.me, null);
  // Ann's own second phone, with the code from the first.
  const two = await T.ok(T.fan(2, 'link', { email: 'ann@example.com', other: code(1) }));
  assert.deepEqual([two.detail.me.name, two.detail.me.guess], ['Team 1', 64]); assert.equal((await T.ok(T.fan(2, 'state'))).detail.me.name, 'Team 1');
  // Ann lost both phones: the scorekeeper lets one new phone in, once.
  const fan = two.detail.me.id; await T.bad(T.fan(3, 'keeper.letIn', { fan }), /Only the scorekeeper/);
  await T.ok(T.keep('letIn', { fan })); const three = await T.ok(T.picks(3, { email: 'ann@example.com', guess: 71 }));
  assert.equal(three.detail.me.guess, 64);                                               // her first picks stand
  await T.bad(T.picks(4, { email: 'ann@example.com' }), /already playing/);
  await T.ok(T.picks(5, { email: 'bob@example.com' }));
  assert.ok(!JSON.stringify(await T.ok({ ...T.fan(5, 'state'), champions: true })).includes('example.com'));
  const k = await T.ok(T.keep('state')); assert.deepEqual(k.detail.keeper.fans.map((f) => f.email).sort(), ['ann@example.com', 'bob@example.com']);
  await T.ok({ action: 'keeper.forgetEmails', key: KEY }); assert.ok(!JSON.stringify(await T.ok(T.keep('state'))).includes('example.com'));
  await T.ok(T.picks(6, { email: 'bob@example.com' }));
});
