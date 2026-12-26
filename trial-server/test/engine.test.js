import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeRules, sessionRules, checkRules, checkCourse, changes } from '../../trial/settings.js';
import { COURSES } from '../../trial/courses.js';
import * as E from '../../trial/engine.js';
import { NAMES } from '../../trial/replay.js';
import { buildSessions, localTime, parseClock } from '../../trial/field.js';

const ALL = mergeRules(), PGA = COURSES['pga-national'], RULES = sessionRules(ALL, PGA, 1);
// Two groups, for the tests that don't depend on the starting values.
const AB = sessionRules(mergeRules({ groups: [{ id: 'A', size: [3, 3, 3, 3], pick: 1, goesLow: 3 }, { id: 'B', size: [12, 12, 12, 12], pick: 4, goesLow: 4 }] }), PGA, 1);
export const T0 = localTime('2027-02-25', 6 * 60 + 45, RULES.course.timezone);
const par = RULES.course.pars;
export function world(rules = AB) {
  const golfers = {};
  let i = 0;
  for (const g of Object.keys(rules.groups)) for (let k = 1; k <= rules.groups[g]; k++) { i++; golfers[g + k] = { id: g + k, name: g + k, group: g, rank: i, tee: T0, start: 1 }; }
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
  const w = world(RULES);
  for (const id in w.golfers) play(w, id, { 0: 1 });
  play(w, 'A1', under(6)); play(w, 'B6', under(6));
  play(w, 'A2', under(2)); play(w, 'B4', under(4)); play(w, 'C3');
  play(w, 'B1', { 15: -1, 0: 1, 1: 1 });                 // 1 over, trap par-birdie-par
  play(w, 'A3', { 2: -2, 3: 2, 5: -1, 6: -1, 7: -1, 8: 3 });
  w.session.status = 'final';
  const e = { id: 'f', start: 8300, team: ['A2', 'B1', 'B4', 'B6', 'C3'].map((g) => slot(g)), wgl: 'B6', trap: 'B1', guess: 65, at: 1 };
  w.entries.f = e;
  call(w, 'f', 'a', 'A3', 6); call(w, 'f', 'b', 'A3', 7); call(w, 'f', 'c', 'A3', 8); call(w, 'f', 'd', 'A3', 3);
  const s = E.scoreFan(w, e);
  assert.equal(E.lowRound(w).low, 65); assert.deepEqual(E.lowRound(w).ids, ['A1', 'B6']);
  assert.deepEqual([s.wgl, s.lowFive, s.trap.value, s.birdies, s.total], [400, 300, 200, 125, 7275]);
});

test('worked score 2: late fan is 75.95', () => {
  const w = world(RULES), now = T0 + 85 * E.MIN;
  for (const g of ['B2', 'C2', 'B6']) w.golfers[g].tee = now + 5 * E.MIN;
  play(w, 'A1', { 0: -1, 1: -1 }, 5); play(w, 'B5', { 0: 1, 1: 1 }, 3);
  assert.equal(E.firstSafe(w, w.golfers.A1, now), 6); assert.equal(E.firstSafe(w, w.golfers.B5, now), 4); assert.equal(E.firstSafe(w, w.golfers.B6, now), 0);
  const team = ['A1', 'B2', 'B5', 'C2', 'B6'];
  assert.equal(E.checkPicks(w, { team, wgl: 'B6', trap: 'B5', guess: 66 }, now, true), null);
  assert.match(E.checkPicks(w, { team, wgl: 'A1', trap: 'B5', guess: 66 }, now, true), /teed off/);
  const from = Object.fromEntries(team.map((g) => [g, E.firstSafe(w, w.golfers[g], now)]));
  // average of on-time fans is 82.20 at that moment
  const avg = Object.assign(world(RULES), { entries: { a: { id: 'a', start: 8200, team: [], at: 1 }, b: { id: 'b', start: 8240, team: [], at: 1 } } });
  assert.equal(E.lateStart(avg), 8245);
  for (const id in w.golfers) play(w, id, { 0: 1 });
  play(w, 'A1', { 0: -1, 1: -1, 5: -1, 6: -1, 7: -1, 8: -1 });      // 6 under; the sixth hole must not count
  play(w, 'B6', under(6)); play(w, 'B2', under(1)); play(w, 'C2', { 0: 1, 1: 1, 2: 1 });
  play(w, 'B5', { 0: 1, 1: 1, 3: 1, 4: -1, 5: -1, 6: -1, 7: -1, 14: 1, 15: 1 });
  play(w, 'A3', { 5: -1, 6: -1, 7: 2 });
  w.session.status = 'final';
  const e = { id: 'f', start: 8245, late: true, team: team.map((g) => slot(g, from[g])), wgl: 'B6', trap: 'B5', guess: 66, at: now };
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
  const w = world(), at = T0 - E.MIN, e = { team: ['A1', 'B5', 'B6', 'B7', 'B8'].map((g) => slot(g)), wgl: 'B5', trap: 'B5' };
  const gone = w.golfers.B5; gone.out = { at, teed: false };
  assert.equal(E.autoReplacement(w, e, gone, at).id, 'B9');           // B6 to B8 are taken
  for (const b of ['B9', 'B10', 'B11', 'B12']) w.golfers[b].tee = at - 1;
  assert.equal(E.autoReplacement(w, e, gone, at).id, 'B1');           // bottom of the group, so back to its top
  const s = E.applySwap(e, 'B5', 'B1', at, true); assert.equal(s.wgl, 'B1'); assert.equal(s.trap, 'B1');
  for (const b of ['B1', 'B2', 'B3', 'B4']) w.golfers[b].tee = at - 1;
  assert.equal(E.autoReplacement(w, e, gone, at).id, 'A3');           // no one left in B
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
  const r = buildSessions({ text: [...am, ...pm].join('\n'), date: '2027-02-25', round: 1, split: true }, ALL, PGA);
  assert.deepEqual(r.errors, []); assert.deepEqual(r.sessions.map((s) => s.session.name), ['Thursday morning', 'Thursday afternoon']);
  const g = r.sessions[0].golfers; assert.ok(Object.values(g).some((x) => x.name === 'Am19' && x.champ)); assert.equal(g.g1.group, 'A'); assert.equal(g.g4.group, 'A'); assert.equal(g.g5.group, 'B'); assert.equal(g.g17.group, 'B'); assert.equal(g.g18.group, 'C'); assert.equal(Object.keys(g).length, 20); assert.equal(r.sessions[0].field.length, 36);
  assert.match(buildSessions({ text: 'Bob, 25:00, 1, 4', date: '2027-02-25', round: 1 }, ALL, PGA).errors[0], /tee time/);
  assert.match(buildSessions({ text: am.slice(0, 5).join('\n'), date: '2027-02-25', round: 1, split: true }, ALL, PGA).errors[0], /too few to fill Group B/);
  assert.equal(buildSessions({ text: am.join(', 0\n') + ', 0', date: '2027-01-30', round: 4 }, ALL, PGA).sessions[0].session.name, 'Saturday');
});

test('whole field: Group B takes everyone between the favorites and the longshots', () => {
  const field = (n, o = {}, round = 2) => {
    const text = Array.from({ length: n }, (_, i) => `${i + 1 === o.champ ? '* ' : ''}R${i + 1}, 9:00, 1, ${i + 1}, ${i + 1 === o.lead ? -9 : 0}`).join('\n');
    const r = buildSessions({ text, date: '2027-01-28', round }, ALL, PGA); assert.deepEqual(r.errors, []);
    const all = Object.values(r.sessions[0].golfers), of = (k, f) => all.filter((g) => g.group === k && (!f || E.featured(g))).map((g) => g.rank);
    return { n: ['A', 'B', 'C'].map((k) => of(k).length).join('/'), feat: ['A', 'B', 'C'].map((k) => of(k, true).join()) };
  };
  assert.deepEqual([60, 52, 72].map((n) => field(n).n), ['4/46/10', '4/39/9', '4/56/12']);
  assert.deepEqual(field(60, { lead: 1 }).feat, ['1,2,3,4', '5,6,7,8,9,10,11,12', '51,52,53']);
  assert.equal(field(60, { lead: 40, champ: 30 }).feat[1], '5,6,7,8,9,10,30,40');
  assert.equal(field(60, { lead: 40 }, 1).feat[1], '5,6,7,8,9,10,11,12');                  // no leader in round 1
  assert.deepEqual(field(60, { lead: 58, champ: 20 }).feat.slice(1), ['5,6,7,8,9,10,11,20', '51,52,58']);
  assert.deepEqual(field(12).feat, ['1,2,3,4', '5,6,7,8,9', '10,11,12']);                  // 15 or fewer: everyone is featured
  assert.equal(new Set(NAMES).size, 120);
});

test('a searched golfer: one per fan by hand, scored once picked, and he can win Who Goes Low', () => {
  const w = world(RULES), extra = (id, group, rank, tee = T0) => { w.golfers[id] = { id, name: id, group, rank, tee, start: 1, feat: false }; };
  extra('x1', 'B', 20); extra('x2', 'B', 21); extra('x3', 'B', 22, T0 + 60 * E.MIN);
  w.session.closes = T0 + 200 * E.MIN;
  const p = { team: ['A1', 'x1', 'B1', 'B2', 'C1'], wgl: 'x1', trap: 'B1', guess: 66 }, two = { ...p, team: ['A1', 'x1', 'x2', 'B2', 'C1'], trap: 'A1' };
  assert.equal(E.checkPicks(w, p, T0 - 1), null); assert.match(E.checkPicks(w, two, T0 - 1), /1 searched golfer\./);
  w.session.replay = {}; assert.equal(E.checkPicks(w, two, T0 - 1), null); delete w.session.replay;
  assert.match(E.checkPicks(w, { ...p, wgl: null, team: ['A1', 'x2', 'B1', 'B2', 'C1'] }, T0 + 5 * E.MIN, true), /isn't being scored/);
  const e = { id: 'f', start: 8000, team: p.team.map((g) => slot(g)), wgl: 'x1', trap: 'B1', guess: 66, at: T0 }; w.entries.f = e;
  assert.deepEqual([E.tracked(w).has('x1'), E.tracked(w).has('x2')], [true, false]);
  for (const id in w.golfers) if (!id.startsWith('x')) play(w, id);
  assert.equal(E.allDone(w), false); play(w, 'x1', under(2)); assert.equal(E.allDone(w), true);
  w.session.status = 'final'; assert.equal(E.scoreFan(w, e).wgl, 400); assert.equal(E.lowRound(w).low, 71);
  play(w, 'A2', under(3)); assert.equal(E.scoreFan(w, e).wgl, 0);
  w.scores = {}; assert.equal(E.autoReplacement(w, { ...e, team: ['A1', 'B1', 'B2', 'B3', 'C1'].map((g) => slot(g)) }, w.golfers.B1, T0 - 1).id, 'B4');
});

test('search off: longshots come after the gap, and the leader and defending champion are always on', () => {
  const OLD = mergeRules({ 'field.open': false, groups: [[4, 0], [6, 0], [5, 10]].map(([n, skip], k) => ({ id: 'ABC'[k], skip, size: [n, n, n, n], pick: k === 1 ? 3 : 1, goesLow: 3 })) });
  const card = (n, o = {}, round = 2) => {
    const text = Array.from({ length: n }, (_, i) => `${i + 1 === o.champ ? '* ' : ''}R${i + 1}, 9:00, 1, ${i + 1}, ${i + 1 === o.lead ? -9 : 0}`).join('\n');
    const r = buildSessions({ text, date: '2027-01-28', round }, OLD, PGA); assert.deepEqual(r.errors, []);
    const out = {}; for (const g of Object.values(r.sessions[0].golfers)) (out[g.group] ||= []).push(g.rank);
    return [out.A.join(), out.B.join(), out.C.join()];
  };
  assert.deepEqual(card(60, { lead: 1 }), ['1,2,3,4', '5,6,7,8,9,10', '21,22,23,24,25']);
  assert.deepEqual(card(60, { lead: 23 }), ['1,2,3,4', '5,6,7,8,9,23', '21,22,24,25,26']);
  assert.deepEqual(card(60, { lead: 23 }, 1)[1], '5,6,7,8,9,10');                          // no leader in round 1
  assert.deepEqual(card(60, { lead: 40, champ: 15 }), ['1,2,3,4', '5,6,7,8,15,40', '21,22,23,24,25']);
  assert.deepEqual(card(60, { lead: 2, champ: 50 }), ['1,2,3,4', '5,6,7,8,9,10', '21,22,23,24,50']);
  assert.deepEqual(card(60, { lead: 50, champ: 50 })[1], '5,6,7,8,9,50');
  assert.deepEqual(card(18, { lead: 1 })[2], '14,15,16,17,18');                            // short list
  assert.match(buildSessions({ text: 'Bob, 9:00, 1, 4', date: '2027-01-28', round: 2 }, ALL, PGA).errors[0], /score to par/);
  assert.match(buildSessions({ text: 'Bob, 9:00, 1, 1.84', date: '2027-01-28', round: 1 }, ALL, PGA).errors[0], /1 is best/);
});

test('a stretch split by the starting hole starts at its first piece and pays when the last is in', () => {
  const w = world(sessionRules(ALL, { ...PGA, trap: { name: 'Split', holes: [9, 10] } }, 1)); w.golfers.A1.start = 10;
  assert.equal(E.trapStart(w, w.golfers.A1), 0);
  play(w, 'A1', { 0: -1 }, 17); assert.equal(E.trapResult(w, w.golfers.A1).done, false);
  play(w, 'A1', { 0: -1 }, 18); assert.deepEqual([E.trapResult(w, w.golfers.A1).done, E.trapResult(w, w.golfers.A1).value], [true, 200]);
});

test('tough holes that are not in a row: the pick closes before the first one a golfer plays', () => {
  const w = world(sessionRules(ALL, { ...PGA, trap: { name: 'Scattered', holes: [4, 11, 17] } }, 1)), g = w.golfers.A1; g.start = 10;
  assert.equal(E.trapStart(w, g), 1); play(w, 'A1', { 1: -1, 7: 1, 12: -1 }, 12); assert.equal(E.trapResult(w, g).done, false); assert.equal(E.trapOpen(w, g, T0 + 1), false);
  play(w, 'A1', { 1: -1, 7: 1, 12: -1 }, 13); assert.deepEqual([E.trapResult(w, g).done, E.trapResult(w, g).toPar, E.trapResult(w, g).value], [true, -1, 200]);
});

test('a contest that is off scores 0 and needs no pick', () => {
  const all = mergeRules({ 'on.trap': false, 'on.goesLow': false, 'on.lowFive': false, 'on.birdies': false });
  const w = world(sessionRules(all, PGA, 1)); for (const id in w.golfers) play(w, id, under(3));
  const team = ['A1', 'B1', 'B2', 'B3', 'C1'];
  assert.equal(E.checkPicks(w, { team, wgl: null, trap: null, guess: 66 }, T0 - 1, false), null);
  assert.match(E.checkPicks(w, { team, wgl: 'A1', trap: null, guess: 66 }, T0 - 1, false), /no Who Goes Low/);
  assert.equal(E.scoreFan(w, { id: 'f', start: 8300, team: team.map((g) => slot(g)), wgl: null, trap: null }).total, 8300);
  assert.deepEqual(E.birdieOffers(w, T0 + 1), []);
});

test('Tournament Champion: best correct pick only, then closest guess, then earliest', () => {
  const p = (fan, golfer, round, guess, at) => ({ fan, golfer, round, guess, at, points: { 1: 5, 2: 3, 3: 2, 4: 1 }[round] });
  const picks = [p('a', 'Nicolai Hojgaard', 1, -12, 5), p('a', 'Nicolai Højgaard', 4, -17, 90), p('b', 'Nicolai Højgaard', 1, -15, 9), p('b', 'Nicolai Højgaard', 1, -10, 3),
    p('c', 'Someone Else', 1, -17, 1), p('d', 'Nicolai Højgaard', 2, -17, 1), p('e', 'Nicolai Højgaard', 1, -19, 2)];
  const b = E.championBoard(picks, { winner: 'Nicolai Højgaard', score: -17 });
  assert.deepEqual(b.map((x) => [x.fan, x.points, x.miss]), [['e', 5, 2], ['b', 5, 2], ['a', 5, 5], ['d', 3, 0]]);
  assert.deepEqual(E.championBoard(picks, null), []);
});

test('settings are checked, and only changes are saved', () => {
  assert.deepEqual(changes(ALL), {}); assert.deepEqual(checkRules(ALL).rules, ALL);
  const x = mergeRules(); x.start = 80; x.groups[1].goesLow = 5; x.evil = 1;
  const r = checkRules(x).rules; assert.equal(r.evil, undefined); assert.deepEqual(Object.keys(changes(r)).sort(), ['groups', 'start']); assert.deepEqual(mergeRules(changes(r)), r);
  for (const [f, re] of [[(y) => { y.start = 'x'; }, /Everyone starts/], [(y) => { y.groups[0].pick = 5; }, /Group A/], [(y) => { y.groups = []; }, /1 to 4 groups/], [(y) => { y.birdiesNext.openMin = 20; }, /close before/], [(y) => { y.tiebreak = ['guess']; }, /tiebreaker/], [(y) => { y.lowFivePerStroke = 0.333; }, /two decimals/]]) { const y = mergeRules(); f(y); assert.match(checkRules(y).error, re); }
  for (const id in COURSES) assert.equal(checkCourse(COURSES[id]).error, undefined);
  assert.match(checkCourse({ ...PGA, pars: [4] }).error, /par/); assert.match(checkCourse({ ...PGA, trap: { name: 'Xyz', holes: [3] } }).error, /2 to 4/); assert.deepEqual(checkCourse({ ...PGA, trap: { name: 'Xyz', holes: [4, 11, 17] } }).course.trap.holes, [4, 11, 17]);
});

test('worked score 3: late-game fan is 78.15', () => {
  const w = world(structuredClone(RULES)), now = T0 + 120 * E.MIN; w.session.closes = now + 60 * E.MIN; w.session.lastTee = now + 30 * E.MIN; w.rules.late.byCard = true;
  w.golfers.C3.tee = T0 + 100 * E.MIN; assert.equal(E.lateGameFrom(w), w.golfers.C3.tee);
  w.golfers.C3.tee = w.session.closes + 1; assert.equal(E.lateGameFrom(w), null);            // no late game when halfway comes first
  w.golfers.C3.tee = T0; w.rules.late.byCard = false; assert.equal(E.lateGameFrom(w), w.session.lastTee);
  w.entries = { a: { id: 'a', start: 8100, team: [], at: 1 }, b: { id: 'b', start: 8180, team: [], at: 1 } };
  assert.equal(E.lateStart(w), 8165);
  for (const id in w.golfers) play(w, id);
  play(w, 'A1', under(3)); play(w, 'B1', under(3)); play(w, 'B2', under(2));
  const e = { id: 'f', start: 8165, late: true, lateGame: true, team: ['A1', 'B1', 'B2', 'B3', 'C1'].map((g) => slot(g)), wgl: null, trap: 'B3', guess: 66, at: now };
  w.entries.f = e; call(w, 'f', 'a', 'A1', 1); call(w, 'f', 'b', 'B1', 2); w.session.status = 'final';
  const s = E.scoreFan(w, e); assert.deepEqual([s.lowFive, s.trap.value, s.birdies, s.wgl, s.total], [200, 100, 50, 0, 7815]);
});
