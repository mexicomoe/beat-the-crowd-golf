// Practice mode: the real game server running inside this browser with made-up golfers,
// made-up scores, 11 pretend rivals and a clock you can push forward.
import { handle, memoryStore } from './handler.js';
import { RULES } from './rules.js';
import { MIN, playOrder } from './engine.js';
import { localTime, parseClock } from './field.js';

const NAMES = ['Cal Whitaker', 'Diego Marsh', 'Owen Tillery', 'Ben Castellan', 'Ty Lindqvist', 'Marcus Vane', 'Joon Harlow', 'Pete Okafor', 'Sam Brightwater',
  'Luke Farraday', 'Nico Penhall', 'Drew Santoro', 'Will Ashgrove', 'Theo Rusk', 'Gabe Holloway'];
const TEES = ['6:45', '6:56', '7:07', '7:07', '7:18', '7:18', '7:29', '7:40', '7:40', '7:51', '8:02', '8:13', '8:13', '8:24', '8:33'];
const BOTS = ['Shank You', 'Par-Tee Time', 'Three Putt Club', 'Sand Bagger', 'Mulligan Man', 'Happy Hook', 'Fore Real', 'Gimme That', 'Water Hazard', 'Cart Path Only', 'Bogey Nights'];
export const PRACTICE_KEY = 'practice';
const DATE = '2027-02-25';
const at = (s) => localTime(DATE, parseClock(s), RULES.course.timezone);
const pickOne = (a) => a[Math.floor(Math.random() * a.length)];
const code = (i) => `BOT${String(i).padStart(7, '0')}`;

export async function startPractice() {
  const store = memoryStore();
  let base = at('6:20'), real = Date.now(), chain = Promise.resolve();
  const P = { auto: true, sid: null };
  P.now = () => base + (Date.now() - real);
  const set = (t) => { base = t; real = Date.now(); };
  const raw = (req) => handle(req, { store, now: P.now(), adminKey: PRACTICE_KEY });
  const keep = (action, x) => raw({ action: `keeper.${action}`, session: P.sid, key: PRACTICE_KEY, ...x });

  const list = NAMES.map((n, i) => `${n}, ${TEES[i]}, ${i % 3 === 1 ? 10 : 1}, ${i + 1}`).join('\n');
  P.sid = (await raw({ action: 'keeper.create', key: PRACTICE_KEY, date: DATE, text: list })).sessions[0].id;
  let d = (await keep('publish')).detail;
  const g = d.golfers;

  // Decide every made-up score and finish time up front.
  const truth = {};
  for (const x of g) {
    let t = x.tee;
    truth[x.id] = playOrder(x.start).map((hole) => {
      t += (14 + Math.random() * 4) * MIN;
      const par = RULES.course.pars[hole - 1], r = Math.random(), b = RULES.course.birdieRate[hole - 1];
      const d = r < (par === 5 ? 0.03 : 0.002) ? -2 : r < b ? -1 : r > 0.97 ? 2 : r > 0.83 ? 1 : 0;
      return { hole, strokes: par + d, t };
    });
  }
  const of = (k) => g.filter((x) => x.group === k).map((x) => x.id).sort(() => Math.random() - 0.5);
  for (let i = 0; i < BOTS.length; i++) {
    const team = [...of('A').slice(0, 1), ...of('B').slice(0, 2), ...of('C').slice(0, 2)];
    await raw({ action: 'enter', session: P.sid, code: code(i), name: BOTS[i], team, wgl: pickOne(team), trap: pickOne(team), guess: 62 + (i % 7), tookSec: 40 + i * 5 });
  }

  async function step() {
    d = (await keep('state')).detail;
    if (d.session.status !== 'open') return;
    if (P.auto) for (const x of d.golfers) {
      if (x.out) continue;
      for (let n = x.strokes.length; n < 18 && truth[x.id][n].t + 2 * MIN <= P.now(); n++) d = (await keep('score', { golfer: x.id, hole: truth[x.id][n].hole, strokes: truth[x.id][n].strokes })).detail;
    }
    const w = d.window;
    if (w && P.seen !== w.id) {
      P.seen = w.id;
      for (let i = 0; i < BOTS.length; i++) if (Math.random() < 0.7) await raw({ action: 'pick', session: P.sid, code: code(i), window: w.id, golfer: pickOne(w.offers).g });
    }
    if (P.auto && d.keeper.allDone) d = (await keep('final')).detail;
  }
  const lock = (f) => (chain = chain.then(f, f));
  P.call = (req) => lock(async () => { await step(); return raw(req); });
  // Moves the clock a minute at a time so nothing is skipped. stop(detail) ends it early.
  P.skip = (minutes, stop) => lock(async () => {
    for (let i = 0; i < minutes; i++) {
      set(P.now() + MIN); await step();
      if (d.session.status !== 'open' || stop?.(d)) break;
    }
  });
  // What a TV leaderboard would show, for practicing score entry by hand.
  P.leaderboard = (id) => {
    const r = truth[id].filter((x) => x.t <= P.now());
    return { thru: r.length, toPar: r.reduce((a, x) => a + x.strokes - RULES.course.pars[x.hole - 1], 0) };
  };
  return P;
}
