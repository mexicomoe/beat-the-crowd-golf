// The scoring rules, with no clock, network or screen. Times are milliseconds.
// Strokes are counted in whole hundredths so 0.1 + 0.2 problems can't happen.
export const MIN = 60000;
const c = (x) => Math.round(x * 100);

export const playOrder = (start) => Array.from({ length: 18 }, (_, i) => ((start - 1 + i) % 18) + 1);

// A golfer's recorded holes, in play order. Stops at the first gap.
export function recorded(w, g) {
  const out = [];
  for (const hole of playOrder(g.start)) {
    const s = w.scores[`${g.id}:${hole}`];
    if (!s || s.strokes == null) break;
    out.push({ hole, strokes: s.strokes, toPar: s.strokes - w.rules.course.pars[hole - 1], at: s.at });
  }
  return out;
}

export function teedOff(w, g, at) {
  if (g.out) return g.out.teed;
  return g.tee <= at || recorded(w, g).length > 0;
}

// Position in play order (0 to 17, or 18+ when nothing is left) of the first hole that is safe to bet on.
export const firstSafe = (w, g, at) => (teedOff(w, g, at) ? recorded(w, g).length + 1 : 0);

export const isDone = (w, g) => !!g.out || recorded(w, g).length === 18;
export const featured = (g) => g.feat !== false;
// The golfers whose scores matter: the featured ones and any a fan has picked.
export function tracked(w) {
  const ids = new Set(Object.values(w.golfers).filter(featured).map((g) => g.id));
  for (const e of Object.values(w.entries)) if (!e.removed) for (const s of e.team) if (s.g) ids.add(s.g);
  return ids;
}
export const allDone = (w) => [...tracked(w)].every((id) => isDone(w, w.golfers[id]));
const total = (r) => r.reduce((a, x) => a + x.strokes, 0);

// The lowest round by a featured golfer.
export function lowRound(w) {
  let low = null, ids = [];
  for (const g of Object.values(w.golfers)) {
    const r = recorded(w, g);
    if (!featured(g) || g.out || r.length < 18) continue;
    const t = total(r);
    if (low === null || t < low) { low = t; ids = [g.id]; } else if (t === low) ids.push(g.id);
  }
  return { low, ids };
}

// Right when he finishes and no featured golfer shoots lower. A searched golfer can win it too.
export function wentLow(w, id, low = lowRound(w).low) {
  const g = w.golfers[id], r = recorded(w, g);
  return !g.out && r.length === 18 && (low == null || total(r) <= low);
}

export function trapResult(w, g) {
  const r = recorded(w, g).filter((x) => w.rules.trap.holes.includes(x.hole));
  const toPar = r.reduce((a, x) => a + x.toPar, 0);
  const done = r.length === w.rules.trap.holes.length;
  const keys = Object.keys(w.rules.trap.pays).map(Number);
  const k = Math.max(Math.min(...keys), Math.min(Math.max(...keys), toPar));
  return { done, played: r.length, toPar, value: done ? c(w.rules.trap.pays[k]) : 0 };
}

// The first of the tough holes this golfer plays. They don't have to be in a row.
export const trapStart = (w, g) => Math.min(...w.rules.trap.holes.map((h) => playOrder(g.start).indexOf(h)));
export const trapOpen = (w, g, at) => w.rules.on.trap && !g.out && firstSafe(w, g, at) <= trapStart(w, g);

export function birdieResult(w, win, golferId) {
  const o = win.offers.find((x) => x.g === golferId);
  const g = w.golfers[golferId];
  const s = w.scores[`${golferId}:${o.hole}`];
  if (!s || s.strokes == null) return { settled: isDone(w, g) || w.session.status === 'final', value: 0 };
  const toPar = s.strokes - w.rules.course.pars[o.hole - 1];
  const b = w.rules.birdiesNext;
  return { settled: true, toPar, value: toPar <= -2 ? c(b.eagle) : toPar === -1 ? c(b.birdie) : 0 };
}

// Full score for one fan. Who Goes Low is only paid once the session is final.
export function scoreFan(w, e) {
  const R = w.rules, final = w.session.status === 'final';
  const five = e.team.map((s) => {
    if (!s.g) return { g: null, toPar: 0, holes: 0, value: 0 };
    const r = recorded(w, w.golfers[s.g]).slice(s.from);
    const toPar = r.reduce((a, x) => a + x.toPar, 0);
    return { g: s.g, from: s.from, toPar, holes: r.length, value: R.on.lowFive ? Math.max(0, -toPar) * c(R.lowFivePerStroke) : 0 };
  });
  const trapG = e.trap && w.golfers[e.trap];
  const trap = trapG ? trapResult(w, trapG) : { done: true, played: 0, toPar: 0, value: 0 };
  let birdies = 0;
  const calls = [];
  for (const win of Object.values(w.windows)) {
    const p = w.picks[`${win.id}:${e.id}`];
    if (!p) continue;
    const r = birdieResult(w, win, p.g);
    birdies += r.value;
    calls.push({ win: win.id, g: p.g, hole: win.offers.find((o) => o.g === p.g).hole, ...r });
  }
  if (R.birdiesNext.limit != null) birdies = Math.min(birdies, c(R.birdiesNext.limit));
  const wgl = final && e.wgl && wentLow(w, e.wgl) ? c(R.whoGoesLow[w.golfers[e.wgl].group]) : 0;
  const lowFive = five.reduce((a, x) => a + x.value, 0);
  let total = e.start - wgl - lowFive - trap.value - birdies;
  if (R.floor != null) total = Math.max(total, c(R.floor));
  return { total, wgl, lowFive, trap, birdies, five, calls };
}

export function lateStart(w) {
  const base = c(w.rules.start);
  const on = Object.values(w.entries).filter((e) => !e.late && !e.removed);
  if (!on.length) return base;
  const avg = on.reduce((a, e) => { const s = scoreFan(w, e); return a + s.total + s.wgl; }, 0) / on.length;
  const s = Math.round(avg + c(w.rules.late.plus));
  return w.rules.late.neverAboveStart ? Math.min(base, s) : s;
}

// The late game is for fans who join after the last tee-off. It has its own ranking and its own prize.
// Returns when it begins, or null if entry closes first.
export function lateGameFrom(w) {
  const L = w.rules.late, tees = Object.values(w.golfers).filter((g) => featured(g) && (!g.out || g.out.teed)).map((g) => g.tee);
  const from = L.byCard ? Math.max(...tees) : w.session.lastTee;
  return L.ownGame && from < w.session.closes ? from : null;
}

// The main game first, then the late game. Ranks and ties are counted inside each game.
export function leaderboard(w) {
  const rows = Object.values(w.entries).filter((e) => !e.removed).map((e) => ({ e, s: scoreFan(w, e) }));
  return [...rankGame(w, rows.filter((r) => !r.e.lateGame)), ...rankGame(w, rows.filter((r) => r.e.lateGame))];
}
function rankGame(w, rows) {
  const final = w.session.status === 'final';
  const { low } = lowRound(w);
  const by = {
    guess: (a, b) => (low == null ? 0 : Math.abs(a.e.guess - low) - Math.abs(b.e.guess - low)),
    trap: (a, b) => b.s.trap.value - a.s.trap.value,
    birdies: (a, b) => b.s.birdies - a.s.birdies,
    entry: (a, b) => a.e.at - b.e.at,
  };
  rows.sort((a, b) => {
    let d = a.s.total - b.s.total;
    if (!final) return d || a.e.at - b.e.at;
    for (const k of w.rules.tiebreak) d = d || by[k](a, b);
    return d;
  });
  rows.forEach((r, i) => {
    r.tied = rows.some((x) => x !== r && x.s.total === r.s.total);
    r.rank = !final && i && rows[i - 1].s.total === r.s.total ? rows[i - 1].rank : i + 1;
  });
  return rows;
}

// Who Birdies Next: choose the golfers to offer right now. Returns [] when the window should be skipped.
export function birdieOffers(w, at, rng = Math.random) {
  const B = w.rules.birdiesNext, rate = w.rules.course.birdieRate;
  let list = [];
  if (!w.rules.on.birdies) return list;
  for (const g of Object.values(w.golfers)) {
    if (!featured(g) || g.out || !teedOff(w, g, at)) continue;
    const i = firstSafe(w, g, at);
    if (i > 17) continue;
    const r = recorded(w, g);
    const last = Math.max(r.length ? r[r.length - 1].at : g.tee, w.session.resumedAt || 0);
    if (B.staleAfterMin != null && at - last > B.staleAfterMin * MIN) continue;
    const hole = playOrder(g.start)[i];
    list.push({ g: g.id, hole, rate: rate[hole - 1], x: rng() });
  }
  if (list.length < B.minOffer) return [];
  list.sort((a, b) => a.rate - b.rate || a.x - b.x);
  const n = Math.min(B.offer, list.length);
  const sets = [];
  for (let j = 0; j + n <= list.length; j++) {
    const s = list.slice(j, j + n);
    sets.push({ s, spread: Math.round((s[n - 1].rate - s[0].rate) * 1e4), avg: Math.round(s.reduce((a, o) => a + o.rate, 0) * 1e4), x: rng() });
  }
  const near = sets.filter((s) => s.spread <= Math.round(B.maxSpread * 1e4));
  const best = near.length
    ? near.sort((a, b) => b.avg - a.avg || a.x - b.x)[0]
    : sets.sort((a, b) => a.spread - b.spread || a.x - b.x)[0];
  return best.s.map(({ g, hole }) => ({ g, hole }));
}

export function offerLocked(w, win, golferId, at) {
  if (at >= win.closes) return true;
  const g = w.golfers[golferId], o = win.offers.find((x) => x.g === golferId);
  return !!g.out || recorded(w, g).length >= playOrder(g.start).indexOf(o.hole);
}

// Withdrawals before the tee-off.
export const swapDeadline = (w, g) => Math.max(g.tee, g.out.at + w.rules.swapMin * MIN);
export const canReplace = (w, e, g, at) => !g.out && !teedOff(w, g, at) && !e.team.some((s) => s.g === g.id);

export function autoReplacement(w, e, gone, at) {
  const ok = Object.values(w.golfers).filter((g) => canReplace(w, e, g, at)).sort((a, b) => a.rank - b.rank);
  const same = ok.filter((g) => g.group === gone.group);
  for (const list of [same.filter(featured), same]) if (list.length) return list.find((g) => g.rank > gone.rank) || list[0];
  return ok.sort((a, b) => Math.abs(a.rank - gone.rank) - Math.abs(b.rank - gone.rank) || a.rank - b.rank)[0] || null;
}

export function applySwap(e, goneId, inId, at, auto) {
  return {
    ...e,
    team: e.team.map((s) => (s.g === goneId ? { g: inId, from: 0 } : s)),
    wgl: e.wgl === goneId ? inId : e.wgl,
    trap: e.trap === goneId ? inId : e.trap,
    swaps: [...(e.swaps || []), { out: goneId, in: inId, at, auto }],
  };
}

// Entry closes part way (normally half) from the first tee time to the expected finish, rounded down to the minute.
export function entryCloses(rules, tees, weekend) {
  const first = Math.min(...tees);
  const end = Math.max(...tees) + rules.finishAfterLastTeeMin[weekend ? 'weekend' : 'early'] * MIN;
  return Math.floor((first + (end - first) * rules.late.closesAtPercent / 100) / MIN) * MIN;
}

// How many searched golfers one fan may use. Scores load by themselves in a replay, so it has no limit.
export const searchLimit = (w) => (w.session.replay ? 99 : w.rules.field?.open ? w.rules.field.perFan ?? 99 : 0);
// With hand scoring, nobody has kept a searched golfer's score until a fan picks him.
export const unscored = (w, g, at, ids = tracked(w)) => !w.session.replay && !ids.has(g.id) && teedOff(w, g, at);

// Returns an error message, or null if the picks are allowed at this moment.
export function checkPicks(w, p, at, late) {
  const gs = (p.team || []).map((id) => w.golfers[id]);
  const need = w.rules.picks;
  const size = Object.values(need).reduce((a, b) => a + b, 0);
  if (gs.length !== size || gs.some((g) => !g) || new Set(p.team).size !== size) return `Pick ${size} different golfers.`;
  for (const k in need) if (gs.filter((g) => g.group === k).length !== need[k]) return `You need ${need[k]} from Group ${k}.`;
  const out = gs.find((g) => g.out);
  if (out) return `${out.name} has withdrawn. Pick someone else.`;
  const limit = searchLimit(w), extra = gs.filter((g) => !featured(g));
  if (extra.length > limit) return `You can use ${limit} searched ${limit === 1 ? 'golfer' : 'golfers'}. The rest must be featured.`;
  const ids = tracked(w), late0 = late && gs.find((g) => unscored(w, g, at, ids));
  if (late0) return `${late0.name} has teed off and isn't being scored. Pick someone else.`;
  const all = Object.values(w.golfers).filter((g) => featured(g) || (limit && !unscored(w, g, at, ids)));
  const canWgl = (g) => w.rules.on.goesLow && !g.out && (!late || !teedOff(w, g, at));
  if (p.wgl == null) {
    if (all.some(canWgl)) return 'Pick who goes low.';
  } else {
    if (!p.team.includes(p.wgl)) return 'Your Who Goes Low golfer must be one of your five.';
    if (!w.rules.on.goesLow) return 'There is no Who Goes Low pick this session.';
    if (!canWgl(w.golfers[p.wgl])) return `${w.golfers[p.wgl].name} has teed off. Pick another golfer to go low.`;
  }
  const canTrap = (g) => w.rules.on.trap && !g.out && (!late || trapOpen(w, g, at));
  if (p.trap == null) {
    if (all.some(canTrap)) return `Name your ${w.rules.trap.name} golfer.`;
  } else {
    if (!p.team.includes(p.trap)) return `Your ${w.rules.trap.name} golfer must be one of your five.`;
    if (!w.rules.on.trap) return `There is no ${w.rules.trap.name} pick this session.`;
    if (!canTrap(w.golfers[p.trap])) return `${w.golfers[p.trap].name} is too close to the ${w.rules.trap.name}. Pick another of your five.`;
  }
  const { min, max } = w.rules.guess;
  if (!Number.isInteger(p.guess) || p.guess < min || p.guess > max) return `Guess a whole number from ${min} to ${max}.`;
  return null;
}

// ---------- Tournament Champion: its own board, never part of a session score ----------
export const sameName = (s) => String(s ?? '').normalize('NFKD').replace(/ø/gi, 'o').replace(/æ/gi, 'ae').toLowerCase().replace(/[^a-z0-9]/g, '');

// Each fan's latest pick, by fan.
export function livePicks(picks) {
  const last = {};
  for (const p of picks) if (!last[p.fan] || p.at >= last[p.fan].at) last[p.fan] = p;
  return last;
}

// picks: [{ fan, name, golfer, guess, at, round, points }]. result: { winner, score } or null.
// Only one pick can pay: a fan's best correct one. With one live pick, pass in only the live ones.
export function championBoard(picks, result) {
  if (!result) return [];
  const miss = (p) => Math.abs(p.guess - result.score);
  const better = (a, b) => b.points - a.points || miss(a) - miss(b) || a.at - b.at;
  const best = {};
  for (const p of picks) if (sameName(p.golfer) === sameName(result.winner) && (!best[p.fan] || better(p, best[p.fan]) < 0)) best[p.fan] = p;
  return Object.values(best).sort(better).map((p, i) => ({ ...p, rank: i + 1, miss: miss(p) }));
}
