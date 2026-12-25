import test from 'node:test';
import assert from 'node:assert/strict';
import { RULES } from '../../trial/rules.js';
import * as E from '../../trial/engine.js';
import { buildSessions, localTime, parseClock } from '../../trial/field.js';

export const T0 = localTime('2027-02-25', 6 * 60 + 45, RULES.course.timezone);
const par = RULES.course.pars;
export function world(rules = RULES) {
  const golfers = {};
  let i = 0;
  for (const g of ['A', 'B', 'C']) for (let k = 1; k <= rules.groups[g]; k++) { i++; golfers[g + k] = { id: g + k, name: g + k, group: g, rank: i, tee: T0, start: 1 }; }
  return { session: { status: 'open', firstTee: T0 }, rules, golfers, scores: {}, entries: {}, windows: {}, picks: {} };
}
// scores given as to-par by play-order position; everything else par
export function play(w, id, diffs = {}, n = 18, at = T0) {
  E.playOrder(w.golfers[id].start).slice(0, n).forEach((h, i) => { w.scores[`${id}:${h}`] = { strokes: par[h - 1] + (diffs[i] || 0), at }; });
}
const under = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [i, -1]));
const slot = (g, from = 0) => ({ g, from });
function call(w, id, key, g, hole) { w.windows[key] = { id: key, offers: [{ g, hole }], closes: 0 }; w.picks[`${key}:${id}`] = { g }; }

test('worked score 1: on-time fan is 72.75', () => {
  const w = world();
  for (const id in w.golfers) play(w, id, { 0: 1 });
  play(w, 'A1', under(6)); play(w, 'C3', under(6));
  play(w, 'A2', under(2)); play(w, 'B4', under(4)); play(w, 'C5');
  play(w, 'B1', { 15: -1, 0: 1, 1: 1 });                 // 1 over, trap par-birdie-par
  play(w, 'A3', { 2: -2, 3: 2, 5: -1, 6: -1, 7: -1, 8: 3 });
  w.session.status = 'final';
  const e = { id: 'f', start: 8300, team: ['A2', 'B1', 'B4', 'C3', 'C5'].map((g) => slot(g)), wgl: 'C3', trap: 'B1', guess: 65, at: 1 };
  w.entries.f = e;
  call(w, 'f', 'a', 'A3', 6); call(w, 'f', 'b', 'A3', 7); call(w, 'f', 'c', 'A3', 8); call(w, 'f', 'd', 'A3', 3);
  const s = E.scoreFan(w, e);
  assert.equal(E.lowRound(w).low, 65); assert.deepEqual(E.lowRound(w).ids, ['A1', 'C3']);
  assert.deepEqual([s.wgl, s.lowFive, s.trap.value, s.birdies, s.total], [400, 300, 200, 125, 7275]);
});

test('worked score 2: late fan is 75.95', () => {
  const w = world(), now = T0 + 85 * E.MIN;
  for (const g of ['B2', 'C1', 'C3']) w.golfers[g].tee = now + 5 * E.MIN;
  play(w, 'A1', { 0: -1, 1: -1 }, 5); play(w, 'B5', { 0: 1, 1: 1 }, 3);
  assert.equal(E.firstSafe(w, w.golfers.A1, now), 6); assert.equal(E.firstSafe(w, w.golfers.B5, now), 4); assert.equal(E.firstSafe(w, w.golfers.C3, now), 0);
  const team = ['A1', 'B2', 'B5', 'C1', 'C3'];
  assert.equal(E.checkPicks(w, { team, wgl: 'C3', trap: 'B5', guess: 66 }, now, true), null);
  assert.match(E.checkPicks(w, { team, wgl: 'A1', trap: 'B5', guess: 66 }, now, true), /teed off/);
  const from = Object.fromEntries(team.map((g) => [g, E.firstSafe(w, w.golfers[g], now)]));
  // average of on-time fans is 82.20 at that moment
  const avg = Object.assign(world(), { entries: { a: { id: 'a', start: 8200, team: [], at: 1 }, b: { id: 'b', start: 8240, team: [], at: 1 } } });
  assert.equal(E.lateStart(avg), 8245);
  for (const id in w.golfers) play(w, id, { 0: 1 });
  play(w, 'A1', { 0: -1, 1: -1, 5: -1, 6: -1, 7: -1, 8: -1 });      // 6 under; the sixth hole must not count
  play(w, 'C3', under(6)); play(w, 'B2', under(1)); play(w, 'C1', { 0: 1, 1: 1, 2: 1 });
  play(w, 'B5', { 0: 1, 1: 1, 3: 1, 4: -1, 5: -1, 6: -1, 7: -1, 14: 1, 15: 1 });
  play(w, 'A3', { 5: -1, 6: -1, 7: 2 });
  w.session.status = 'final';
  const e = { id: 'f', start: 8245, late: true, team: team.map((g) => slot(g, from[g])), wgl: 'C3', trap: 'B5', guess: 66, at: now };
  call(w, 'f', 'a', 'A3', 6); call(w, 'f', 'b', 'A3', 7);
  const s = E.scoreFan(w, e);
  assert.deepEqual([s.wgl, s.lowFive, s.trap.value, s.birdies, s.total], [400, 300, -100, 50, 7595]);
});

test('Who Goes Low is pending until final, needs 18 holes, and a DQ cannot win', () => {
  const w = world(); play(w, 'A1', under(8), 17); play(w, 'A2', under(7)); play(w, 'A3', under(5));
  const e = { id: 'f', start: 8300, team: [slot('A3')], wgl: 'A3', trap: null, guess: 66 };
  assert.equal(E.scoreFan(w, e).wgl, 0);
  w.golfers.A2.out = { at: 0, teed: true, kind: 'DQ' }; w.session.status = 'final';
  assert.equal(E.scoreFan(w, e).wgl, 300);
});

test('Bear Trap pays the whole table, only when all three holes are in', () => {
  const want = [[-5, 300], [-3, 300], [-2, 250], [-1, 200], [0, 100], [1, -50], [2, -100], [3, -150], [6, -150]];
  for (const [d, v] of want) { const w = world(); play(w, 'A1', { 15: d }); assert.equal(E.trapResult(w, w.golfers.A1).value, v); }
  const w = world(); play(w, 'A1', { 14: 2 }, 16); assert.deepEqual([E.trapResult(w, w.golfers.A1).done, E.trapResult(w, w.golfers.A1).value], [false, 0]);
  const b = world(); b.golfers.A1.start = 10;
  assert.equal(E.trapStart(b, b.golfers.A1), 5);
  play(b, 'A1', {}, 4); assert.ok(E.trapOpen(b, b.golfers.A1, T0)); play(b, 'A1', {}, 5); assert.ok(!E.trapOpen(b, b.golfers.A1, T0));
});

test('late start never goes above 83 and is 83 with no on-time fans', () => {
  const w = world(); assert.equal(E.lateStart(w), 8300);
  w.entries.a = { id: 'a', start: 8300, team: [], at: 1 }; assert.equal(E.lateStart(w), 8300);
  w.entries.b = { id: 'b', start: 7000, team: [], at: 1, late: true }; assert.equal(E.lateStart(w), 8300);
});

test('Who Birdies Next offers four neighbors within 10 points with the best average', () => {
  const w = world(), at = T0 + 30 * E.MIN;
  const holes = { A1: 1, A2: 1, A3: 8, B1: 16, B2: 12, B3: 7, B4: 12 };         // named holes 3,3,10,18,14,9,14
  for (const id in w.golfers) if (holes[id]) play(w, id, {}, holes[id], at - 5 * E.MIN); else w.golfers[id].tee = at + 1;
  const o = E.birdieOffers(w, at);
  assert.equal(o.length, 4);
  // rates .14 .14 .21 .48 .52 .52 .65 -> no four within 10 points; tightest is .48 .52 .52 .65
  assert.deepEqual(o.map((x) => x.hole).sort((a, b) => a - b), [3, 3, 10, 18]);
  play(w, 'B4', {}, 0, at); for (const id of ['A1', 'A2', 'A3', 'B1', 'B2']) w.golfers[id].out = { at, teed: true };
  assert.ok(E.birdieOffers(w, at).length >= 2);
  w.golfers.B4.out = { at, teed: true }; assert.deepEqual(E.birdieOffers(w, at), []);
});

test('a golfer with old scores is not offered, and an offer locks when the hole before it is in', () => {
  const w = world(), at = T0 + 60 * E.MIN;
  for (const id in w.golfers) play(w, id, {}, 2, at - 26 * E.MIN);
  assert.deepEqual(E.birdieOffers(w, at), []);
  w.session.resumedAt = at - E.MIN; assert.equal(E.birdieOffers(w, at).length, 4);
  const win = { offers: [{ g: 'A1', hole: 4 }], closes: at + 5 * E.MIN };
  assert.ok(!E.offerLocked(w, win, 'A1', at)); play(w, 'A1', {}, 3); assert.ok(E.offerLocked(w, win, 'A1', at));
  assert.ok(E.offerLocked(w, { ...win, offers: [{ g: 'A2', hole: 4 }] }, 'A2', at + 5 * E.MIN));
});

test('withdrawal replacement: next down the group, wraps, then closest rank', () => {
  const w = world(), at = T0 - E.MIN, e = { team: ['A1', 'B5', 'B6', 'C1', 'C2'].map((g) => slot(g)), wgl: 'B5', trap: 'B5' };
  const gone = w.golfers.B5; gone.out = { at, teed: false };
  assert.equal(E.autoReplacement(w, e, gone, at).id, 'B1');           // B6 is taken, so wrap to the top
  const s = E.applySwap(e, 'B5', 'B1', at, true); assert.equal(s.wgl, 'B1'); assert.equal(s.trap, 'B1');
  for (const b of ['B1', 'B2', 'B3', 'B4']) w.golfers[b].tee = at - 1;
  assert.equal(E.autoReplacement(w, e, gone, at).id, 'C3');           // B5 ranks 8; C3 ranks 12, A3 ranks 3
  for (const g of Object.values(w.golfers)) g.tee = at - 1;
  assert.equal(E.autoReplacement(w, e, gone, at), null);
});

test('ties break by guess, Bear Trap, birdies, then entry', () => {
  const w = world(); for (const id in w.golfers) play(w, id, {}); play(w, 'A1', under(5)); w.session.status = 'final';   // low 66
  const mk = (id, guess, at) => (w.entries[id] = { id, start: 8300, team: [slot('B1')], wgl: null, trap: null, guess, at });
  mk('a', 60, 1); mk('b', 68, 3); mk('c', 64, 2);
  const lb = E.leaderboard(w); assert.deepEqual(lb.map((r) => r.e.id), ['c', 'b', 'a']); assert.deepEqual(lb.map((r) => r.rank), [1, 2, 3]);
  w.session.status = 'open'; assert.deepEqual(E.leaderboard(w).map((r) => r.rank), [1, 1, 1]);
});

test('entry times match the rules document', () => {
  const at = (s) => localTime('2027-02-25', parseClock(s), RULES.course.timezone);
  assert.equal(new Date(at('6:45')).toISOString(), '2027-02-25T11:45:00.000Z');
  assert.equal(E.entryCloses(RULES, [at('6:45'), at('8:33')], false), at('10:01'));
  assert.equal(E.entryCloses(RULES, [at('11:35'), at('1:35')], false), at('2:57 PM'));
});

test('one pasted list makes the morning and the afternoon', () => {
  const line = (n, i, t) => `${n}${i}, ${t}, ${i % 2 ? 1 : 10}, ${i}`;
  const am = Array.from({ length: 20 }, (_, i) => line('Am', i + 1, i ? '7:30' : '10:00')), pm = Array.from({ length: 16 }, (_, i) => line('Pm', i + 1, '12:05 PM'));
  am[18] = '* ' + am[18];
  const r = buildSessions([...am, ...pm].join('\n'), '2027-02-25', RULES);
  assert.deepEqual(r.errors, []); assert.deepEqual(r.sessions.map((s) => s.session.name), ['Thursday morning', 'Thursday afternoon']);
  const g = r.sessions[0].golfers; assert.equal(g.g15.name, 'Am19'); assert.equal(g.g1.group, 'A'); assert.equal(g.g4.group, 'B'); assert.equal(g.g10.group, 'C');
  assert.match(buildSessions('Bob, 25:00, 1, 4', '2027-02-25', RULES).errors[0], /tee time/);
  assert.match(buildSessions(am.slice(0, 9).join('\n'), '2027-02-25', RULES).errors[0], /needs at least 15/);
  assert.equal(buildSessions(am.join('\n'), '2027-02-27', RULES).sessions[0].session.name, 'Saturday');
});
