// Plays a real past session in fast-forward. Its scores load by themselves, so nobody types.
// The past scores are kept in the database, never here: this repository is public and players could look them up.
import { MIN, playOrder } from './engine.js';
import { buildSessions } from './field.js';
import { mergeRules } from './settings.js';

const FIRST = ['Cal', 'Diego', 'Owen', 'Ben', 'Ty', 'Marcus', 'Joon', 'Pete', 'Sam', 'Luke', 'Nico', 'Drew', 'Will', 'Theo', 'Gabe', 'Eli', 'Rory', 'Hugo', 'Max', 'Ian', 'Leo', 'Kit', 'Noah', 'Abe', 'Finn', 'Reed', 'Otis', 'Jude', 'Seth', 'Andre'];
const LAST = ['Whitaker', 'Marsh', 'Tillery', 'Castellan', 'Lindqvist', 'Vane', 'Harlow', 'Okafor', 'Brightwater', 'Farraday', 'Penhall', 'Santoro', 'Ashgrove', 'Rusk', 'Holloway', 'Dunmore', 'Kessler', 'Abara', 'Winslow', 'Yates',
  'Fontaine', 'Greaves', 'Ibarra', 'Jessup', 'Kimura', 'Lockhart', 'Mercer', 'Novak', 'Ortega', 'Prescott', 'Quill', 'Radford', 'Sorrell', 'Tanaka', 'Underhill', 'Vickers', 'Wexford', 'Yarrow', 'Zeller', 'Bellamy',
  'Alder', 'Birch', 'Corrigan', 'Delmar', 'Eastwick', 'Fenner', 'Galloway', 'Hartigan', 'Inglis', 'Jarrow', 'Keating', 'Lomax', 'Maddox', 'Norwood', 'Oakes', 'Pruitt', 'Quimby', 'Rollins', 'Sterling', 'Thorne', 'Upton', 'Varga', 'Westbrook', 'Yost', 'Zimmer', 'Archer', 'Bowden', 'Crane', 'Dalton', 'Everly', 'Foss', 'Granger'];
// Made-up golfers, all different.
export const NAMES = Array.from({ length: 120 }, (_, i) => `${FIRST[i % 30]} ${LAST[(i + 11 * Math.floor(i / 72)) % 72]}`);
export const LENGTHS = [5, 20, 30, 45];

// past = { round, course, golfers: [{ name, tee: 'H:MM', start, rank, score, champ, strokes: [hole 1 to 18], done: [minutes after his tee time, hole 1 to 18] }] }
export function checkPast(p) {
  const nums = (a, lo, hi) => Array.isArray(a) && a.length === 18 && a.every((x) => typeof x === 'number' && x >= lo && x <= hi);
  return !!p && /^[\w-]{1,40}$/.test(p.id || '') && [1, 2, 3, 4].includes(p.round) && Array.isArray(p.golfers) && p.golfers.length <= 160
    && p.golfers.every((g) => g && g.name && [1, 10].includes(g.start) && nums(g.strokes, 1, 20) && nums(g.done, 1, 600) && playOrder(g.start).every((h, i, o) => !i || g.done[h - 1] > g.done[o[i - 1] - 1]));
}

// Shrinks a day of golf to `minutes`, starting at `begins`. Returns the session, its golfers and the scores still to come.
export function makeReplay(past, allRules, course, { minutes, begins, realNames }, rng) {
  const text = past.golfers.map((g) => [`${g.champ ? '* ' : ''}${g.name}`, g.tee, g.start, g.rank ?? '', g.score ?? 0].join(', ')).join('\n');
  // The tournament board needs a winner, which one session doesn't have.
  const rules = mergeRules(); Object.assign(rules, structuredClone(allRules)); rules.champion.on = false;
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: course.timezone }).format(begins);
  const { errors, sessions } = buildSessions({ text, date, round: past.round, split: false }, rules, course);
  if (errors.length) return { errors };
  const { session: S, golfers } = sessions[0], first = S.firstTee, of = (g) => past.golfers.find((x) => x.name === g.name);
  const end = Math.max(...Object.values(golfers).map((g) => g.tee + Math.max(...of(g).done) * MIN));
  const speed = (end - first) / (minutes * MIN), at = (t) => begins + Math.round((t - first) / speed);
  const names = NAMES.map((n) => [rng(), n]).sort((a, b) => a[0] - b[0]).map((x) => x[1]), truth = {};
  Object.values(golfers).forEach((g, i) => {
    const p = of(g), tee = at(g.tee);
    truth[g.id] = playOrder(g.start).map((h) => ({ hole: h, strokes: p.strokes[h - 1], after: Math.round(p.done[h - 1] * MIN / speed) }));
    Object.assign(g, { tee }, realNames ? {} : { name: names[i] || `Golfer ${i + 1}`, champ: undefined });
  });
  // Birdie picks stay open long enough to read, however fast the clock runs.
  const R = S.rules, B = R.birdiesNext, half = (x) => Math.max(1.5, Math.ceil(x * 2) / 2);
  Object.assign(B, { firstAfterMin: half(B.firstAfterMin / speed), everyMin: half(B.everyMin / speed), openMin: 0.75, staleAfterMin: null });
  return { errors, golfers, truth, session: { ...S, name: 'Replay', part: 'replay', firstTee: begins, lastTee: at(S.lastTee), closes: at(S.closes), status: 'open', replay: { minutes, realNames: !!realNames } } };
}
