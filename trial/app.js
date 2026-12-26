import { API_URL, APP_URL } from './config.js';
import { COURSES, TYPICAL_BIRDIE } from './courses.js';
import { SECTIONS, TIEBREAKS, FIELDS, mergeRules, sessionRules, read } from './settings.js';

const RULES = sessionRules(mergeRules(), COURSES['pga-national'], 1);

const $ = (s) => document.querySelector(s);
const root = $('#app'), PRACTICE = new URLSearchParams(location.search).has('practice');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const mem = {
  get(k, d = null) { try { return JSON.parse(localStorage.getItem(`btc-trial:${k}`)) ?? d; } catch { return d; } },
  set(k, v) { if (!PRACTICE) try { localStorage.setItem(`btc-trial:${k}`, JSON.stringify(v)); } catch { /* storage off */ } },
};
function newCode() {
  const A = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';
  return [...crypto.getRandomValues(new Uint8Array(10))].map((x) => A[x % A.length]).join('');
}

// ---------- state ----------
const S = {
  view: 'home', tab: 'mine', data: null, detail: null, sid: mem.get('sid'), code: mem.get('code') || newCode(), key: mem.get('key'),
  form: null, sheet: null, setup: { event: '', course: 'pga-national', round: 1, split: true, date: '', text: '' }, queue: mem.get('queue', []), offline: false, busy: false, skew: 0, fb: { again: 0, text: '', helped: null },
};
mem.set('code', S.code);
let P = null, installer = null;
const link = /keeper=([\w-]+)/.exec(location.hash);
if (link) { S.key = link[1]; mem.set('key', S.key); history.replaceState(null, '', location.pathname + location.search); }
const now = () => (P ? P.now() : Date.now() + S.skew);
const keeper = () => S.view.startsWith('k');

// ---------- talking to the server ----------
async function api(req) {
  const body = { session: S.sid || undefined, code: S.code, ...req, ...(keeper() && S.key ? { key: S.key } : {}) };
  if (P) return P.call(body);
  const r = await fetch(API_URL, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify(body), signal: AbortSignal.timeout(12000) });
  if (!r.ok) throw new Error(`server ${r.status}`);
  return r.json();
}
let asked = 0, shown = 0;
function take(r, n) {
  if (r.now && !P) S.skew = r.now - Date.now();
  if (!r.ok || n < shown) return;
  shown = n; S.data = r;
  if (r.detail) { S.detail = r.detail; replay(); }
  if (r.champions) S.champs = r.champions;
  if (r.config) { S.cfg = r.config; S.events = r.events; S.pasts = r.pasts; }
}
async function refresh() {
  if (!P && !API_URL) return;
  const n = ++asked;
  try {
    const r = await api({ action: 'state', champions: S.tab === 'champ' || S.kTab === 'manage' });
    S.offline = false;
    if (!r.ok && /Session not found/.test(r.error)) { S.sid = null; S.detail = null; mem.set('sid', null); if (S.view !== 'home') go(keeper() ? 'k' : 'home'); }
    else if (!r.ok && keeper()) { toast(r.error); S.key = null; mem.set('key', null); go('home'); }
    take(r, n);
  } catch { S.offline = true; }
  draw(true);
}
// Sends one action. Returns true if the server accepted it.
async function send(action, x = {}, okMsg) {
  if (S.busy) return false;
  S.busy = true; draw();
  const n = ++asked;
  let good = false;
  try {
    const r = await api({ action, ...x });
    S.offline = false; good = r.ok; S.need = r.need; take(r, n);
    if (!r.ok) toast(r.error); else if (okMsg) toast(okMsg);
  } catch { S.offline = true; toast('No connection. Try again.'); }
  S.busy = false; draw();
  return good;
}

// ---------- scorekeeper's queue: taps are kept on the phone until the server has them ----------
function replay() {
  for (const q of S.queue) if (q.session === S.detail.id) paint(q);
}
function paint(q) {
  const g = S.detail.golfers.find((x) => x.id === q.golfer), i = order(g).indexOf(q.hole);
  if (q.strokes === null) g.strokes.length = Math.min(g.strokes.length, i); else if (i <= g.strokes.length) g.strokes[i] = q.strokes;
  if (q.strokes !== null && i === g.strokes.length - 1) g.lastAt = q.at;
  g.toPar = g.strokes.reduce((a, s, k) => a + s - par(order(g)[k]), 0);
}
function record(golfer, hole, strokes) {
  const q = { session: S.sid, golfer, hole, strokes, at: now() };
  S.queue.push(q); mem.set('queue', S.queue); paint(q); draw(); flush();
}
let flushing = false;
async function flush() {
  if (flushing || !S.queue.length || !S.key) return;
  flushing = true;
  while (S.queue.length) {
    const q = S.queue[0], n = ++asked;
    let r;
    try { r = await api({ action: 'keeper.score', key: S.key, ...q }); } catch { S.offline = true; draw(true); setTimeout(flush, 5000); break; }
    S.offline = false; S.queue.shift(); mem.set('queue', S.queue);
    if (!r.ok) toast(r.error);
    if (q.session === S.sid) take(r, n);
  }
  flushing = false; draw(true);
  if (!S.queue.length) refresh();
}

// ---------- words and numbers ----------
// People see times on their own phone's clock. Practice runs on the course's clock.
const tz = () => (P ? S.detail?.rules.course.timezone : undefined);
const clock = (t, name) => new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tz(), ...(name ? { timeZoneName: 'short' } : {}) });
const dayOf = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const rel = (n) => (n === 0 ? 'E' : n > 0 ? `+${n}` : `−${-n}`);
const two = (n) => n.toFixed(2);
const off = (n) => (n > 0 ? `<span class="num up">−${two(n)}</span>` : n < 0 ? `<span class="num down">+${two(-n)}</span>` : '<span class="num">0.00</span>');
const left = (t) => { const s = Math.max(0, Math.ceil((t - now()) / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const until = (t) => `<span data-until="${t}">${left(t)}</span>`;
const dur = (m) => (m < 1 ? `${Math.round(m * 60)} seconds` : m === 1 ? '1 minute' : `${m} minutes`);
const G = (id) => S.detail.golfers.find((g) => g.id === id);
const WORDS = ['none', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'];
const holesOf = (h) => `${h.slice(0, -1).join(', ')} and ${h.at(-1)}`;
const teamSize = (r) => Object.values(r.picks).reduce((a, b) => a + b, 0);
const toParWords = (n) => (n < 0 ? `${-n} under` : n > 0 ? `${n} over` : 'even par');
const nm = (id) => esc(G(id)?.name ?? 'No one');
const order = (g) => Array.from({ length: 18 }, (_, i) => ((g.start - 1 + i) % 18) + 1);
const par = (h) => S.detail.rules.course.pars[h - 1];
const status = (s) => {
  if (s.status === 'final') return ['Final', ''];
  if (s.status === 'cancelled') return ['Round cancelled. No winner.', ''];
  if (s.status === 'draft') return ['Not open yet', ''];
  if (s.hold || s.replay?.hold) return ['Open for picks. Not started yet.', 'live'];
  if (s.replay && now() < s.closes) return [now() < s.firstTee ? `Starts at ${clock(s.firstTee)}` : 'Playing now. You can still join.', 'live'];
  if (now() < s.firstTee) return [`Open for picks until ${clock(s.firstTee, true)}`, 'live'];
  if (now() < s.closes) return [`Playing now. Late entry until ${clock(s.closes, true)}`, 'live'];
  return ['Playing now. Entry is closed.', ''];
};
const where = (g) => (g.out ? (g.out.kind === 'DQ' ? 'Disqualified' : 'Withdrew') : g.strokes.length === 18 ? `${rel(g.toPar)}, finished` : g.strokes.length ? `${rel(g.toPar)} thru ${g.strokes.length}` : g.teed ? 'On his first hole' : S.detail.session.replay?.hold ? 'Not started' : `Tees off ${clock(g.tee)}`);

// ---------- frame ----------
function toast(text, act) {
  const t = $('#toast');
  t.innerHTML = `<span>${esc(text)}</span>${act ? `<button data-act="${act.act}">${esc(act.label)}</button>` : ''}`;
  t.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), act ? 7000 : 4500);
}
const btn = (act, label, cls = '', x = '') => `<button class="btn ${cls}" data-act="${act}" ${x} ${S.busy ? 'disabled' : ''}>${label}</button>`;
function page(title, sub, body, { back, nav = '', right = '' } = {}) {
  return `${P ? practiceBar() : ''}<header>${back ? `<button class="back" data-act="${back}" aria-label="Back">‹</button>` : ''}<h1>${esc(title)}${sub ? `<small>${esc(sub)}</small>` : ''}</h1>${right}</header>
  ${S.offline ? '<div class="off" role="alert">No connection. Showing the last scores we got.</div>' : ''}<main>${body}</main>${nav}`;
}
let last = '', lastView = '', down = false, waiting = false;
function draw(quiet) {
  // A background update must not swallow a tap in progress or a word being typed.
  if (quiet && (down || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName))) { waiting = true; return; }
  waiting = false;
  const html = (VIEWS[S.view] || VIEWS.home)();
  if (html === last) return;
  const id = `${S.view}/${S.tab}/${S.form?.step}/${S.sheet?.g}`, y = $('main')?.scrollTop || 0;
  const a = document.activeElement, sel = a?.dataset?.act ? `[data-act="${a.dataset.act}"]${a.dataset.v ? `[data-v="${CSS.escape(a.dataset.v)}"]` : ''}` : null;
  root.innerHTML = last = html;
  if (id === lastView) { $('main').scrollTop = y; if (sel) root.querySelector(sel)?.focus({ preventScroll: true }); }
  lastView = id;
}
function go(view) { S.view = view; S.sheet = null; draw(); }

function practiceBar() {
  const x = S.busy ? 'disabled' : '', k = keeper();
  return `<div class="bar"><span>Practice ${clock(now())}</span>${k
    ? `<button data-act="skip" data-v="5" ${x}>+5 min</button><button data-act="auto" ${x}>Auto: ${P.auto ? 'on' : 'off'}</button><button data-act="toFan">Player</button>`
    : `<button data-act="nextWin" ${x}>Next pick</button><button data-act="skip" data-v="60" ${x}>+1 hr</button><button data-act="toKeeper">Scorekeeper</button>`}</div>`;
}

// ---------- player screens ----------
const VIEWS = {
  home() {
    const list = S.data?.sessions || [], ios = /iPhone|iPad/.test(navigator.userAgent), alone = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
    let b = `<h2>Pick your golfers. Lowest score wins.</h2><p>You start at ${RULES.start}. Good calls take strokes off.</p>`;
    if (!P && !API_URL) b += `<div class="card"><h3>Not open yet</h3><p>Real sessions open soon. Until then, play a practice round with made-up golfers.</p></div>`;
    else if (!P && !S.data) b += `<p class="muted">${S.offline ? '' : 'Loading sessions…'}</p>`;
    else if (!list.length) b += `<div class="card"><h3>No sessions yet</h3><p>They open once tee times come out.</p></div>`;
    if (!P && API_URL && !alone && (installer || ios)) b += `<div class="card"><h3>Do this first: put the game on your home screen</h3>${installer ? btn('install', 'Add to home screen', 'alt') : '<p>Tap the Share button, then “Add to Home Screen.” Open the game from there and make your picks in it.</p>'}</div>`;
    for (const s of list) {
      const [t, c] = status(s);
      b += `<div class="card"><h3>${esc(s.name)}, ${dayOf(s.date)}</h3><p class="muted">${esc(s.event)}, ${esc(s.course)}</p><p class="tag ${c}">${t}</p>${btn('open', s.status === 'open' && now() < s.closes ? 'Play' : 'See the leaderboard', c ? '' : 'alt', `data-v="${esc(s.id)}"`)}</div>`;
    }
    b += btn('rules', 'How to play', 'alt');
    if (!P) b += btn('practice', 'Play a practice round', API_URL ? 'alt' : '');
    if (!P && API_URL) b += '<button class="link" data-act="codeSheet">I already entered on another phone</button>';
    if (S.sheet?.g === 'code') b += `<div class="card"><label for="code">Type the code from your other phone</label><input id="code" data-in="codeText" autocapitalize="characters" autocomplete="off" maxlength="14" value="${esc(S.sheet.text)}">${btn('useCode', 'Use this code')}</div>`;
    if (S.key && !P) b += btn('toKeeper', 'Scorekeeper', 'alt');
    return page('Beat the Crowd Golf', '2027 trial', b);
  },
  rules() {
    const r = S.detail?.rules || RULES, B = r.birdiesNext, on = r.on, ks = Object.keys(r.picks), five = WORDS[teamSize(r)], T = r.trap, v = (k) => r.trap.pays[k];
    const pays = ks.map((k) => `${r.whoGoesLow[k]} for Group ${k}`).join(', ');
    const change = (x) => (x > 0 ? `takes off ${x}` : x < 0 ? `adds ${-x}` : 'changes nothing');
    const li = (ok, t) => (ok ? `<li>${t}</li>` : '');
    return page('How to play', '', `<p><b>You start at ${r.start}. Good calls take strokes off. Lowest score wins.</b> Each session is its own game.</p>
    <h3>Make your picks</h3><ol>${li(on.goesLow, `<b>Who Goes Low?</b> Pick a golfer to shoot the lowest 18-hole score this session. You’re right if he finishes and no featured golfer beats him. If you’re right, take strokes off: ${pays}. He joins your ${five}.`)}
    <li><b>Fill your ${five}.</b> ${ks.map((k) => `${WORDS[r.picks[k]]} from Group ${k}`).join(', ').replace(/^./, (x) => x.toUpperCase())}.${r.field?.open ? ' You see the featured golfers first. Search to find anyone else.' : ''}</li>${li(on.trap, `<b>Name your ${esc(T.name)} golfer.</b> Choose one of your ${five}.`)}<li><b>Guess the lowest score.</b> This only breaks ties.</li></ol>
    <h3>Then watch</h3><ul>${li(on.lowFive, `<b>Low ${five.replace(/^./, (x) => x.toUpperCase())}:</b> each of your ${five} takes off ${r.lowFivePerStroke} for every stroke he finishes under par. Over par costs nothing.`)}
    ${li(on.trap, `<b>The ${esc(T.name)}:</b> your golfer’s score on holes ${holesOf(T.holes)} counts. Par ${change(v(0))}. 1 under ${change(v(-1))}. <b>1 over ${change(v(1))}.</b>`)}
    ${li(on.birdies, `<b>Who Birdies Next?</b> Every ${dur(B.everyMin)}, pick one of ${WORDS[B.offer]} golfers. A birdie takes off ${B.birdie}. An eagle takes off ${B.eagle}.`)}</ul>
    ${r.champion.on ? `<h3>Tournament Champion</h3><p>Pick who wins the tournament. ${r.champion.live ? 'You have one pick. Keep it when you play again, or switch and take that round’s points.' : 'You pick each time you enter a session, and only your best right pick counts.'} It has its own board and never changes your score. The right pick is worth ${[1, 2, 3, 4].map((k) => `${r.champion.pays[k]} in round ${k}`).join(', ')}. Ties go to the closest guess of the winning score, then the earliest pick.</p>` : ''}
    <h3>Got here late?</h3><p>You start near the average score of the fans already playing. Your golfers start at even par, whatever they have done so far. ${r.late.ownGame ? 'If you join after the last tee-off, you play in the late game, only against other late fans. ' : ''}Entry closes ${r.late.closesAtPercent === 50 ? 'halfway' : `${r.late.closesAtPercent}% of the way`} through the session.</p>
    <h3>Your golfer withdrew?</h3><p>If he hasn’t teed off, swap him. If he has, you keep what he earned.</p>`, { back: 'back' });
  },
  enter() {
    const D = S.detail, F = S.form, late = now() >= D.session.firstTee, need = D.rules.picks, gs = D.golfers.filter((g) => !g.out);
    const wglOpen = gs.filter((g) => !late || !g.teed), trapAny = gs.some((g) => !late || g.trapOk);
    const groups = (note) => Object.keys(need).map((k) => {
      const all = gs.filter((g) => g.group === k), some = [...all.filter((g) => !g.feat && F.team.includes(g.id)), ...all.filter((g) => g.feat)], more = D.searchLimit > 0 && some.length < all.length;
      return `<div class="group">Group ${k}<span>${note(k)}</span></div><div class="golfers">${(F.all === k ? all : some).map((g) => tile(g)).join('')}</div>${more || F.all === k ? `<button class="link" data-act="allIn" data-v="${k}">${F.all === k ? 'Show fewer' : `See all ${all.length} in Group ${k}`}</button>` : ''}`;
    }).join('');
    const search = D.searchLimit > 0 && gs.some((g) => !g.feat) ? `<label for="find">Want someone else? Search all ${gs.length} golfers</label><input id="find" data-in="find" type="search" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="Type a name" value="${esc(F.find || '')}"><div id="found">${found()}</div>${D.searchLimit < 9 ? `<p class="muted hint">You can use ${WORDS[D.searchLimit]} ${D.searchLimit === 1 ? 'golfer' : 'golfers'} from outside the lists below.</p>` : ''}` : '';
    const picked = (k) => F.team.filter((id) => G(id)?.group === k).length;
    const all = steps(), at = all.indexOf(F.step) + 1, total = teamSize(D.rules), T = D.rules.trap;
    let b = `<div class="steps" aria-label="Step ${at} of ${all.length}">${all.map((_, i) => `<i class="${i < at ? 'on' : ''}"></i>`).join('')}</div>`;
    const own = D.lateGameFrom && now() >= D.lateGameFrom;
    if (late && at === 1 && own) b += `<div class="card"><b>You’re in the late game.</b> You play only against other fans who joined after the last tee-off. You start at about ${two(D.lateStart ?? D.rules.start)}, and every golfer starts at even par for you.</div>`;
    else if (late && at === 1) b += `<div class="card"><b>You’re joining late, so you start at about ${two(D.lateStart ?? D.rules.start)}.</b> That is near the average so far. Every golfer starts at even par for you.</div>`;
    else if (at === 1 && !D.me) b += `<div class="card"><b>How it works:</b> you start at ${D.rules.start}. Good picks take strokes off. The lowest score wins. You have ${all.length} quick steps.</div>`;
    if (F.step === 'wgl') {
      b += `<h2>Who goes low?</h2><p>Tap the one golfer you think will shoot the lowest score. ${D.session.replay ? '“Ranked” is how good he was before the tournament, and 1 is best.' : 'Group A golfers are the favorites. Group C golfers are longshots and pay the most.'}</p>`;
      b += wglOpen.length ? search + groups((k) => `${D.rules.whoGoesLow[k]} strokes off if you’re right`)
        : `<div class="card">Everyone has teed off, so there is no Who Goes Low pick now.</div>${btn('step', 'Next')}`;
    } else if (F.step === 'team') {
      const full = F.team.length === total;
      b += `<h2>Fill your team of ${WORDS[total]}</h2><p>${F.wgl ? `<b>${nm(F.wgl)}</b> is already on it. ` : ''}${full ? 'Your team is full. Tap Next, or tap a golfer to take him off.' : `Tap ${WORDS[total - F.team.length]}${F.team.length ? ' more' : ''}: ${Object.keys(need).filter((k) => picked(k) < need[k]).map((k) => `${WORDS[need[k] - picked(k)]} from Group ${k}`).join(', ')}.`} ${D.rules.on.lowFive ? `Each golfer takes off ${D.rules.lowFivePerStroke} for every stroke he finishes under par.` : ''}${late && D.rules.on.trap ? ` You also need one who can still play the ${esc(T.name)}.` : ''}</p>`;
      b += search + groups((k) => `${picked(k)} of ${need[k]} picked`);
      b += `<div class="foot row">${full ? '' : btn('fill', 'Pick for me', 'alt')}${btn('step', full ? 'Next' : `${total - F.team.length} more to pick`, '', full ? '' : 'disabled')}</div>`;
    } else if (F.step === 'trap') {
      const ok = F.team.filter((id) => !late || G(id).trapOk), pays = Object.keys(T.pays).map(Number).sort((x, y) => x - y), end = pays.length - 1;
      const line = (k, n) => `${k < 0 ? `${-k} under par` : k > 0 ? `${k} over par` : 'Even par'}${n === 0 && k < 0 || n === end && k > 0 ? ' or ' + (k < 0 ? 'better' : 'worse') : ''}`;
      b += `<h2>Pick one golfer for the ${esc(T.name)}</h2><p><b>What it is:</b> holes ${holesOf(T.holes)}, ${T.name === 'Bear Trap' ? 'three of the hardest holes in golf' : 'some of the toughest holes on this course'}.</p>
      <p><b>What to do:</b> tap the golfer on your team you trust most on those ${WORDS[T.holes.length]} holes. We add up his score on them, and only his.</p>`;
      if (!trapAny) b += `<div class="card">Every golfer has already reached those holes, so there is no pick this time.</div>${btn('step', 'Next')}`;
      else {
        b += `<div class="golfers">${F.team.map((id) => { const g = G(id), shut = late && !g.trapOk; return `<button class="g" data-act="trap" data-v="${id}" aria-pressed="${F.trap === id}" ${shut ? 'disabled' : ''}>${esc(g.name)}<small>${shut ? 'Too late: he is there or past it' : late ? 'Hasn’t reached it yet' : `Group ${g.group}`}</small></button>`; }).join('')}</div>`;
        if (ok.length < F.team.length) b += `<p>${ok.length ? `Play has started, so only ${ok.length === 1 ? 'one of your golfers' : `${WORDS[ok.length]} of your golfers`} can still be picked.` : 'Play has started, and none of your golfers can still be picked.'} Want more choices? Change your team.</p>${btn('stepBack', 'Change my team', 'alt')}`;
      }
      b += `<h3>What it does to your score</h3><div class="card lines">${pays.map((k, n) => `<div><b>${line(k, n)}</b>${T.pays[k] > 0 ? `<span class="num up">${T.pays[k]} off</span>` : T.pays[k] < 0 ? `<span class="num down">${-T.pays[k]} added</span>` : '<span class="num">No change</span>'}</div>`).join('')}</div>`;
    } else if (F.step === 'champ') {
      const c = D.champion, pr = c.prior;
      if (pr && F.keep) b += `<h2>Keep your champion?</h2><div class="card"><h3>${esc(pr.golfer)}, ${toParWords(pr.guess)}</h3><p>Worth <b>${pr.points}</b> if he wins. You picked him in round ${pr.round}.</p>${pr.here ? '' : '<p><b>He isn’t on today’s list.</b> Check that he is still playing.</p>'}</div>${btn('step', 'Keep him')}${btn('champKeep', `Switch, for ${c.points} ${c.points === 1 ? 'point' : 'points'}`, 'alt')}`;
      else b += `<h2>Who wins the tournament?</h2><p>This is a separate prize and never changes your score. Right today is worth <b>${c.points} ${c.points === 1 ? 'point' : 'points'}</b>.</p>
      <label for="champ">Tournament winner</label><select id="champ" data-in="champ"><option value="">Choose a golfer</option>${c.field.map((x) => `<option ${F.champ === x ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select>
      <h3 class="center">Guess the winning score</h3><div class="guess"><button data-act="cguess" data-v="-1" aria-label="Lower">−</button><b>${F.cguess == null ? '––' : rel(F.cguess)}</b><button data-act="cguess" data-v="1" aria-label="Higher">+</button></div><p class="muted center">For all four rounds, compared with par. It breaks ties.</p>
      ${btn('step', 'Next')}${pr ? btn('champKeep', `Keep ${esc(pr.golfer)} for ${pr.points}`, 'alt') : ''}`;
    } else {
      b += `<h2>What will the lowest score be?</h2><p>The lowest round by one of the featured golfers, the ones you see without searching. Tap + or − to guess. It only matters if you tie. Par is ${D.rules.course.pars.reduce((x, y) => x + y)}.</p>
      <div class="guess"><button data-act="guess" data-v="-1" aria-label="Lower">−</button><b>${F.guess ?? '––'}</b><button data-act="guess" data-v="1" aria-label="Higher">+</button></div>
      <label for="team">Team name</label><input id="team" data-in="name" maxlength="20" autocomplete="off" placeholder="Don’t use your real name" value="${esc(F.name)}">
      ${!D.needEmail ? '' : `<label for="email">Your email</label><input id="email" type="email" data-in="email" maxlength="120" autocomplete="email" autocapitalize="none" value="${esc(F.email || '')}"><p class="muted hint">We ask once. Only the scorekeeper sees it, to know it’s you and to reach you if you win.</p>`}
      ${F.askCode ? `<div class="card warn"><h3>You’re already playing on another phone</h3><p>Open the game there and find your code at the bottom of My score. Type it here.</p><input id="other" data-in="other" aria-label="Code from your other phone" autocapitalize="characters" autocomplete="off" maxlength="14" value="${esc(F.other || '')}">${btn('linkPhone', 'Use both phones')}<p class="muted hint">Lost that phone? Ask the scorekeeper to let this one in, then tap I’m in.</p></div>` : ''}
      <div class="foot">${btn('enter', D.me ? 'Save my picks' : 'I’m in')}</div>`;
    }
    return page(D.me ? 'Change your picks' : 'Make your picks', `${D.session.name}, step ${at} of ${all.length}`, b, { back: 'stepBack' });
  },
  play() {
    const D = S.detail;
    if (!D) return page('Loading…', '', '<p class="muted center">Getting the session…</p>', { back: 'home' });
    const nav = `<nav>${[['mine', 'My score'], ['board', 'Leaders'], ['golfers', 'Golfers'], ...(D.champion ? [['champ', 'Champion']] : [])].map(([k, t]) => `<button data-act="tab" data-v="${k}" aria-pressed="${S.tab === k}">${t}</button>`).join('')}</nav>`;
    return page(D.session.name, status(D.session)[0], alerts() + TABS[S.tab](), { back: 'home', nav, right: '<button data-act="rules">Rules</button>' });
  },
};
function alerts() {
  const D = S.detail, me = D.me;
  let b = '';
  if (D.session.suspended) b += '<div class="card warn"><b>Play is suspended.</b> Birdie picks start again when golfers do.</div>';
  for (const s of me?.team || []) {
    const g = s.g && G(s.g);
    if (!g?.out || g.out.teed || D.session.status !== 'open') continue;
    const jobs = [me.wgl === g.id && 'Who Goes Low', me.trap === g.id && D.rules.trap.name].filter(Boolean).join(' and ');
    const can = D.golfers.filter((x) => x.group === g.group && !x.out && !x.teed && !me.team.some((t) => t.g === x.id));
    b += `<div class="card warn"><h3>${esc(g.name)} withdrew</h3><p>${can.length ? `Tap a replacement in the next ${until(g.swapBy)}, or we’ll choose for you.` : 'No one is left in his group, so we’ll choose the closest golfer.'}${jobs ? ` The new golfer takes over ${jobs}.` : ''}</p><div class="golfers">${can.filter((x) => x.feat || can.length < 9).map((x) => `<button class="g" data-act="swap" data-v="${g.id}:${x.id}">${esc(x.name)}<small>Tees off ${clock(x.tee)}</small></button>`).join('')}</div>${can.length > 8 ? `<label for="swapin">Or anyone else in Group ${g.group}</label><select id="swapin" data-in="swapin"><option value="">Choose a golfer</option>${can.filter((x) => !x.feat).map((x) => `<option value="${x.id}" ${S.swapin === x.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>${btn('swapOther', 'Swap him in', 'alt', `data-v="${g.id}"`)}` : ''}</div>`;
  }
  if (me?.champ && D.champion?.swapBy) {
    b += `<div class="card warn"><h3>${esc(me.champ.g)} withdrew</h3><p>He was your pick to win the tournament. Choose again in the next ${until(D.champion.swapBy)}.</p><select id="rechamp" data-in="rechamp" aria-label="New pick to win"><option value="">Choose a golfer</option>${D.champion.field.map((x) => `<option ${S.rechamp === x ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select>${btn('rechamp', 'Save my new pick')}</div>`;
  }
  const w = D.window;
  if (w && me && w.canPick) {
    b += `<div class="card live"><h3>${w.mine ? 'Your birdie pick is in' : 'Who birdies next?'}</h3>${w.mine ? '' : `<p class="muted">Tap one. Closes in ${until(w.closes)}. You can skip.</p>`}<div class="offers">${w.offers.map((o) =>
      `<button class="g" data-act="pick" data-v="${o.g}" aria-pressed="${w.mine === o.g}" ${w.mine || o.locked || S.busy ? 'disabled' : ''}>${nm(o.g)}<small>${o.locked && w.mine !== o.g ? 'Too late' : `Hole ${o.hole}, par ${par(o.hole)}`}</small></button>`).join('')}</div></div>`;
  }
  return b;
}
const TABS = {
  mine() {
    const D = S.detail, me = D.me, s = D.session, fin = s.status === 'final';
    if (!me) {
      const open = s.status === 'open' && now() < s.closes;
      return open ? `<h2>Make your picks to play</h2><p>Four quick steps, about a minute. You start at ${D.rules.start}, good picks take strokes off, and the lowest score wins.</p>${btn('startEnter', 'Make my picks')}` : closedNote();
    }
    if (now() < s.firstTee && s.status === 'open') {
      return `<h2>You’re in, ${esc(me.name)}</h2><p>${s.replay?.hold ? (S.key ? 'Your picks are saved. Nothing happens until you tap Start' : 'Your picks are saved. The game starts when the organizer taps Start') : s.replay ? `Play starts in <b>${until(s.firstTee)}</b>` : `Play starts at ${clock(s.firstTee, true)}`}. You can change your picks until then.</p>${s.replay?.hold && S.key ? `${btn('kStartIn', 'Start the replay', '', 'data-v="0.25"')}${btn('kOpen', 'Invite friends first', 'alt', `data-v="${esc(D.id)}"`)}` : ''}<h3>What happens next</h3><p>Your golfers’ scores ${s.replay ? `load by themselves for about ${s.replay.minutes} minutes` : 'show up here as they play'}, and your score changes with them. ${D.rules.on.birdies ? `Every ${dur(D.rules.birdiesNext.everyMin).replace('1 minute', 'minute')}, a <b>birdie pick</b> pops up here for ${dur(D.rules.birdiesNext.openMin)}: tap the golfer you think makes the next birdie.` : ''}${s.replay ? ' Keep this screen open.' : ''}</p><h3>Your picks</h3><div class="card lines">${me.team.map((t) => `<div><b>${nm(t.g)}</b><span class="tag">${[t.g === me.wgl && 'Goes low', t.g === me.trap && D.rules.trap.name].filter(Boolean).join(', ')}</span></div>`).join('')}<div><b>Lowest score guess</b><span class="num">${me.guess}</span></div></div>
      ${D.next && !s.replay ? `<p class="muted">First birdie pick: ${clock(D.next, true)}.</p>` : ''}${btn('startEnter', 'Change my picks', 'alt')}${s.replay && !s.replay.hold && S.key ? btn('kOpen', 'Invite friends', 'alt', `data-v="${esc(D.id)}"`) : ''}${codeNote()}`;
    }
    const row = D.board.find((r) => r.me), game = D.board.filter((r) => r.lateGame === row.lateGame), sc = me.score, tr = me.trap ? G(me.trap) : null, on = D.rules.on;
    let b = `<div class="score"><b>${two(sc.total)}</b><span>${row.rank === 1 && fin ? (row.lateGame ? 'You won the late game!' : 'You won!') : `${row.tied && !fin ? 'T' : ''}${row.rank} of ${game.length}`}<small>${row.lateGame ? 'Late game. ' : ''}${me.late ? `Started at ${two(me.start)}` : `Started at ${me.start}`}</small></span></div>`;
    if (!fin) b += `<p class="muted">Lower is better. Scores update by themselves.${D.next && !D.window && on.birdies ? ` Next birdie pick opens in <b>${until(D.next)}</b>, right here.` : ''}</p>`;
    if (fin && !me.feedback) b += feedback();
    const T = D.rules.trap, size = WORDS[teamSize(D.rules)].replace(/^./, (x) => x.toUpperCase());
    b += `${on.goesLow || on.trap ? '<div class="card lines">' : ''}${on.goesLow ? `<div><b>Who Goes Low: ${me.wgl ? nm(me.wgl) : 'no pick'}</b>${fin ? off(sc.wgl) : '<span class="tag">Pending</span>'}<small>${fin ? `Lowest featured score was ${D.low}: ${D.lowIds.map(nm).join(', ')}` : me.wgl ? `${where(G(me.wgl))}. Worth ${two(D.rules.whoGoesLow[G(me.wgl).group])} if no featured golfer beats him.` : ''}</small></div>` : ''}
      ${on.trap ? `<div><b>${esc(T.name)}: ${tr ? nm(tr.id) : 'no pick'}</b>${sc.trap.done ? off(sc.trap.value) : '<span class="tag">Pending</span>'}<small>${!tr ? '' : sc.trap.done ? `${rel(sc.trap.toPar)} on holes ${holesOf(T.holes)}` : sc.trap.played ? `${rel(sc.trap.toPar)} after ${sc.trap.played} of ${T.holes.length} holes` : `Hasn’t finished holes ${holesOf(T.holes)} yet`}</small></div>` : ''}${on.goesLow || on.trap ? '</div>' : ''}
      <h3>${on.lowFive ? `Low ${size}` : 'Your golfers'}</h3><div class="card lines">${sc.five.map((f) => (f.g ? `<div><b>${nm(f.g)}</b>${off(f.value)}<small>${where(G(f.g))}${f.from ? `. For you: ${rel(f.toPar)} over ${f.holes} ${f.holes === 1 ? 'hole' : 'holes'}` : ''}</small></div>` : '<div><b>No golfer</b><span class="num">0.00</span><small>Withdrew, and no one was left to replace him</small></div>')).join('')}</div>
      ${on.birdies ? `<h3>Birdie picks</h3><div class="card lines">${sc.calls.slice().reverse().map((x) => `<div><b>${nm(x.g)} on ${x.hole}</b>${x.settled ? off(x.value) : '<span class="tag">Waiting</span>'}</div>`).join('') || '<div><b>None yet</b></div>'}</div>` : ''}`;
    return b + codeNote();
  },
  board() {
    const D = S.detail, begun = now() >= D.session.firstTee, fin = D.session.status === 'final';
    if (!D.board.length) return '<p>No one has entered yet.</p>';
    const table = (rows, late) => `${fin ? `<h2>${esc(rows[0].name)} wins ${late ? 'the late game ' : ''}with ${two(rows[0].total)}</h2>` : ''}<table><tbody>${rows.map((r) => `<tr class="${r.me ? 'me' : ''}"><td>${begun ? `${r.tied && !fin ? 'T' : ''}${r.rank}` : ''}</td><td><b>${esc(r.name)}</b>${r.late && !late ? ' (joined late)' : ''}<small>${begun && r.wglPick ? `Goes low: ${nm(r.wglPick)}` : ''}</small></td><td class="num">${begun ? two(r.total) : 'In'}</td></tr>`).join('')}</tbody></table>${fin && rows.some((r) => r.tied) ? `<p class="muted">Ties are broken in this order: ${D.rules.tiebreak.map((k) => ({ guess: 'closest guess', trap: D.rules.trap.name, birdies: 'birdie picks', entry: 'earliest entry' })[k]).join(', ')}.</p>` : ''}`;
    const main = D.board.filter((r) => !r.lateGame), late = D.board.filter((r) => r.lateGame);
    return `${main.length ? table(main) : '<p>No one is in the main game.</p>'}${late.length ? `<h3>Late game</h3><p class="muted">Fans who joined after the last tee-off play each other.</p>${table(late, true)}` : ''}`;
  },
  golfers() {
    const D = S.detail, mine = new Set(D.me?.team.map((t) => t.g));
    const list = D.golfers.filter((g) => g.tracked || D.session.replay).sort((a, b) => !!a.out - !!b.out || !b.strokes.length - !a.strokes.length || (a.strokes.length ? a.toPar - b.toPar : a.tee - b.tee));
    return `<table><tbody>${list.map((g) => `<tr class="${mine.has(g.id) ? 'me' : ''}"><td>${g.group}</td><td><b>${esc(g.name)}</b><small>${where(g)}</small></td><td class="num">${g.strokes.length ? rel(g.toPar) : ''}</td></tr>`).join('')}</tbody></table>${mine.size ? '<p class="muted">Your five are shaded.</p>' : ''}`;
  },
  champ() {
    const C = S.champs, D = S.detail;
    if (!C || C.id !== D.session.event) return '<p class="muted">Loading…</p>';
    let b = `<h2>${C.result ? `${esc(C.result.winner)} wins at ${toParWords(C.result.score)}` : 'Who wins the tournament?'}</h2><p class="muted">${C.fans} ${C.fans === 1 ? 'fan has' : 'fans have'} picked. ${C.live ? 'Only your latest pick counts.' : 'Only your best right pick counts.'}</p>`;
    b += `<h3>My picks</h3><div class="card lines">${C.mine.map((p) => `<div><b>${esc(p.golfer)}, ${toParWords(p.guess)}</b><span class="num">${!p.counts ? 'Replaced' : C.result ? (C.result.winner === p.golfer ? `${p.points} pts` : '0 pts') : `Worth ${p.points}`}</span><small>Picked in round ${p.round}</small></div>`).join('') || '<div><b>None yet</b><small>You make one when you enter a session</small></div>'}</div>`;
    if (C.result) b += C.board.length ? `<h3>Final board</h3><table><tbody>${C.board.map((r) => `<tr class="${r.me ? 'me' : ''}"><td>${r.rank}</td><td><b>${esc(r.name)}</b><small>Round ${r.round}, guessed ${toParWords(r.guess)}${r.contact ? `, ${esc(r.contact)}` : ''}</small></td><td class="num">${r.points}</td></tr>`).join('')}</tbody></table>` : '<p>No one picked the winner.</p>';
    else if (C.votes.length) b += `<h3>Most picked</h3><div class="card lines">${C.votes.map(([n, k]) => `<div><b>${esc(n)}</b><span class="num">${k}</span></div>`).join('')}</div>`;
    return b;
  },
};
// ---------- choosing golfers ----------
const inGame = () => now() >= S.detail.session.firstTee;
const extras = () => S.form.team.filter((id) => !G(id).feat).length;
// Why this golfer can't be tapped right now, or null.
function blocked(g) {
  const D = S.detail, F = S.form, on = F.team.includes(g.id), late = inGame(), n = F.team.filter((id) => G(id).group === g.group).length;
  if (F.step === 'wgl') return late && g.teed ? 'Teed off' : null;
  if (g.id === F.wgl) return 'Goes low';
  if (on) return null;
  if (g.shut) return 'Teed off, not being scored';
  if (late && !g.holesLeft) return 'Finished';
  if (n >= D.rules.picks[g.group]) return `Group ${g.group} is full`;
  return !g.feat && extras() >= D.searchLimit ? 'Search limit reached' : null;
}
function tile(g, where) {
  const D = S.detail, F = S.form, late = inGame(), why = blocked(g), on = F.step === 'wgl' ? F.wgl === g.id : F.team.includes(g.id);
  const tee = late && g.teed ? `${g.holesLeft} holes count${D.rules.on.trap && !g.trapOk ? `, no ${esc(D.rules.trap.name)}` : ''}` : D.session.replay ? '' : `Tees off ${clock(g.tee)}`;
  const info = [where === true && `Group ${g.group}`, D.session.replay && `Ranked ${g.rank}`, where === true && why && !on ? why : tee].filter(Boolean).join(', ');
  return `<button class="g" data-act="${F.step}" data-v="${g.id}" aria-pressed="${on}" ${why ? 'disabled' : ''}>${esc(g.name)}${g.champ ? ' 🏆' : ''}<small>${info}</small></button>`;
}
const plain = (t) => t.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/ø/gi, 'o').replace(/æ/gi, 'ae').toLowerCase().replace(/[^a-z ]/g, '');
function found() {
  const q = plain(S.form.find || '').trim();
  if (!q) return '';
  const hits = S.detail.golfers.filter((g) => !g.out && (` ${plain(g.name)}`.includes(` ${q}`) || (q.length > 2 && plain(g.name).includes(q))));
  return hits.length ? `<div class="golfers">${hits.slice(0, 8).map((g) => tile(g, true)).join('')}</div>${hits.length > 8 ? `<p class="muted hint">${hits.length - 8} more. Keep typing.</p>` : ''}` : '<p class="muted hint">No golfer by that name is in this session.</p>';
}
const steps = () => { const D = S.detail; return [D.rules.on.goesLow && (now() < D.session.firstTee || D.golfers.some((g) => !g.out && !g.teed)) && 'wgl', 'team', D.rules.on.trap && 'trap', D.champion && 'champ', 'last'].filter(Boolean); };
// Too late for this session: point to the next one of the same day.
const closedNote = () => {
  const s = S.detail.session, next = (S.data?.sessions || []).find((x) => !s.replay && x.eventId === s.event && x.date === s.date && x.status === 'open' && now() < x.firstTee);
  return `<h2>Entry is closed</h2>${next ? `<p>You’re in time for the next one. ${esc(next.name)} starts at ${clock(next.firstTee, true)}, and everyone starts even.</p>${btn('open', `Play ${esc(next.name)}`, '', `data-v="${esc(next.id)}"`)}` : '<p>You can still follow the leaders and the golfers.</p>'}`;
};
const codeNote = () => (P ? '' : `<p class="muted">Switching phones? Your code is <span class="code">${S.code.slice(0, 5)}-${S.code.slice(5)}</span></p>`);
const feedback = () => `<div class="card"><h3>Two quick questions</h3><p>Would you play this again? 1 is no, 5 is definitely.</p><div class="row">${[1, 2, 3, 4, 5].map((n) => `<button class="g center" data-act="again" data-v="${n}" aria-pressed="${S.fb.again === n}">${n}</button>`).join('')}</div>
  <p style="margin-top:14px">Did you need help making your picks?</p><div class="row"><button class="g center" data-act="helped" data-v="1" aria-pressed="${S.fb.helped === true}">Yes</button><button class="g center" data-act="helped" data-v="0" aria-pressed="${S.fb.helped === false}">No</button></div>
  <label for="fb">What confused you? (optional)</label><input id="fb" data-in="fb" maxlength="500" value="${esc(S.fb.text)}">${btn('feedback', 'Send', '', S.fb.again && S.fb.helped !== null ? '' : 'disabled')}</div>`;

// ---------- scorekeeper screens ----------
VIEWS.k = () => {
  const list = S.data?.sessions || [];
  let b = list.map((s) => `<div class="card"><h3>${esc(s.name)}, ${dayOf(s.date)}</h3><p class="muted">${esc(s.event)}${s.replay ? '' : `, round ${s.round}, ${esc(s.course)}`}</p><p class="tag">${status(s)[0]}</p>${btn('kOpen', s.status === 'draft' ? 'Check it and open it' : 'Run this session', '', `data-v="${esc(s.id)}"`)}</div>`).join('') || '<p>No sessions yet. Set one up when tee times come out.</p>';
  b += (P ? '' : btn('kReplay', 'Replay a past session', list.length ? 'alt' : '')) + btn('kSetup', 'Set up a live session', list.length || !P ? 'alt' : '') + btn('kConsole', 'Admin Console: rules, payouts and courses', 'alt');
  if (!P) b += btn('kShare', 'Show the QR code', 'alt');
  return page('Scorekeeper', '', b, { back: 'toFan' });
};
const pick = (key, list, cur) => `<div class="row">${list.map(([v, t]) => `<button class="g center" data-act="rSet" data-v="${key}:${v}" aria-pressed="${String(cur) === String(v)}">${t}</button>`).join('')}</div>`;
VIEWS.kReplay = () => {
  const R = S.replay;
  if (!S.pasts) return page('Replay', '', '<p class="muted">Loading…</p>', { back: 'k' });
  if (!S.pasts.length) return page('Replay', '', '<p>No past sessions are loaded yet.</p>', { back: 'k' });
  return page('Replay', 'A real session in fast-forward', `<p>Play alone or with friends. Everyone plays on their own phone. Scores load by themselves, so you can play too.</p>
  <label>Which one?</label>${pick('past', S.pasts.map((x, i) => [x, i + 1]), R.past)}<p class="muted hint">These are four real sessions, unnamed so nobody can look up the results.</p>
  <label>How many minutes should it last?</label>${pick('minutes', [5, 20, 30, 45].map((x) => [x, x]), R.minutes)}
<p class="muted hint">5 is a quick look for you alone. Use 30 with friends.</p>
  <label>Show the golfers’ real names?</label>${pick('realNames', [['', 'No'], ['1', 'Yes']], R.realNames)}<p class="muted hint">With real names, anyone can look up what happened.</p>
  ${btn('kMakeReplay', 'Open the replay')}<p class="muted center">Next, you make your picks. Nothing starts until you tap Start.</p>`, { back: 'k' });
};
VIEWS.kShare = () => page('Invite players', '', `<img class="qr" src="icons/qr.svg" alt="QR code for the game"><p class="center">${esc(APP_URL)}</p><p class="muted center">This is the player link. It does not give anyone scorekeeper access.</p>`, { back: S.sid && !P ? 'kBackToRun' : 'k' });
const opt = (v, t, cur) => `<option value="${esc(v)}" ${String(cur) === String(v) ? 'selected' : ''}>${esc(t)}</option>`;
const yesNo = (key, v) => `<div class="row">${[[1, 'Yes'], [0, 'No']].map(([x, t]) => `<button class="g center" data-act="yes" data-v="${esc(key)}:${x}" aria-pressed="${!!v === !!x}">${t}</button>`).join('')}</div>`;
VIEWS.kSetup = () => {
  const U = S.setup;
  if (!S.cfg) return page('Set up a session', '', '<p class="muted">Loading…</p>', { back: 'k' });
  return page('Set up a session', '', `<label for="event">Tournament</label><input id="event" data-in="event" maxlength="40" placeholder="Cognizant Classic" list="events" autocomplete="off" value="${esc(U.event)}"><datalist id="events">${(S.events || []).map((x) => `<option value="${esc(x)}">`).join('')}</datalist>
  <label for="course">Course</label><select id="course" data-in="course">${Object.values(S.cfg.courses).map((c) => opt(c.id, c.name, U.course)).join('')}</select>
  <label for="round">Round</label><select id="round" data-in="round">${[1, 2, 3, 4].map((k) => opt(k, `Round ${k}`, U.round)).join('')}</select>
  <label for="date">Day</label><input id="date" type="date" data-in="date" value="${U.date}">
  <label>Split into morning and afternoon?</label>${yesNo('split', U.split)}
  <label for="list">Golfers, one per line</label><p class="muted">Name, tee time, starting hole (1 or 10), rank${U.round > 1 ? ', score to par so far' : ''}. Rank is how good he was before the tournament: 1 is best. Use the same ranks all four rounds. Put * before the defending champion. Paste everyone playing this course and the app picks the card. Use the course’s own time.</p>
  <textarea id="list" data-in="list" spellcheck="false" autocomplete="off" placeholder="Golfer One, 6:45, 1, 21${U.round > 1 ? ', -5' : ''}&#10;* Golfer Two, 12:05, 10, 48${U.round > 1 ? ', E' : ''}">${esc(U.text)}</textarea>${btn('kCreate', 'Make the cards')}<p class="muted">Nobody sees them until you open them.</p>`, { back: 'k' });
};

// ---------- Admin Console ----------
VIEWS.kConsole = () => {
  if (!S.cfg) return page('Admin Console', '', '<p class="muted">Loading…</p>', { back: 'k' });
  const base = mergeRules(), diff = (sec) => sec.fields.filter((f) => read(S.cfg.rules, f.path) !== read(base, f.path)).length + (sec.groups && JSON.stringify(S.cfg.rules.groups) !== JSON.stringify(base.groups) ? 1 : 0) + (sec.tiebreak && String(S.cfg.rules.tiebreak) !== String(base.tiebreak) ? 1 : 0);
  return page('Admin Console', 'Rules, payouts and courses', `<p>Changes apply to sessions you haven’t opened yet. An open session keeps its rules.</p>
  ${SECTIONS.map((sec, i) => { const d = diff(sec); return `<button class="g wide" data-act="kSection" data-v="${i}">${sec.title}<small>${d ? `${d} changed` : 'Starting values'}</small></button>`; }).join('')}
  <h3>Courses</h3>${Object.values(S.cfg.courses).map((c) => `<button class="g wide" data-act="kCourse" data-v="${esc(c.id)}">${esc(c.name)}<small>Par ${c.pars.reduce((x, y) => x + y)}, ${esc(c.trap.name)}: ${holesOf(c.trap.holes)}</small></button>`).join('')}${btn('kCourse', 'Add a course', 'alt', 'data-v=""')}
  ${P ? `<h3>Try it</h3><label for="pcourse">Practice at</label><select id="pcourse" data-in="pcourse">${Object.values(S.cfg.courses).map((c) => opt(c.id, c.name, S.pcourse || P.course)).join('')}</select>${btn('kRestart', 'Start a new practice round with these rules')}` : ''}
  ${P ? '' : `<h3>Emails</h3>${btn('kForget', S.sheet?.g === 'forget' ? 'Tap again to delete every email' : 'Delete every player email', 'danger')}`}
  <h3>Start over</h3>${btn('kReset', S.sheet?.g === 'reset' ? 'Tap again to reset every rule' : 'Put every rule back to its starting value', 'danger')}`, { back: 'k' });
};
const show = (v) => (v == null ? '' : v);
const small = (key, label, v, more = '') => `<div><label for="${key}">${label}</label><input id="${key}" data-in="edit" data-k="${key}" value="${esc(show(v))}" autocomplete="off" ${more}></div>`;
VIEWS.kSection = () => {
  const sec = SECTIONS[S.edit.i], R = S.edit.rules, base = mergeRules();
  let b = '';
  for (const f of sec.fields) {
    const v = read(R, f.path), d = read(base, f.path);
    if (f.type === 'yes') { b += `<label>${esc(f.label)}</label>${yesNo(f.path, v)}${f.help ? `<p class="muted hint">${esc(f.help)}.</p>` : ''}`; continue; }
    const hint = [f.help, f.empty && `Blank means: ${f.empty.toLowerCase()}`, String(v ?? '') !== String(d ?? '') && `Starting value: ${d ?? f.empty.toLowerCase()}`].filter(Boolean).join('. ');
    b += `${small(f.path, esc(f.label), v, f.type === 'number' && f.min >= 0 ? 'inputmode="decimal"' : '')}${hint ? `<p class="muted hint">${esc(hint)}</p>` : ''}`;
  }
  if (sec.groups) {
    b += '<p class="muted" style="margin-top:14px">The best-ranked golfers are Group A. The last group is the longshots, and Group B is everyone in between. The leader (from round 2) and the defending champion are always featured.</p>';
    b += R.groups.map((g, i) => `<div class="card"><h3>Group ${'ABCD'[i]}</h3><p class="muted">Featured golfers in each round</p><div class="row four">${[0, 1, 2, 3].map((k) => small(`groups.${i}.size.${k}`, `R${k + 1}`, g.size[k], 'inputmode="numeric"')).join('')}</div>
    ${small(`groups.${i}.skip`, 'Only if search is off: golfers left off above this group', g.skip, 'inputmode="numeric"')}
    <div class="row">${small(`groups.${i}.pick`, 'A fan picks', g.pick, 'inputmode="numeric"')}${small(`groups.${i}.goesLow`, 'Goes Low pays', g.goesLow, 'inputmode="decimal"')}</div>${R.groups.length > 1 ? btn('kDropGroup', 'Remove this group', 'danger', `data-v="${i}"`) : ''}</div>`).join('');
    if (R.groups.length < 4) b += btn('kAddGroup', 'Add a group', 'alt');
  }
  if (sec.tiebreak) b += `<h3>Tiebreak order</h3>${R.tiebreak.map((k, i) => `<div class="card tie"><b>${i + 1}. ${TIEBREAKS[k]}</b>${i ? `<button class="link" data-act="kUp" data-v="${i}">Move up</button>` : ''}</div>`).join('')}`;
  return page(sec.title, '', `${b}<div class="foot">${btn('kSaveRules', 'Save')}</div>`, { back: 'kConsole' });
};
const ZONES = [['America/New_York', 'Eastern'], ['America/Chicago', 'Central'], ['America/Denver', 'Mountain'], ['America/Phoenix', 'Arizona'], ['America/Los_Angeles', 'Pacific'], ['Pacific/Honolulu', 'Hawaii'], ['Europe/London', 'UK']];
VIEWS.kCourse = () => {
  const c = S.edit.course, zones = ZONES.some(([z]) => z === c.timezone) ? ZONES : [...ZONES, [c.timezone, c.timezone]];
  return page(c.id ? 'Edit course' : 'Add a course', '', `${small('name', 'Course name', c.name, 'maxlength="40"')}
  <label for="timezone">Time zone</label><select id="timezone" data-in="edit" data-k="timezone">${zones.map(([z, t]) => opt(z, t, c.timezone)).join('')}</select>
  <label>Morning and afternoon waves in rounds 1 and 2?</label>${yesNo('split', c.split)}
  <h3>Par, ${c.pars.reduce((x, y) => x + y)} in all</h3><p class="muted">Tap a hole to change it.</p><div class="holes">${c.pars.map((p, i) => `<button data-act="kPar" data-v="${i}"><small>${i + 1}</small>${p}</button>`).join('')}</div>
  <h3>The tough holes</h3><p class="muted">This is the course’s Bear Trap. Tap 2 to 4 holes. They don’t have to be in a row.</p><div class="holes">${c.pars.map((_, i) => `<button data-act="kTrap" data-v="${i + 1}" aria-pressed="${c.trap.holes.includes(i + 1)}">${i + 1}</button>`).join('')}</div>${small('trap.name', 'Name', c.trap.name, 'maxlength="24"')}
  <h3>Birdie chance on each hole, in %</h3><p class="muted">Used to offer golfers with similar chances. ${esc(c.note || '')}</p><div class="grid6">${c.birdieRate.map((x, i) => small(`birdieRate.${i}`, i + 1, typeof x === 'number' ? Math.round(x * 1000) / 10 : x, 'inputmode="decimal"')).join('')}</div>${btn('kTypical', 'Fill in typical numbers from par', 'alt')}
  <div class="foot">${btn('kSaveCourse', 'Save course')}</div>`, { back: 'kConsole' });
};
VIEWS.kRun = () => {
  const D = S.detail;
  if (!D?.keeper) return page('Loading…', '', '', { back: 'k' });
  const s = D.session;
  if (s.status === 'draft') return page(s.name, 'Not open yet', `<h2>Check the golfers</h2><p>${esc(D.rules.course.name)}, round ${s.round}. Play starts ${clock(s.firstTee, true)}. Late entry closes ${clock(s.closes)}. Times are on your phone’s clock.</p>
    ${Object.keys(D.rules.groups).map((k) => `<div class="group">Group ${k}<span>${((n, f) => (n > f ? `${f} featured, ${n - f} more by search` : `${n} golfers`))(D.golfers.filter((g) => g.group === k).length, D.golfers.filter((g) => g.group === k && g.feat).length)}</span></div><div class="card lines">${D.golfers.filter((g) => g.group === k && g.feat).map((g) => `<div><b>${esc(g.name)}${g.champ ? ' 🏆' : ''}</b><span>${clock(g.tee)}, hole ${g.start}</span></div>`).join('')}</div>`).join('')}
    ${btn('kPublish', 'Open it for picks')}${btn('kHide', S.sheet?.g === 'hide' ? 'Tap again to delete' : 'Delete it and start over', 'danger')}`, { back: 'k' });
  const nav = `<nav>${[['scores', 'Scores'], ['manage', 'Manage'], ['fans', `Players (${D.board.length})`]].map(([k, t]) => `<button data-act="kTab" data-v="${k}" aria-pressed="${S.kTab === k}">${t}</button>`).join('')}</nav>`;
  return page(s.name, S.queue.length ? `${S.queue.length} ${S.queue.length === 1 ? 'score' : 'scores'} waiting to send` : status(s)[0], S.sheet?.g && G(S.sheet.g) ? golferSheet(G(S.sheet.g)) : KT[S.kTab](), { back: S.sheet?.g ? 'kClose' : 'k', nav });
};
S.kTab = 'scores';
const NAMES = { '-3': 'Albatross', '-2': 'Eagle', '-1': 'Birdie', 0: 'Par', 1: 'Bogey', 2: 'Double' };
const KT = {
  scores() {
    const D = S.detail, s = D.session;
    if (s.replay && s.status === 'open') {
      const wait = now() < s.firstTee;
      const mine = D.me ? btn('playThis', 'See my score') : now() < s.closes ? btn('playThis', 'Make my picks') : '';
      if (!wait) return `<h2>Scores are loading by themselves</h2>${mine}${TABS.board()}`;
      const n = D.board.length, count = `${n} ${n === 1 ? 'player is' : 'players are'} in.`;
      return `${s.replay.hold ? (D.me ? `<h2>Ready to start?</h2><p>${count} Tap Start when everyone you invited is in.</p>${btn('kStartIn', 'Start the replay', '', 'data-v="0.25"')}${btn('playThis', 'See my picks', 'alt')}`
        : `<h2>First, make your picks</h2><p>Four quick steps. The replay waits for you.</p>${mine}`) : `<h2>Starts in ${until(s.firstTee)}</h2><p>${count}</p>${D.me ? btn('playThis', 'See my picks') : mine}`}
      <h3>Playing with friends?</h3><p>Show them this code. They scan it, tap Play on the replay, and make their picks.</p>${btn('kShare', 'Show the QR code', 'alt')}${s.replay.hold && !D.me ? btn('kStartIn', 'Start without my picks', 'alt', 'data-v="0.25"') : ''}
      ${n ? `<h3>Who is in</h3>${TABS.board()}` : ''}`;
    }
    if (s.status !== 'open') return `<h2>${status(s)[0]}</h2><p>Scores are locked.</p>${TABS.board()}`;
    let b = D.keeper.allDone ? `<div class="card live"><h3>Every golfer is done</h3><p>Check the totals against the leaderboard first. After this, nothing can change.</p>${btn('kFinal', S.sheet?.g === 'final' ? 'Tap again to finish' : 'Finish and name the winner')}</div>` : '';
    const rows = D.golfers.filter((g) => g.tracked && !g.out && g.strokes.length < 18).sort((a, b) => a.tee - b.tee || a.start - b.start || a.rank - b.rank);
    const wait = rows.filter((g) => !g.strokes.length && now() < g.tee), on = rows.filter((g) => !wait.includes(g));
    b += `<p class="muted">Tap what he made on the hole shown. Then his total here should match the leaderboard.</p>`;
    b += on.map((g) => {
      const h = order(g)[g.strokes.length], p = par(h), t = P && !P.auto ? P.leaderboard(g.id) : null;
      const mins = Math.round((now() - (g.strokes.length ? g.lastAt : g.tee)) / 60000);
      return `<div class="sk ${mins >= 20 ? 'old' : ''}"><div class="top"><b>${esc(g.name)}</b><span class="num">${g.strokes.length ? `${rel(g.toPar)} thru ${g.strokes.length}` : 'Teed off'}</span></div>
      <p><b>Hole ${h}, par ${p}.</b> ${g.strokes.length ? `Last score ${mins} min ago` : `Started ${mins} min ago`}${t ? `. TV says ${t.thru ? `${rel(t.toPar)} thru ${t.thru}` : 'no score'}` : ''}</p>
      <div class="keys">${[-2, -1, 0, 1, 2].map((d) => `<button data-act="score" data-v="${g.id}:${h}:${p + d}" class="${d < 0 ? 'u' : d > 0 ? 'o' : ''}">${p + d}<small>${p + d === 1 ? 'Ace' : NAMES[d]}</small></button>`).join('')}<button data-act="kGolfer" data-v="${g.id}" aria-label="More for ${esc(g.name)}">…</button></div></div>`;
    }).join('') || '<p>No one is on the course.</p>';
    if (wait.length) b += `<h3>Not started</h3><div class="card lines">${wait.map((g) => `<div><b>${esc(g.name)}</b><span>${clock(g.tee)}, hole ${g.start}</span></div>`).join('')}</div>`;
    return b;
  },
  manage() {
    const D = S.detail, s = D.session;
    let b = `<h3>Fix a score or mark a golfer out</h3><div class="golfers">${D.golfers.filter((g) => g.tracked).map((g) => `<button class="g" data-act="kGolfer" data-v="${g.id}">${esc(g.name)}<small>${where(g)}</small></button>`).join('')}</div>`;
    const rest = D.golfers.filter((g) => !g.tracked).sort((x, y) => x.name.localeCompare(y.name));
    if (rest.length) b += `<label for="kOther">Golfers nobody picked (no scores needed)</label><select id="kOther" data-in="kOther"><option value="">Choose one to mark him out</option>${rest.map((g) => `<option value="${g.id}">${esc(g.name)}${g.out ? ' (out)' : ''}</option>`).join('')}</select>`;
    if (D.champion) {
      const C = S.champs?.id === s.event ? S.champs : null, F = D.keeper.field;
      b += `<h3>Tournament Champion</h3><div class="card">${C?.result ? `<p><b>${esc(C.result.winner)} won at ${toParWords(C.result.score)}.</b> The board is on the Champion tab in the player view.</p>${C.board.length ? `<p>First: <b>${esc(C.board[0].name)}</b>${C.board[0].contact ? `, ${esc(C.board[0].contact)}` : ''}</p>` : ''}${btn('kUnsettle', 'Undo the result', 'alt')}`
        : `<p class="muted">When the Tour makes the result official, enter it here.</p><label for="winner">Winner</label><select id="winner" data-in="winner">${opt('', 'Choose a golfer', S.winner || '')}${F.map((f) => opt(f.name, f.name, S.winner)).join('')}</select><label for="wscore">Winning score to par, such as -17</label><input id="wscore" data-in="wscore" value="${esc(S.wscore || '')}" autocomplete="off">${btn('kSettle', 'Name the champion')}`}</div>`;
      const off = F.filter((f) => !D.golfers.some((g) => g.name === f.name));
      if (s.status === 'open' && off.length) b += `<label for="fout">A golfer not on the card withdrew</label><select id="fout" data-in="fout">${opt('', 'Choose a golfer', S.fout || '')}${off.map((f) => opt(f.name, `${f.name}${f.out ? ' (out)' : ''}`, S.fout)).join('')}</select>${btn('kFieldOut', off.find((f) => f.name === S.fout)?.out ? 'He is back in' : 'Mark him out', 'alt')}`;
    }
    if (s.status !== 'open') return b;
    if (s.replay) return btn('kCancel', S.sheet?.g === 'cancel' ? 'Tap again to cancel. No winner.' : 'Cancel this replay', 'danger');
    return `${b}<h3>Weather</h3>${btn('kSuspend', s.suspended ? 'Play has resumed' : 'Play is suspended', 'alt')}
    <label for="delay">Minutes to move tee times still to come</label><div class="row"><input id="delay" data-in="delay" inputmode="numeric" value="${esc(S.delay || '')}" placeholder="30">${btn('kDelay', 'Move them', 'alt', 'style="margin:0"')}</div>
    <h3>If the Tour cancels the round</h3>${btn('kCancel', S.sheet?.g === 'cancel' ? 'Tap again to cancel. No winner.' : 'Cancel this session', 'danger')}`;
  },
  fans() {
    const K = S.detail.keeper, t = K.fans.map((f) => f.tookSec).filter(Boolean).sort((a, b) => a - b), fast = t.filter((x) => x <= 60).length;
    const h = K.feedback.filter((f) => f.helped).length;
    return `<div class="card lines"><div><b>Finished picks within a minute</b><span class="num">${fast} of ${t.length}</span>${t.length ? `<small>Middle time: ${t[Math.floor(t.length / 2)]} seconds</small>` : ''}</div>
    <div><b>Birdie picks made</b><span class="num">${K.picks}</span><small>${K.windows} chances so far for each player</small></div>
    <div><b>Would play again</b><span class="num">${K.feedback.length ? `${(K.feedback.reduce((a, f) => a + f.again, 0) / K.feedback.length).toFixed(1)} of 5` : 'No answers'}</span>${K.feedback.length ? `<small>${h} of ${K.feedback.length} needed help with picks</small>` : ''}</div></div>
    ${K.feedback.filter((f) => f.text).map((f) => `<div class="card"><b>${esc(f.name)}:</b> ${esc(f.text)}</div>`).join('')}
    <h3>Players</h3><table><tbody>${K.fans.map((f) => `<tr><td></td><td><b>${esc(f.name)}</b><small>${f.email ? `${esc(f.email)}<br>` : ''}${f.lateGame ? 'Late game, ' : f.late ? 'Joined late, ' : 'Entered '}${clock(f.at)}${f.tookSec ? `, took ${f.tookSec} sec` : ''}</small></td><td><button class="link" data-act="kRemove" data-v="${f.id}">${S.sheet?.g === f.id ? 'Tap again' : 'Remove'}</button>${f.email ? `<button class="link" data-act="kLetIn" data-v="${f.id}">New phone</button>` : ''}</td></tr>`).join('')}</tbody></table>`;
  },
};
function golferSheet(g) {
  const o = order(g), n = g.strokes.length, open = S.detail.session.status === 'open', i = S.sheet.i;
  let b = `<h2>${esc(g.name)}</h2><p>${where(g)}</p>`;
  if (n) b += `<p class="muted">Tap a hole to fix it.</p><div class="holes">${g.strokes.map((x, k) => `<button data-act="kHole" data-v="${k}" aria-pressed="${i === k}" ${open ? '' : 'disabled'}><small>${o[k]}</small>${x}</button>`).join('')}</div>`;
  const h = i != null ? o[i] : o[n];
  if (open && h && (i != null || !g.out)) {
    b += `<h3>Hole ${h}, par ${par(h)}: how many strokes?</h3><div class="holes">${Array.from({ length: 12 }, (_, k) => `<button data-act="score" data-v="${g.id}:${h}:${k + 1}">${k + 1}</button>`).join('')}</div>`;
    if (i === n - 1) b += btn('score', 'Erase this score', 'danger', `data-v="${g.id}:${h}:x"`);
  }
  if (!open) return b;
  if (g.out) return b + btn('kUndoOut', 'He is back in', 'alt', `data-v="${g.id}"`);
  const c = (k, t) => btn('kOut', S.sheet.out === k ? 'Tap again to confirm' : t, 'danger', `data-v="${g.id}:${k}"`);
  return `${b}<h3>Out of the session</h3>${n ? c('WD1', 'He withdrew') : `${c('WD0', 'He withdrew before his first shot')}${c('WD1', 'He withdrew after teeing off')}`}${n ? c('DQ1', 'He was disqualified') : ''}`;
}

// ---------- taps ----------
const number = (v) => { const t = String(v ?? '').trim().replace('−', '-'); return t === '' ? null : Number(t); };
function put(o, path, v) { const ks = path.split('.'), last = ks.pop(); ks.reduce((a, k) => a[k], o)[last] = v; }
async function loadConfig() {
  try { take(await api({ action: 'state', config: true }), ++asked); S.offline = false; } catch { S.offline = true; }
  draw(true);
}
const twice = (k, f) => { if (S.sheet?.g === k) { S.sheet = null; f(); } else { S.sheet = { g: k }; draw(); } };
const startForm = () => {
  const m = S.detail.me;
  S.form = m ? { champ: m.champ?.g || '', cguess: m.champ?.guess ?? null, wgl: m.wgl, team: m.team.map((t) => t.g).filter((id) => id && !G(id).out), trap: m.trap, guess: m.guess, name: m.name } : { champ: '', cguess: null, wgl: null, team: [], trap: null, guess: null, name: mem.get('name', '') };
  const pr = S.detail.champion?.prior;
  S.form.keep = !!pr && !S.form.champ;
  S.form.step = steps()[0]; S.form.t0 = Date.now(); go('enter');
};
async function leap(minutes, stop) { S.busy = true; draw(); await P.skip(minutes, stop); S.busy = false; await refresh(); draw(); }
const ACT = {
  home() { S.sid = P ? S.sid : null; go('home'); refresh(); },
  rules() { S.from = S.view; go('rules'); }, back() { go(S.from || 'home'); },
  practice() { location.search = '?practice'; },
  async install() { installer.prompt(); await installer.userChoice; installer = null; draw(); },
  codeSheet() { S.sheet = { g: 'code', text: '' }; draw(); },
  useCode() { const c = S.sheet.text.toUpperCase().replace(/[^A-Z0-9]/g, ''); if (c.length !== 10) return toast('The code is 10 letters and numbers.'); S.code = c; mem.set('code', c); S.sheet = null; toast('Done. Open your session.'); draw(); },
  async open(v) { S.sid = v; mem.set('sid', v); if (S.detail?.id !== v) S.detail = null; S.tab = 'mine'; go('play'); await refresh(); if (S.detail && !S.detail.me && S.detail.session.status !== 'open') { S.tab = 'board'; draw(); } },
  tab(v) { S.tab = v; draw(); if (v === 'champ') refresh(); },
  startEnter: startForm,
  step() {
    const F = S.form, all = steps();
    if (F.step === 'champ' && !F.keep && (!F.champ || F.cguess == null)) return toast(F.champ ? 'Use + or − to guess the winning score.' : 'Choose who wins the tournament.');
    F.step = all[all.indexOf(F.step) + 1]; draw();
  },
  stepBack() { const all = steps(), i = all.indexOf(S.form.step); if (i < 1) go('play'); else { S.form.step = all[i - 1]; draw(); } },
  champKeep() { S.form.keep = !S.form.keep; draw(); },
  cguess(v) { const F = S.form; F.cguess = F.cguess == null ? -14 : Math.min(30, Math.max(-50, F.cguess + Number(v))); draw(); },
  rechamp() { if (!S.rechamp) return toast('Choose a golfer.'); send('champion', { golfer: S.rechamp }, 'Saved.'); S.rechamp = ''; },
  allIn(v) { const F = S.form; F.all = F.all === v ? null : v; draw(); },
  wgl(v) {
    const F = S.form, k = G(v).group, need = S.detail.rules.picks[k];
    if (F.wgl !== v) {
      F.team = F.team.filter((id) => id !== F.wgl && id !== v);
      while (F.team.filter((id) => G(id).group === k).length >= need) F.team.splice(F.team.findIndex((id) => G(id).group === k), 1);
      F.wgl = v; F.team.unshift(v);
      const limit = S.detail.searchLimit;
      while (extras() > limit) F.team.splice(F.team.findLastIndex((id) => !G(id).feat), 1);
      if (!F.team.includes(F.trap)) F.trap = null;
    }
    F.find = ''; F.all = null;
    ACT.step();
  },
  team(v) { const F = S.form; F.find = ''; F.team = F.team.includes(v) ? F.team.filter((x) => x !== v) : [...F.team, v]; if (!F.team.includes(F.trap)) F.trap = null; draw(); },
  fill() {
    const F = S.form, D = S.detail, late = now() >= D.session.firstTee;
    for (const k in D.rules.picks) {
      const pool = D.golfers.filter((g) => g.group === k && !g.out && !F.team.includes(g.id) && !blocked(g) && (!late || g.holesLeft > 0)).sort((a, b) => a.feat - b.feat || (a.feat ? Math.random() - 0.5 : b.rank - a.rank));
      while (F.team.filter((id) => G(id).group === k).length < D.rules.picks[k] && pool.length) { const g = pool.pop(); if (!blocked(g)) F.team.push(g.id); }
    }
    draw();
  },
  trap(v) { S.form.trap = v; ACT.step(); },
  guess(v) { const F = S.form, { min, max } = S.detail.rules.guess; F.guess = F.guess == null ? Math.min(max, Math.max(min, S.detail.rules.course.pars.reduce((x, y) => x + y) - 5)) : Math.min(max, Math.max(min, F.guess + Number(v))); draw(); },
  async enter() {
    const F = S.form;
    if (F.team.length < teamSize(S.detail.rules)) { F.step = 'team'; toast('You still need more golfers.'); return draw(); }
    if (F.guess == null) return toast('Use + or − to guess the lowest score.');
    if (F.name.trim().length < 2) { toast('Give your team a name.'); return $('#team')?.focus(); }
    if (S.detail.needEmail && !/^\S+@\S+\.\S+$/.test(F.email || '')) { toast('Type your email address.'); return $('#email')?.focus(); }
    mem.set('name', F.name);
    if (await send('enter', { name: F.name, email: F.email, team: F.team, wgl: F.wgl, trap: F.trap, guess: F.guess, champ: F.keep ? { keep: true } : { g: F.champ, guess: F.cguess }, tookSec: (Date.now() - F.t0) / 1000 }, '')) { S.tab = 'mine'; go('play'); }
    else { F.askCode = S.need === 'code'; refresh(); }
  },
  async linkPhone() {
    const F = S.form;
    if (!await send('link', { email: F.email, other: F.other }, 'Both phones are you now.')) return;
    F.askCode = false;
    if (S.detail.me) { S.tab = 'mine'; go('play'); } else draw();
  },
  pick(v) { send('pick', { window: S.detail.window.id, golfer: v }); },
  swapOther(v) { if (!S.swapin) return toast('Choose a golfer.'); ACT.swap(`${v}:${S.swapin}`); S.swapin = ''; },
  swap(v) { const [a, b] = v.split(':'); send('swap', { out: a, in: b }, 'Swapped.'); },
  again(v) { S.fb.again = Number(v); draw(); }, helped(v) { S.fb.helped = v === '1'; draw(); },
  feedback() { send('feedback', S.fb, 'Thank you!'); },
  // practice
  skip(v) { leap(Number(v)); },
  nextWin() { const id = S.detail?.window?.id; leap(480, (d) => d.window && d.window.id !== id); },
  auto() { P.auto = !P.auto; refresh(); draw(); },
  toKeeper() { S.sid = P ? S.sid || P.sid : null; S.detail = P ? S.detail : null; go(P ? 'kRun' : 'k'); refresh(); },
  toFan() { S.sheet = null; if (!P) S.sid = null; go(P ? 'play' : 'home'); refresh(); },
  // scorekeeper
  k() { if (!P) S.sid = null; go('k'); refresh(); },
  kReplay() { S.replay = { past: S.pasts?.[0], minutes: 5, realNames: '' }; go('kReplay'); loadConfig().then(() => { S.replay.past ||= S.pasts?.[0]; draw(); }); },
  rSet(v) { const i = v.indexOf(':'); S.replay[v.slice(0, i)] = v.slice(i + 1); draw(); },
  async kMakeReplay() { const R = S.replay; if (await send('keeper.replay', { past: R.past, minutes: Number(R.minutes), realNames: !!R.realNames })) { S.sid = S.data.made; S.detail = null; S.kTab = 'scores'; go('kRun'); await refresh(); } },
  playThis() { S.tab = 'mine'; if (!S.detail.me && now() < S.detail.session.closes) startForm(); else go('play'); refresh(); },
  kLetIn(v) { send('keeper.letIn', { fan: v }, 'For 30 minutes, a new phone can use that email. Check who they are first.'); },
  kForget() { twice('forget', () => send('keeper.forgetEmails', { config: true }, 'Every email is deleted.')); },
  kBackToRun() { go('kRun'); refresh(); },
  async kStartIn(v) { if (await send('keeper.startIn', { key: S.key, minutes: Number(v) }) && S.detail.me) { S.tab = 'mine'; go('play'); } },
  kOpen(v) { S.sid = v; if (S.detail?.id !== v) S.detail = null; S.kTab = 'scores'; go('kRun'); refresh(); },
  async kSetup() { go('kSetup'); await loadConfig(); }, kShare() { go('kShare'); },
  async kCreate() { const sid = S.sid; S.sid = null; if (await send('keeper.create', S.setup, 'Done. Now check each card.')) { S.setup.text = ''; go('k'); } else if (P) S.sid = sid; },
  async kConsole() { S.edit = null; go('kConsole'); await loadConfig(); },
  kSection(v) { S.edit = { i: Number(v), rules: structuredClone(S.cfg.rules) }; go('kSection'); },
  kCourse(v) { S.edit = { course: structuredClone(S.cfg.courses[v]) || { name: '', timezone: 'America/New_York', split: true, pars: Array(18).fill(4), birdieRate: Array(18).fill(TYPICAL_BIRDIE[4]), trap: { name: 'Tough Three', holes: [16, 17, 18] } } }; go('kCourse'); },
  yes(v) {
    const i = v.lastIndexOf(':'), k = v.slice(0, i), on = v.slice(i + 1) === '1';
    if (S.view === 'kSetup') S.setup.split = on; else put(S.edit.rules || S.edit.course, k, on);
    draw();
  },
  kPar(v) { const c = S.edit.course, i = Number(v), old = c.pars[i]; c.pars[i] = old === 5 ? 3 : old + 1; if (c.birdieRate[i] === TYPICAL_BIRDIE[old]) c.birdieRate[i] = TYPICAL_BIRDIE[c.pars[i]]; draw(); },
  kTypical() { const c = S.edit.course; c.birdieRate = c.pars.map((p) => TYPICAL_BIRDIE[p]); draw(); },
  kAddGroup() { S.edit.rules.groups.push({ skip: 0, size: [5, 5, 5, 5], pick: 0, goesLow: 4 }); draw(); }, kDropGroup(v) { S.edit.rules.groups.splice(Number(v), 1); draw(); },
  kTrap(v) { const t = S.edit.course.trap, h = Number(v); t.holes = t.holes.includes(h) ? t.holes.filter((x) => x !== h) : [...t.holes, h].sort((a, b) => a - b); draw(); },
  kUp(v) { const t = S.edit.rules.tiebreak, i = Number(v); [t[i - 1], t[i]] = [t[i], t[i - 1]]; draw(); },
  async kSaveRules() {
    const r = structuredClone(S.edit.rules);
    for (const f of FIELDS) if (f.type === 'number') put(r, f.path, number(read(r, f.path)));
    for (const g of r.groups) { g.size = g.size.map(number); g.skip = number(g.skip); g.pick = number(g.pick); g.goesLow = number(g.goesLow); }
    if (await send('keeper.saveRules', { rules: r, config: true }, 'Saved.')) go('kConsole');
  },
  async kSaveCourse() {
    const c = structuredClone(S.edit.course);
    c.birdieRate = c.birdieRate.map(number);
    c.id ||= c.name;
    if (!S.edit.course.id && Object.values(S.cfg.courses).some((x) => x.name.toLowerCase() === c.name.trim().toLowerCase())) return toast('That course is already in the list.');
    if (await send('keeper.saveCourse', { course: c, config: true }, 'Saved.')) go('kConsole');
  },
  kReset() { twice('reset', () => send('keeper.saveRules', { rules: mergeRules(), config: true }, 'Every rule is back to its starting value.')); },
  async kRestart() {
    const { startPractice } = await import('./practice.js');
    try { P = await startPractice(P, S.pcourse || P.course); } catch (e) { return toast(e.message); }
    Object.assign(S, { sid: P.sid, detail: null, champs: null, cfg: null, tab: 'mine', kTab: 'scores', view: 'play', code: newCode(), fb: { again: 0, text: '', helped: null } });
    draw(); refresh();
  },
  async kSettle() { if (await send('keeper.settle', { event: S.detail.session.event, winner: S.winner, score: number(S.wscore), champions: true }, 'Done.')) { S.winner = S.wscore = ''; draw(); } },
  kUnsettle() { send('keeper.settle', { event: S.detail.session.event, undo: true, champions: true }); },
  kFieldOut() { if (!S.fout) return toast('Choose a golfer.'); send('keeper.fieldOut', { name: S.fout, undo: !!S.detail.keeper.field.find((f) => f.name === S.fout)?.out }, 'Saved.'); },
  kPublish() { send('keeper.publish', {}, 'Open. Players can make picks now.'); },
  kHide() { twice('hide', async () => { if (await send('keeper.hide')) ACT.k(); }); },
  kTab(v) { S.kTab = v; S.sheet = null; draw(); if (v === 'manage') refresh(); },
  kGolfer(v) { S.sheet = { g: v }; draw(); }, kClose() { S.sheet = null; draw(); },
  kHole(v) { S.sheet.i = S.sheet.i === Number(v) ? null : Number(v); draw(); },
  score(v) {
    const [g, h, s] = v.split(':'), x = G(g), fix = order(x).indexOf(Number(h)) < x.strokes.length, n = s === 'x' ? null : Number(s);
    if (S.sheet?.g === g) S.sheet = null;
    record(g, Number(h), n);
    if (n === null) return toast(`Erased hole ${h} for ${x.name}.`);
    S.undo = fix ? null : { g, h: Number(h) };
    toast(`${x.name}: ${n} on hole ${h}.`, fix ? null : { act: 'undo', label: 'Undo' });
  },
  undo() { if (S.undo) { record(S.undo.g, S.undo.h, null); S.undo = null; toast('Undone.'); } },
  kOut(v) { const [g, k] = v.split(':'); if (S.sheet.out !== k) { S.sheet.out = k; return draw(); } S.sheet = null; send('keeper.withdraw', { golfer: g, kind: k.slice(0, 2), teed: k[2] === '1' }, 'Marked out. Affected players see an alert.'); },
  kUndoOut(v) { S.sheet = null; send('keeper.withdraw', { golfer: v, undo: true }, 'Back in.'); },
  kSuspend() { send('keeper.suspend', { on: !S.detail.session.suspended }); },
  async kDelay() { const m = Number(S.delay); if (await send('keeper.delay', { minutes: m }, `Moved by ${m} minutes.`)) { S.delay = ''; draw(); } },
  kFinal() { twice('final', () => send('keeper.final', {}, 'Final!')); },
  kCancel() { twice('cancel', () => send('keeper.cancel')); },
  kRemove(v) { twice(v, () => send('keeper.removeFan', { fan: v }, 'Removed.')); },
};
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (!b || b.disabled) return;
  if (b.closest('#toast')) $('#toast').classList.remove('on');
  ACT[b.dataset.act]?.(b.dataset.v);
});
const IN = {
  name: (v) => { S.form.name = v; }, codeText: (v) => { S.sheet.text = v; }, fb: (v) => { S.fb.text = v; },
  champ: (v) => { S.form.champ = v; }, find: (v) => { S.form.find = v; $('#found').innerHTML = found(); }, swapin: (v) => { S.swapin = v; }, kOther: (v) => { if (v) ACT.kGolfer(v); },
  email: (v) => { S.form.email = v.trim(); }, other: (v) => { S.form.other = v; }, rechamp: (v) => { S.rechamp = v; },
  winner: (v) => { S.winner = v; }, wscore: (v) => { S.wscore = v; }, fout: (v) => { S.fout = v; draw(); }, pcourse: (v) => { S.pcourse = v; },
  event: (v) => { S.setup.event = v; }, course: (v) => { S.setup.course = v; S.setup.split = S.cfg.courses[v].split && S.setup.round < 3; draw(); },
  round: (v) => { S.setup.round = Number(v); S.setup.split = S.cfg.courses[S.setup.course].split && S.setup.round < 3; draw(); },
  edit: (v, k) => { if (S.edit.course) put(S.edit.course, k, k.startsWith('birdieRate') ? (v.trim() === '' || Number.isNaN(Number(v)) ? v : Number(v) / 100) : v); else put(S.edit.rules, k, v); },
  date: (v) => { S.setup.date = v; }, list: (v) => { S.setup.text = v; }, delay: (v) => { S.delay = v; },
};
// A picker keeps the focus after a choice, which would hold back live updates.
document.addEventListener('change', (e) => { if (e.target.tagName === 'SELECT') e.target.blur(); });
document.addEventListener('input', (e) => IN[e.target.dataset?.in]?.(e.target.value, e.target.dataset.k));
document.addEventListener('pointerdown', () => { down = true; });
for (const t of ['pointerup', 'pointercancel']) document.addEventListener(t, () => setTimeout(() => { down = false; if (waiting) draw(true); }, 60));
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installer = e; draw(true); });

// ---------- clock ----------
let beat = 0;
setInterval(() => {
  let zero = false;
  for (const el of document.querySelectorAll('[data-until]')) { const t = left(Number(el.dataset.until)); if (el.textContent !== t) { el.textContent = t; zero ||= t === '0:00'; } }
  if (document.hidden) return;
  const D = S.detail, opens = D?.next && now() >= D.next && !D.window;
  if (++beat % (D?.session.replay && D.session.status === 'open' ? 5 : 15) === 0 || zero || (opens && beat % 4 === 0)) { if (S.queue.length) flush(); else refresh(); }
}, 1000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
addEventListener('online', () => { flush(); refresh(); });

if (PRACTICE) {
  const { startPractice, PRACTICE_KEY } = await import('./practice.js');
  P = await startPractice();
  S.key = PRACTICE_KEY; S.queue = []; S.sid = P.sid; S.code = newCode(); S.view = 'play';
} else if (link) { S.view = 'k'; S.sid = null; }
else S.sid = null;
draw();
refresh();
if (S.queue.length) flush();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
