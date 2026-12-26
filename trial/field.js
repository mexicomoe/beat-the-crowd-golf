// Turns a pasted list of golfers into one or two sessions.
// One golfer per line: name, tee time, starting hole, rank (1 is best, blank if he has none).
// Rounds 2 to 4 also need his score to par so far. Put * in front of the defending champion.
import { entryCloses } from './engine.js';
import { sessionRules } from './settings.js';

// Milliseconds for a wall-clock time in the course's own time zone.
export function localTime(date, minutes, tz) {
  const [y, m, d] = date.split('-').map(Number);
  const want = Date.UTC(y, m - 1, d, 0, minutes);
  const shown = (t) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' })
      .formatToParts(t).map((x) => [x.type, Number(x.value)]));
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
  };
  let t = want - (shown(want) - want);
  return t - (shown(t) - want);
}

export function parseClock(s) {
  const m = /^\s*(\d{1,2}):(\d{2})\s*([ap])?\.?\s*m?\.?\s*$/i.exec(s || '');
  if (!m) return null;
  let h = Number(m[1]);
  if (h > 23 || Number(m[2]) > 59) return null;
  if (m[3]) h = (h % 12) + (/p/i.test(m[3]) ? 12 : 0);
  else if (h >= 1 && h <= 5) h += 12; // nobody tees off at 3 AM
  return h * 60 + Number(m[2]);
}

const num = (s) => (/^e$/i.test(s) ? 0 : /^[+-]?\d+(\.\d+)?$/.test(s) ? Number(s) : null);

// Fills the groups from the session's ranked golfers. From round 2, the session's leader is always on it.
function makeCard(list, rules, hasLeader) {
  const sorted = list.slice().sort((a, b) => a.rank - b.rank || a.score - b.score);
  const ids = Object.keys(rules.groups), last = ids.at(-1), second = ids[1] || last, above = ids.at(-2) || last;
  const groups = {}, from = {}, used = new Set();
  let at = 0;
  for (const k of ids) { at += rules.skips[k]; from[k] = at; at += rules.groups[k]; }
  const fill = (k) => {
    // From the group's first rank down. A short list is filled from the closest golfers above.
    const order = [...sorted.slice(from[k]), ...sorted.slice(0, from[k]).reverse()].filter((r) => !used.has(r));
    groups[k] = order.slice(0, rules.groups[k]).sort((a, b) => sorted.indexOf(a) - sorted.indexOf(b));
    for (const r of groups[k]) used.add(r);
  };
  const put = (k, r, keep) => { const i = groups[k].findLastIndex((x) => x !== keep); used.delete(groups[k][i]); groups[k][i] = r; used.add(r); };
  const best = Math.min(...sorted.map((r) => r.score));
  // A leader who isn't in the first two groups takes the last place in the second. The defending champion is always on too.
  const leader = hasLeader && best < 9999 ? sorted.find((r) => r.score === best) : null;
  for (const k of ids) {
    fill(k);
    if (k === second && leader && !used.has(leader)) put(k, leader);
  }
  const champ = sorted.find((r) => r.champ);
  if (champ && !used.has(champ)) put(sorted.indexOf(champ) < from[last] && groups[above].some((r) => r !== leader) ? above : last, champ, leader);
  return ids.flatMap((group) => groups[group].map((r) => ({ r, group, rank: sorted.indexOf(r) + 1 })));
}

// The whole field. The second group takes everyone the others don't. Each group features its best-rated golfers,
// and the leader and the defending champion are featured in place of the lowest-rated ones in their own group.
function makeField(list, rules, hasLeader) {
  const sorted = list.slice().sort((a, b) => a.rank - b.rank || a.score - b.score), N = sorted.length;
  const ids = Object.keys(rules.groups), big = ids[1] || ids[0], last = ids.length > 2 ? ids.at(-1) : null, n = {};
  for (const k of ids) if (k !== big) n[k] = k === last ? Math.max(rules.field.lastMin, Math.round(N / rules.field.lastShare)) : rules.groups[k];
  n[big] = N - Object.values(n).reduce((a, b) => a + b, 0);
  const best = Math.min(...sorted.map((r) => r.score)), leader = hasLeader && best < 9999 ? sorted.find((r) => r.score === best) : null;
  const must = [leader, sorted.find((r) => r.champ)].filter(Boolean), all = N <= Object.values(rules.groups).reduce((a, b) => a + b, 0);
  let at = 0;
  return ids.flatMap((group) => {
    const mine = sorted.slice(at, at += Math.max(0, n[group])), feat = mine.slice(0, rules.groups[group]);
    for (const r of must) if (mine.includes(r) && !feat.includes(r)) {
      const weakest = feat.findLastIndex((x) => !must.includes(x));
      if (weakest < 0) feat.push(r); else feat[weakest] = r;
    }
    return mine.map((r) => ({ r, group, rank: sorted.indexOf(r) + 1, feat: all || feat.includes(r) }));
  });
}

// req = { text, date, round: 1 to 4, split: true for a morning and an afternoon session }
export function buildSessions(req, allRules, course) {
  const errors = [], rows = [], tz = course.timezone, { date, round } = req;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '') || Number.isNaN(Date.parse(date))) return { errors: ['Choose the date.'], sessions: [] };
  if (![1, 2, 3, 4].includes(round)) return { errors: ['Choose the round.'], sessions: [] };
  const rules = sessionRules(allRules, course, round);
  String(req.text || '').split(/\r?\n/).forEach((line, i) => {
    if (!line.trim()) return;
    const p = line.split(/\t|,/).map((x) => x.trim().replace('\u2212', '-'));
    const champ = p[0].startsWith('*');
    const name = p[0].replace(/^\*\s*/, '').slice(0, 40);
    const mins = parseClock(p[1]), start = Number(p[2]), rank = p[3] ? Number(p[3]) : 9999, score = p[4] ? num(p[4]) : 9999;
    const bad = !name ? 'no name' : mins == null ? 'tee time not understood' : ![1, 10].includes(start) ? 'starting hole must be 1 or 10' : !Number.isInteger(rank) || rank < 1 ? 'rank must be a whole number, and 1 is best' : score == null ? 'score must be to par, such as -5' : null;
    if (bad) return errors.push(`Line ${i + 1} (${line.trim().slice(0, 40)}): ${bad}.`);
    if (rows.some((r) => r.name.toLowerCase() === name.toLowerCase())) return errors.push(`Line ${i + 1}: ${name} is listed twice.`);
    rows.push({ name, mins, start, rank, score, champ });
  });
  if (!rows.length && !errors.length) errors.push('Paste the list of golfers first.');
  if (rows.filter((r) => r.champ).length > 1) errors.push('Only one golfer can be marked * as defending champion.');
  if (round > 1 && rows.length && rows.every((r) => r.score === 9999) && !errors.length) errors.push('Add each golfer’s score to par after his rank, so the leader is on the card.');
  if (errors.length) return { errors, sessions: [] };

  const dayName = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][new Date(`${date}T12:00:00Z`).getUTCDay()];
  const cut = parseClock(rules.split.lastMorningTee);
  const parts = req.split
    ? [['am', `${dayName} morning`, rows.filter((r) => r.mins <= cut)], ['pm', `${dayName} afternoon`, rows.filter((r) => r.mins > cut)]]
    : [['day', dayName, rows]];
  const open = rules.field?.open, size = Object.values(rules.groups).reduce((a, b) => a + b, 0);
  // Everyone in the list can be picked as Tournament Champion, on the card or not.
  const field = rows.map((r) => ({ name: r.name, tee: localTime(date, r.mins, tz) })).sort((a, b) => a.name.localeCompare(b.name));
  const sessions = [];
  for (const [part, name, list] of parts) {
    if (!list.length) continue;
    if (!open && list.length < size) { errors.push(`${name} has ${list.length} golfers. It needs at least ${size}.`); continue; }
    const card = (open ? makeField : makeCard)(list, rules, round > 1);
    const short = Object.keys(rules.picks).find((k) => card.filter((x) => x.group === k).length < rules.picks[k]);
    if (short) { errors.push(`${name} has ${list.length} golfers, too few to fill Group ${short}.`); continue; }
    const golfers = {};
    card.forEach(({ r, group, rank, feat }, i) => {
      const id = `g${i + 1}`;
      golfers[id] = { id, name: r.name, group, rank, tee: localTime(date, r.mins, tz), start: r.start, champ: r.champ || undefined, ...(feat === false ? { feat } : {}) };
    });
    // Session times come from everyone who tees off in it, not only the golfers on the card.
    const tees = list.map((r) => localTime(date, r.mins, tz));
    sessions.push({ part, field, golfers, session: { date, round, part, name, firstTee: Math.min(...tees), lastTee: Math.max(...tees), closes: entryCloses(rules, tees, round >= 3), status: 'draft', rules } });
  }
  return { errors, sessions: errors.length ? [] : sessions };
}
