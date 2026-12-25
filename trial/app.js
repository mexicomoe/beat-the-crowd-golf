import { API_URL, APP_URL } from './config.js';
import { RULES } from './rules.js';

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
  form: null, sheet: null, setup: { date: '2027-02-25', text: '' }, queue: mem.get('queue', []), offline: false, busy: false, skew: 0, fb: { again: 0, text: '', helped: null },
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
}
async function refresh() {
  if (!P && !API_URL) return;
  const n = ++asked;
  try {
    const r = await api({ action: 'state' });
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
    S.offline = false; good = r.ok; take(r, n);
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
const tz = () => S.detail?.rules.course.timezone || 'America/New_York';
const clock = (t) => new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tz() });
const dayOf = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const rel = (n) => (n === 0 ? 'E' : n > 0 ? `+${n}` : `−${-n}`);
const two = (n) => n.toFixed(2);
const off = (n) => (n > 0 ? `<span class="num up">−${two(n)}</span>` : n < 0 ? `<span class="num down">+${two(-n)}</span>` : '<span class="num">0.00</span>');
const left = (t) => { const s = Math.max(0, Math.ceil((t - now()) / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const until = (t) => `<span data-until="${t}">${left(t)}</span>`;
const G = (id) => S.detail.golfers.find((g) => g.id === id);
const nm = (id) => esc(G(id)?.name ?? 'No one');
const order = (g) => Array.from({ length: 18 }, (_, i) => ((g.start - 1 + i) % 18) + 1);
const par = (h) => S.detail.rules.course.pars[h - 1];
const status = (s) => {
  if (s.status === 'final') return ['Final', ''];
  if (s.status === 'cancelled') return ['Round cancelled. No winner.', ''];
  if (s.status === 'draft') return ['Not open yet', ''];
  if (now() < s.firstTee) return [`Open for picks until ${clock(s.firstTee)} ET`, 'live'];
  if (now() < s.closes) return [`Playing now. Late entry until ${clock(s.closes)} ET`, 'live'];
  return ['Playing now. Entry is closed.', ''];
};
const where = (g) => (g.out ? (g.out.kind === 'DQ' ? 'Disqualified' : 'Withdrew') : g.strokes.length === 18 ? `${rel(g.toPar)}, finished` : g.strokes.length ? `${rel(g.toPar)} thru ${g.strokes.length}` : g.teed ? 'On his first hole' : `Tees off ${clock(g.tee)}`);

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
  if (quiet && (down || /INPUT|TEXTAREA/.test(document.activeElement?.tagName))) { waiting = true; return; }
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
    if (!P && !API_URL) b += `<div class="card"><h3>Not open yet</h3><p>Real sessions open the week of February 25. Until then, play a practice round with made-up golfers.</p></div>`;
    else if (!P && !S.data) b += `<p class="muted">${S.offline ? '' : 'Loading sessions…'}</p>`;
    else if (!list.length) b += `<div class="card"><h3>No sessions yet</h3><p>They open once tee times come out.</p></div>`;
    if (!P && API_URL && !alone && (installer || ios)) b += `<div class="card"><h3>Do this first: put the game on your home screen</h3>${installer ? btn('install', 'Add to home screen', 'alt') : '<p>Tap the Share button, then “Add to Home Screen.” Open the game from there and make your picks in it.</p>'}</div>`;
    for (const s of list) {
      const [t, c] = status(s);
      b += `<div class="card"><h3>${esc(s.name)}, ${dayOf(s.date)}</h3><p class="tag ${c}">${t}</p>${btn('open', s.status === 'open' && now() < s.closes ? 'Play' : 'See the leaderboard', c ? '' : 'alt', `data-v="${esc(s.id)}"`)}</div>`;
    }
    b += btn('rules', 'How to play', 'alt');
    if (!P) b += btn('practice', 'Play a practice round', API_URL ? 'alt' : '');
    if (!P && API_URL) b += '<button class="link" data-act="codeSheet">I already entered on another phone</button>';
    if (S.sheet?.g === 'code') b += `<div class="card"><label for="code">Type the code from your other phone</label><input id="code" data-in="codeText" autocapitalize="characters" autocomplete="off" maxlength="14" value="${esc(S.sheet.text)}">${btn('useCode', 'Use this code')}</div>`;
    if (S.key && !P) b += btn('toKeeper', 'Scorekeeper', 'alt');
    return page('Beat the Crowd Golf', 'February trial at the Cognizant Classic', b);
  },
  rules() {
    const r = S.detail?.rules || RULES, w = r.whoGoesLow, B = r.birdiesNext;
    const pay = w.B === w.C ? `${w.A} strokes for a Group A golfer, or ${w.B} for Group B or C` : `${w.A} strokes for Group A, ${w.B} for B or ${w.C} for C`;
    return page('How to play', '', `<p><b>You start at ${r.start}. Good calls take strokes off. Lowest score wins.</b> Each session is its own game.</p>
    <h3>Make your picks</h3><ol><li><b>Who Goes Low?</b> Pick the golfer who will shoot the lowest 18-hole score this session. If you’re right, take off ${pay}. He joins your five.</li>
    <li><b>Fill your five.</b> One golfer from Group A, two from B and two from C.</li><li><b>Name your Bear Trap golfer.</b> Choose one of your five.</li><li><b>Guess the lowest score.</b> This only breaks ties.</li></ol>
    <h3>Then watch</h3><ul><li><b>Low Five:</b> each of your five takes off a quarter stroke for every stroke he finishes under par. Over par costs nothing.</li>
    <li><b>The Bear Trap:</b> your golfer’s score on holes 15, 16 and 17 counts. Par takes off 1 stroke, and 1 under takes off 2. <b>Over par adds strokes.</b></li>
    <li><b>Who Birdies Next?</b> Every ${B.everyMin} minutes, pick one of four golfers. A birdie takes off ${B.birdie}. An eagle takes off ${B.eagle}.</li></ul>
    <h3>Got here late?</h3><p>You start near the average score of the fans already playing. Your golfers start at even par, whatever they have done so far. Entry closes halfway through the session.</p>
    <h3>Your golfer withdrew?</h3><p>If he hasn’t teed off, swap him. If he has, you keep what he earned.</p>`, { back: 'back' });
  },
  enter() {
    const D = S.detail, F = S.form, late = now() >= D.session.firstTee, need = D.rules.picks, gs = D.golfers.filter((g) => !g.out);
    const wglOpen = gs.filter((g) => !late || !g.teed), trapAny = gs.some((g) => !late || g.trapOk);
    const info = (g) => (late ? (g.teed ? `${g.holesLeft} holes count` : `Tees off ${clock(g.tee)}`) : `Tees off ${clock(g.tee)}`);
    const tile = (g, act, on, dis) => `<button class="g" data-act="${act}" data-v="${g.id}" aria-pressed="${on}" ${dis ? 'disabled' : ''}>${esc(g.name)}${g.champ ? ' 🏆' : ''}<small>${info(g)}</small></button>`;
    const groups = (fn, note) => Object.keys(need).map((k) => `<div class="group">Group ${k}<span>${note(k)}</span></div><div class="golfers">${gs.filter((g) => g.group === k).map(fn).join('')}</div>`).join('');
    const picked = (k) => F.team.filter((id) => G(id)?.group === k).length;
    let b = `<div class="steps" aria-label="Step ${F.step} of 4">${[1, 2, 3, 4].map((i) => `<i class="${i <= F.step ? 'on' : ''}"></i>`).join('')}</div>`;
    if (late && F.step === 1) b += `<div class="card"><b>You’re joining late, so you start at about ${two(D.lateStart ?? D.rules.start)}.</b> That is near the average so far. Every golfer starts at even par for you.</div>`;
    if (F.step === 1) {
      b += `<h2>Who goes low?</h2><p>Tap the golfer who will shoot the lowest score this session.</p>`;
      b += wglOpen.length ? groups((g) => tile(g, 'wgl', F.wgl === g.id, late && g.teed), (k) => `${D.rules.whoGoesLow[k]} strokes off if you’re right`)
        : `<div class="card">Everyone has teed off, so there is no Who Goes Low pick now.</div>${btn('step', 'Next', '', 'data-v="2"')}`;
    } else if (F.step === 2) {
      const full = F.team.length === 5;
      b += `<h2>Fill your five</h2><p>Each one takes off a quarter stroke for every stroke he finishes under par.</p>`;
      b += groups((g) => { const on = F.team.includes(g.id); return tile(g, 'team', on, g.id === F.wgl || (!on && picked(g.group) >= need[g.group])); }, (k) => `${picked(k)} of ${need[k]} picked`);
      b += `<div class="foot row">${full ? '' : btn('fill', 'Pick for me', 'alt')}${btn('step', 'Next', '', `data-v="3" ${full ? '' : 'disabled'}`)}</div>`;
    } else if (F.step === 3) {
      b += `<h2>Who survives the Bear Trap?</h2><p>Holes 15, 16 and 17. Par or better takes strokes off. <b>Over par adds strokes.</b></p><div class="golfers">${F.team.map((id) => { const g = G(id); return tile(g, 'trap', F.trap === id, late && !g.trapOk); }).join('')}</div>`;
      if (!trapAny) b += `<div class="card">Everyone has reached the Bear Trap, so there is no pick now.</div>${btn('step', 'Next', '', 'data-v="4"')}`;
      else if (!F.team.some((id) => !late || G(id).trapOk)) b += `<p>None of your five can still play it. Go back and swap one.</p>`;
    } else {
      b += `<h2>What will the lowest score be?</h2><p>This only breaks ties. Par is ${D.rules.course.pars.reduce((x, y) => x + y)}.</p>
      <div class="guess"><button data-act="guess" data-v="-1" aria-label="Lower">−</button><b>${F.guess ?? '––'}</b><button data-act="guess" data-v="1" aria-label="Higher">+</button></div>
      <label for="team">Team name</label><input id="team" data-in="name" maxlength="20" autocomplete="off" placeholder="Don’t use your real name" value="${esc(F.name)}">
      <div class="foot">${btn('enter', D.me ? 'Save my picks' : 'Lock it in')}</div>`;
    }
    return page(D.me ? 'Change your picks' : 'Make your picks', `${D.session.name}, step ${F.step} of 4`, b, { back: 'stepBack' });
  },
  play() {
    const D = S.detail;
    if (!D) return page('Loading…', '', '<p class="muted center">Getting the session…</p>', { back: 'home' });
    const nav = `<nav>${[['mine', 'My score'], ['board', 'Leaders'], ['golfers', 'Golfers']].map(([k, t]) => `<button data-act="tab" data-v="${k}" aria-pressed="${S.tab === k}">${t}</button>`).join('')}</nav>`;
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
    const jobs = [me.wgl === g.id && 'Who Goes Low', me.trap === g.id && 'Bear Trap'].filter(Boolean).join(' and ');
    const can = D.golfers.filter((x) => x.group === g.group && !x.out && !x.teed && !me.team.some((t) => t.g === x.id));
    b += `<div class="card warn"><h3>${esc(g.name)} withdrew</h3><p>${can.length ? `Tap a replacement in the next ${until(g.swapBy)}, or we’ll choose for you.` : 'No one is left in his group, so we’ll choose the closest golfer.'}${jobs ? ` The new golfer takes over ${jobs}.` : ''}</p><div class="golfers">${can.map((x) => `<button class="g" data-act="swap" data-v="${g.id}:${x.id}">${esc(x.name)}<small>Tees off ${clock(x.tee)}</small></button>`).join('')}</div></div>`;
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
      return open ? `<h2>You’re not in yet</h2><p>It takes about a minute.</p>${btn('startEnter', 'Make my picks')}` : '<h2>Entry is closed</h2><p>You can still follow the leaders and the golfers.</p>';
    }
    if (now() < s.firstTee && s.status === 'open') {
      return `<h2>You’re in, ${esc(me.name)}</h2><p>Play starts at ${clock(s.firstTee)} ET. You can change your picks until then.</p><div class="card lines">${me.team.map((t) => `<div><b>${nm(t.g)}</b><span class="tag">${[t.g === me.wgl && 'Goes low', t.g === me.trap && 'Bear Trap'].filter(Boolean).join(', ')}</span></div>`).join('')}<div><b>Lowest score guess</b><span class="num">${me.guess}</span></div></div>
      <p class="muted">First birdie pick: ${clock(D.next)} ET. A new one opens every ${D.rules.birdiesNext.everyMin} minutes and stays open for ${D.rules.birdiesNext.openMin}.</p>${btn('startEnter', 'Change my picks', 'alt')}${codeNote()}`;
    }
    const row = D.board.find((r) => r.me), sc = me.score, tr = me.trap ? G(me.trap) : null;
    let b = `<div class="score"><b>${two(sc.total)}</b><span>${row.rank === 1 && fin ? 'You won!' : `${row.tied && !fin ? 'T' : ''}${row.rank} of ${D.board.length}`}<small>${me.late ? `Started at ${two(me.start)}` : `Started at ${me.start}`}</small></span></div>`;
    if (fin && !me.feedback) b += feedback();
    b += `<div class="card lines"><div><b>Who Goes Low: ${me.wgl ? nm(me.wgl) : 'no pick'}</b>${fin ? off(sc.wgl) : '<span class="tag">Pending</span>'}<small>${fin ? `Low score was ${D.low}: ${D.lowIds.map(nm).join(', ')}` : me.wgl ? `${where(G(me.wgl))}. Worth ${two(D.rules.whoGoesLow[G(me.wgl).group])} if he has the lowest score.` : ''}</small></div>
      <div><b>Bear Trap: ${tr ? nm(tr.id) : 'no pick'}</b>${sc.trap.done ? off(sc.trap.value) : '<span class="tag">Pending</span>'}<small>${!tr ? '' : sc.trap.done ? `${rel(sc.trap.toPar)} on the three holes` : sc.trap.played ? `${rel(sc.trap.toPar)} after ${sc.trap.played} of 3 holes` : 'Hasn’t finished 15, 16 and 17 yet'}</small></div></div>
      <h3>Low Five</h3><div class="card lines">${sc.five.map((f) => (f.g ? `<div><b>${nm(f.g)}</b>${off(f.value)}<small>${where(G(f.g))}${f.from ? `. For you: ${rel(f.toPar)} over ${f.holes} ${f.holes === 1 ? 'hole' : 'holes'}` : ''}</small></div>` : '<div><b>No golfer</b><span class="num">0.00</span><small>Withdrew, and no one was left to replace him</small></div>')).join('')}</div>
      <h3>Birdie picks</h3><div class="card lines">${sc.calls.slice().reverse().map((x) => `<div><b>${nm(x.g)} on ${x.hole}</b>${x.settled ? off(x.value) : '<span class="tag">Waiting</span>'}</div>`).join('') || '<div><b>None yet</b></div>'}</div>`;
    if (D.next && !D.window) b += `<p class="muted">Next birdie pick: ${clock(D.next)} ET</p>`;
    return b + codeNote();
  },
  board() {
    const D = S.detail, begun = now() >= D.session.firstTee, fin = D.session.status === 'final';
    if (!D.board.length) return '<p>No one has entered yet.</p>';
    return `${fin ? `<h2>${esc(D.board[0].name)} wins with ${two(D.board[0].total)}</h2>` : ''}<table><tbody>${D.board.map((r) => `<tr class="${r.me ? 'me' : ''}"><td>${begun ? `${r.tied && !fin ? 'T' : ''}${r.rank}` : ''}</td><td><b>${esc(r.name)}</b>${r.late ? ' (joined late)' : ''}<small>${begun && r.wglPick ? `Goes low: ${nm(r.wglPick)}` : ''}</small></td><td class="num">${begun ? two(r.total) : 'In'}</td></tr>`).join('')}</tbody></table>${fin && D.board.some((r) => r.tied) ? '<p class="muted">Ties are broken by the closest guess, then Bear Trap, birdie picks and earliest entry.</p>' : ''}`;
  },
  golfers() {
    const D = S.detail, mine = new Set(D.me?.team.map((t) => t.g));
    const list = D.golfers.slice().sort((a, b) => !!a.out - !!b.out || !b.strokes.length - !a.strokes.length || (a.strokes.length ? a.toPar - b.toPar : a.tee - b.tee));
    return `<table><tbody>${list.map((g) => `<tr class="${mine.has(g.id) ? 'me' : ''}"><td>${g.group}</td><td><b>${esc(g.name)}</b><small>${where(g)}</small></td><td class="num">${g.strokes.length ? rel(g.toPar) : ''}</td></tr>`).join('')}</tbody></table>${mine.size ? '<p class="muted">Your five are shaded.</p>' : ''}`;
  },
};
const codeNote = () => (P ? '' : `<p class="muted">Switching phones? Your code is <span class="code">${S.code.slice(0, 5)}-${S.code.slice(5)}</span></p>`);
const feedback = () => `<div class="card"><h3>Two quick questions</h3><p>Would you play this again? 1 is no, 5 is definitely.</p><div class="row">${[1, 2, 3, 4, 5].map((n) => `<button class="g center" data-act="again" data-v="${n}" aria-pressed="${S.fb.again === n}">${n}</button>`).join('')}</div>
  <p style="margin-top:14px">Did you need help making your picks?</p><div class="row"><button class="g center" data-act="helped" data-v="1" aria-pressed="${S.fb.helped === true}">Yes</button><button class="g center" data-act="helped" data-v="0" aria-pressed="${S.fb.helped === false}">No</button></div>
  <label for="fb">What confused you? (optional)</label><input id="fb" data-in="fb" maxlength="500" value="${esc(S.fb.text)}">${btn('feedback', 'Send', '', S.fb.again && S.fb.helped !== null ? '' : 'disabled')}</div>`;

// ---------- scorekeeper screens ----------
VIEWS.k = () => {
  const list = S.data?.sessions || [];
  let b = list.map((s) => `<div class="card"><h3>${esc(s.name)}, ${dayOf(s.date)}</h3><p class="tag">${status(s)[0]}</p>${btn('kOpen', s.status === 'draft' ? 'Check it and open it' : 'Run this session', '', `data-v="${esc(s.id)}"`)}</div>`).join('') || '<p>No sessions yet. Set one up when tee times come out.</p>';
  if (!P) b += btn('kSetup', 'Set up a session', list.length ? 'alt' : '') + btn('kShare', 'Show the QR code', 'alt');
  return page('Scorekeeper', '', b, { back: 'toFan' });
};
VIEWS.kShare = () => page('Invite players', '', `<img class="qr" src="icons/qr.svg" alt="QR code for the game"><p class="center">${esc(APP_URL)}</p><p class="muted center">This is the player link. It does not give anyone scorekeeper access.</p>`, { back: 'k' });
VIEWS.kSetup = () => page('Set up a session', '', `<label for="date">Day</label><input id="date" type="date" data-in="date" value="${S.setup.date}">
  <label for="list">Golfers, one per line</label><p class="muted">Name, tee time, starting hole (1 or 10), rank. Put * before the defending champion. Paste the whole field and the app splits morning and afternoon, then picks each card of 15.</p>
  <textarea id="list" data-in="list" spellcheck="false" autocomplete="off" placeholder="Golfer One, 6:45, 1, 21&#10;* Golfer Two, 12:05, 10, 48">${esc(S.setup.text)}</textarea>${btn('kCreate', 'Make the cards')}<p class="muted">Nobody sees them until you open them.</p>`, { back: 'k' });
VIEWS.kRun = () => {
  const D = S.detail;
  if (!D?.keeper) return page('Loading…', '', '', { back: 'k' });
  const s = D.session;
  if (s.status === 'draft') return page(s.name, 'Not open yet', `<h2>Check the card</h2><p>Play starts ${clock(s.firstTee)}. Late entry closes ${clock(s.closes)}. All times are Eastern.</p>
    ${Object.keys(D.rules.groups).map((k) => `<div class="group">Group ${k}</div><div class="card lines">${D.golfers.filter((g) => g.group === k).map((g) => `<div><b>${esc(g.name)}${g.champ ? ' 🏆' : ''}</b><span>${clock(g.tee)}, hole ${g.start}</span></div>`).join('')}</div>`).join('')}
    ${btn('kPublish', 'Open it for picks')}${btn('kHide', S.sheet?.g === 'hide' ? 'Tap again to delete' : 'Delete it and start over', 'danger')}`, { back: 'k' });
  const nav = `<nav>${[['scores', 'Scores'], ['manage', 'Manage'], ['fans', `Players (${D.board.length})`]].map(([k, t]) => `<button data-act="kTab" data-v="${k}" aria-pressed="${S.kTab === k}">${t}</button>`).join('')}</nav>`;
  return page(s.name, S.queue.length ? `${S.queue.length} ${S.queue.length === 1 ? 'score' : 'scores'} waiting to send` : status(s)[0], S.sheet?.g && G(S.sheet.g) ? golferSheet(G(S.sheet.g)) : KT[S.kTab](), { back: S.sheet?.g ? 'kClose' : 'k', nav });
};
S.kTab = 'scores';
const NAMES = { '-3': 'Albatross', '-2': 'Eagle', '-1': 'Birdie', 0: 'Par', 1: 'Bogey', 2: 'Double' };
const KT = {
  scores() {
    const D = S.detail, s = D.session;
    if (s.status !== 'open') return `<h2>${status(s)[0]}</h2><p>Scores are locked.</p>${TABS.board()}`;
    let b = D.keeper.allDone ? `<div class="card live"><h3>Every golfer is done</h3><p>Check the totals against the leaderboard first. After this, nothing can change.</p>${btn('kFinal', S.sheet?.g === 'final' ? 'Tap again to finish' : 'Finish and name the winner')}</div>` : '';
    const rows = D.golfers.filter((g) => !g.out && g.strokes.length < 18).sort((a, b) => a.tee - b.tee || a.start - b.start || a.rank - b.rank);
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
    let b = `<h3>Fix a score or mark a golfer out</h3><div class="golfers">${D.golfers.map((g) => `<button class="g" data-act="kGolfer" data-v="${g.id}">${esc(g.name)}<small>${where(g)}</small></button>`).join('')}</div>`;
    if (s.status !== 'open') return b;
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
    <h3>Players</h3><table><tbody>${K.fans.map((f) => `<tr><td></td><td><b>${esc(f.name)}</b><small>${f.late ? 'Joined late, ' : 'Entered '}${clock(f.at)}${f.tookSec ? `, took ${f.tookSec} sec` : ''}</small></td><td><button class="link" data-act="kRemove" data-v="${f.id}">${S.sheet?.g === f.id ? 'Tap again' : 'Remove'}</button></td></tr>`).join('')}</tbody></table>`;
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
const twice = (k, f) => { if (S.sheet?.g === k) { S.sheet = null; f(); } else { S.sheet = { g: k }; draw(); } };
const startForm = () => {
  const m = S.detail.me;
  S.form = m ? { step: 1, wgl: m.wgl, team: m.team.map((t) => t.g).filter((id) => id && !G(id).out), trap: m.trap, guess: m.guess, name: m.name } : { step: 1, wgl: null, team: [], trap: null, guess: null, name: mem.get('name', '') };
  S.form.t0 = Date.now(); go('enter');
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
  tab(v) { S.tab = v; draw(); },
  startEnter: startForm,
  step(v) { S.form.step = Number(v); draw(); },
  stepBack() { if (S.form.step === 1) go('play'); else { S.form.step--; draw(); } },
  wgl(v) {
    const F = S.form, k = G(v).group, need = S.detail.rules.picks[k];
    if (F.wgl !== v) {
      F.team = F.team.filter((id) => id !== F.wgl && id !== v);
      while (F.team.filter((id) => G(id).group === k).length >= need) F.team.splice(F.team.findIndex((id) => G(id).group === k), 1);
      F.wgl = v; F.team.unshift(v);
    }
    F.step = 2; draw();
  },
  team(v) { const F = S.form; F.team = F.team.includes(v) ? F.team.filter((x) => x !== v) : [...F.team, v]; if (!F.team.includes(F.trap)) F.trap = null; draw(); },
  fill() {
    const F = S.form, D = S.detail, late = now() >= D.session.firstTee;
    for (const k in D.rules.picks) {
      const pool = D.golfers.filter((g) => g.group === k && !g.out && !F.team.includes(g.id) && (!late || g.holesLeft > 0)).sort(() => Math.random() - 0.5);
      while (F.team.filter((id) => G(id).group === k).length < D.rules.picks[k] && pool.length) F.team.push(pool.pop().id);
    }
    draw();
  },
  trap(v) { S.form.trap = v; S.form.step = 4; draw(); },
  guess(v) { const F = S.form, { min, max } = S.detail.rules.guess; F.guess = F.guess == null ? 66 : Math.min(max, Math.max(min, F.guess + Number(v))); draw(); },
  async enter() {
    const F = S.form;
    if (F.team.length < 5) { F.step = 2; toast('You still need five golfers.'); return draw(); }
    if (F.guess == null) return toast('Use + or − to guess the lowest score.');
    if (F.name.trim().length < 2) { toast('Give your team a name.'); return $('#team')?.focus(); }
    mem.set('name', F.name);
    if (await send('enter', { name: F.name, team: F.team, wgl: F.wgl, trap: F.trap, guess: F.guess, tookSec: (Date.now() - F.t0) / 1000 }, 'You’re in. Good luck!')) { S.tab = 'mine'; go('play'); }
    else refresh();
  },
  pick(v) { send('pick', { window: S.detail.window.id, golfer: v }); },
  swap(v) { const [a, b] = v.split(':'); send('swap', { out: a, in: b }, 'Swapped.'); },
  again(v) { S.fb.again = Number(v); draw(); }, helped(v) { S.fb.helped = v === '1'; draw(); },
  feedback() { send('feedback', S.fb, 'Thank you!'); },
  // practice
  skip(v) { leap(Number(v)); },
  nextWin() { const id = S.detail?.window?.id; leap(480, (d) => d.window && d.window.id !== id); },
  auto() { P.auto = !P.auto; refresh(); draw(); },
  toKeeper() { S.sid = P ? P.sid : null; S.detail = P ? S.detail : null; go(P ? 'kRun' : 'k'); refresh(); },
  toFan() { S.sheet = null; if (!P) S.sid = null; go(P ? 'play' : 'home'); refresh(); },
  // scorekeeper
  k() { if (!P) S.sid = null; go('k'); refresh(); },
  kOpen(v) { S.sid = v; if (S.detail?.id !== v) S.detail = null; S.kTab = 'scores'; go('kRun'); refresh(); },
  kSetup() { go('kSetup'); }, kShare() { go('kShare'); },
  async kCreate() { S.sid = null; if (await send('keeper.create', { date: S.setup.date, text: S.setup.text }, 'Done. Now check each card.')) { S.setup.text = ''; go('k'); } },
  kPublish() { send('keeper.publish', {}, 'Open. Players can make picks now.'); },
  kHide() { twice('hide', async () => { if (await send('keeper.hide')) ACT.k(); }); },
  kTab(v) { S.kTab = v; S.sheet = null; draw(); },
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
  date: (v) => { S.setup.date = v; }, list: (v) => { S.setup.text = v; }, delay: (v) => { S.delay = v; },
};
document.addEventListener('input', (e) => IN[e.target.dataset?.in]?.(e.target.value));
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
  if (++beat % 15 === 0 || zero || (opens && beat % 4 === 0)) { if (S.queue.length) flush(); else refresh(); }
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
