// The screen: title, table, menus. The rules live in engine.js and ai.js (Brazilian), runs.js (Buraco, Tranca, Burraco) and sets.js (American, Hand and Foot).
import { play, unlock, setEnabled } from './sound.js';
import { rankNum, isWild, isBlack3, isRed3, points } from './cards.js';
import * as brazilian from './engine.js?v=4';
import * as brazilianAi from './ai.js?v=4';
import * as runs from './runs.js?v=1';
import * as runsAi from './runsAi.js?v=1';
import * as sets from './sets.js?v=1';
import * as setsAi from './setsAi.js?v=1';
import { t, setLang, setGame } from './i18n.js?v=43';
import { createOnline, SERVER, TESTING } from './online.js?v=53';

const HUMAN = 0;
const SPEED = { slow: 1500, normal: 1000, fast: 450, instant: 0 };
const SUIT_SYM = { H: '♥', D: '♦', S: '♠', C: '♣' };
const SUIT_ORDER = { S: 0, H: 1, C: 2, D: 3 };
const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------ settings & saves
const defaults = { sound: true, lang: TESTING ? 'en' : 'pt', big: false, speed: 'normal', level: 'medium', sort: 'suit', game: 'brazilian', sortSets: 'rank' };
let settings = { ...defaults, ...safeParse(localStorage.getItem('canastra.settings')) };
function safeParse(s) { try { return JSON.parse(s) || {}; } catch { return {}; } }
setEnabled(settings.sound);

// ------------------------------------------------------------ which card game
const GAMES = {
  brazilian: { rules: brazilian, ai: brazilianAi, save: 'canastra.save' },
  american: { rules: sets.american, ai: setsAi.american, save: 'canastra.save.american' },
  buraco: { rules: runs.buraco, ai: runsAi.buraco, save: 'canastra.save.buraco' },
  handfoot: { rules: sets.handfoot, ai: setsAi.handfoot, save: 'canastra.save.handfoot' },
  tranca: { rules: runs.tranca, ai: runsAi.tranca, save: 'canastra.save.tranca' },
  burraco: { rules: runs.burraco, ai: runsAi.burraco, save: 'canastra.save.burraco' },
};
if (!GAMES[settings.game]) settings.game = 'brazilian';
let game = 'brazilian', E = brazilian; // the game on the table and its rules
function useGame(g) { game = g; E = GAMES[g].rules; setGame(g); }
const target = () => E.target ?? 5000;
const sortKey = () => (E.stacks ? 'sortSets' : 'sort');
// the 3s a player lays down for a new card
const isSpecial = (c) => (E.isSpecial ?? isRed3)(c);
const mustLay = () => S.hands[HUMAN].filter(isSpecial).length > (E.american && !E.hasOpened(S) ? 1 : 0);

function saveSettings() { localStorage.setItem('canastra.settings', JSON.stringify(settings)); }
function saveGame() { if (S) localStorage.setItem(GAMES[game].save, JSON.stringify({ S, match })); }
function loadGame() { const d = safeParse(localStorage.getItem(GAMES[game].save)); if (d && d.match && !d.match.total) d.match.total = [0, 0]; if (d && d.S) { E.upgradeRound(d.S); E.endIfStuck(d.S); } return d && d.S && d.match ? d : null; }
function clearSave() { localStorage.removeItem(GAMES[game].save); }
const matchDone = (m) => (E.rounds ? m.round >= E.rounds : Math.max(...m.total) >= target()) && m.total[0] !== m.total[1];
// A match still going: also one closed on the score screen between two rounds.
const unfinished = (save) => !!save && !(save.match.counted && matchDone(save.match));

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
let net = null;        // set while playing at an online table

function seatName(s) {
  if (s === 0) return t('you');
  const p = net && net.seats[s];
  if (!p) return t('seat' + s);
  return p.type === 'cpu' ? t('n_cpu') : p.name + (p.off ? ' (' + t('n_away') + ')' : '');
}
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
  if (settings[sortKey()] === 'rank') h.sort((a, b) => rk(a) - rk(b) || suitKey(a) - suitKey(b));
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
    const why = t(pc.reason === 'phase' ? 'why_empty' : 'why_' + pc.reason, pc.need);
    return { main: t('yourTurn'), sub: t('subDrawNoPile', why), brief: why };
  }
  const mustCard = S.mustUse != null ? S.hands[HUMAN].find((c) => c.id === S.mustUse) : null;
  const useTop = () => ({ main: t('useTop'), sub: t('useTopSub', cardName(mustCard)), brief: t('useTopSub', cardName(mustCard)) });
  if (opts.red3) return { main: t('selRed3'), sub: t('selRed3Sub') };
  if (!sel.size) {
    if (mustCard) return useTop();
    const whole = E.specialHand?.(S);
    if (whole) return { main: t('wholeHand', whole.points), sub: t('selMeldSub') };
    const start = E.stacks && !E.hasOpened(S) ? t('firstNeeds', S.need[0]) : '';
    return { main: t('selNone'), sub: start || t('selNoneSub'), brief: start };
  }
  if (opts.newMeld) return { main: t('selMeld'), sub: t('selMeldSub') };
  if (opts.addTo.length === 1) return { main: t('selAdd'), sub: t('selAddOne') };
  if (opts.addTo.length) return { main: t('selAdd'), sub: t('selAddMany'), brief: t('selAddMany') };
  if (opts.first) return { main: t('needMore', opts.first.have, opts.first.need), sub: '' };
  if (['pair', 'pure', 'keepLast', 'lastWild'].includes(opts.blocked)) return { main: t('e_' + opts.blocked), sub: '' };
  if (mustCard && (opts.blocked === 'mustUse' || sel.size === 1)) return useTop();
  if (opts.blocked === 'keepOne') return { main: t('e_keepOne'), sub: '' };
  if (sel.size === 1 && mustLay()) return { main: t('e_layRed3'), sub: '' };
  if (sel.size === 1) return { main: t('selDiscard'), sub: t('selDiscardSub') };
  if (sel.size === 2) return { main: t('selMore'), sub: t('selMoreSub') };
  return { main: t('selBad'), sub: t('selBadSub') };
}

const goal = () => (E.rounds ? t('ofRounds', E.rounds) : t('toScore', target()));
const roundLine = () => `${t('round', match.round)} · ${goal()}`;
// Both teams' running totals, and which of them just changed (so it can bounce).
function scores() {
  const live = E.liveScore(S);
  const total = [0, 1].map((i) => match.total[i] + (match.counted ? 0 : live[i].total));
  const bumps = [0, 1].map((i) => (lastScore && lastScore[i] !== total[i] ? ' bump' : ''));
  lastScore = total;
  return { total, bumps };
}
function meldHTML(m, team, idx, opts, across = false) {
  const open = openGames.has(team + ':' + idx);
  const can = E.isCanastra(m);
  // a finished canasta of matching cards never grows: a small pile is enough
  const shown = E.stacks && can && !open ? m.cards.slice(-3) : m.cards;
  const cards = shown.map((x) => cardHTML(x.c, { zone: team === 0 ? 'our' : 'their', as: x.wild && shown === m.cards ? x.pos : null })).join('');
  const target = team === 0 && opts && opts.addTo.includes(idx);
  const hinted = team === 0 && hintState && hintState.type === 'add' && hintState.idx === idx;
  const word = can && t(m.rank === 'W' ? 'wildB' : E.isClean(m) ? 'realB' : 'sujaB');
  const badge = can ? `<span class="badge ${E.isClean(m) ? 'real' : 'suja'}">${E.bonus ? `<span class="w">${word} </span>+${E.bonus(m)}` : word}</span>` : '';
  const attrs = target ? `data-act="meld" data-idx="${idx}" role="button" tabindex="0"`
    : `data-act="expand" data-key="${team}:${idx}" role="button" tabindex="0" aria-expanded="${open}"`;
  const shiny = shine && shine.team === team && shine.idx === idx;
  return `<div class="meldwrap${target ? ' target' : ''}${shiny ? ' shine' : ''}" ${attrs}><div class="meld"${open ? ' data-open="1"' : ''}>${cards}</div>${badge}</div>`;
}

const ownerOf = (m, team) => (m.by != null ? m.by : team);
// All of a team's games sit in one strip: that of whoever on the team laid down first.
const homeSeat = (team) => (S.melds[team].length ? ownerOf(S.melds[team][0], team) : team);
// Size each strip's cards so every game in it is fully visible, never larger than the cards in hand.
// A long game closes up to stay inside its strip, but never so far that a rank is cut off.
function fitGames() {
  const card = document.querySelector('#hand .card');
  const max = card ? card.offsetWidth : 90;
  for (const strip of document.querySelectorAll('.strip')) {
    const items = [...strip.querySelectorAll('.games > *')];
    strip.classList.remove('packed');
    if (!items.length) continue;
    const across = strip.classList.contains('across');
    const melds = [...strip.querySelectorAll('.meld')];
    const least = across ? 0.21 : E.stacks && document.documentElement.classList.contains('tall') ? 0.18 : 0.135; // the smallest part of a covered card that shows its rank
    const full = across ? 0.25 : 0.22;
    // cards w wide, each covered one showing up to `most` of itself
    const set = (w, most) => {
      strip.style.setProperty('--mc', w.toFixed(1) + 'px');
      const side = across ? w : w * 1.4;
      const room = (across ? strip.clientWidth : strip.clientHeight) - 22;
      for (const m of melds) {
        const inside = (room - side) / ((m.children.length - 1) * side);
        m.style.setProperty('--vis', Math.max(least, Math.min(most, inside)).toFixed(3));
      }
    };
    const fits = () => items.every((el) => el.offsetLeft >= 0 && el.offsetTop >= 0
      && el.offsetLeft + el.offsetWidth <= strip.clientWidth - 8 && el.offsetTop + el.offsetHeight <= strip.clientHeight - 8);
    const biggest = () => {
      let lo = 14, hi = max;
      set(hi, least);
      if (fits()) return hi;
      while (hi - lo > 1) { const mid = (lo + hi) / 2; set(mid, least); if (fits()) lo = mid; else hi = mid; }
      set(lo, least);
      return lo;
    };
    let w = biggest();
    // A side strip has room to put short games side by side, if that keeps the cards bigger.
    if (w < max - 1 && across) {
      strip.classList.add('packed');
      const packed = biggest();
      if (packed < w + 1) strip.classList.remove('packed');
      else w = packed;
    }
    // Then spread the cards as far as they still fit.
    set(w, full);
    if (fits()) continue;
    let lo = least, hi = full;
    while (hi - lo > 0.004) { const mid = (lo + hi) / 2; set(w, mid); if (fits()) lo = mid; else hi = mid; }
    set(w, lo);
  }
  shortTags();
  openUp();
}
// Where two tags in a strip would touch, they show only their points.
function shortTags() {
  for (const strip of document.querySelectorAll('.strip')) {
    strip.classList.remove('points');
    if (!E.bonus) continue;
    const tags = [...strip.querySelectorAll('.badge')].map((b) => b.getBoundingClientRect());
    const touch = tags.some((a, i) => tags.some((b, j) => j > i && a.left < b.right + 4 && a.right > b.left - 4 && a.top < b.bottom && a.bottom > b.top));
    strip.classList.toggle('points', touch);
  }
}
// A tapped game spreads out over the table. The others keep their size and place.
function openUp() {
  let felt = document.querySelector('.felt');
  if (!felt) return;
  // an upright phone gives the felt no box of its own: use the table around it
  if (!felt.clientHeight) felt = felt.parentElement;
  for (const m of document.querySelectorAll('.strip .meld[data-open]')) {
    const wrap = m.parentElement, strip = m.closest('.strip');
    const across = strip.classList.contains('across');
    const size = across ? 'offsetWidth' : 'offsetHeight';
    const card = m.firstElementChild;
    const side = card[size], before = wrap[size], closed = parseFloat(m.style.getPropertyValue('--vis'));
    const room = (across ? felt.clientWidth : felt.clientHeight) - (before - m[size]) - 12;
    const most = (room - side) / ((m.children.length - 1) * side);
    m.style.setProperty('--vis', Math.max(closed, Math.min(0.36, most)).toFixed(3));
    const grown = wrap[size] - before;
    if (grown <= 0) continue;
    wrap.style[across ? 'marginRight' : 'marginBottom'] = -grown + 'px';
    strip.classList.add('lifted');
    wrap.classList.add('lifted');
    // slide it back if it would run off the table
    const a = wrap.getBoundingClientRect(), b = felt.getBoundingClientRect();
    const over = across ? a.right - b.right + 6 : a.bottom - b.bottom + 6;
    if (over > 0) wrap.style[across ? 'left' : 'top'] = -over + 'px';
  }
}
// the queen's account: her own tag, and how the others at her table see it
const isQueen = (s) => s === HUMAN ? !!settings.queen : !!net?.seats[s]?.queen;
function ribbon(seat, sc) {
  const team = seat % 2;
  const turn = S.phase !== 'over' && S.turn === seat ? ' turn' : '';
  const queen = isQueen(seat), crown = queen ? '<img class="crown" src="art/crown.svg" alt="">' : '';
  return `<div class="ribbon ${team === 0 ? 'us' : 'them'}${turn}${queen ? ' queen' : ''}"><b>${crown}${esc(seatName(seat))}</b>`
    + `<span class="pts${sc.bumps[team]}">${t('pts', sc.total[team])}</span><span>${t('cards', S.hands[seat].length)}</span>`
    + `${(S.feet ? E.inFoot(S, seat) : S.mortoTaken[team]) ? `<span>${t('mortoTaken')}</span>` : ''}</div>`;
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
  const discOn = play && sel.size === 1 && !mustPending && !mustLay();
  if (play && !sel.size && E.specialHand?.(S)) { mainOn = true; mainCls = 'gold'; }
  return { mine, play, mustPending, mainLabel, mainOn, mainCls, discOn };
}
function renderTableStrips(opts, sc) {
  const top = E.topCard(S);
  const n = S.discard.length;
  const a = actionState(opts);
  const myDraw = humanTurn() && S.phase === 'draw';
  const pc = myDraw ? E.pileCheck(S) : { ok: false };
  const blocked = top && (E.blocks ? E.blocks(top) : isWild(top) || isBlack3(top));
  // the second hand in the middle: your own foot, the dead hands left, or none at all
  const spare = E.american ? null : S.feet ? S.feet[HUMAN].length : S.mortos ? S.mortos.length : !(S.mortoTaken[0] || S.mortoTaken[1]);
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
        ${spare == null ? '' : `<div class="pile p0${spare ? '' : ' gone'}" aria-label="${t('morto')}">
          <div class="stack">${backHTML()}${backHTML()}${backHTML()}</div>
          <span class="count">${t('morto')}</span>
        </div>`}
        <div class="pile p1" ${myDraw ? 'data-act="draw"' : ''} aria-label="${t('stock')}">
          <div class="stack">${backHTML()}${backHTML()}${backHTML()}</div>
          <span class="count">${S.stock.length}</span>
        </div>
        <div class="pile p2${n ? '' : ' emptypile'}" ${n ? 'data-act="pile" role="button" tabindex="0"' : ''} aria-label="${t('discard')}">
          ${n ? cardHTML(top, { zone: 'disc' }) : '<div class="slot"></div>'}
          <div class="side">
            ${blocked ? `<span class="blocked">${t('blocked')}</span>` : ''}
            <span class="count">${t('cards', n)}${n > 1 ? `<small>${t('seeAll')}</small>` : ''}</span>
          </div>
        </div>
        ${right}
      </div>
      ${stripHTML(0, 's-m', opts)}
      ${stripHTML(3, 's-r', opts)}
    </div>
    <div class="edge edge-r">${ribbon(3, sc)}${peek(3)}</div>`;
}

function handHTML(mine, mustPending) {
  return sortedHand().map((c) => cardHTML(c, {
    zone: 'hand', star: isWild(c), newTag: fresh.has(c.id) && fresh.size <= 2,
    cls: [isSpecial(c) && mine ? 'r3' : '', sel.has(c.id) ? 'sel' : '', fresh.has(c.id) ? 'fresh' : '', mustPending && c.id === S.mustUse ? 'must' : '',
      hintState && hintState.ids && hintState.ids.includes(c.id) ? 'hint' : ''].join(' '),
    attrs: `data-act="card" data-id="${c.id}" role="button" tabindex="0" aria-label="${esc(cardName(c))}"`,
  })).join('');
}

const MENU_ICON = '<svg viewBox="0 0 24 24"><path d="M4 7h16M4 12h16M4 17h16"/></svg>';
function renderDockStrips(opts, sc) {
  const m = statusMsg(opts);
  const { mine, mustPending } = actionState(opts);
  $('dock').innerHTML = `
    <div class="bar">
      ${ribbon(HUMAN, sc)}
      <div class="say">${esc(m.main)}${net && mine && net.clock === 'turn' ? `<b id="clock">${clockText()}</b>` : ''}${m.brief ? `<small>${esc(m.brief)}</small>` : ''}</div>
      <span class="tools"><button class="btn ghost small" data-act="sort">${t(settings[sortKey()] === 'suit' ? 'sortSuit' : 'sortRank')}</button>
      <button class="round" data-act="menu" aria-label="${t('menu')}">${MENU_ICON}</button></span>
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
  const w = window.innerWidth, h = window.innerHeight;
  const root = document.documentElement.classList;
  root.add('strips');
  root.toggle('tall', w < 700 && h > w);
  root.toggle('short', h < 500 && w >= h);
  document.documentElement.classList.toggle('big', !!settings.big);
  const sc = scores();
  renderDockStrips(opts, sc);
  renderTableStrips(opts, sc);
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
    red3: t('e_red3'), layRed3: t('e_layRed3'), invalid: t('e_invalid'), keepOne: t('e_keepOne'), phase: t('e_phase'),
    need: t('e_need'), pair: t('e_pair'), pure: t('e_pure'), keepLast: t('e_keepLast'), lastWild: t('e_lastWild'), notBack: t('e_notBack'), wildDisc: t('e_wildDisc'),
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
  el.innerHTML = `<div class="r3cards">${cards.map((c) => cardHTML(c)).join('')}</div>${E.american ? '' : `<div class="r3plus">+${cards.length * 100}</div>`}${sparks}`;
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
    if (ev.seat === HUMAN && ev.type === 'bonus') { flash(t('f_bonus', ev.n)); play('bonus'); continue; } // American: cards for the first melds
    if (ev.seat === HUMAN && ev.type === 'extra') { fresh.clear(); ev.ids.forEach((id) => fresh.add(id)); flash(t('f_extra', ev.n)); play('draw'); continue; }
    if (human && ev.seat === HUMAN) {
      if (ev.type === 'red3') { /* the button handler plays the animation */ }
      else if (ev.type === 'morto') { flash(t('f_morto')); play('bonus'); }
      else if ((ev.type === 'add' || ev.type === 'meld') && ev.canastra) { flash(t('f_canastra'), 1800); play('canastra'); shine = { team: ev.seat % 2, idx: ev.idx }; confetti(46); }
      else if (ev.type === 'meld' || ev.type === 'add') pulses.push('.strip.ours .games');
      else if (ev.type === 'discard') pulses.push('.pile.p2');
      else if (ev.type === 'pile') { fresh.clear(); ev.ids.forEach((id) => fresh.add(id)); if (ev.ids.length) flash(t('tookPile', ev.n)); play('take'); }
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
  useGame(settings.game);
  match = { level, total: [0, 0], round: 1, starter: 0, counted: false };
  startRound();
}
function startRound() {
  runId++;
  S = E.newRound({ starter: match.starter, manual: [HUMAN], totals: match.total, round: match.round });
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
    GAMES[game].ai.aiAct(S, match.level);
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
  $('toast').hidden = true; // a hint is about the move before this one
  // once a new card has been seen (the morto, a red 3's replacement) there is no going back
  if (S.events.some((e) => e.type === 'morto' || e.type === 'red3')) undoStack = [];
  else if (snapshot) undoStack.push(before);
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
    if (S.phase === 'draw' && !isSpecial(S.hands[HUMAN].find((c) => c.id === id) || {})) { flash(t('e_drawFirst')); return; }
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
      showReveal([S.hands[HUMAN].find((c) => c.id === S.mustUse) || r.top], t(E.stacks ? 'pileTop' : 'tookPile', n));
    }
  },
  main() {
    const o = currentOptions();
    const ids = [...sel];
    if (!ids.length && E.specialHand?.(S)) { human(() => E.actMeld(S, S.hands[HUMAN].map((c) => c.id))); return; }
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
    const h = GAMES[game].ai.hint(S);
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
  sort() { const k = sortKey(); settings[k] = settings[k] === 'suit' ? 'rank' : 'suit'; saveSettings(); render(); },
  lang(el) { settings.lang = el.dataset.v; setLang(settings.lang); document.documentElement.lang = settings.lang === 'pt' ? 'pt-BR' : settings.lang; saveSettings(); refreshAll(); },
  pile() { openPile(); },
  expand(el) { const k = el.dataset.key; if (openGames.has(k)) openGames.delete(k); else openGames.add(k); render(); },
  menu() { openMenu(); },
};

function refreshAll() {
  if (overlayKind === 'title') showTitle();
  else if (overlayKind === 'pick') openPick();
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
const langSeg = () => seg('lang', [['pt', 'PT'], ['en', 'EN'], ['es', 'ES']], settings.lang);

function showTitle() {
  useGame(settings.game);
  const save = loadGame();
  const people = SERVER && game === 'brazilian'
    ? `<button class="hbtn" data-act="net-online"><img src="art/ic-play.png" alt=""><span>${t('n_online')}</span></button>`
    : `<button class="hbtn off" disabled><img src="art/ic-play.png" alt=""><span>${t('n_online')}<small>${t('soon')}</small></span></button>`;
  const canContinue = unfinished(save);
  const lvDesc = { easy: t('easyD'), medium: t('mediumD'), hard: t('hardD') }[settings.level];
  const pick = (act, items, cur, cls = '') => `<div class="hseg ${cls}" role="group">${items.map(([v, label]) => `<button data-act="${act}" data-v="${v}" aria-pressed="${String(cur) === String(v)}"><i>${esc(label)}</i></button>`).join('')}</div>`;
  const btn = (act, icon, label, cls = '') => `<button class="hbtn ${cls}" data-act="${act}"><img src="art/${icon}.png" alt=""><span>${label}</span></button>`;
  openOverlay('title', `
    <div class="home">
      <div class="home-board">
        <div class="home-left">
          <div class="brandmark"><img class="leaf" src="art/leaf.png" alt=""><div class="bm-sub">${t('tagline')}</div><img class="bm-logo" src="art/logo.png" alt="Canastra"></div>
          ${btn('play', 'ic-cards', t('play'), 'gold')}
          ${canContinue ? btn('continue', 'ic-play', t('continueGame')) : ''}
          ${people}
          ${btn('how-title', 'ic-book', t('howTo'))}
        </div>
        <div class="home-pad">
          <div class="rings">${'<img src="art/ring.png" alt="">'.repeat(8)}</div>
          <h4>${t('game')}</h4>
          <button class="hbtn gamebtn" data-act="pick"><span>${t('tagline')} &nbsp;›</span></button>
          <hr>
          <h4>${t('difficulty')}</h4>
          ${pick('level', [['easy', t('easy')], ['medium', t('medium')], ['hard', t('hard')]], settings.level)}
          <div class="desc">${lvDesc}</div>
          <hr>
          <div class="goal">${E.rounds ? t('gameRounds', E.rounds) : t('gameTo', target())}</div>
          <hr>
          ${pick('lang', [['pt', 'PT'], ['en', 'EN'], ['es', 'ES']], settings.lang, 'lang')}
          <h4>${t('textSize')}</h4>
          ${pick('big', [[0, t('normal')], [1, t('larger')]], settings.big ? 1 : 0)}
        </div>
      </div>
    </div>`, true);
}

// The page where the card game is chosen. The pictures are the game's own cards.
const PICKS = [
  ['brazilian', '#0c6a30', [['9H', -38, 42, -24], ['10H', 12, 20, -14], ['JH', 66, 8, -4], ['QH', 122, 10, 7], ['KH', 176, 26, 18]]],
  ['american', '#1d4f8f', [['AC', -24, 30, -18], ['AD', 36, 12, -8], ['AS', 98, 8, 3], ['AH', 160, 18, 14]]],
  ['buraco', '#b5651d', [['8S', -40, 20, -4], ['9S', 4, 18, -2], ['10S', 48, 16, 0], ['JS', 92, 16, 2], ['QS', 136, 18, 4], ['KS', 180, 20, 6]]],
  ['handfoot', '#a3173f', [['', 50, -84, -10], ['', 112, -92, 0], ['', 174, -82, 10], ['QC', -30, 46, -16], ['QH', 34, 34, -6], ['QD', 98, 36, 5]]],
  ['tranca', '#5b2c83', [['3D', -26, 34, -18], ['3H', 30, 16, -8], ['JC', 104, 12, 2], ['QC', 148, 16, 9], ['KC', 190, 26, 16]]],
  ['burraco', '#0f6f78', [['5D', -34, 8, -12], ['KS', 30, 30, 9], ['7C', 88, -14, -6], ['10H', 138, 34, 15], ['Joker1', 184, 0, 3]]],
];
function openPick() {
  const pic = ([card, x, y, turn]) => { const at = `style="--x:${x};--y:${y};--r:${turn}"`; return card ? `<img src="cards/${card}.svg" alt="" ${at}>` : `<i ${at}></i>`; };
  const one = ([id, color, cards]) => {
    const on = id === settings.game, off = !GAMES[id], [name, what] = t('g_' + id);
    return `<button class="g${on ? ' on' : off ? ' off' : ''}" style="--f:${color}" data-act="pick-game" data-v="${id}"${off ? ' disabled' : ''}>
      <span class="pic">${cards.map(pic).join('')}</span><span class="tx"><b>${name}</b><small>${what}</small><span class="go">${t(on ? 'g_on' : off ? 'g_soon' : 'g_choose')}</span></span></button>`;
  };
  openOverlay('pick', `<div class="pick"><div class="board"><h2>${t('pickTitle')}</h2><div class="gs">${PICKS.map(one).join('')}</div>
    <button class="back" data-act="backtitle">${t('back')}</button></div></div>`, true);
}

const pbtn = (act, label, cls = '', off = false) => `<button class="pbtn ${cls}" data-act="${act}" ${off ? 'disabled' : ''}>${label}</button>`;
const xBtn = (act) => `<button class="x" data-act="${act}" aria-label="${t('close')}">×</button>`;

function openMenu() {
  const { mine, play } = S ? actionState(currentOptions()) : {};
  openOverlay('menu', `
    <div class="modal" role="dialog" aria-label="${t('menu')}">
      ${xBtn('close')}
      <div class="body">
        <div class="cols">
          <div class="col a">
            <h2>${t('menu')}</h2>
            ${pbtn('close', t('resume'), net ? 'gold' : '')}
            ${S ? `<div class="pbtn info">${esc(roundLine())}</div>
            ${pbtn('menu-undo', t('undo'), '', !(play && (net ? net.canUndo : undoStack.length)))}
            ${pbtn('menu-hint', t('hint'), '', !mine)}` : ''}
            ${pbtn('how-menu', t('howTo'))}
            ${pbtn('newgame', t(net ? 'n_leave' : 'newGame'), net ? '' : 'gold')}
          </div>
          <div class="vline"></div>
          <div class="col b">
            <div class="opt">${t('language')}: ${langSeg()}</div><div class="line"></div>
            <div class="opt">${t('sound')}: ${seg('soundset', [[1, t('on')], [0, t('off')]], settings.sound ? 1 : 0)}</div><div class="line"></div>
            <div class="opt">${t('textSize')}: ${seg('big', [[0, t('normal')], [1, t('larger')]], settings.big ? 1 : 0)}</div>
            ${net ? '' : `<div class="line"></div>
            <div class="opt stack">${t('cpuSpeed')}: ${seg('speed', [['slow', t('slow')], ['normal', t('speedNormal')], ['fast', t('fast')], ['instant', t('instant')]], settings.speed)}</div>`}
          </div>
        </div>
      </div>
    </div>`);
}

function openHow(back) {
  howReturn = back;
  const rules = t('how');
  const half = Math.ceil(rules.length / 2);
  const list = (items, start) => `<ol start="${start}">${items.map((l) => `<li>${esc(l).replace(/ = /g, '\u00a0=\u00a0')}</li>`).join('')}</ol>`;
  openOverlay('how', `
    <div class="modal how" role="dialog" aria-label="${t('howTitle')}">
      ${xBtn('how-back')}
      <div class="body"><h2>${t('howTitle')}</h2>
      <div class="rules">${list(rules.slice(0, half), 1)}<div class="vline"></div>${list(rules.slice(half), half + 1)}</div>
      ${pbtn('how-back', t('back'), 'gold short')}</div>
    </div>`, back === 'title');
}

function openPile() {
  openOverlay('pile', `
    <div class="modal" role="dialog">
      ${xBtn('close')}
      <div class="body"><h2>${t('pileTitle', S.discard.length)}</h2>
      <div class="pilegrid${S.discard.length > 16 ? ' many' : ''}">${S.discard.map((c) => cardHTML(c)).join('')}</div>
      <div class="note">${t('pileNote')}</div>
      ${pbtn('close', t('close'), 'gold short')}</div>
    </div>`);
}

function confirmNew(fromTitle = false) {
  openOverlay('confirm', `
    <div class="modal narrow" role="dialog">
      <div class="body"><h2>${t('newGame')}</h2>
        <p>${t(fromTitle ? 'confirmOver' : 'confirmNew')}</p>
        <div class="row">${pbtn(fromTitle ? 'startover' : 'leave', t(fromTitle ? 'yesNew' : 'yesLeave'))}
        ${pbtn(fromTitle ? 'backtitle' : 'close', t(fromTitle ? 'noBack' : 'noStay'), 'gold')}</div></div>
    </div>`, fromTitle);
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
  const matchOver = matchDone(match);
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
    <div class="modal" role="dialog">
      <div class="body">
        <div class="cols">
          <div class="col a">
            <h2>${t('roundOver')}</h2>
            <div class="big-win ${cls}">${headline}</div>
            <div class="line"></div>
            <div class="sub">${esc(why)}</div>
            <div class="seg tabs" role="tablist">
              <button data-act="rtab" data-v="score" aria-pressed="${roundTab === 'score'}">${t('tabScore')}</button>
              <button data-act="rtab" data-v="stats" aria-pressed="${roundTab === 'stats'}">${t('tabStats')}</button>
            </div>
            ${net
              ? (matchOver ? pbtn('tomenu', t('n_leave'), 'gold')
                : `${pbtn('next', t(net.waiting ? 'n_waitOthers' : 'nextRound'), 'gold', net.waiting)}${pbtn('newgame', t('n_leave'))}`)
              : matchOver
                ? `${pbtn('again', t('newMatch'), 'gold')}${pbtn('tomenu', t('toMenu'))}`
                : pbtn('next', t('nextRound'), 'gold')}
          </div>
          <div class="vline"></div>
          <div class="col b">
            ${roundTab === 'stats' ? statsHTML(sc) : `<table class="sc">
              <tr><th></th><th>${t('us')}</th><th>${t('them')}</th></tr>
              ${row(t('rowMelds'), sc[0].meldPts, sc[1].meldPts)}
              ${row(t('rowCan'), sc[0].canBonus, sc[1].canBonus, canSub(sc[0]), canSub(sc[1]))}
              ${row(t('rowRed3'), sc[0].red3Pts, sc[1].red3Pts, '', '', false)}
              ${row(t('rowWhole'), sc[0].special || 0, sc[1].special || 0, '', '', false)}
              ${row(t('rowMorto'), sc[0].mortoPts || 0, sc[1].mortoPts || 0, '', '', false)}
              ${row(t('rowPenalty'), sc[0].penalty || 0, sc[1].penalty || 0, '', '', false)}
              ${row(t('rowOut'), sc[0].outBonus, sc[1].outBonus, '', '', false)}
              ${row(t('rowHand'), sc[0].handPts, sc[1].handPts)}
              <tr class="tot"><td>${t('rowTotal')}</td>${cell(sc[0].total).replace('+', '')}${cell(sc[1].total).replace('+', '')}</tr>
              <tr class="game"><td>${t('rowGame')}${E.rounds ? '' : ` (${goal()})`}</td><td>${us}</td><td>${them}</td></tr>
            </table>`}
          </div>
        </div>
      </div>
    </div>`);
}

Object.assign(actions, {
  rtab(el) { roundTab = el.dataset.v; showRoundEnd(); },
  level(el) { settings.level = el.dataset.v; saveSettings(); showTitle(); },
  big(el) { settings.big = el.dataset.v === '1'; saveSettings(); document.documentElement.classList.toggle('big', settings.big); refreshAll(); },
  soundset(el) { settings.sound = el.dataset.v === '1'; setEnabled(settings.sound); saveSettings(); openMenu(); play('bonus'); },
  speed(el) { settings.speed = el.dataset.v; saveSettings(); openMenu(); },
  play() { if (unfinished(loadGame())) confirmNew(true); else startMatch(settings.level); },
  startover() { startMatch(settings.level); },
  backtitle() { showTitle(); },
  pick() { openPick(); },
  'pick-game'(el) { settings.game = el.dataset.v; saveSettings(); showTitle(); },
  continue() {
    const d = loadGame();
    if (!d) return;
    S = d.S; match = d.match; sel.clear(); undoStack = []; fresh.clear(); hintState = null; turnLog = []; logSeat = -1;
    zonePrev = {}; animate = false; closeOverlay(); render(); advance();
  },
  'how-title'() { openHow('title'); },
  'how-menu'() { openHow('menu'); },
  'how-back'() { if (howReturn === 'title') showTitle(); else openMenu(); },
  'menu-undo'() { closeOverlay(); (net ? netActions : actions).undo(); },
  'menu-hint'() { closeOverlay(); render(); actions.hint(); },
  close() { if (overlayKind === 'round') return; closeOverlay(); if (S) render(); },
  newgame() { confirmNew(); },
  leave() { runId++; S = null; clearSave(); showTitle(); },
  next() { match.round++; match.starter = (match.starter + 1) % 4; startRound(); },
  again() { startMatch(match.level); },
  tomenu() { runId++; S = null; clearSave(); showTitle(); },
});

// ------------------------------------------------------------ an online table
// The server holds the cards and runs the rules. Here S is only what this seat may see,
// turned so that this player is seat 0, and every move is sent instead of played.
const online = createOnline({
  open: openOverlay, showTitle, pbtn, seg, esc, flash,
  error(err) { if (net) { net.busy = false; flashErr(err); render(); } },
  game: netGame,
  left() { runId++; net = null; S = null; match = null; sel.clear(); openGames.clear(); showTitle(); },
  resume() { if (S && S.phase === 'over') showRoundEnd(); else { closeOverlay(); if (S) render(); } },
});
Object.assign(actions, online.actions);

function netGame(m) {
  const first = !net;
  const newRound = first || net.round !== m.match.round;
  const prev = newRound ? null : S;
  const wasMine = !!prev && prev.turn === HUMAN && prev.phase !== 'over';
  const had = new Set(prev ? prev.hands[HUMAN].map((c) => c.id) : []);
  net = {
    seats: m.seats, round: m.match.round, canUndo: m.canUndo, waiting: m.waiting, clock: m.clock,
    until: Date.now() + m.left, busy: false, overSeen: newRound ? false : net.overSeen,
  };
  useGame('brazilian'); // online tables play the Brazilian game
  S = m.view;
  S.events = m.events;
  match = { level: 'medium', ...m.match };
  undoStack = [];
  const own = S.events.filter((e) => e.seat === HUMAN);
  if (newRound) {
    runId++; sel.clear(); fresh.clear(); hintState = null; turnLog = []; logSeat = -1;
    zonePrev = {}; animate = false; dealing = S.turns === 0; lastScore = null; openGames.clear();
    closeOverlay();
    if (dealing) play('deal');
  } else if (own.length) { sel.clear(); hintState = null; }
  drainEvents(true);
  // the sounds and "you drew" card that the buttons play in a game against the computer
  const got = prev ? S.hands[HUMAN].filter((c) => !had.has(c.id)) : [];
  for (const e of prev ? own : []) {
    if (e.type === 'draw') { play('draw'); got.forEach((c) => fresh.add(c.id)); if (got.length) showReveal(got, t('drew')); }
    else if (e.type === 'take') {
      play('take'); fresh.clear(); got.forEach((c) => fresh.add(c.id));
      const top = S.hands[HUMAN].find((c) => c.id === S.mustUse);
      if (top) showReveal([top], t('tookPile', got.length));
    } else if ((e.type === 'meld' || e.type === 'add') && !e.canastra) play('meld');
    else if (e.type === 'discard') play('discard');
    else if (e.type === 'red3') { play('red3'); popRed3(e.cards || [], true); }
  }
  if (S.turn !== HUMAN) fresh.clear();
  else if (!wasMine && S.phase !== 'over') { turnLog = []; logSeat = -1; play('turn'); }
  render();
  if (S.phase !== 'over') return;
  if (overlayKind === 'round') showRoundEnd();
  else if (!net.overSeen) {
    net.overSeen = true; roundTab = 'score'; soundedOver = false;
    const table = net;
    setTimeout(() => { if (net && net.round === table.round) showRoundEnd(); }, S.over.reason === 'out' ? 900 : 400);
  }
}

function netSend(o) {
  if (net.busy) return;
  net.busy = true;
  const table = net;
  setTimeout(() => { table.busy = false; }, 3000);
  online.send(o);
}
const netAct = (a, more) => netSend({ t: 'act', a, ...more });
const netActions = {
  draw() { if (humanTurn() && S.phase === 'draw') netAct('draw'); },
  take() { if (humanTurn() && S.phase === 'draw') netAct('take'); },
  main() {
    if (!humanTurn()) return;
    const o = currentOptions(), ids = [...sel];
    if (o.red3) netAct('red3', { ids });
    else if (o.newMeld) netAct('meld', { ids });
    else if (o.addTo.length === 1) netAct('add', { ids, idx: o.addTo[0] });
  },
  meld(el) { if (humanTurn()) netAct('add', { ids: [...sel], idx: Number(el.dataset.idx) }); },
  discard() {
    if (!humanTurn()) return;
    if (sel.size !== 1) flash(t('e_one'));
    else netAct('discard', { id: [...sel][0] });
  },
  undo() { if (humanTurn() && net.canUndo) { play('tick'); netAct('undo'); } },
  next() { netSend({ t: 'next' }); },
  newgame() { online.askLeave(); },
  tomenu() { online.leave(); },
};

// the seconds left for your turn, shown for the last half minute
function clockText() {
  const s = net ? Math.ceil((net.until - Date.now()) / 1000) : 0;
  return s > 0 && s <= 30 ? s + ' s' : '';
}
setInterval(() => { const el = $('clock'); if (el) el.textContent = clockText(); }, 500);

// ------------------------------------------------------------ the Android app's back button
let coveredKind = null; // the screen the "close the game?" question lies over
function askClose() {
  coveredKind = overlayKind;
  const full = coveredKind === 'title';
  openOverlay('quit', `
    <div class="modal narrow" role="dialog">
      <div class="body"><h2>${t('closeAsk')}</h2>
        ${S && !net ? `<p>${t('closeKept')}</p>` : ''}
        <div class="row">${pbtn('quit', t('yesLeave'))}${pbtn('stay', t('noStay'), 'gold')}</div></div>
    </div>`, full);
}
Object.assign(actions, {
  stay() {
    if (coveredKind === 'title') showTitle();
    else if (coveredKind === 'round') showRoundEnd();
    else { closeOverlay(); if (S) render(); }
  },
  quit() { actions.stay(); window.CanastraApp?.leave(); },
});
// called by the app only; goes back one step, and asks before closing
window.appBack = () => {
  if (!$('reveal').hidden) hideReveal();
  else if (overlayKind === 'quit') actions.stay();
  else if (overlayKind === 'how') actions['how-back']();
  else if (overlayKind === 'pick') showTitle();
  else if (overlayKind === 'net') online.goBack();
  else if (overlayKind === 'menu' || overlayKind === 'pile') actions.close();
  else if (overlayKind === 'confirm') ($('overlay').classList.contains('full') ? actions.backtitle : actions.close)();
  else if (!overlayKind && openGames.size) { openGames.clear(); render(); }
  else askClose();
  return true;
};

// ------------------------------------------------------------ events
const OWN_SOUND = new Set(['card', 'draw', 'take', 'main', 'meld', 'discard', 'undo', 'menu-undo', 'sound']);
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  // an opened game lies over the table: a tap anywhere else puts it back
  const shut = openGames.size > 0 && !(el && el.dataset.act === 'expand' && openGames.has(el.dataset.key));
  if (shut) openGames.clear();
  if (el && !el.disabled) {
    unlock();
    const fn = (net && netActions[el.dataset.act]) || actions[el.dataset.act];
    if (!OWN_SOUND.has(el.dataset.act)) play('tick');
    if (fn) fn(el);
  }
  if (shut && document.querySelector('.meldwrap.lifted')) render();
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const el = e.target.closest('[role="button"][data-act]');
  if (el) { e.preventDefault(); el.click(); }
});

// ------------------------------------------------------------ start
setLang(settings.lang);
document.documentElement.lang = settings.lang === 'pt' ? 'pt-BR' : settings.lang;
document.documentElement.classList.toggle('big', !!settings.big);
// Placeholder so the page is never empty behind the title screen.
$('head').innerHTML = '';
showTitle();
online.start();
window.__canastra = { get S() { return S; }, get match() { return match; }, settings, actions, get E() { return E; }, startMatch };
