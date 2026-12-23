// The screen: title, table, menus. All rules live in engine.js and ai.js.
import { play, unlock, setEnabled } from './sound.js';
import { rankNum, isWild, isBlack3 } from './cards.js';
import * as E from './engine.js';
import { aiAct, hint as aiHint } from './ai.js';
import { t, setLang } from './i18n.js';

const HUMAN = 0;
const SPEED = { slow: 1500, normal: 1000, fast: 450, instant: 0 };
const SUIT_SYM = { H: '♥', D: '♦', S: '♠', C: '♣' };
const SUIT_ORDER = { S: 0, H: 1, C: 2, D: 3 };
const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------ settings & saves
const defaults = { sound: true, lang: 'pt', big: false, speed: 'normal', level: 'medium', len: 1, sort: 'suit' };
let settings = { ...defaults, ...safeParse(localStorage.getItem('canastra.settings')) };
function safeParse(s) { try { return JSON.parse(s) || {}; } catch { return {}; } }
setEnabled(settings.sound);
function saveSettings() { localStorage.setItem('canastra.settings', JSON.stringify(settings)); }
function saveGame() { if (S) localStorage.setItem('canastra.save', JSON.stringify({ S, match })); }
function loadGame() { const d = safeParse(localStorage.getItem('canastra.save')); return d && d.S && d.match ? d : null; }
function clearSave() { localStorage.removeItem('canastra.save'); }

// ------------------------------------------------------------ game state
let S = null;          // the round
let match = null;      // { level, len, wins:[0,0], round, starter, counted }
let sel = new Set();   // selected card ids
let undoStack = [];
let fresh = new Set(); // cards that just arrived in your hand
let hintState = null;
let turnLog = [];
let logSeat = -1;
let runId = 0;
let paused = false;
let animate = false;
let zonePrev = {}, zoneNow = {};
let toastTimer = null;

const seatName = (s) => (s === 0 ? t('you') : t('seat' + s));
const rankLabel = (r) => (r === 'T' ? '10' : r);
const cardName = (c) => (c.r === 'JK' ? t('joker') : rankLabel(c.r) + SUIT_SYM[c.s]);
const posLabel = (p) => (p === 1 || p === 14 ? 'A' : p === 11 ? 'J' : p === 12 ? 'Q' : p === 13 ? 'K' : String(p));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ------------------------------------------------------------ card drawing
const use = (id, cls = '') => `<svg class="${cls}" viewBox="0 0 24 24"><use href="#${id}"/></svg>`;
const SUIT_ID = { H: 's-h', D: 's-d', S: 's-s', C: 's-c' };
const PIPS = {
  2: [[1, 0], [1, 6]], 3: [[1, 0], [1, 3], [1, 6]], 4: [[0, 0], [2, 0], [0, 6], [2, 6]],
  5: [[0, 0], [2, 0], [1, 3], [0, 6], [2, 6]], 6: [[0, 0], [2, 0], [0, 3], [2, 3], [0, 6], [2, 6]],
  7: [[0, 0], [2, 0], [1, 1.5], [0, 3], [2, 3], [0, 6], [2, 6]],
  8: [[0, 0], [2, 0], [1, 1.5], [0, 3], [2, 3], [1, 4.5], [0, 6], [2, 6]],
  9: [[0, 0], [2, 0], [0, 2], [2, 2], [1, 3], [0, 4], [2, 4], [0, 6], [2, 6]],
  10: [[0, 0], [2, 0], [1, 1], [0, 2], [2, 2], [0, 4], [2, 4], [1, 5], [0, 6], [2, 6]],
};

function cardHTML(c, o = {}) {
  const cls = ['card'];
  if (c.r === 'JK') cls.push('joker'); else if (c.s === 'H' || c.s === 'D') cls.push('red');
  if (o.cls) cls.push(o.cls);
  if (o.zone) {
    (zoneNow[o.zone] ||= new Set()).add(c.id);
    if (animate && !(zonePrev[o.zone] && zonePrev[o.zone].has(c.id))) cls.push('enter');
  }
  const attrs = o.attrs || '';
  let tag = o.newTag ? `<span class="newtag">${esc(t('newTag'))}</span>` : '';
  if (o.as != null) tag += `<span class="wtag">★<i>${posLabel(o.as)}</i></span>`;
  else if (o.star && c.r !== 'JK') tag += '<span class="wtag">★</span>';
  const file = c.r === 'JK' ? (c.id % 2 ? 'Joker1' : 'Joker2') : (c.r === 'T' ? '10' : c.r) + c.s;
  const label = c.r === 'JK' ? '' : rankLabel(c.r);
  const idx = c.r === 'JK' ? '' : `<div class="idx"><b>${label}</b>${use(SUIT_ID[c.s])}</div>`;
  return `<div class="${cls.join(' ')} pic${c.r === 'JK' ? ' joker' : ''}" ${attrs}><img src="cards/${file}.svg" alt="" draggable="false">${tag}</div>`;
}
const backHTML = () => '<div class="card back"></div>';

// ------------------------------------------------------------ rendering
function humanTurn() { return S && S.phase !== 'over' && S.turn === HUMAN; }
function sortedHand() {
  const h = S.hands[HUMAN].slice();
  const suitKey = (c) => (c.r === 'JK' ? 99 : SUIT_ORDER[c.s]);
  const rk = (c) => (c.r === 'JK' ? 99 : rankNum(c.r));
  if (settings.sort === 'rank') h.sort((a, b) => rk(a) - rk(b) || suitKey(a) - suitKey(b));
  else h.sort((a, b) => suitKey(a) - suitKey(b) || rk(a) - rk(b));
  return h;
}

function currentOptions() {
  if (!humanTurn() || S.phase !== 'play' || !sel.size) return { newMeld: false, addTo: [] };
  return E.selectionOptions(S, [...sel]);
}

function statusMsg(opts) {
  if (S.phase === 'over') return { main: t('roundOver'), sub: '' };
  if (!humanTurn()) {
    return { main: t('turnOf', seatName(S.turn)), sub: turnLog.slice(-3).join(' · ') };
  }
  if (S.phase === 'draw') {
    const pc = E.pileCheck(S);
    if (pc.ok) return { main: t('yourTurn'), sub: t('subDraw') };
    return { main: t('yourTurn'), sub: t('subDrawNoPile', t('why_' + pc.reason === 'why_phase' ? 'why_empty' : 'why_' + pc.reason)) };
  }
  const mustCard = S.mustUse != null ? S.hands[HUMAN].find((c) => c.id === S.mustUse) : null;
  if (!sel.size) {
    if (mustCard) return { main: t('useTop'), sub: t('useTopSub', cardName(mustCard)) };
    return { main: t('selNone'), sub: t('selNoneSub') };
  }
  if (opts.newMeld) return { main: t('selMeld'), sub: t('selMeldSub') };
  if (opts.addTo.length) return { main: t('selAdd'), sub: opts.addTo.length === 1 ? t('selAddOne') : t('selAddMany') };
  if (sel.size === 1) return { main: t('selDiscard'), sub: t('selDiscardSub') };
  if (sel.size === 2) return { main: t('selMore'), sub: t('selMoreSub') };
  return { main: t('selBad'), sub: t('selBadSub') };
}

function renderHead() {
  const live = E.liveScore(S);
  const chip = match.len === 1 ? t('bestOf', 1) : `${t('round', match.round)} · ${t('bestOf', match.len)} · ${match.wins[0]}–${match.wins[1]}`;
  $('head').innerHTML = `
    <div class="brand">Canastra<small>${t('tagline')}</small></div>
    <div class="scorebox"><span class="chip">${esc(chip)}</span>
      <div class="score" aria-label="${t('us')} / ${t('them')}">
        <div class="us"><span>${t('us')}</span><b>${live[0].total}</b></div>
        <div class="them"><span>${t('them')}</span><b>${live[1].total}</b></div>
      </div></div>
    <div class="tools">
      <div class="seg" role="group" aria-label="Idioma / Language">
        <button data-act="lang" data-v="pt" aria-pressed="${settings.lang === 'pt'}">PT</button>
        <button data-act="lang" data-v="en" aria-pressed="${settings.lang === 'en'}">EN</button>
      </div>
      <button class="round${settings.sound ? '' : ' off'}" data-act="sound" aria-pressed="${settings.sound}" aria-label="${t('sound')}"><svg viewBox="0 0 24 24"><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z"/>${settings.sound ? '<path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11"/>' : '<path d="M16 9.5l5 5M21 9.5l-5 5"/>'}</svg></button>
      <button class="round" data-act="menu" aria-label="${t('menu')}"><svg viewBox="0 0 24 24"><path d="M4 7h16M4 12h16M4 17h16"/></svg></button>
    </div>`;
}

function playerTag(seat, extra = '') {
  const team = seat % 2 === 0 ? 'us' : 'them';
  const initial = seat === 0 ? '' : seatName(seat)[0];
  const turn = S.phase !== 'over' && S.turn === seat ? ' turn' : '';
  return `<div class="tag ${team}${turn}"><span class="avatar">${initial || '★'}</span>${esc(seatName(seat))}${extra}<span class="n">${S.hands[seat].length}</span></div>`;
}
function backs(n) { return `<div class="backs">${Array(Math.min(n, 12)).fill(backHTML()).join('')}</div>`; }

function meldHTML(m, team, idx, opts) {
  const cards = m.cards.map((x) => cardHTML(x.c, { zone: team === 0 ? 'our' : 'their', as: x.wild ? x.pos : null })).join('');
  const target = team === 0 && opts && opts.addTo.includes(idx);
  const hinted = team === 0 && hintState && hintState.type === 'add' && hintState.idx === idx;
  const can = E.isCanastra(m);
  const badge = can ? `<span class="badge ${E.isClean(m) ? 'real' : 'suja'}">${t(E.isClean(m) ? 'real' : 'suja')}</span>` : '';
  const attrs = target ? `data-act="meld" data-idx="${idx}" role="button" tabindex="0"` : '';
  return `<div class="meldwrap${target ? ' target' : ''}" ${attrs}><div class="meld">${cards}</div>${badge}</div>`;
}

function mortoChip(team) {
  return `<span class="chip">${t(S.mortoTaken[team] ? 'mortoTaken' : 'mortoAvail')}</span>`;
}
function red3Chip(team) { return S.red3[team].length ? `<span class="chip">${t('red3', S.red3[team].length)}</span>` : ''; }

function renderTable(opts) {
  const top = E.topCard(S);
  const n = S.discard.length;
  const myDraw = humanTurn() && S.phase === 'draw';
  const pc = myDraw ? E.pileCheck(S) : { ok: false };
  const blocked = top && (isWild(top) || isBlack3(top));
  const fan = n
    ? `<div class="fan">${S.discard.slice(-5).map((c) => cardHTML(c, { zone: 'disc' })).join('')}</div>`
    : '<div class="slot"></div>';
  const ours = S.melds[0].map((m, i) => meldHTML(m, 0, i, opts)).join('') || `<div class="empty-note">${t('noGames')}</div>`;
  const theirs = S.melds[1].map((m, i) => meldHTML(m, 1, i, null)).join('') || `<div class="empty-note">${t('noGames')}</div>`;
  $('table').innerHTML = `
    <section class="player partner">${playerTag(2)}${backs(S.hands[2].length)}</section>
    <section class="player side left">${playerTag(1)}${backs(S.hands[1].length)}</section>
    <section class="center">
      <div class="tray">
        <button class="btn pink" id="btnDraw" data-act="draw" ${myDraw ? '' : 'disabled'}>${t('draw')}</button>
        <div class="pile p1" ${myDraw ? 'data-act="draw"' : ''}>
          <span class="label">${t('stock')}</span>
          <div class="stack">${backHTML()}${backHTML()}${backHTML()}</div>
          <span class="count">${S.stock.length}</span>
        </div>
        <div class="pile p2${n ? '' : ' emptypile'}" ${n ? 'data-act="pile" role="button" tabindex="0"' : ''}>
          <span class="label">${t('discard')}</span>
          ${fan}
          ${blocked ? `<span class="blocked">${t('blocked')}</span>` : ''}
          <span class="count">${t('cards', n)}${n > 1 ? ' · ' + t('seeAll') : ''}</span>
        </div>
        <button class="btn pink" id="btnTake" data-act="take" ${pc.ok ? '' : 'disabled'}>${t('take')}</button>
      </div>
      <div class="panels">
        <div class="panel"><h3>${t('ourGames')} ${mortoChip(0)}${red3Chip(0)}</h3><div class="meldrow">${ours}</div></div>
        <div class="panel theirs"><h3>${t('theirGames')} ${mortoChip(1)}${red3Chip(1)}</h3><div class="meldrow">${theirs}</div></div>
      </div>
    </section>
    <section class="player side right">${playerTag(3)}${backs(S.hands[3].length)}</section>`;
}

function renderDock(opts) {
  const m = statusMsg(opts);
  const mine = humanTurn();
  const play = mine && S.phase === 'play';
  const mustPending = play && S.mustUse != null && S.hands[HUMAN].some((c) => c.id === S.mustUse);
  let mainLabel = t('meld'), mainOn = false;
  if (play && sel.size) {
    if (opts.newMeld) { mainOn = true; }
    else if (opts.addTo.length === 1) { mainLabel = t('addTo'); mainOn = true; }
    else if (opts.addTo.length > 1) { mainLabel = t('addTo'); }
  }
  const discOn = play && sel.size === 1 && !mustPending;
  const hand = sortedHand().map((c) => cardHTML(c, {
    zone: 'hand', star: isWild(c), newTag: fresh.has(c.id) && fresh.size <= 2,
    cls: [sel.has(c.id) ? 'sel' : '', fresh.has(c.id) ? 'fresh' : '', mustPending && c.id === S.mustUse ? 'must' : '',
      hintState && hintState.ids && hintState.ids.includes(c.id) ? 'hint' : ''].join(' '),
    attrs: `data-act="card" data-id="${c.id}" role="button" tabindex="0" aria-label="${esc(cardName(c))}"`,
  })).join('');
  $('dock').innerHTML = `
    <div class="status">
      <div class="grp sec">
        <button class="btn ghost small" data-act="undo" ${play && undoStack.length ? '' : 'disabled'}>${t('undo')}</button>
        <button class="btn ghost small" data-act="hint" ${mine ? '' : 'disabled'}>${t('hint')}</button>
        <button class="btn ghost small" data-act="sort">${t(settings.sort === 'suit' ? 'sortSuit' : 'sortRank')}</button>
      </div>
      <div class="msg">${esc(m.main)}${m.sub ? `<small>${esc(m.sub)}</small>` : ''}</div>
      <div class="grp pri">
        <button class="btn green" data-act="main" ${mainOn ? '' : 'disabled'}>${mainLabel}</button>
        <button class="btn pink" data-act="discard" ${discOn ? '' : 'disabled'}>${t('discardBtn')}</button>
      </div>
    </div>
    <div class="hand" id="hand">${hand}</div>`;
}

// Squeeze a big hand (after taking the pile) so every card's corner stays readable.
function fitHand() {
  const hand = $('hand');
  if (!hand) return;
  const cards = [...hand.querySelectorAll(':scope > .card')];
  const n = cards.length;
  hand.style.removeProperty('--ml');
  if (n < 2) return;
  const cw = cards[0].offsetWidth;
  const W = hand.clientWidth - 24;
  const defStep = cw * (window.innerWidth <= 860 ? 0.45 : 0.6);
  const need = (W - cw) / (n - 1);
  const gap = 6;
  if (need >= cw + gap) { hand.classList.add('spread'); hand.style.setProperty('--ml', gap + 'px'); return; }
  if (need >= defStep) return;
  const minStep = Math.max(22, cw * 0.36);
  if (need >= minStep) { hand.style.setProperty('--ml', need - cw + 'px'); return; }
  const perRow = Math.ceil(n / 2);
  const r1 = document.createElement('div'), r2 = document.createElement('div');
  r1.className = r2.className = 'hrow';
  cards.forEach((c, i) => (i < perRow ? r1 : r2).appendChild(c));
  hand.append(r1, r2);
  hand.classList.add('two');
  hand.style.setProperty('--ml', Math.max(minStep, (W - cw) / (perRow - 1)) - cw + 'px');
}
window.addEventListener('resize', () => { if (S) render(); });

function render() {
  if (!S) return;
  zoneNow = {};
  sel = new Set([...sel].filter((id) => S.hands[HUMAN].some((c) => c.id === id)));
  fresh = new Set([...fresh].filter((id) => S.hands[HUMAN].some((c) => c.id === id)));
  const opts = currentOptions();
  renderHead();
  renderTable(opts);
  renderDock(opts);
  zonePrev = zoneNow;
  animate = true;
  fitHand();
  document.documentElement.classList.toggle('big', !!settings.big);
  document.documentElement.lang = settings.lang === 'pt' ? 'pt-BR' : 'en';
}

// ------------------------------------------------------------ messages
function flash(text, ms = 3200) {
  const el = $('toast');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, ms);
}
let revealTimer = null;
function showReveal(cards, title) {
  const el = $('reveal');
  el.innerHTML = `<div class="box"><div class="t">${esc(title)}</div><div class="cards">${cards.map((c) => cardHTML(c)).join('')}</div></div>`;
  el.hidden = false;
  clearTimeout(revealTimer);
  revealTimer = setTimeout(hideReveal, 2200);
}
function hideReveal() { clearTimeout(revealTimer); $('reveal').hidden = true; }
document.addEventListener('click', (e) => { if (e.target.closest('#reveal')) hideReveal(); });

function flashErr(err) {
  play('error');
  const mustCard = S.mustUse != null ? S.hands[HUMAN].find((c) => c.id === S.mustUse) : null;
  const map = {
    invalid: t('e_invalid'), keepOne: t('e_keepOne'), phase: t('e_phase'),
    mustUse: mustCard ? t('e_mustUse', cardName(mustCard)) : t('e_phase'),
  };
  flash(map[err] || t('e_invalid'));
}

function drainEvents(human) {
  const evs = S.events.splice(0);
  for (const ev of evs) {
    if (ev.type === 'over') continue;
    const n = seatName(ev.seat);
    if (human && ev.seat === HUMAN) {
      if (ev.type === 'red3') { flash(t('f_red3')); play('bonus'); }
      else if (ev.type === 'morto') { flash(t('f_morto')); play('bonus'); }
      else if (ev.type === 'add' && ev.canastra) { flash(t('f_canastra'), 1800); play('canastra'); }
      continue;
    }
    if (ev.seat !== logSeat) { logSeat = ev.seat; turnLog = []; }
    const cv = ev.seat === 2 ? 0.55 : 0.4;
    if (ev.type === 'draw') play('draw', cv); else if (ev.type === 'take') play('take', cv); else if (ev.type === 'discard') play('discard', cv);
    else if (ev.type === 'meld' || ev.type === 'add') play(ev.canastra ? 'canastra' : 'meld', cv * 0.8);
    else if (ev.type === 'red3' || ev.type === 'morto') play('bonus', cv);
    let line = null;
    if (ev.type === 'draw') line = t('ev_draw', n);
    else if (ev.type === 'take') line = t('ev_take', n, ev.n);
    else if (ev.type === 'meld') line = t('ev_meld', n, ev.n);
    else if (ev.type === 'add') line = t('ev_add', n, ev.n) + (ev.canastra ? ' — ' + t('ev_canastra') : '');
    else if (ev.type === 'discard') line = t('ev_discard', n, cardName(ev.card));
    else if (ev.type === 'red3') line = t('ev_red3', n);
    else if (ev.type === 'morto') line = t('ev_morto', n);
    if (line) turnLog.push(line);
  }
}

// ------------------------------------------------------------ flow
function startMatch(level, len) {
  settings.level = level; settings.len = len; saveSettings();
  match = { level, len, wins: [0, 0], round: 1, starter: 0, counted: false };
  startRound();
}
function startRound() {
  runId++;
  S = E.newRound({ starter: match.starter });
  match.counted = false;
  sel.clear(); undoStack = []; fresh.clear(); hintState = null; turnLog = []; logSeat = -1;
  zonePrev = {}; animate = false;
  closeOverlay();
  drainEvents(true);
  saveGame();
  render();
  advance();
}

function advance() {
  if (!S) return;
  if (S.phase === 'over') { onRoundOver(); return; }
  if (S.turn !== HUMAN) { cpuLoop(); return; }
  turnLog = []; logSeat = -1;
  if (!mutedTurn) play('turn');
  render();
}
let mutedTurn = false;

async function cpuLoop() {
  const id = ++runId;
  while (S && S.phase !== 'over' && S.turn !== HUMAN) {
    const ms = SPEED[settings.speed];
    await sleep(ms === 0 ? 25 : ms);
    while (paused) { await sleep(150); if (id !== runId) return; }
    if (id !== runId) return;
    aiAct(S, match.level);
    drainEvents(false);
    saveGame();
    render();
  }
  if (id !== runId) return;
  advance();
}

function human(fn, { snapshot = false, clearSel = true } = {}) {
  const before = snapshot ? structuredClone(S) : null;
  const r = fn();
  if (!r.ok) { flashErr(r.err); return r; }
  if (snapshot) undoStack.push(before);
  hintState = null;
  if (clearSel) sel.clear();
  drainEvents(true);
  if (S.turn !== HUMAN || S.phase === 'over') fresh.clear();
  saveGame();
  render();
  if (S.phase === 'over' || S.turn !== HUMAN) advance();
  return r;
}

const actions = {
  card(el) {
    if (!humanTurn()) return;
    if (S.phase === 'draw') { flash(t('e_drawFirst')); return; }
    const id = Number(el.dataset.id);
    if (sel.has(id)) { sel.delete(id); play('deselect'); } else { sel.add(id); play('select'); }
    hintState = null;
    render();
  },
  draw() {
    if (!humanTurn() || S.phase !== 'draw') return;
    const before = new Set(S.hands[HUMAN].map((c) => c.id));
    undoStack = [];
    const r = human(() => E.actDraw(S));
    if (r.ok) {
      play('draw');
      const got = S.hands[HUMAN].filter((c) => !before.has(c.id));
      got.forEach((c) => fresh.add(c.id));
      render();
      if (got.length) showReveal(got, t('drew'));
    }
  },
  take() {
    if (!humanTurn() || S.phase !== 'draw') return;
    undoStack = [];
    const before = S.hands[HUMAN].length;
    const r = human(() => E.actTakePile(S));
    if (r.ok) {
      play('take');
      fresh.clear();
      const n = S.hands[HUMAN].length - before;
      S.hands[HUMAN].slice(-n).forEach((c) => fresh.add(c.id));
      render();
      showReveal([S.hands[HUMAN].find((c) => c.id === S.mustUse)], t('tookPile', n));
    }
  },
  main() {
    const o = currentOptions();
    const ids = [...sel];
    let r = null;
    if (o.newMeld) r = human(() => E.actMeld(S, ids), { snapshot: true });
    else if (o.addTo.length === 1) r = human(() => E.actAdd(S, o.addTo[0], ids), { snapshot: true });
    if (r && r.ok) play('meld');
  },
  meld(el) {
    const idx = Number(el.dataset.idx);
    const ids = [...sel];
    const r = human(() => E.actAdd(S, idx, ids), { snapshot: true });
    if (r.ok) play('meld');
  },
  discard() {
    if (sel.size !== 1) { flash(t('e_one')); return; }
    const id = [...sel][0];
    const r = human(() => E.actDiscard(S, id));
    if (r.ok) play('discard');
  },
  undo() {
    if (!undoStack.length || !humanTurn()) return;
    play('tick');
    S = undoStack.pop();
    S.events = [];
    sel.clear(); hintState = null;
    saveGame(); render();
  },
  hint() {
    if (!humanTurn()) return;
    const h = aiHint(S);
    if (!h) { flash(t('f_noHint')); return; }
    hintState = h;
    sel.clear();
    if (h.type === 'draw') flash(t('h_draw'));
    else if (h.type === 'take') flash(t('h_take'));
    else if (h.type === 'meld') { h.ids.forEach((id) => sel.add(id)); flash(t('h_meld')); }
    else if (h.type === 'add') { h.ids.forEach((id) => sel.add(id)); flash(t('h_add')); }
    else if (h.type === 'discard') flash(t('h_discard'));
    render();
  },
  sound() { settings.sound = !settings.sound; setEnabled(settings.sound); saveSettings(); render(); play('bonus'); },
  sort() { settings.sort = settings.sort === 'suit' ? 'rank' : 'suit'; saveSettings(); render(); },
  lang(el) { settings.lang = el.dataset.v; setLang(settings.lang); saveSettings(); refreshAll(); },
  pile() { openPile(); },
  menu() { openMenu(); },
};

function refreshAll() {
  if (overlayKind === 'title') showTitle();
  else if (overlayKind === 'menu') openMenu();
  else if (overlayKind === 'how') openHow(howReturn);
  else if (overlayKind === 'round') showRoundEnd();
  else if (overlayKind === 'pile') openPile();
  if (S) render();
}

// ------------------------------------------------------------ overlays
let overlayKind = null;
let howReturn = 'title';
function openOverlay(kind, html, full = false) {
  overlayKind = kind;
  const o = $('overlay');
  o.className = 'overlay' + (full ? ' full' : '');
  o.innerHTML = html;
  o.hidden = false;
  $('toast').hidden = true;
  paused = kind !== 'round' && kind !== null;
}
function closeOverlay() {
  overlayKind = null;
  $('overlay').hidden = true;
  $('overlay').innerHTML = '';
  paused = false;
}
const seg = (act, items, cur) => `<div class="seg" role="group">${items.map(([v, label]) => `<button data-act="${act}" data-v="${v}" aria-pressed="${String(cur) === String(v)}">${esc(label)}</button>`).join('')}</div>`;
const langSeg = () => seg('lang', [['pt', 'PT'], ['en', 'EN']], settings.lang);

function showTitle() {
  const save = loadGame();
  const canContinue = save && save.S.phase !== 'over' || (save && save.match && !save.match.counted);
  const lvDesc = { easy: t('easyD'), medium: t('mediumD'), hard: t('hardD') }[settings.level];
  openOverlay('title', `
    <div class="title">
      <div><div class="logo">Canastra</div><div class="logo-sub">${t('tagline')}</div></div>
      <div class="suitrow"><span class="r">♥</span><span>♠</span><span class="r">♦</span><span>♣</span></div>
      <div class="box">
        <div><h4>${t('difficulty')}</h4>${seg('level', [['easy', t('easy')], ['medium', t('medium')], ['hard', t('hard')]], settings.level)}<div class="desc">${lvDesc}</div></div>
        <div><h4>${t('match')}</h4>${seg('len', [[1, t('bestOf', 1)], [3, t('bestOf', 3)], [5, t('bestOf', 5)]], settings.len)}</div>
        <button class="btn green big" data-act="play">${t('play')}</button>
        ${canContinue ? `<button class="btn blue" data-act="continue">${t('continueGame')}</button>` : ''}
        <button class="btn ghost" data-act="how-title">${t('howTo')}</button>
        <button class="btn" disabled>${t('online')}</button>
      </div>
      <div class="row" style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;justify-content:center">
        ${langSeg()}${seg('big', [[0, t('normal')], [1, t('larger')]], settings.big ? 1 : 0)}
      </div>
    </div>`, true);
}

function openMenu() {
  openOverlay('menu', `
    <div class="modal" role="dialog" aria-label="${t('menu')}">
      <header><h2>${t('menu')}</h2><button class="x" data-act="close" aria-label="${t('close')}">×</button></header>
      <div class="body">
        <button class="btn green" data-act="close">${t('resume')}</button>
        <div class="row"><button class="btn ghost" style="background:#e5ece8;color:#1d2b24;box-shadow:0 5px 0 #b8c4bd" data-act="how-menu">${t('howTo')}</button>
        <button class="btn pink" data-act="newgame">${t('newGame')}</button></div>
        <div><h4>${t('language')}</h4>${langSeg()}</div>
        <div><h4>${t('sound')}</h4>${seg('soundset', [[1, t('on')], [0, t('off')]], settings.sound ? 1 : 0)}</div>
        <div><h4>${t('textSize')}</h4>${seg('big', [[0, t('normal')], [1, t('larger')]], settings.big ? 1 : 0)}</div>
        <div><h4>${t('cpuSpeed')}</h4>${seg('speed', [['slow', t('slow')], ['normal', t('speedNormal')], ['fast', t('fast')], ['instant', t('instant')]], settings.speed)}</div>
      </div>
    </div>`);
}

function openHow(back) {
  howReturn = back;
  openOverlay('how', `
    <div class="modal wide" role="dialog" aria-label="${t('howTitle')}">
      <header><h2>${t('howTitle')}</h2><button class="x" data-act="how-back" aria-label="${t('close')}">×</button></header>
      <div class="body"><ul>${t('how').map((l) => `<li>${esc(l)}</li>`).join('')}</ul>
      <button class="btn green" data-act="how-back">${t('back')}</button></div>
    </div>`, back === 'title');
}

function openPile() {
  openOverlay('pile', `
    <div class="modal wide" role="dialog">
      <header><h2>${t('pileTitle', S.discard.length)}</h2><button class="x" data-act="close" aria-label="${t('close')}">×</button></header>
      <div class="body"><div class="pilegrid">${S.discard.map((c) => cardHTML(c)).join('')}</div>
      <div class="note">${t('pileNote')}</div>
      <button class="btn green" data-act="close">${t('close')}</button></div>
    </div>`);
}

function confirmNew() {
  openOverlay('confirm', `
    <div class="modal" role="dialog">
      <header><h2>${t('newGame')}</h2></header>
      <div class="body"><p>${t('confirmNew')}</p>
        <div class="row"><button class="btn pink" data-act="leave">${t('yesLeave')}</button>
        <button class="btn green" data-act="close">${t('noStay')}</button></div></div>
    </div>`);
}

function onRoundOver() {
  soundedOver = false;
  if (!match.counted) {
    match.counted = true;
    const sc = S.over.score;
    if (sc[0].total > sc[1].total) match.wins[0]++;
    else if (sc[1].total > sc[0].total) match.wins[1]++;
    saveGame();
  }
  render();
  setTimeout(showRoundEnd, S.over.reason === 'out' ? 900 : 400);
}

let soundedOver = false;
function showRoundEnd() {
  if (!S || S.phase !== 'over') return;
  const sc = S.over.score;
  const need = Math.ceil(match.len / 2);
  const matchOver = match.wins[0] >= need || match.wins[1] >= need;
  const diff = sc[0].total - sc[1].total;
  let headline, cls = '';
  if (matchOver) { const w = match.wins[0] >= need; headline = t(w ? 'wonMatch' : 'lostMatch'); cls = w ? 'win' : 'lose'; }
  else if (diff > 0) { headline = t('wonRound'); cls = 'win'; }
  else if (diff < 0) { headline = t('lostRound'); cls = 'lose'; }
  if (cls && !soundedOver) { soundedOver = true; play(cls); }
  else headline = t('tieRound');
  const why = S.over.reason === 'out' ? t('r_out', seatName(S.over.out)) : S.over.reason === 'stock' ? t('r_stock') : t('r_cap');
  const fmt = (v) => (v > 0 ? '+' + v : String(v));
  const cell = (v) => `<td class="${v < 0 ? 'neg' : ''}">${fmt(v)}</td>`;
  const row = (label, a, b, subA = '', subB = '', always = true) => (always || a || b)
    ? `<tr><td>${label}</td><td class="${a < 0 ? 'neg' : ''}">${fmt(a)}${subA ? `<small>${subA}</small>` : ''}</td><td class="${b < 0 ? 'neg' : ''}">${fmt(b)}${subB ? `<small>${subB}</small>` : ''}</td></tr>` : '';
  const canSub = (s) => [s.nReal ? t('realN', s.nReal) : '', s.nSuja ? t('sujaN', s.nSuja) : ''].filter(Boolean).join(' · ');
  openOverlay('round', `
    <div class="modal wide" role="dialog">
      <header><h2>${t('roundOver')}</h2></header>
      <div class="body">
        <div class="big-win ${cls}">${headline}</div>
        <div class="sub">${esc(why)}${match.len > 1 ? ' ' + t('score', match.wins[0], match.wins[1]) : ''}</div>
        <table class="sc">
          <tr><th></th><th>${t('us')}</th><th>${t('them')}</th></tr>
          ${row(t('rowMelds'), sc[0].meldPts, sc[1].meldPts)}
          ${row(t('rowCan'), sc[0].canBonus, sc[1].canBonus, canSub(sc[0]), canSub(sc[1]))}
          ${row(t('rowRed3'), sc[0].red3Pts, sc[1].red3Pts, '', '', false)}
          ${row(t('rowOut'), sc[0].outBonus, sc[1].outBonus, '', '', false)}
          ${row(t('rowMorto'), sc[0].mortoPenalty, sc[1].mortoPenalty, '', '', false)}
          ${row(t('rowHand'), sc[0].handPts, sc[1].handPts)}
          <tr class="tot"><td>${t('rowTotal')}</td>${cell(sc[0].total).replace('+', '')}${cell(sc[1].total).replace('+', '')}</tr>
        </table>
        ${matchOver
          ? `<div class="row"><button class="btn green" data-act="again">${t('newMatch')}</button><button class="btn ghost" style="background:#e5ece8;color:#1d2b24;box-shadow:0 5px 0 #b8c4bd" data-act="tomenu">${t('toMenu')}</button></div>`
          : `<button class="btn green big" data-act="next">${t('nextRound')}</button>`}
      </div>
    </div>`);
}

Object.assign(actions, {
  level(el) { settings.level = el.dataset.v; saveSettings(); showTitle(); },
  len(el) { settings.len = Number(el.dataset.v); saveSettings(); showTitle(); },
  big(el) { settings.big = el.dataset.v === '1'; saveSettings(); document.documentElement.classList.toggle('big', settings.big); refreshAll(); },
  soundset(el) { settings.sound = el.dataset.v === '1'; setEnabled(settings.sound); saveSettings(); openMenu(); play('bonus'); },
  speed(el) { settings.speed = el.dataset.v; saveSettings(); openMenu(); },
  play() { startMatch(settings.level, settings.len); },
  continue() {
    const d = loadGame();
    if (!d) return;
    S = d.S; match = d.match; sel.clear(); undoStack = []; fresh.clear(); hintState = null; turnLog = []; logSeat = -1;
    zonePrev = {}; animate = false; closeOverlay(); render(); advance();
  },
  'how-title'() { openHow('title'); },
  'how-menu'() { openHow('menu'); },
  'how-back'() { if (howReturn === 'title') showTitle(); else openMenu(); },
  close() { if (overlayKind === 'round') return; closeOverlay(); if (S) render(); },
  newgame() { confirmNew(); },
  leave() { runId++; S = null; clearSave(); showTitle(); },
  next() { match.round++; match.starter = (match.starter + 1) % 4; startRound(); },
  again() { startMatch(match.level, match.len); },
  tomenu() { runId++; S = null; clearSave(); showTitle(); },
});

// ------------------------------------------------------------ events
const OWN_SOUND = new Set(['card', 'draw', 'take', 'main', 'meld', 'discard', 'undo', 'sound']);
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el || el.disabled) return;
  unlock();
  const fn = actions[el.dataset.act];
  if (!OWN_SOUND.has(el.dataset.act)) play('tick');
  if (fn) fn(el);
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const el = e.target.closest('[role="button"][data-act]');
  if (el) { e.preventDefault(); el.click(); }
});

// ------------------------------------------------------------ start
setLang(settings.lang);
document.documentElement.classList.toggle('big', !!settings.big);
// Placeholder so the page is never empty behind the title screen.
$('head').innerHTML = '';
showTitle();
window.__canastra = { get S() { return S; }, get match() { return match; }, settings, actions, E, startMatch };
