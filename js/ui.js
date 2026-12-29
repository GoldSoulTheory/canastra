// The screen: title, table, menus. All rules live in engine.js and ai.js.
import { play, unlock, setEnabled } from './sound.js';
import { rankNum, isWild, isBlack3, isRed3, points } from './cards.js';
import * as E from './engine.js?v=2';
import { aiAct, hint as aiHint } from './ai.js?v=2';
import { t, setLang } from './i18n.js?v=4';

const HUMAN = 0;
const SPEED = { slow: 1500, normal: 1000, fast: 450, instant: 0 };
const SUIT_SYM = { H: '♥', D: '♦', S: '♠', C: '♣' };
const SUIT_ORDER = { S: 0, H: 1, C: 2, D: 3 };
const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------ settings & saves
const defaults = { sound: true, lang: 'pt', big: false, speed: 'normal', level: 'medium', sort: 'suit' };
const TARGET = 5000;
let settings = { ...defaults, ...safeParse(localStorage.getItem('canastra.settings')) };
function safeParse(s) { try { return JSON.parse(s) || {}; } catch { return {}; } }
setEnabled(settings.sound);
function saveSettings() { localStorage.setItem('canastra.settings', JSON.stringify(settings)); }
function saveGame() { if (S) localStorage.setItem('canastra.save', JSON.stringify({ S, match })); }
function loadGame() { const d = safeParse(localStorage.getItem('canastra.save')); if (d && d.match && !d.match.total) d.match.total = [0, 0]; if (d && d.S) E.upgradeRound(d.S); return d && d.S && d.match ? d : null; }
function clearSave() { localStorage.removeItem('canastra.save'); }

// ------------------------------------------------------------ game state
let S = null;          // the round
let match = null;      // { level, total:[0,0], round, starter, counted }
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
let shine = null;      // { team, idx }: the game that just became a canastra
let dealing = false;   // a fresh round: the hand flies in
let openGames = new Set(); // long games the player tapped open: 'team:idx'
let pulses = [];       // piles to bump after the next render
let lastScore = null;
let roundTab = 'score';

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
    if (dealing && o.zone === 'hand') cls.push('deal');
  }
  const attrs = o.attrs || '';
  let tag = o.newTag ? `<span class="newtag">${esc(t('newTag'))}</span>` : '';
  if (o.as != null) tag += `<span class="wtag">★<i>${posLabel(o.as)}</i></span>`;
  else if (o.star && c.r !== 'JK') tag += '<span class="wtag">★</span>';
  const file = c.r === 'JK' ? (c.id % 2 ? 'Joker1' : 'Joker2') : (c.r === 'T' ? '10' : c.r) + c.s;
  const label = c.r === 'JK' ? '' : rankLabel(c.r);
  const idx = c.r === 'JK' ? '' : `<div class="idx"><b>${label}</b>${use(SUIT_ID[c.s])}</div>`;
  return `<div class="${cls.join(' ')} pic${c.r === 'JK' ? ' joker' : ''}" ${attrs}><img src="cards/${file}.svg" alt="" draggable="false">${o.zone === 'our' || o.zone === 'r30' ? `<img class="bold" src="cards/${file}.svg" alt="" draggable="false">` : ''}${tag}</div>`;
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
  if (!humanTurn() || !sel.size) return { newMeld: false, addTo: [], red3: false };
  return E.selectionOptions(S, [...sel]);
}

function statusMsg(opts) {
  if (S.phase === 'over') return { main: t('roundOver'), sub: '' };
  if (!humanTurn()) {
    return { main: t('turnOf', seatName(S.turn)), sub: turnLog.slice(-3).join(' · '), brief: turnLog.slice(-1)[0] };
  }
  if (S.phase === 'draw') {
    if (opts.red3) return { main: t('selRed3'), sub: t('selRed3Sub') };
    const pc = E.pileCheck(S);
    if (pc.ok) return { main: t('yourTurn'), sub: t('subDraw') };
    const why = t('why_' + pc.reason === 'why_phase' ? 'why_empty' : 'why_' + pc.reason);
    return { main: t('yourTurn'), sub: t('subDrawNoPile', why), brief: why };
  }
  const mustCard = S.mustUse != null ? S.hands[HUMAN].find((c) => c.id === S.mustUse) : null;
  if (opts.red3) return { main: t('selRed3'), sub: t('selRed3Sub') };
  if (!sel.size) {
    if (mustCard) return { main: t('useTop'), sub: t('useTopSub', cardName(mustCard)), brief: t('useTopSub', cardName(mustCard)) };
    return { main: t('selNone'), sub: t('selNoneSub') };
  }
  if (opts.newMeld) return { main: t('selMeld'), sub: t('selMeldSub') };
  if (opts.addTo.length === 1) return { main: t('selAdd'), sub: t('selAddOne') };
  if (opts.addTo.length) return { main: t('selAdd'), sub: t('selAddMany'), brief: t('selAddMany') };
  if (sel.size === 1) return { main: t('selDiscard'), sub: t('selDiscardSub') };
  if (sel.size === 2) return { main: t('selMore'), sub: t('selMoreSub') };
  return { main: t('selBad'), sub: t('selBadSub') };
}

const roundLine = () => `${t('round', match.round)} · ${t('toScore', TARGET)}`;
// Both teams' running totals, and which of them just changed (so it can bounce).
function scores() {
  const live = E.liveScore(S);
  const total = [0, 1].map((i) => match.total[i] + (match.counted ? 0 : live[i].total));
  const bumps = [0, 1].map((i) => (lastScore && lastScore[i] !== total[i] ? ' bump' : ''));
  lastScore = total;
  return { total, bumps };
}
function renderHead() {
  const chip = roundLine();
  const { total, bumps } = scores();
  $('head').innerHTML = `
    <div class="brand">Canastra<small>${t('tagline')}</small></div>
    <div class="scorebox"><span class="chip">${esc(chip)}</span>
      <div class="score" aria-label="${t('us')} / ${t('them')}">
        <div class="us"><span>${t('us')}</span><b class="${bumps[0]}">${total[0]}</b></div>
        <div class="them"><span>${t('them')}</span><b class="${bumps[1]}">${total[1]}</b></div>
      </div></div>
    <div class="tools">
      <div class="seg" role="group" aria-label="Idioma / Language">
        <button data-act="lang" data-v="pt" aria-pressed="${settings.lang === 'pt'}">PT</button>
        <button data-act="lang" data-v="en" aria-pressed="${settings.lang === 'en'}">EN</button>
        <button data-act="lang" data-v="es" aria-pressed="${settings.lang === 'es'}">SPA</button>
      </div>
      <button class="round${settings.sound ? '' : ' off'}" data-act="sound" aria-pressed="${settings.sound}" aria-label="${t('sound')}"><svg viewBox="0 0 24 24"><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z"/>${settings.sound ? '<path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11"/>' : '<path d="M16 9.5l5 5M21 9.5l-5 5"/>'}</svg></button>
      <button class="round" data-act="menu" aria-label="${t('menu')}"><svg viewBox="0 0 24 24"><path d="M4 7h16M4 12h16M4 17h16"/></svg></button>
    </div>`;
}

function playerTag(seat, extra = '') {
  const team = seat % 2 === 0 ? 'us' : 'them';
  const turn = S.phase !== 'over' && S.turn === seat ? ' turn' : '';
  return `<div class="tag ${team}${turn}">${esc(seatName(seat))}${extra}<span class="n">${S.hands[seat].length}</span></div>`;
}
function backs(n) { return `<div class="backs">${Array(Math.min(n, 12)).fill(backHTML()).join('')}</div>`; }

function meldHTML(m, team, idx, opts, across = false) {
  const open = openGames.has(team + ':' + idx);
  const cards = m.cards.map((x) => cardHTML(x.c, { zone: team === 0 ? 'our' : 'their', as: x.wild ? x.pos : null })).join('');
  const target = team === 0 && opts && opts.addTo.includes(idx);
  const hinted = team === 0 && hintState && hintState.type === 'add' && hintState.idx === idx;
  const can = E.isCanastra(m);
  const badge = can ? `<span class="badge ${E.isClean(m) ? 'real' : 'suja'}">${t(E.isClean(m) ? 'realB' : 'sujaB')}</span>` : '';
  const attrs = target ? `data-act="meld" data-idx="${idx}" role="button" tabindex="0"`
    : stripsMode() ? `data-act="expand" data-key="${team}:${idx}" role="button" tabindex="0" aria-expanded="${open}"` : '';
  const n = m.cards.length;
  // how much of each covered card shows
  let vis = open ? 0.36 : across ? 0.24 : (n <= 5 ? 0.22 : 0.19);
  // A game past 7 cards grows no longer: both ends stay readable and the middle closes up.
  const first = vis;
  if (stripsMode() && !open && n > 7) vis = (vis * 5) / (n - 2);
  const shiny = shine && shine.team === team && shine.idx === idx;
  return `<div class="meldwrap${target ? ' target' : ''}${shiny ? ' shine' : ''}" ${attrs}><div class="meld" style="--vis:${vis};--first:${first}">${cards}</div>${badge}</div>`;
}

function mortoChip(team) {
  if (!S.mortoTaken[team] && !S.morto.length) return ''; // the other team has it
  return `<span class="chip">${t(S.mortoTaken[team] ? 'mortoTaken' : 'mortoAvail')}</span>`;
}
function red3Chip(team) { return S.red3[team].length ? `<span class="chip">${t('red3', S.red3[team].length)}</span>` : ''; }

// Tablets get the four open strips; phones (narrow, or short on their side) keep the two team panels.
function stripsMode() { return window.innerWidth >= 700 && window.innerHeight >= 500; }
const ownerOf = (m, team) => (m.by != null ? m.by : team);
// All of a team's games sit in one strip: that of whoever on the team laid down first.
const homeSeat = (team) => (S.melds[team].length ? ownerOf(S.melds[team][0], team) : team);
// Size each strip's cards so every game in it is fully visible, never larger than the cards in hand.
function fitGames() {
  if (!stripsMode()) return;
  const card = document.querySelector('#hand .card');
  const max = card ? card.offsetWidth : 90;
  for (const strip of document.querySelectorAll('.strip')) {
    const items = [...strip.querySelectorAll('.games > *')];
    strip.classList.remove('packed');
    if (!items.length) continue;
    const set = (w) => strip.style.setProperty('--mc', w.toFixed(1) + 'px');
    const fits = () => items.every((el) => el.offsetLeft >= 0 && el.offsetTop >= 0
      && el.offsetLeft + el.offsetWidth <= strip.clientWidth - 8 && el.offsetTop + el.offsetHeight <= strip.clientHeight - 8);
    const biggest = () => {
      let lo = 20, hi = max;
      set(hi);
      if (fits()) return hi;
      while (hi - lo > 1) { const mid = (lo + hi) / 2; set(mid); if (fits()) lo = mid; else hi = mid; }
      set(lo);
      return lo;
    };
    const stacked = biggest();
    // A side strip has room to put short games side by side, if that keeps the cards bigger.
    if (stacked < max - 1 && strip.classList.contains('across')) {
      strip.classList.add('packed');
      if (biggest() < stacked + 1) { strip.classList.remove('packed'); set(stacked); }
    }
  }
}
function ribbon(seat, sc) {
  const team = seat % 2;
  const turn = S.phase !== 'over' && S.turn === seat ? ' turn' : '';
  return `<div class="ribbon ${team === 0 ? 'us' : 'them'}${turn}"><b>${esc(seatName(seat))}</b>`
    + `<span class="pts${sc.bumps[team]}">${t('pts', sc.total[team])}</span><span>${t('cards', S.hands[seat].length)}</span>`
    + `${S.mortoTaken[team] ? `<span>${t('mortoTaken')}</span>` : ''}</div>`;
}
function stripHTML(seat, cls, opts) {
  const team = seat % 2;
  const across = seat === 1 || seat === 3;
  let games = '';
  if (homeSeat(team) === seat) {
    games = S.melds[team].map((m, i) => meldHTML(m, team, i, team === 0 ? opts : null, across)).join('');
    if (S.red3[team].length) games += `<div class="red3s" aria-label="${t('red3', S.red3[team].length)}">${S.red3[team].map((c) => cardHTML(c, { zone: 'r3' + team })).join('')}</div>`;
  }
  return `<section class="strip ${cls} ${across ? 'across' : 'down'} ${team === 0 ? 'ours' : 'theirs-s'}"><div class="games">${games}</div></section>`;
}
// The two buttons by the piles: draw or take first, then lay down or discard.
function actionState(opts) {
  const mine = humanTurn();
  const play = mine && S.phase === 'play';
  const mustPending = play && S.mustUse != null && S.hands[HUMAN].some((c) => c.id === S.mustUse);
  let mainLabel = t('meld'), mainOn = false;
  let mainCls = 'green';
  if (mine && sel.size && opts.red3) { mainLabel = t('layRed3'); mainOn = true; mainCls = 'gold'; }
  else if (play && sel.size) {
    if (opts.newMeld) { mainOn = true; }
    else if (opts.addTo.length === 1) { mainLabel = t('addTo'); mainOn = true; }
    else if (opts.addTo.length > 1) { mainLabel = t('addTo'); }
  }
  const discOn = play && sel.size === 1 && !mustPending && !opts.red3;
  return { mine, play, mustPending, mainLabel, mainOn, mainCls, discOn };
}
function renderTableStrips(opts, sc) {
  const top = E.topCard(S);
  const n = S.discard.length;
  const a = actionState(opts);
  const myDraw = humanTurn() && S.phase === 'draw';
  const pc = myDraw ? E.pileCheck(S) : { ok: false };
  const blocked = top && (isWild(top) || isBlack3(top));
  const btn = (id, act, cls, label, on) => `<button class="btn ${cls}" id="${id}" data-act="${act}" ${on ? '' : 'disabled'}>${label}</button>`;
  const left = a.play ? btn('btnMeld', 'main', a.mainCls, a.mainLabel, a.mainOn) : btn('btnDraw', 'draw', 'blue', t('draw'), myDraw);
  const right = a.play ? btn('btnDisc', 'discard', 'pink', t('discardBtn'), a.discOn)
    : a.mainCls === 'gold' ? btn('btnMeld', 'main', 'gold', a.mainLabel, true) : btn('btnTake', 'take', 'blue', t('take'), pc.ok);
  const peek = (seat) => `<div class="peek">${Array(Math.min(S.hands[seat].length, 12)).fill(backHTML()).join('')}</div>`;
  $('table').className = 'table strips';
  $('table').innerHTML = `
    <div class="edge edge-t">${peek(2)}${ribbon(2, sc)}</div>
    <div class="edge edge-l">${peek(1)}${ribbon(1, sc)}</div>
    <div class="felt${S.melds[0].length ? (homeSeat(0) === 2 ? ' ours-top' : ' ours-low') : ''}${S.melds[1].length ? (homeSeat(1) === 1 ? ' theirs-left' : ' theirs-right') : ''}">
      ${stripHTML(1, 's-l', opts)}
      ${stripHTML(2, 's-t', opts)}
      <div class="mid">
        ${left}
        <div class="pile p1" ${myDraw ? 'data-act="draw"' : ''} aria-label="${t('stock')}">
          <div class="stack">${backHTML()}${backHTML()}${backHTML()}</div>
          <span class="count">${S.stock.length}</span>
        </div>
        <div class="pile p2${n ? '' : ' emptypile'}" ${n ? 'data-act="pile" role="button" tabindex="0"' : ''} aria-label="${t('discard')}">
          ${n ? cardHTML(top, { zone: 'disc' }) : '<div class="slot"></div>'}
          ${blocked ? `<span class="blocked">${t('blocked')}</span>` : ''}
          <span class="count">${t('cards', n)}${n > 1 ? `<small>${t('seeAll')}</small>` : ''}</span>
        </div>
        ${right}
      </div>
      ${stripHTML(0, 's-m', opts)}
      ${stripHTML(3, 's-r', opts)}
    </div>
    <div class="edge edge-r">${ribbon(3, sc)}${peek(3)}</div>`;
}

function renderTable(opts) {
  $('table').className = 'table';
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

function handHTML(mine, mustPending) {
  return sortedHand().map((c) => cardHTML(c, {
    zone: 'hand', star: isWild(c), newTag: fresh.has(c.id) && fresh.size <= 2,
    cls: [isRed3(c) && mine ? 'r3' : '', sel.has(c.id) ? 'sel' : '', fresh.has(c.id) ? 'fresh' : '', mustPending && c.id === S.mustUse ? 'must' : '',
      hintState && hintState.ids && hintState.ids.includes(c.id) ? 'hint' : ''].join(' '),
    attrs: `data-act="card" data-id="${c.id}" role="button" tabindex="0" aria-label="${esc(cardName(c))}"`,
  })).join('');
}

function renderDock(opts) {
  const m = statusMsg(opts);
  const { mine, play, mustPending, mainLabel, mainOn, mainCls, discOn } = actionState(opts);
  const hand = handHTML(mine, mustPending);
  $('dock').innerHTML = `
    <div class="msg">${esc(m.main)}${m.sub ? `<small>${esc(m.sub)}</small>` : ''}</div>
    <div class="handrow">
      <div class="grp sec">
        <button class="btn ghost small" data-act="undo" ${play && undoStack.length ? '' : 'disabled'}>${t('undo')}</button>
        <button class="btn ghost small" data-act="hint" ${mine ? '' : 'disabled'}>${t('hint')}</button>
        <button class="btn ghost small" data-act="sort">${t(settings.sort === 'suit' ? 'sortSuit' : 'sortRank')}</button>
      </div>
      <div class="hand" id="hand">${hand}</div>
      <div class="grp pri">
        <button class="btn ${mainCls}" data-act="main" ${mainOn ? '' : 'disabled'}>${mainLabel}</button>
        <button class="btn pink" data-act="discard" ${discOn ? '' : 'disabled'}>${t('discardBtn')}</button>
      </div>
    </div>`;
}

const MENU_ICON = '<svg viewBox="0 0 24 24"><path d="M4 7h16M4 12h16M4 17h16"/></svg>';
function renderDockStrips(opts, sc) {
  const m = statusMsg(opts);
  const { mine, mustPending } = actionState(opts);
  $('dock').innerHTML = `
    <div class="bar">
      ${ribbon(HUMAN, sc)}
      <div class="say">${esc(m.main)}${m.brief ? `<small>${esc(m.brief)}</small>` : ''}</div>
      <button class="btn ghost small" data-act="sort">${t(settings.sort === 'suit' ? 'sortSuit' : 'sortRank')}</button>
      <button class="round" data-act="menu" aria-label="${t('menu')}">${MENU_ICON}</button>
    </div>
    <div class="hand" id="hand">${handHTML(mine, mustPending)}</div>`;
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
  const strips = stripsMode();
  document.documentElement.classList.toggle('strips', strips);
  document.documentElement.classList.toggle('big', !!settings.big);
  if (strips) {
    const sc = scores();
    $('head').innerHTML = '';
    renderDockStrips(opts, sc);
    renderTableStrips(opts, sc);
  } else {
    renderHead();
    renderTable(opts);
    renderDock(opts);
  }
  zonePrev = zoneNow;
  animate = true;
  fitHand();
  fitGames();
  shine = null; dealing = false;
  for (const sel2 of pulses.splice(0)) { const el = document.querySelector(sel2); if (el) { el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump'); } }
  document.documentElement.lang = settings.lang === 'pt' ? 'pt-BR' : settings.lang;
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
    red3: t('e_red3'), invalid: t('e_invalid'), keepOne: t('e_keepOne'), phase: t('e_phase'),
    mustUse: mustCard ? t('e_mustUse', cardName(mustCard)) : t('e_phase'),
  };
  flash(map[err] || t('e_invalid'));
}

// ------------------------------------------------------------ flavor
function popRed3(cards, mine) {
  if (!cards || !cards.length) return;
  const el = document.createElement('div');
  el.className = 'r3pop' + (mine ? ' mine' : '');
  const sparks = Array.from({ length: 12 }, (_, i) => `<i style="--a:${i * 30 + Math.round(Math.random() * 14)}deg;--d:${70 + Math.round(Math.random() * 50)}px;--s:${0.7 + Math.random() * 0.7}">♥</i>`).join('');
  el.innerHTML = `<div class="r3cards">${cards.map((c) => cardHTML(c)).join('')}</div><div class="r3plus">+${cards.length * 100}</div>${sparks}`;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 1700);
}
function confetti(n = 60) {
  const wrap = document.createElement('div');
  wrap.className = 'confetti';
  const cols = ['#ffc83d', '#ff6d97', '#37c06f', '#5db7ff', '#ffffff'];
  wrap.innerHTML = Array.from({ length: n }, () => {
    const x = Math.random() * 100, dx = (Math.random() - 0.5) * 30, d = 1.6 + Math.random() * 1.6, dl = Math.random() * 0.5, r = Math.round(Math.random() * 720);
    return `<i style="left:${x}%;--dx:${dx}vw;--d:${d}s;--dl:${dl}s;--r:${r}deg;background:${cols[Math.floor(Math.random() * cols.length)]}"></i>`;
  }).join('');
  document.body.appendChild(wrap);
  setTimeout(() => wrap.remove(), 4000);
}

function drainEvents(human) {
  const evs = S.events.splice(0);
  for (const ev of evs) {
    if (ev.type === 'over') continue;
    const n = seatName(ev.seat);
    if (human && ev.seat === HUMAN) {
      if (ev.type === 'red3') { /* the button handler plays the animation */ }
      else if (ev.type === 'morto') { flash(t('f_morto')); play('bonus'); }
      else if ((ev.type === 'add' || ev.type === 'meld') && ev.canastra) { flash(t('f_canastra'), 1800); play('canastra'); shine = { team: ev.seat % 2, idx: ev.idx }; confetti(46); }
      else if (ev.type === 'meld' || ev.type === 'add') pulses.push('.strip.ours .games');
      else if (ev.type === 'discard') pulses.push('.pile.p2');
      continue;
    }
    if (ev.seat !== logSeat) { logSeat = ev.seat; turnLog = []; }
    const cv = ev.seat === 2 ? 0.55 : 0.4;
    if (ev.type === 'draw') { play('draw', cv); pulses.push('.pile.p1'); } else if (ev.type === 'take') play('take', cv); else if (ev.type === 'discard') play('discard', cv);
    else if (ev.type === 'meld' || ev.type === 'add') { play(ev.canastra ? 'canastra' : 'meld', cv * 0.8); if (ev.canastra) shine = { team: ev.seat % 2, idx: ev.idx }; }
    else if (ev.type === 'morto') play('bonus', cv);
    else if (ev.type === 'red3') { play('red3', cv); popRed3(ev.cards || [], false); }
    let line = null;
    if (ev.type === 'discard' || ev.type === 'take') pulses.push('.pile.p2');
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
function startMatch(level) {
  settings.level = level; saveSettings();
  match = { level, total: [0, 0], round: 1, starter: 0, counted: false };
  startRound();
}
function startRound() {
  runId++;
  S = E.newRound({ starter: match.starter, manual: [HUMAN] });
  match.counted = false;
  sel.clear(); undoStack = []; fresh.clear(); hintState = null; turnLog = []; logSeat = -1;
  zonePrev = {}; animate = false; dealing = true; lastScore = null; openGames.clear();
  closeOverlay();
  drainEvents(true);
  play('deal');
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
    const id = Number(el.dataset.id);
    if (S.phase === 'draw' && !isRed3(S.hands[HUMAN].find((c) => c.id === id) || {})) { flash(t('e_drawFirst')); return; }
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
    if (o.red3) {
      const cards = S.hands[HUMAN].filter((c) => ids.includes(c.id));
      r = human(() => E.actRed3(S, ids), { snapshot: S.phase === 'play' });
      if (r.ok) { play('red3'); popRed3(cards, true); }
      return;
    }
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
    else if (h.type === 'red3') { h.ids.forEach((id) => sel.add(id)); flash(t('h_red3')); }
    render();
  },
  sound() { settings.sound = !settings.sound; setEnabled(settings.sound); saveSettings(); render(); play('bonus'); },
  sort() { settings.sort = settings.sort === 'suit' ? 'rank' : 'suit'; saveSettings(); render(); },
  lang(el) { settings.lang = el.dataset.v; setLang(settings.lang); saveSettings(); refreshAll(); },
  pile() { openPile(); },
  expand(el) { const k = el.dataset.key; if (openGames.has(k)) openGames.delete(k); else openGames.add(k); render(); },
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
const langSeg = () => seg('lang', [['pt', 'PT'], ['en', 'EN'], ['es', 'SPA']], settings.lang);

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
        <div class="desc">${t('gameTo', TARGET)}</div>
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
  const { mine, play } = S ? actionState(currentOptions()) : {};
  const turnTools = stripsMode() && S ? `<div class="note">${esc(roundLine())}</div>
        <div class="row"><button class="btn blue" data-act="menu-undo" ${play && undoStack.length ? '' : 'disabled'}>${t('undo')}</button>
        <button class="btn blue" data-act="menu-hint" ${mine ? '' : 'disabled'}>${t('hint')}</button></div>` : '';
  openOverlay('menu', `
    <div class="modal" role="dialog" aria-label="${t('menu')}">
      <header><h2>${t('menu')}</h2><button class="x" data-act="close" aria-label="${t('close')}">×</button></header>
      <div class="body">
        <button class="btn green" data-act="close">${t('resume')}</button>
        ${turnTools}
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
  soundedOver = false; roundTab = 'score';
  if (!match.counted) {
    match.counted = true;
    const sc = S.over.score;
    match.total[0] += sc[0].total;
    match.total[1] += sc[1].total;
    saveGame();
  }
  render();
  setTimeout(showRoundEnd, S.over.reason === 'out' ? 900 : 400);
}

let soundedOver = false;
function statsHTML(sc) {
  const st = S.over.stats;
  if (!st) return '<div class="note">—</div>';
  const [a, b] = st.teams;
  const row = (label, x, y) => {
    const tot = x + y, pa = tot ? Math.round((x / tot) * 100) : 50;
    return `<div class="srow"><b class="a">${x}</b><span class="lab">${esc(label)}</span><b class="b">${y}</b><i class="bar${tot ? '' : ' none'}"><u style="width:${pa}%"></u></i></div>`;
  };
  const real = [sc[0].nReal, sc[1].nReal], suja = [sc[0].nSuja, sc[1].nSuja];
  const best = st.seats ? st.seats.map((x, i) => ({ i, n: x.laid })).sort((p, q) => q.n - p.n)[0] : null;
  return `<div class="rstats">
    <div class="sh"><span class="us">${t('us')}</span><span class="them">${t('them')}</span></div>
    ${row(t('stGames'), a.games, b.games)}
    ${row(t('rowCan'), real[0] + suja[0], real[1] + suja[1])}
    ${row(t('stBiggest'), a.biggest, b.biggest)}
    ${row(t('stCards'), a.cardsOnTable, b.cardsOnTable)}
    ${row(t('stPickups'), a.pickups, b.pickups)}
    ${row(t('stPile'), a.pileCards, b.pileCards)}
    ${row(t('stRed3'), a.red3, b.red3)}
    ${row(t('stWilds'), a.wilds, b.wilds)}
    ${best && best.n ? `<div class="mvp">★ ${esc(t('stMvp'))}: <b>${esc(seatName(best.i))}</b> · ${t('stCardsN', best.n)}</div>` : ''}
    <div class="note">${esc(t('stStock', st.stockLeft))} · ${esc(t('stMatch', match.total[0], match.total[1]))}</div>
  </div>`;
}
function showRoundEnd() {
  if (!S || S.phase !== 'over') return;
  const sc = S.over.score;
  const [us, them] = match.total;
  const matchOver = Math.max(us, them) >= TARGET && us !== them;
  const diff = sc[0].total - sc[1].total;
  let headline, cls = '';
  if (matchOver) { const w = us > them; headline = t(w ? 'wonMatch' : 'lostMatch'); cls = w ? 'win' : 'lose'; }
  else if (diff > 0) { headline = t('wonRound'); cls = 'win'; }
  else if (diff < 0) { headline = t('lostRound'); cls = 'lose'; }
  if (!cls) headline = t('tieRound');
  if (cls && !soundedOver) { soundedOver = true; play(cls); if (cls === 'win') { confetti(matchOver ? 150 : 90); setTimeout(() => play('confetti'), 120); } }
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
        <div class="sub">${esc(why)}</div>
        <div class="seg tabs" role="tablist">
          <button data-act="rtab" data-v="score" aria-pressed="${roundTab === 'score'}">${t('tabScore')}</button>
          <button data-act="rtab" data-v="stats" aria-pressed="${roundTab === 'stats'}">${t('tabStats')}</button>
        </div>
        ${roundTab === 'stats' ? statsHTML(sc) : `<table class="sc">
          <tr><th></th><th>${t('us')}</th><th>${t('them')}</th></tr>
          ${row(t('rowMelds'), sc[0].meldPts, sc[1].meldPts)}
          ${row(t('rowCan'), sc[0].canBonus, sc[1].canBonus, canSub(sc[0]), canSub(sc[1]))}
          ${row(t('rowRed3'), sc[0].red3Pts, sc[1].red3Pts, '', '', false)}
          ${row(t('rowOut'), sc[0].outBonus, sc[1].outBonus, '', '', false)}
          ${row(t('rowHand'), sc[0].handPts, sc[1].handPts)}
          <tr class="tot"><td>${t('rowTotal')}</td>${cell(sc[0].total).replace('+', '')}${cell(sc[1].total).replace('+', '')}</tr>
          <tr class="game"><td>${t('rowGame')} (${t('toScore', TARGET)})</td><td>${us}</td><td>${them}</td></tr>
        </table>`}
        ${matchOver
          ? `<div class="row"><button class="btn green" data-act="again">${t('newMatch')}</button><button class="btn ghost" style="background:#e5ece8;color:#1d2b24;box-shadow:0 5px 0 #b8c4bd" data-act="tomenu">${t('toMenu')}</button></div>`
          : `<button class="btn green big" data-act="next">${t('nextRound')}</button>`}
      </div>
    </div>`);
}

Object.assign(actions, {
  rtab(el) { roundTab = el.dataset.v; showRoundEnd(); },
  level(el) { settings.level = el.dataset.v; saveSettings(); showTitle(); },
  big(el) { settings.big = el.dataset.v === '1'; saveSettings(); document.documentElement.classList.toggle('big', settings.big); refreshAll(); },
  soundset(el) { settings.sound = el.dataset.v === '1'; setEnabled(settings.sound); saveSettings(); openMenu(); play('bonus'); },
  speed(el) { settings.speed = el.dataset.v; saveSettings(); openMenu(); },
  play() { startMatch(settings.level); },
  continue() {
    const d = loadGame();
    if (!d) return;
    S = d.S; match = d.match; sel.clear(); undoStack = []; fresh.clear(); hintState = null; turnLog = []; logSeat = -1;
    zonePrev = {}; animate = false; closeOverlay(); render(); advance();
  },
  'how-title'() { openHow('title'); },
  'how-menu'() { openHow('menu'); },
  'how-back'() { if (howReturn === 'title') showTitle(); else openMenu(); },
  'menu-undo'() { closeOverlay(); actions.undo(); },
  'menu-hint'() { closeOverlay(); render(); actions.hint(); },
  close() { if (overlayKind === 'round') return; closeOverlay(); if (S) render(); },
  newgame() { confirmNew(); },
  leave() { runId++; S = null; clearSave(); showTitle(); },
  next() { match.round++; match.starter = (match.starter + 1) % 4; startRound(); },
  again() { startMatch(match.level); },
  tomenu() { runId++; S = null; clearSave(); showTitle(); },
});

// ------------------------------------------------------------ events
const OWN_SOUND = new Set(['card', 'draw', 'take', 'main', 'meld', 'discard', 'undo', 'menu-undo', 'sound']);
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
