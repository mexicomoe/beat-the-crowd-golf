// Every value the scorekeeper can edit, with its limits. The screen and the server both use this list.
import { RULES } from './rules.js';
import { COURSES } from './courses.js';

const n = (path, label, min, max, step = 1, more = {}) => ({ path, label, type: 'number', min, max, step, ...more });
const yes = (path, label) => ({ path, label, type: 'yes' });
export const TIEBREAKS = { guess: 'Closest lowest-score guess', trap: 'Most strokes off from the tough holes', birdies: 'Most strokes off from birdie picks', entry: 'Earliest entry' };
export const SECTIONS = [
  { title: 'Starting score', fields: [n('start', 'Everyone starts at', 40, 150, 0.25), n('floor', 'Lowest possible score', 0, 150, 0.25, { empty: 'No floor' })] },
  { title: 'Groups and Who Goes Low', groups: true, fields: [yes('on.goesLow', 'Play Who Goes Low'), { ...yes('field.open', 'Fans can search the whole field'), help: 'Yes: every golfer in the session can be picked. No: only the featured golfers' },
    n('field.perFan', 'Searched golfers per fan, when you type the scores', 0, 8, 1, { empty: 'No limit', help: 'Each extra golfer is more typing for you. Replays have no limit' }),
    n('field.lastShare', 'Last group is one golfer in every', 2, 20), n('field.lastMin', 'Fewest golfers in the last group', 1, 40)] },
  { title: 'Low Five', fields: [yes('on.lowFive', 'Play Low Five'), n('lowFivePerStroke', 'Strokes off per stroke under par', 0, 5, 0.05)] },
  { title: 'Bear Trap, or the tough holes at another course', fields: [yes('on.trap', 'Play it'),
    ...[['-3', '3 or more under'], ['-2', '2 under'], ['-1', '1 under'], ['0', 'Even'], ['1', '1 over'], ['2', '2 over'], ['3', '3 or more over']].map(([k, l]) => n(`trapPays.${k}`, `${l}: strokes off`, -10, 10, 0.25, k > 0 ? { help: 'Minus adds strokes' } : {}))] },
  { title: 'Who Birdies Next', fields: [yes('on.birdies', 'Play it'), n('birdiesNext.birdie', 'Strokes off for a birdie', 0, 5, 0.05), n('birdiesNext.eagle', 'Strokes off for an eagle or better', 0, 10, 0.05),
    n('birdiesNext.limit', 'Most strokes off in one session', 0, 50, 0.25, { empty: 'No limit' }), n('birdiesNext.firstAfterMin', 'First pick, minutes after the first tee time', 5, 240), n('birdiesNext.everyMin', 'Minutes between picks', 10, 120),
    n('birdiesNext.openMin', 'Minutes each pick stays open', 1, 60), n('birdiesNext.offer', 'Golfers offered', 2, 8), n('birdiesNext.minOffer', 'Skip it with fewer golfers than', 2, 8),
    n('birdiesNext.maxSpread', 'Widest gap in birdie chance (0.10 is 10 points)', 0, 1, 0.01), n('birdiesNext.staleAfterMin', 'Leave out a golfer with no score in this many minutes', 10, 120, 1, { empty: 'Off' })] },
  { title: 'Tournament Champion (needs a sponsor)', fields: [yes('champion.on', 'Play it, on its own board'), { ...yes('champion.live', 'One pick that a fan can switch later'), help: 'Yes: a new pick replaces the old one and pays that round’s points. No: a fan picks every session and the best right pick counts' }, ...[1, 2, 3, 4].map((k) => n(`champion.pays.${k}`, `Points for the right pick in round ${k}`, 0, 100))] },
  { title: 'Late players', fields: [{ ...yes('late.ownGame', 'A separate late game'), help: 'Yes: fans who join after the last tee-off play only each other. No: they join the main game' },
    { ...yes('late.byCard', 'Start it after the last featured golfer tees off'), help: 'No: wait for the last golfer in the session' }, n('late.plus', 'Start at the average, plus', 0, 5, 0.05), yes('late.neverAboveStart', 'Never start above the normal starting score'), n('late.closesAtPercent', 'Entry closes this far into the session (%)', 5, 100)] },
  { title: 'Player emails', fields: [{ ...yes('askEmail', 'Ask each player for an email, once'), help: 'It is how you recognize a returning player and reach a winner. Only you see it. Replays never ask' }] },
  { title: 'Ties', tiebreak: true, fields: [n('guess.min', 'Lowest guess allowed', 40, 72), n('guess.max', 'Highest guess allowed', 60, 100)] },
  { title: 'Session times', fields: [{ path: 'split.lastMorningTee', label: 'Last morning tee time', type: 'time' }, n('finishAfterLastTeeMin.early', 'Minutes from last tee time to finish, rounds 1 and 2', 120, 480),
    n('finishAfterLastTeeMin.weekend', 'Minutes from last tee time to finish, rounds 3 and 4', 120, 480), n('swapMin', 'Least minutes to swap out a withdrawn golfer', 1, 120)] },
];
export const FIELDS = SECTIONS.flatMap((s) => s.fields);
const clone = (x) => JSON.parse(JSON.stringify(x));
export const read = (o, path) => path.split('.').reduce((a, k) => a?.[k], o);
function write(o, path, v) { const ks = path.split('.'), last = ks.pop(); ks.reduce((a, k) => a[k], o)[last] = v; }

// saved = { 'path': value, groups: [...], tiebreak: [...] }, only what differs from the starting values
export function mergeRules(saved = {}) {
  const r = clone(RULES);
  for (const f of FIELDS) if (Object.hasOwn(saved, f.path)) write(r, f.path, saved[f.path]);
  if (saved.groups) r.groups = clone(saved.groups);
  if (saved.tiebreak) r.tiebreak = clone(saved.tiebreak);
  return r;
}
export function changes(rules) {
  const out = {}, same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  for (const f of FIELDS) { const v = read(rules, f.path); if (!same(v, read(RULES, f.path))) out[f.path] = v; }
  if (!same(rules.groups, RULES.groups)) out.groups = rules.groups;
  if (!same(rules.tiebreak, RULES.tiebreak)) out.tiebreak = rules.tiebreak;
  return out;
}

const whole = (x, lo, hi) => Number.isInteger(x) && x >= lo && x <= hi;
// Returns { error } or { rules } with only known values in it.
export function checkRules(input) {
  const r = clone(RULES);
  for (const f of FIELDS) {
    const v = read(input, f.path);
    if (f.type === 'yes') { if (typeof v !== 'boolean') return { error: `${f.label}: choose yes or no.` }; }
    else if (f.type === 'time') { if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(v || '')) return { error: `${f.label}: use a time like 10:00.` }; }
    else if (v == null && f.empty) { /* allowed to be blank */ }
    else if (typeof v !== 'number' || !Number.isFinite(v) || v < f.min || v > f.max) return { error: `${f.label}: use a number from ${f.min} to ${f.max}.` };
    else if (f.step === 1 && !Number.isInteger(v)) return { error: `${f.label}: use a whole number.` };
    else if (Math.abs(v * 100 - Math.round(v * 100)) > 1e-6) return { error: `${f.label}: use at most two decimals.` };
    write(r, f.path, v ?? null);
  }
  const gs = input.groups;
  if (!Array.isArray(gs) || !gs.length || gs.length > 4) return { error: 'Use 1 to 4 groups.' };
  r.groups = gs.map((g, i) => ({ id: 'ABCD'[i], skip: g?.skip ?? 0, size: [0, 1, 2, 3].map((k) => g?.size?.[k]), pick: g?.pick, goesLow: g?.goesLow }));
  for (const g of r.groups) {
    if (!g.size.every((x) => whole(x, 1, 40))) return { error: `Group ${g.id}: use 1 to 40 golfers.` };
    if (!whole(g.skip, 0, 60)) return { error: `Group ${g.id}: leave off 0 to 60 golfers.` };
    if (!whole(g.pick, 0, 8) || g.pick > Math.min(...g.size)) return { error: `Group ${g.id}: a fan can't pick more golfers than the group has.` };
    if (typeof g.goesLow !== 'number' || !(g.goesLow >= 0 && g.goesLow <= 20)) return { error: `Group ${g.id}: Who Goes Low pays 0 to 20.` };
    g.goesLow = Math.round(g.goesLow * 100) / 100;
  }
  const picks = r.groups.reduce((a, g) => a + g.pick, 0);
  if (picks < 1 || picks > 8) return { error: 'A fan must pick 1 to 8 golfers in all.' };
  const t = input.tiebreak;
  if (!Array.isArray(t) || t.length !== 4 || Object.keys(TIEBREAKS).some((k) => !t.includes(k))) return { error: 'Use each tiebreaker once.' };
  r.tiebreak = t.slice();
  if (r.guess.min >= r.guess.max) return { error: 'The lowest guess must be below the highest.' };
  if (r.birdiesNext.minOffer > r.birdiesNext.offer) return { error: 'Golfers offered must be at least the number needed.' };
  if (r.birdiesNext.openMin >= r.birdiesNext.everyMin) return { error: 'A birdie pick must close before the next one opens.' };
  return { rules: r };
}

export function checkCourse(c) {
  const text = (s, k) => String(s ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, k);
  const id = text(c?.id, 40).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const name = text(c?.name, 40), trapName = text(c?.trap?.name, 24), timezone = text(c?.timezone, 40);
  if (!id || name.length < 3) return { error: 'Give the course a name.' };
  try { new Intl.DateTimeFormat('en-US', { timeZone: timezone }); } catch { return { error: 'Choose the time zone.' }; }
  if (!timezone) return { error: 'Choose the time zone.' };
  if (!Array.isArray(c.pars) || c.pars.length !== 18 || c.pars.some((p) => !whole(p, 3, 6))) return { error: 'Every hole needs a par from 3 to 6.' };
  if (!Array.isArray(c.birdieRate) || c.birdieRate.length !== 18 || c.birdieRate.some((x) => !(typeof x === 'number' && x >= 0 && x <= 1))) return { error: 'Every hole needs a birdie chance from 0 to 100%.' };
  const h = c.trap?.holes;
  if (!Array.isArray(h) || h.length < 2 || h.length > 4 || !h.every((x, i) => whole(x, 1, 18) && (!i || x > h[i - 1]))) return { error: 'Choose 2 to 4 tough holes.' };
  if (trapName.length < 3) return { error: 'Name the tough holes.' };
  return { course: { id, name, timezone, split: !!c.split, pars: c.pars.slice(), birdieRate: c.birdieRate.map((x) => Math.round(x * 1000) / 1000), trap: { name: trapName, holes: h.slice() }, note: text(c.note, 300) } };
}
export const mergeCourses = (saved = {}) => ({ ...clone(COURSES), ...clone(saved) });

// The exact values one session plays by.
export function sessionRules(rules, course, round) {
  const pick = (f) => Object.fromEntries(rules.groups.map((g) => [g.id, f(g)]));
  const { trapPays, ...rest } = clone(rules);
  return { ...rest, groups: pick((g) => g.size[round - 1]), skips: pick((g) => g.skip), picks: pick((g) => g.pick), whoGoesLow: pick((g) => g.goesLow), trap: { ...course.trap, pays: trapPays }, course };
}
