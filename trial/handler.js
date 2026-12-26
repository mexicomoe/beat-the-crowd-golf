// The game server. It runs unchanged in three places: the hosted function, the tests,
// and inside the browser for practice mode. The server's clock decides every deadline.
import * as E from './engine.js';
import { buildSessions } from './field.js';
import { makeReplay, checkPast, LENGTHS } from './replay.js';
import { mergeRules, mergeCourses, changes, checkRules, checkCourse } from './settings.js';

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
// Two phones can belong to one player. alias maps the second phone to the first.
const canon = (alias, id) => alias?.[id] || id;

// ---------- emails: kept apart from the game, and sent to nobody but the scorekeeper ----------
const cleanEmail = (x) => { const e = str(x, 120).toLowerCase(); return /^[^\s@,<>]+@[^\s@,<>]+\.[^\s@,<>]{2,}$/.test(e) ? e : null; };
const emailKey = async (e) => (await hash(`btc-email:${e}`)).slice(0, 40);
class NeedCode extends Oops {}
const asksEmail = (w, ctx) => !!w.rules.askEmail && !w.session.replay && !ctx.practice;
async function linkPhone(w, ctx, owner) {
  await ctx.store.put('index', 'alias', ctx.me, owner);
  ctx.me = owner;
}
// Saves this player's email the first time. An email someone already uses never opens their picks by itself:
// it takes the code from their first phone, or the scorekeeper letting a new phone in.
async function claimEmail(w, req, ctx) {
  const people = await ctx.store.load('people');
  if (people.fan?.[ctx.me]) return;
  const email = cleanEmail(req.email);
  need(email, 'Type your email address.');
  const key = await emailKey(email), mine = { fan: ctx.me };
  let owner = people.email?.[key]?.fan;
  if (!owner) {
    const first = await ctx.store.put('people', 'email', key, mine, !people.email || !(key in people.email));
    if (!first) owner = (await ctx.store.load('people')).email[key].fan;
  }
  if (!owner || owner === ctx.me) return ctx.store.put('people', 'fan', ctx.me, { email, at: ctx.now });
  if (!(people.open?.[key]?.until > ctx.now)) throw new NeedCode('That email is already playing on another phone.');
  await ctx.store.put('people', 'open', key, false);
  await linkPhone(w, ctx, owner);
}

// The hosted server keeps only the fingerprint of the scorekeeper key, in its database.
async function isKeeper(req, { adminKey, store }) {
  if (!req.key) return false;
  const want = adminKey ? await hash(adminKey) : (await store.load('config')).secret?.keeper?.hash;
  return !!want && (await hash(String(req.key))) === want;
}

const live = (t) => Object.fromEntries(Object.entries(t || {}).filter(([, v]) => v)); // a removed row is saved as false

async function open(store, id) {
  need(/^[\w-]{1,40}$/.test(id || ''), 'Session not found.');
  const [index, rows] = await Promise.all([store.load('index'), store.load(id)]);
  const session = index.session?.[id];
  need(session, 'Session not found.');
  return {
    id, session, rules: session.rules, alias: index.alias || {},
    golfers: live(rows.golfer), scores: rows.score || {}, entries: rows.entry || {},
    windows: rows.window || {}, picks: rows.pick || {}, feedback: rows.feedback || {},
    src: rows.src?.src, field: rows.field?.field?.list || [], fieldOut: live(rows.fieldOut),
    truth: rows.truth || {}, // a replay's scores still to come. Never sent to a phone.
  };
}
async function loadConfig(store) {
  const c = await store.load('config');
  return { rules: mergeRules(c.settings?.rules), courses: mergeCourses(c.course) };
}
const saveSession = (store, w) => store.put('index', 'session', w.id, w.session);
const saveEntry = (store, w, e) => { w.entries[e.id] = e; return store.put(w.id, 'entry', e.id, e); };

// A replay's scores follow from the clock alone, so they are worked out for each request and never saved.
function replayScores(w, now) {
  for (const g of Object.values(w.golfers)) for (const { hole, strokes, after } of w.truth[g.id] || []) if (g.tee + after <= now) w.scores[`${g.id}:${hole}`] = { strokes, at: g.tee + after };
}
async function finishReplay(w, store, now) {
  if (!E.allDone(w)) return;
  Object.assign(w.session, { status: 'final', finalAt: now });
  await saveSession(store, w);
}

// Work that is due because time has passed. Any phone's request can trigger it, and running it twice is harmless.
async function tick(w, { store, now, rng }) {
  if (w.session.replay) replayScores(w, now);
  if (w.session.status !== 'open') return;
  if (w.session.replay) await finishReplay(w, store, now);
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

function view(w, me, keeper, now, prior) {
  const S = w.session, B = w.rules.birdiesNext;
  const started = now >= S.firstTee || S.status !== 'open';
  const ids = E.tracked(w), limit = E.searchLimit(w);
  const golfers = Object.values(w.golfers).sort((a, b) => a.rank - b.rank).map((g) => {
    const r = E.recorded(w, g), i = E.firstSafe(w, g, now);
    return {
      id: g.id, name: g.name, group: g.group, rank: g.rank, tee: g.tee, start: g.start, champ: g.champ, out: g.out, feat: E.featured(g), tracked: ids.has(g.id), shut: E.unscored(w, g, now, ids) || undefined,
      teed: E.teedOff(w, g, now), strokes: r.map((x) => x.strokes), toPar: r.reduce((a, x) => a + x.toPar, 0), lastAt: r.at(-1)?.at,
      safeHole: i > 17 ? null : E.playOrder(g.start)[i], holesLeft: Math.max(0, 18 - i), trapOk: E.trapOpen(w, g, now),
      swapBy: g.out && !g.out.teed ? E.swapDeadline(w, g) : undefined,
    };
  });
  const board = E.leaderboard(w).map(({ e, s, rank, tied }) => ({
    id: e.id, name: e.name, rank, tied, late: !!e.late, lateGame: !!e.lateGame, me: e.id === me, total: money(s.total),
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
  const Ch = w.rules.champion, champGone = e?.champ && w.fieldOut[E.sameName(e.champ.g)];
  const champTee = champGone && w.field.find((f) => E.sameName(f.name) === E.sameName(e.champ.g))?.tee;
  const champSwapBy = champGone && champGone.at < champTee ? Math.max(champTee, champGone.at + w.rules.swapMin * MIN) : null;
  const out = {
    champion: Ch.on ? {
      prior, points: Ch.pays[S.round], pays: Ch.pays, out: !!champGone, swapBy: champSwapBy > now ? champSwapBy : null,
      field: S.status === 'open' && (now < S.closes || champSwapBy > now) ? w.field.filter((f) => !w.fieldOut[E.sameName(f.name)]).map((f) => f.name) : [],
    } : null,
    id: w.id, session: { ...S, rules: undefined }, rules: w.rules, golfers, board, next, searchLimit: limit, low: lr.low, lowIds: lr.ids,
    lateStart: started && now < S.closes ? money(E.lateStart(w)) : null,
    lateGameFrom: E.lateGameFrom(w),
    window: cur ? {
      id: cur.id, opened: cur.opened, closes: cur.closes, mine: e ? w.picks[`${cur.id}:${e.id}`]?.g ?? null : null,
      canPick: !!e && (!e.late || cur.opened > e.at),
      offers: cur.offers.map((o) => ({ ...o, locked: E.offerLocked(w, cur, o.g, now) })),
    } : null,
    me: e ? { ...e, contact: undefined, start: money(e.start), score: scoreView(E.scoreFan(w, e)), feedback: !!w.feedback[e.id] } : null,
  };
  if (keeper) {
    const fans = Object.values(w.entries).filter((x) => !x.removed);
    out.keeper = {
      allDone: E.allDone(w),
      fans: fans.map((x) => ({ id: x.id, name: x.name, at: x.at, late: !!x.late, lateGame: !!x.lateGame, tookSec: x.tookSec })),
      feedback: Object.values(w.feedback), field: w.field.map((f) => ({ ...f, out: !!w.fieldOut[E.sameName(f.name)] })),
      windows: wins.length, picks: Object.keys(w.picks).length,
    };
  }
  return out;
}

function championPick(w, c) {
  const k = E.sameName(c?.g), f = k && w.field.find((x) => E.sameName(x.name) === k);
  need(f, 'Pick who wins the tournament.');
  need(!w.fieldOut[k], `${f.name} has withdrawn. Pick someone else.`);
  return f.name;
}

const fan = {
  async enter(w, req, ctx) {
    const { store, now } = ctx, S = w.session;
    need(ctx.me, 'Open the game again.');
    need(S.status === 'open', 'Entry is not open.');
    if (asksEmail(w, ctx) && !w.entries[ctx.me]) {
      need(now < S.closes, 'Entry has closed for this session.');
      const before = ctx.me;
      await claimEmail(w, req, ctx);
      if (ctx.me !== before && w.entries[ctx.me]) return; // their first phone has already entered, so keep those picks
    }
    const id = ctx.me;
    const old = w.entries[id];
    need(!old?.removed, 'This entry was removed by the scorekeeper.');
    const late = now >= S.firstTee, from = E.lateGameFrom(w), lateGame = from != null && now >= from;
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
    let champ = null;
    if (w.rules.champion.on) {
      const prior = await earlierPick(w, id, store);
      if (req.champ?.keep) need(prior, 'Pick who wins the tournament.');
      else {
        const g = championPick(w, req.champ);
        const guess = req.champ?.guess;
        need(Number.isInteger(guess) && guess >= -50 && guess <= 30, 'Guess the winning score.');
        // Changing the golfer or the guess is a new pick, so it gets a new time.
        champ = { g, guess, at: old?.champ && old.champ.g === g && old.champ.guess === guess ? old.champ.at : now };
      }
    }
    const took = Number(req.tookSec);
    await saveEntry(store, w, {
      id, name, late, ...(lateGame ? { lateGame } : {}), start: late ? E.lateStart(w) : Math.round(w.rules.start * 100),
      team: p.team.map((g) => ({ g, from: late ? E.firstSafe(w, w.golfers[g], now) : 0 })),
      wgl: p.wgl, trap: p.trap, guess: p.guess, champ, at: old?.at ?? now,
      tookSec: old?.tookSec ?? (took > 0 && took < 36000 ? Math.round(took) : null),
    });
  },
  // A second phone, proved with the code shown on the first one.
  async link(w, req, ctx) {
    const email = cleanEmail(req.email), people = await ctx.store.load('people');
    const owner = email && people.email?.[await emailKey(email)]?.fan;
    need(owner && canon(w.alias, await fanId(req.other)) === owner, 'That code doesn’t go with that email.');
    if (owner !== ctx.me) await linkPhone(w, ctx, owner);
  },
  async pick(w, req, ctx) {
    const { store, now } = ctx;
    const e = w.entries[ctx.me];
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
  async swap(w, req, ctx) {
    const { store, now } = ctx;
    const e = w.entries[ctx.me], out = w.golfers[req.out], g = w.golfers[req.in];
    need(e && !e.removed && w.session.status === 'open', 'Enter the session first.');
    need(out?.out && !out.out.teed && e.team.some((s) => s.g === out.id), 'That golfer does not need a swap.');
    need(now < E.swapDeadline(w, out), 'The time to swap has passed.');
    need(g && g.group === out.group && E.canReplace(w, e, g, now), 'Pick a golfer from the same group who has not teed off.');
    await saveEntry(store, w, E.applySwap(e, out.id, g.id, now, false));
  },
  // Only for a champion pick who withdrew before teeing off.
  async champion(w, req, ctx) {
    const { store, now } = ctx;
    const e = w.entries[ctx.me], gone = e?.champ && w.fieldOut[E.sameName(e.champ.g)];
    need(e && !e.removed && w.session.status === 'open' && gone, 'Your champion pick is locked.');
    const tee = w.field.find((f) => E.sameName(f.name) === E.sameName(e.champ.g)).tee;
    need(gone.at < tee && now < Math.max(tee, gone.at + w.rules.swapMin * MIN), 'The time to choose again has passed.');
    await saveEntry(store, w, { ...e, champ: { ...e.champ, g: championPick(w, { g: req.golfer }), at: now } });
  },
  async feedback(w, req, ctx) {
    const { store, now } = ctx;
    const e = w.entries[ctx.me];
    need(e && w.session.status === 'final', 'You can answer after the session is final.');
    const f = { name: e.name, helped: !!req.helped, again: Math.min(5, Math.max(1, Math.round(Number(req.again)) || 1)), text: str(req.text, 500), at: now };
    await store.put(w.id, 'feedback', e.id, f); w.feedback[e.id] = f;
  },
};

async function setFieldOut(store, w, name, at) {
  const k = E.sameName(name);
  if (!w.fieldOut[k] === !at) return;
  await store.put(w.id, 'fieldOut', k, at ? { at } : false);
  if (at) w.fieldOut[k] = { at }; else delete w.fieldOut[k];
}

const keeper = {
  async score(w, req, { store, now }) {
    need(!w.session.replay, 'A replay runs by itself.');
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
    need(!w.session.replay, 'A replay runs by itself.');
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
    await setFieldOut(store, w, g.name, g.out && !g.out.teed ? now : null);
  },
  // A golfer who is in the tournament but not on the card. It matters only to champion picks.
  async fieldOut(w, req, { store, now }) {
    const f = w.field.find((x) => x.name === req.name);
    need(f && w.session.status === 'open', 'Golfer not found.');
    need(!Object.values(w.golfers).some((g) => E.sameName(g.name) === E.sameName(f.name)), 'He is on the card. Mark him out there.');
    await setFieldOut(store, w, f.name, req.undo ? null : now);
  },
  async delay(w, req, { store, now }) {
    need(!w.session.replay, 'A replay runs by itself.');
    const m = Number(req.minutes), S = w.session;
    need(S.status === 'open' && Number.isInteger(m) && m !== 0 && Math.abs(m) <= 720, 'Give the delay in minutes.');
    const later = Object.values(w.golfers).filter((g) => !g.out && !E.teedOff(w, g, now));
    await many(later, (g) => { g.tee = Math.max(now, g.tee + m * MIN); return store.put(w.id, 'golfer', g.id, g); });
    if (w.field.length) {
      w.field = w.field.map((f) => (f.tee > now ? { ...f, tee: Math.max(now, f.tee + m * MIN) } : f));
      await store.put(w.id, 'field', 'field', { list: w.field });
    }
    if (now < S.firstTee) S.firstTee = Math.max(now, S.firstTee + m * MIN);
    if (now < S.lastTee) S.lastTee = Math.max(now, S.lastTee + m * MIN);
    S.closes += m * MIN; S.delayMin = (S.delayMin || 0) + m;
    await saveSession(store, w);
  },
  async suspend(w, req, { store, now }) {
    need(!w.session.replay, 'A replay runs by itself.');
    need(w.session.status === 'open', 'This session is not running.');
    w.session.suspended = !!req.on;
    if (!req.on) w.session.resumedAt = now;
    await saveSession(store, w);
  },
  // A replay waits for everyone, so its start can be moved until it begins.
  async startIn(w, req, { store, now }) {
    const S = w.session, m = Number(req.minutes);
    need(S.replay && S.status === 'open' && now < S.firstTee, 'It has already started.');
    need(m >= 0.25 && m <= 240, 'Start it within 4 hours.');
    const by = now + m * MIN - S.firstTee;
    await many(Object.values(w.golfers), (g) => { g.tee += by; return store.put(w.id, 'golfer', g.id, g); });
    S.firstTee += by; S.lastTee += by; S.closes += by;
    delete S.replay.hold;
    await saveSession(store, w);
  },
  async publish(w, req, { store, now }) {
    need(w.session.status === 'draft', 'Already open.');
    need(now < w.session.closes, 'That session is in the past.');
    w.session.status = 'open'; // its rules are locked from here on
    await saveSession(store, w);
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
  // For a player who lost their first phone. Check who they are before using it.
  async letIn(w, req, { store, now }) {
    const email = (await store.load('people')).fan?.[req.fan]?.email;
    need(email, 'That player has no email.');
    await store.put('people', 'open', await emailKey(email), { until: now + 30 * MIN });
  },
  async removeFan(w, req, { store }) {
    const e = w.entries[req.fan];
    need(e, 'Fan not found.');
    await saveEntry(store, w, { ...e, removed: true });
  },
};

// Saves many rows, 20 at a time.
async function many(list, f) { for (let i = 0; i < list.length; i += 20) await Promise.all(list.slice(i, i + 20).map(f)); }

// Builds cards from a pasted list. keep = the session id each part should be saved under, when remaking a draft.
async function build(src, { rules, courses }, store, now, rng, keep) {
  const course = courses[src.course];
  need(course, 'Choose the course.');
  const { errors, sessions } = buildSessions(src, rules, course);
  need(!errors.length, errors.slice(0, 6).join('\n'));
  const jobs = [];
  for (const s of sessions) {
    if (keep && s.part !== keep.part) continue;
    const id = keep?.id || `${src.date}-${s.part}-${Math.floor(rng() * 36 ** 4).toString(36).padStart(4, '0')}`;
    jobs.push(async () => {
      const old = (await store.load(id)).golfer || {};
      await many([...new Set([...Object.keys(old), ...Object.keys(s.golfers)])], (k) => store.put(id, 'golfer', k, s.golfers[k] || false));
      await store.put(id, 'src', 'src', src);
      await store.put(id, 'field', 'field', { list: s.field });
      await store.put('index', 'session', id, { ...s.session, id, event: src.event, createdAt: now });
    });
  }
  return jobs;
}
const drafts = async (store) => Object.values((await store.load('index')).session || {}).filter((s) => s.status === 'draft' && !s.hidden);
// Sessions that aren't open yet follow the new settings. If one can't, nothing is saved.
async function remake(config, { store, now, rng }) {
  const jobs = [];
  for (const d of await drafts(store)) jobs.push(...await build((await store.load(d.id)).src.src, config, store, now, rng, d));
  return jobs;
}

// Scorekeeper actions that belong to no single session.
const office = {
  async create(req, { store, now, rng }) {
    const name = str(req.event, 40);
    need(name.length >= 3, 'Name the tournament.');
    const event = `${String(req.date).slice(0, 4)}-${E.sameName(name)}`.slice(0, 60);
    const src = { text: String(req.text || '').slice(0, 30000), date: req.date, round: Number(req.round), split: !!req.split, course: String(req.course), event };
    const jobs = await build(src, await loadConfig(store), store, now, rng);
    if (!(await store.load('index')).event?.[event]) await store.put('index', 'event', event, { id: event, name });
    for (const j of jobs) await j();
  },
  async forgetEmails(req, { store }) {
    const people = await store.load('people');
    for (const kind in people) for (const key in people[kind]) if (people[kind][key]) await store.put('people', kind, key, false);
  },
  // Loads one past session that can be replayed.
  async savePast(req, { store }) {
    need(checkPast(req.past), 'That past session is not complete.');
    await store.put('replay', 'past', req.past.id, req.past);
  },
  async replay(req, { store, now, rng }) {
    const past = (await store.load('replay')).past?.[req.past], minutes = Number(req.minutes);
    // With no start time it waits for the scorekeeper to tap Start.
    const hold = req.wait == null, wait = hold ? 720 : Number(req.wait);
    need(past, 'Choose a session to replay.');
    need(LENGTHS.includes(minutes), 'Choose how long it lasts.');
    need(hold || (wait >= 1 && wait <= 240), 'Start it 1 to 240 minutes from now.');
    const { rules, courses } = await loadConfig(store);
    const r = makeReplay(past, rules, courses[past.course], { minutes, begins: now + wait * MIN, realNames: !!req.realNames }, rng);
    need(!r.errors.length, r.errors.join('\n'));
    if (hold) r.session.replay.hold = true;
    const id = `replay-${Math.floor(now / 1000).toString(36)}-${Math.floor(rng() * 36 ** 4).toString(36).padStart(4, '0')}`;
    await many(Object.entries(r.golfers).flatMap(([k, g]) => [['golfer', k, g], ['truth', k, r.truth[k]]]), (x) => store.put(id, ...x));
    await store.put('index', 'session', id, { ...r.session, id, createdAt: now });
    return id;
  },
  async saveRules(req, ctx) {
    const { error, rules } = checkRules(req.rules || {});
    need(!error, error);
    const jobs = await remake({ ...await loadConfig(ctx.store), rules }, ctx);
    await ctx.store.put('config', 'settings', 'rules', changes(rules));
    for (const j of jobs) await j();
  },
  async saveCourse(req, ctx) {
    const { error, course } = checkCourse(req.course);
    need(!error, error);
    const config = await loadConfig(ctx.store);
    config.courses[course.id] = course;
    const jobs = await remake(config, ctx);
    await ctx.store.put('config', 'course', course.id, course);
    for (const j of jobs) await j();
  },
  async settle(req, { store, now }) {
    const ev = (await store.load('index')).event?.[req.event];
    need(ev, 'Tournament not found.');
    if (req.undo) return store.put('index', 'event', ev.id, { ...ev, winner: null, score: null, settledAt: null });
    const winner = str(req.winner, 40), score = req.score;
    need(winner, 'Choose the winner.');
    need(Number.isInteger(score) && score >= -50 && score <= 30, 'Enter the winning score to par, such as -17.');
    await store.put('index', 'event', ev.id, { ...ev, winner, score, settledAt: now });
  },
};

// Every Tournament Champion pick made in one tournament. An entry that kept its earlier pick has none of its own.
async function championPicks(eventId, index, store, now) {
  const list = Object.entries(index.session || {}).filter(([, s]) => s.event === eventId && !s.hidden && !['draft', 'cancelled'].includes(s.status) && s.rules.champion.on);
  const picks = (await Promise.all(list.map(async ([id, s]) => Object.values((await store.load(id)).entry || {}).filter((e) => e.champ && !e.removed)
    .map((e) => ({ fan: e.id, name: e.name, golfer: e.champ.g, guess: e.champ.guess, at: e.champ.at, round: s.round, session: s.name, sid: id, points: s.rules.champion.pays[s.round], locked: now >= s.firstTee }))))).flat();
  return { picks, live: list.some(([, s]) => s.rules.champion.live) };
}
// The live pick this fan already has from another session of the tournament, which they can keep.
async function earlierPick(w, id, store) {
  if (!w.rules.champion.on || !w.rules.champion.live || !id) return null;
  const { picks } = await championPicks(w.session.event, await store.load('index'), store, 0);
  const p = E.livePicks(picks.filter((x) => x.fan === id && x.sid !== w.id))[id];
  return p ? { golfer: p.golfer, guess: p.guess, points: p.points, round: p.round, here: w.field.some((f) => E.sameName(f.name) === E.sameName(p.golfer)) && !w.fieldOut[E.sameName(p.golfer)] } : null;
}

// The Tournament Champion board gathers picks from every session of one tournament.
async function champions(eventId, index, store, me, isK, now) {
  const ev = index.event?.[eventId];
  if (!ev) return null;
  const { picks: all, live } = await championPicks(eventId, index, store, now);
  const liveNow = E.livePicks(all), counts = (p) => !live || liveNow[p.fan] === p, picks = all.filter(counts);
  const result = ev.settledAt ? { winner: ev.winner, score: ev.score } : null;
  const people = isK ? (await store.load('people')).fan || {} : {};
  const show = ({ fan: f, sid, ...p }) => ({ ...p, me: f === me, ...(isK ? { contact: people[f]?.email } : {}) });
  const votes = {};
  for (const p of picks) if (p.locked) votes[p.golfer] = (votes[p.golfer] || 0) + 1;
  return {
    id: ev.id, name: ev.name, result, fans: new Set(picks.map((p) => p.fan)).size,
    mine: all.filter((p) => p.fan === me).sort((a, b) => a.at - b.at).map((p) => ({ ...show(p), counts: counts(p) })), live,
    votes: Object.entries(votes).sort((a, b) => b[1] - a[1]).slice(0, 10), board: E.championBoard(picks, result).map(show),
  };
}

// A replay is over a minute after its last score, even if no phone was open to see it. It leaves the list two hours later.
const endOf = (s) => s.firstTee + (s.replay.minutes + 1) * MIN;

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
    const global = kAct && Object.hasOwn(office, kAct);
    const made = global ? await office[kAct](req, ctx) : null;
    let detail = null;
    if (req.session) {
      const w = await open(ctx.store, req.session);
      need(isK || (w.session.status !== 'draft' && !w.session.hidden), 'Session not found.');
      await tick(w, ctx);
      ctx.me = req.code ? canon(w.alias, await fanId(req.code)) : null;
      const table = kAct ? keeper : fan, name = kAct || act;
      if (name !== 'state' && !global) {
        need(Object.hasOwn(table, name), 'Unknown action.');
        await table[name](w, req, ctx);
      }
      const me = ctx.me;
      const choosing = w.session.status === 'open' && ctx.now < w.session.closes;
      detail = view(w, me, isK, ctx.now, choosing ? await earlierPick(w, me, ctx.store) : null);
      if (isK || (choosing && !detail.me && asksEmail(w, ctx))) {
        const people = (await ctx.store.load('people')).fan || {};
        if (isK) for (const f of detail.keeper.fans) f.email = people[f.id]?.email;
        detail.needEmail = choosing && !detail.me && asksEmail(w, ctx) && !people[me];
      }
    }
    const index = await ctx.store.load('index');
    const sessions = Object.entries(index.session || {}).filter(([, s]) => !s.hidden && (isK || s.status !== 'draft') && !(s.replay && ctx.now > endOf(s) + 120 * MIN))
      .map(([id, s]) => ({ id, name: s.name, date: s.date, firstTee: s.firstTee, closes: s.closes, status: s.replay && s.status === 'open' && ctx.now > endOf(s) ? 'final' : s.status, round: s.round, hold: !!s.replay?.hold, eventId: s.event, event: s.replay ? 'A real past session in fast-forward' : index.event?.[s.event]?.name, replay: !!s.replay, course: s.rules.course.name }))
      .sort((a, b) => a.firstTee - b.firstTee);
    const out = { ok: true, now: ctx.now, sessions, detail, ...(act === 'keeper.replay' ? { made } : {}) };
    if (detail && detail.champion && req.champions) out.champions = await champions(detail.session.event, index, ctx.store, ctx.me, isK, ctx.now);
    if (isK && req.config) {
      out.config = await loadConfig(ctx.store);
      out.pasts = Object.values((await ctx.store.load('replay')).past || {}).map((p) => p.id);
      out.events = Object.values(index.event || {}).map((x) => x.name);
    }
    return out;
  } catch (err) {
    if (err instanceof Oops) return { ok: false, now: ctx.now, error: err.message, ...(err instanceof NeedCode ? { need: 'code' } : {}) };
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
