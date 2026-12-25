// The game server. It runs unchanged in three places: the hosted function, the tests,
// and inside the browser for practice mode. The server's clock decides every deadline.
import * as E from './engine.js';
import { RULES } from './rules.js';
import { buildSessions } from './field.js';

const { MIN } = E;
const MAX_FANS = 150;
class Oops extends Error {}
const need = (ok, msg) => { if (!ok) throw new Oops(msg); };
const str = (s, n) => String(s ?? '').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

async function hash(s) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
}
// A fan is known only by the code on their phone. We store its fingerprint, never the code.
async function fanId(code) {
  const k = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  need(k.length === 10, 'That code should be 10 letters and numbers.');
  return (await hash(`btc:${k}`)).slice(0, 20);
}
// The hosted server keeps only the fingerprint of the scorekeeper key, in its database.
async function isKeeper(req, { adminKey, store }) {
  if (!req.key) return false;
  const want = adminKey ? await hash(adminKey) : (await store.load('config')).secret?.keeper?.hash;
  return !!want && (await hash(String(req.key))) === want;
}

async function open(store, id) {
  need(/^[\w-]{1,40}$/.test(id || ''), 'Session not found.');
  const [index, rows] = await Promise.all([store.load('index'), store.load(id)]);
  const session = index.session?.[id];
  need(session, 'Session not found.');
  return {
    id, session, rules: session.rules,
    golfers: rows.golfer || {}, scores: rows.score || {}, entries: rows.entry || {},
    windows: rows.window || {}, picks: rows.pick || {}, feedback: rows.feedback || {},
  };
}
const saveSession = (store, w) => store.put('index', 'session', w.id, w.session);
const saveEntry = (store, w, e) => { w.entries[e.id] = e; return store.put(w.id, 'entry', e.id, e); };

// Work that is due because time has passed. Any phone's request can trigger it, and running it twice is harmless.
async function tick(w, { store, now, rng }) {
  if (w.session.status !== 'open') return;
  const gone = Object.values(w.golfers).filter((g) => g.out && !g.out.teed)
    .map((g) => ({ g, due: E.swapDeadline(w, g) })).filter((x) => x.due <= now).sort((a, b) => a.due - b.due || a.g.rank - b.g.rank);
  for (const { g, due } of gone) {
    for (const e of Object.values(w.entries)) {
      if (e.removed || !e.team.some((s) => s.g === g.id)) continue;
      await saveEntry(store, w, E.applySwap(e, g.id, E.autoReplacement(w, e, g, due)?.id ?? null, now, true));
    }
  }
  const B = w.rules.birdiesNext;
  const k = Math.floor((now - w.session.firstTee - B.firstAfterMin * MIN) / (B.everyMin * MIN));
  if (k < 0 || w.session.suspended) return;
  const id = String(k).padStart(2, '0');
  const due = w.session.firstTee + (B.firstAfterMin + k * B.everyMin) * MIN;
  if (w.windows[id] || now - due >= B.openMin * MIN) return;
  const offers = E.birdieOffers(w, now, rng);
  const win = { id, opened: now, closes: now + B.openMin * MIN, offers };
  if (await store.put(w.id, 'window', id, win, true)) w.windows[id] = win;
  else w.windows[id] = (await store.load(w.id)).window[id]; // another phone got there first
}

const money = (x) => x / 100;
function scoreView(s) {
  return {
    total: money(s.total), wgl: money(s.wgl), lowFive: money(s.lowFive), birdies: money(s.birdies),
    trap: { ...s.trap, value: money(s.trap.value) },
    five: s.five.map((f) => ({ ...f, value: money(f.value) })),
    calls: s.calls.map((x) => ({ ...x, value: money(x.value) })),
  };
}

function view(w, me, keeper, now) {
  const S = w.session, B = w.rules.birdiesNext;
  const started = now >= S.firstTee || S.status !== 'open';
  const golfers = Object.values(w.golfers).sort((a, b) => a.rank - b.rank).map((g) => {
    const r = E.recorded(w, g), i = E.firstSafe(w, g, now);
    return {
      id: g.id, name: g.name, group: g.group, rank: g.rank, tee: g.tee, start: g.start, champ: g.champ, out: g.out,
      teed: E.teedOff(w, g, now), strokes: r.map((x) => x.strokes), toPar: r.reduce((a, x) => a + x.toPar, 0), lastAt: r.at(-1)?.at,
      safeHole: i > 17 ? null : E.playOrder(g.start)[i], holesLeft: Math.max(0, 18 - i), trapOk: E.trapOpen(w, g, now),
      swapBy: g.out && !g.out.teed ? E.swapDeadline(w, g) : undefined,
    };
  });
  const board = E.leaderboard(w).map(({ e, s, rank, tied }) => ({
    id: e.id, name: e.name, rank, tied, late: !!e.late, me: e.id === me, total: money(s.total),
    ...(started || keeper ? { wgl: money(s.wgl), lowFive: money(s.lowFive), trap: money(s.trap.value), birdies: money(s.birdies), wglPick: e.wgl } : {}),
  }));
  const e = me && w.entries[me] && !w.entries[me].removed ? w.entries[me] : null;
  const wins = Object.values(w.windows).filter((x) => x.offers.length);
  const cur = wins.find((x) => now < x.closes && S.status === 'open');
  let next = null;
  if (S.status === 'open' && !S.suspended && !E.allDone(w)) {
    const first = S.firstTee + B.firstAfterMin * MIN;
    next = now < first ? first : first + (Math.floor((now - first) / (B.everyMin * MIN)) + 1) * B.everyMin * MIN;
  }
  const lr = E.lowRound(w);
  const out = {
    id: w.id, session: { ...S, rules: undefined }, rules: w.rules, golfers, board, next, low: lr.low, lowIds: lr.ids,
    lateStart: started && now < S.closes ? money(E.lateStart(w)) : null,
    window: cur ? {
      id: cur.id, opened: cur.opened, closes: cur.closes, mine: e ? w.picks[`${cur.id}:${e.id}`]?.g ?? null : null,
      canPick: !!e && (!e.late || cur.opened > e.at),
      offers: cur.offers.map((o) => ({ ...o, locked: E.offerLocked(w, cur, o.g, now) })),
    } : null,
    me: e ? { ...e, start: money(e.start), score: scoreView(E.scoreFan(w, e)), feedback: !!w.feedback[e.id] } : null,
  };
  if (keeper) {
    const fans = Object.values(w.entries).filter((x) => !x.removed);
    out.keeper = {
      allDone: E.allDone(w),
      fans: fans.map((x) => ({ id: x.id, name: x.name, at: x.at, late: !!x.late, tookSec: x.tookSec })),
      feedback: Object.values(w.feedback),
      windows: wins.length, picks: Object.keys(w.picks).length,
    };
  }
  return out;
}

const fan = {
  async enter(w, req, ctx) {
    const { store, now } = ctx, S = w.session;
    const id = await fanId(req.code);
    need(S.status === 'open', 'Entry is not open.');
    const old = w.entries[id];
    need(!old?.removed, 'This entry was removed by the scorekeeper.');
    const late = now >= S.firstTee;
    need(!(old && late), 'The session has started, so your picks are locked.');
    need(now < S.closes, 'Entry has closed for this session.');
    const name = str(req.name, 20);
    need(name.length >= 2, 'Give your team a name of at least 2 letters.');
    const others = Object.values(w.entries).filter((x) => x.id !== id && !x.removed);
    need(!others.some((x) => x.name.toLowerCase() === name.toLowerCase()), 'That team name is taken.');
    need(old || others.length < MAX_FANS, 'This session is full.');
    const p = { team: Array.isArray(req.team) ? req.team.map(String) : [], wgl: req.wgl ?? null, trap: req.trap ?? null, guess: req.guess };
    const bad = E.checkPicks(w, p, now, late);
    need(!bad, bad);
    const took = Number(req.tookSec);
    await saveEntry(store, w, {
      id, name, late, start: late ? E.lateStart(w) : Math.round(w.rules.start * 100),
      team: p.team.map((g) => ({ g, from: late ? E.firstSafe(w, w.golfers[g], now) : 0 })),
      wgl: p.wgl, trap: p.trap, guess: p.guess, at: old?.at ?? now,
      tookSec: old?.tookSec ?? (took > 0 && took < 36000 ? Math.round(took) : null),
    });
  },
  async pick(w, req, { store, now }) {
    const e = w.entries[await fanId(req.code)];
    need(e && !e.removed, 'Enter the session first.');
    const win = w.windows[String(req.window)];
    need(win && w.session.status === 'open' && now < win.closes, 'That window has closed.');
    need(!e.late || win.opened > e.at, 'You joined after this window opened. Catch the next one.');
    need(win.offers.some((o) => o.g === req.golfer), 'That golfer is not in this window.');
    need(!E.offerLocked(w, win, req.golfer, now), 'Too late for that golfer. Pick another.');
    const pick = { g: req.golfer, at: now };
    const key = `${win.id}:${e.id}`;
    need(await store.put(w.id, 'pick', key, pick, true), 'You already made your pick.');
    w.picks[key] = pick;
  },
  async swap(w, req, { store, now }) {
    const e = w.entries[await fanId(req.code)], out = w.golfers[req.out], g = w.golfers[req.in];
    need(e && !e.removed && w.session.status === 'open', 'Enter the session first.');
    need(out?.out && !out.out.teed && e.team.some((s) => s.g === out.id), 'That golfer does not need a swap.');
    need(now < E.swapDeadline(w, out), 'The time to swap has passed.');
    need(g && g.group === out.group && E.canReplace(w, e, g, now), 'Pick a golfer from the same group who has not teed off.');
    await saveEntry(store, w, E.applySwap(e, out.id, g.id, now, false));
  },
  async feedback(w, req, { store, now }) {
    const e = w.entries[await fanId(req.code)];
    need(e && w.session.status === 'final', 'You can answer after the session is final.');
    const f = { name: e.name, helped: !!req.helped, again: Math.min(5, Math.max(1, Math.round(Number(req.again)) || 1)), text: str(req.text, 500), at: now };
    await store.put(w.id, 'feedback', e.id, f); w.feedback[e.id] = f;
  },
};

const keeper = {
  async score(w, req, { store, now }) {
    const g = w.golfers[req.golfer], hole = Number(req.hole);
    need(w.session.status === 'open', 'Scores are locked for this session.');
    need(g && hole >= 1 && hole <= 18, 'Golfer or hole not found.');
    const i = E.playOrder(g.start).indexOf(hole), n = E.recorded(w, g).length, key = `${g.id}:${hole}`;
    if (req.strokes === null) {
      need(i === n - 1, 'You can only erase his most recent hole.');
      w.scores[key] = { strokes: null };
    } else {
      need(Number.isInteger(req.strokes) && req.strokes >= 1 && req.strokes <= 20, 'Strokes must be 1 to 20.');
      need(i <= n, `Enter hole ${E.playOrder(g.start)[n]} first.`);
      need(i < n || !g.out, `${g.name} is out of the session.`);
      need(n > 0 || now >= g.tee - 20 * MIN, `${g.name} has not teed off yet.`);
      // A correction keeps the first entry time, so fixing hole 2 doesn't look like fresh news.
      w.scores[key] = { strokes: req.strokes, at: i < n ? w.scores[key].at : now };
    }
    await store.put(w.id, 'score', key, w.scores[key]);
  },
  async withdraw(w, req, { store, now }) {
    const g = w.golfers[req.golfer];
    need(g && w.session.status === 'open', 'Golfer not found.');
    if (req.undo) {
      need(!Object.values(w.entries).some((e) => (e.swaps || []).some((s) => s.out === g.id)), 'A fan has already swapped him out, so this stays.');
      g.out = null;
    } else {
      need(!g.out, 'He is already out.');
      g.out = { at: now, teed: !!req.teed || E.recorded(w, g).length > 0, kind: req.kind === 'DQ' ? 'DQ' : 'WD' };
    }
    await store.put(w.id, 'golfer', g.id, g);
  },
  async delay(w, req, { store, now }) {
    const m = Number(req.minutes), S = w.session;
    need(S.status === 'open' && Number.isInteger(m) && m !== 0 && Math.abs(m) <= 720, 'Give the delay in minutes.');
    for (const g of Object.values(w.golfers)) {
      if (g.out || E.teedOff(w, g, now)) continue;
      g.tee = Math.max(now, g.tee + m * MIN);
      await store.put(w.id, 'golfer', g.id, g);
    }
    if (now < S.firstTee) S.firstTee = Math.max(now, S.firstTee + m * MIN);
    S.closes += m * MIN; S.delayMin = (S.delayMin || 0) + m;
    await saveSession(store, w);
  },
  async suspend(w, req, { store, now }) {
    need(w.session.status === 'open', 'This session is not running.');
    w.session.suspended = !!req.on;
    if (!req.on) w.session.resumedAt = now;
    await saveSession(store, w);
  },
  async publish(w, req, { store, now }) {
    need(w.session.status === 'draft', 'Already open.');
    need(now < w.session.closes, 'That session is in the past.');
    w.session.status = 'open'; await saveSession(store, w);
  },
  async hide(w, req, { store }) { w.session.hidden = true; await saveSession(store, w); },
  async final(w, req, { store, now }) {
    need(w.session.status === 'open', 'This session is not running.');
    need(E.allDone(w), 'Every golfer must finish 18 holes or be marked out first.');
    w.session.status = 'final'; w.session.finalAt = now; await saveSession(store, w);
  },
  async cancel(w, req, { store }) {
    need(w.session.status === 'open', 'This session is not running.');
    w.session.status = 'cancelled'; await saveSession(store, w);
  },
  async removeFan(w, req, { store }) {
    const e = w.entries[req.fan];
    need(e, 'Fan not found.');
    await saveEntry(store, w, { ...e, removed: true });
  },
};

async function create(req, { store, now, rng }) {
  const { errors, sessions } = buildSessions(req.text, req.date, RULES);
  need(!errors.length, errors.slice(0, 6).join('\n'));
  for (const s of sessions) {
    const id = `${s.session.date}-${s.session.part}-${Math.floor(rng() * 36 ** 4).toString(36).padStart(4, '0')}`;
    for (const g of Object.values(s.golfers)) await store.put(id, 'golfer', g.id, g);
    await store.put('index', 'session', id, { ...s.session, id, createdAt: now });
  }
}

// One request in, one answer out. ctx = { store, now, rng, adminKey }
export async function handle(req, ctx) {
  ctx = { rng: Math.random, ...ctx };
  try {
    need(req && typeof req === 'object', 'Bad request.');
    const isK = await isKeeper(req, ctx);
    const act = String(req.action || 'state');
    if (req.key) need(isK, 'That scorekeeper link is not right.');
    const [, kAct] = act.match(/^keeper\.(\w+)$/) || [];
    if (kAct) need(isK, 'Only the scorekeeper can do that.');
    if (kAct === 'create') await create(req, ctx);
    let detail = null;
    if (req.session) {
      const w = await open(ctx.store, req.session);
      need(isK || (w.session.status !== 'draft' && !w.session.hidden), 'Session not found.');
      await tick(w, ctx);
      const table = kAct ? keeper : fan, name = kAct || act;
      if (name !== 'state' && name !== 'create') {
        need(Object.hasOwn(table, name), 'Unknown action.');
        await table[name](w, req, ctx);
      }
      detail = view(w, req.code ? await fanId(req.code) : null, isK, ctx.now);
    }
    const index = (await ctx.store.load('index')).session || {};
    const sessions = Object.entries(index).filter(([, s]) => !s.hidden && (isK || s.status !== 'draft'))
      .map(([id, s]) => ({ id, name: s.name, date: s.date, firstTee: s.firstTee, closes: s.closes, status: s.status }))
      .sort((a, b) => a.firstTee - b.firstTee);
    return { ok: true, now: ctx.now, sessions, detail };
  } catch (err) {
    if (err instanceof Oops) return { ok: false, now: ctx.now, error: err.message };
    throw err;
  }
}

// Keeps everything in memory. Used by the tests and by practice mode.
export function memoryStore() {
  const db = {};
  const copy = (x) => JSON.parse(JSON.stringify(x));
  return {
    async load(scope) { return copy(db[scope] || {}); },
    async put(scope, kind, key, data, ifAbsent) {
      const t = ((db[scope] ||= {})[kind] ||= {});
      if (ifAbsent && t[key]) return false;
      t[key] = copy(data);
      return true;
    },
  };
}
