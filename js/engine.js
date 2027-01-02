// Canastra Brasileira rules engine. No screen code in here.
// Seats: 0 = you (south), 1 = left, 2 = partner (north), 3 = right. Team = seat % 2.
import { SUITS, rankNum, isWild, isRed3, isBlack3, points, makeDeck, shuffle, mulberry32 } from './cards.js';

const ok = (extra) => ({ ok: true, ...extra });
const err = (e) => ({ ok: false, err: e });

// ---------------------------------------------------------------- melds
// meld = { suit, cards: [{ c, pos, wild }] } sorted by pos. pos 1..14 (ace is 1 or 14).

export const isCanastra = (m) => m.cards.length >= 7;
export const isClean = (m) => !m.cards.some((x) => x.wild);

function pickWild(cands, s) {
  // prefer a 2 of another suit, then a joker, then a 2 of this suit
  return (
    cands.find((c) => c.r === '2' && c.s !== s) ||
    cands.find((c) => c.r === 'JK') ||
    cands.find((c) => c.r === '2' && c.s === s) ||
    null
  );
}

/** All valid new melds that can be made from `cards` (each: { meld }). If mustId is set, only melds containing that card. */
export function enumerateMelds(cards, mustId = null) {
  const res = [];
  for (const s of SUITS) {
    const byPos = Array.from({ length: 15 }, () => []);
    let nat = 0;
    for (const c of cards) {
      if (c.r === 'JK' || c.s !== s) continue;
      nat++;
      if (c.r === 'A') { byPos[1].push(c); byPos[14].push(c); } else byPos[rankNum(c.r)].push(c);
    }
    if (nat < 2) continue;
    for (let a = 1; a <= 12; a++) {
      for (let b = a + 2; b <= 14; b++) {
        const holes = [];
        for (let p = a; p <= b; p++) if (!byPos[p].length) { holes.push(p); if (holes.length > 1) break; }
        if (holes.length > 1) continue;
        const used = new Set();
        const items = [];
        let bad = false;
        for (let p = a; p <= b; p++) {
          if (p === holes[0]) { items.push({ pos: p, hole: true }); continue; }
          const list = byPos[p].filter((c) => !used.has(c.id));
          if (!list.length) { bad = true; break; }
          const c = (mustId != null && list.find((x) => x.id === mustId)) || list[0];
          used.add(c.id);
          items.push({ pos: p, c, wild: false });
        }
        if (bad) continue;
        const wilds = cards.filter((c) => isWild(c) && !used.has(c.id));
        const push = (list) => {
          const meld = { suit: s, cards: list.sort((x, y) => x.pos - y.pos) };
          if (mustId != null && !meld.cards.some((x) => x.c.id === mustId)) return;
          res.push({ meld });
        };
        if (holes.length === 1) {
          const w = pickWild(wilds, s);
          if (!w) continue;
          push(items.map((it) => (it.hole ? { pos: it.pos, c: w, wild: true } : it)));
        } else {
          push(items.slice());
          const w = pickWild(wilds, s);
          if (w) {
            if (b + 1 <= 14) push([...items, { pos: b + 1, c: w, wild: true }]);
            if (a - 1 >= 1) push([{ pos: a - 1, c: w, wild: true }, ...items]);
          }
        }
      }
    }
  }
  return res;
}

/** The meld these exact cards make, or null. */
export function analyzeNewMeld(cards) {
  if (cards.length < 3) return null;
  const ids = new Set(cards.map((c) => c.id));
  const found = enumerateMelds(cards).filter(
    (e) => e.meld.cards.length === cards.length && e.meld.cards.every((x) => ids.has(x.c.id)),
  );
  if (!found.length) return null;
  found.sort((x, y) => Number(!isClean(x.meld)) - Number(!isClean(y.meld)));
  return found[0].meld;
}

function naturalAt(c, s, p) {
  if (c.r === 'JK' || c.s !== s) return false;
  return c.r === 'A' ? p === 1 || p === 14 : rankNum(c.r) === p;
}

function dfsExtend(items, rest, lo, hi, wildUsed, s) {
  if (!rest.length) return { suit: s, cards: items };
  for (let i = 0; i < rest.length; i++) {
    const c = rest[i];
    const others = rest.filter((_, j) => j !== i);
    for (const side of ['hi', 'lo']) {
      const p = side === 'hi' ? hi + 1 : lo - 1;
      if (p < 1 || p > 14) continue;
      const place = (wild) => {
        const it = { c, pos: p, wild };
        const ni = side === 'hi' ? [...items, it] : [it, ...items];
        return dfsExtend(ni, others, side === 'lo' ? p : lo, side === 'hi' ? p : hi, wildUsed || wild, s);
      };
      if (naturalAt(c, s, p)) { const r = place(false); if (r) return r; }
      if (!wildUsed && isWild(c)) { const r = place(true); if (r) return r; }
    }
  }
  return null;
}

/** The meld after adding `cards` to the ends of `meld`, or null. */
export function extendMeld(meld, cards) {
  const lo = meld.cards[0].pos;
  const hi = meld.cards[meld.cards.length - 1].pos;
  return dfsExtend(meld.cards.slice(), cards.slice(), lo, hi, meld.cards.some((x) => x.wild), meld.suit);
}

// ---------------------------------------------------------------- state

export function newRound(opts = {}) {
  const rng = opts.rng || mulberry32(opts.seed ?? ((Math.random() * 2 ** 32) >>> 0));
  const deck = shuffle(makeDeck(), rng);
  const hands = [0, 1, 2, 3].map(() => deck.splice(0, 11));
  const morto = deck.splice(0, 11); // one for the whole table: first team to run out takes it
  let up = null;
  while (deck.length) {
    const c = deck.pop();
    if (isRed3(c)) { deck.unshift(c); continue; }
    up = c;
    break;
  }
  const st = {
    hands, stock: deck, discard: [up], morto,
    mortoTaken: [false, false], melds: [[], []], red3: [[], []],
    turn: opts.starter ?? 0, phase: 'draw', mustUse: null, over: null, events: [], turns: 0,
    manual: opts.manual || [],
    stats: [0, 1, 2, 3].map(() => ({ draws: 0, pickups: 0, pileCards: 0, melds: 0, adds: 0, laid: 0, discards: 0, red3: 0 })),
  };
  startTurn(st);
  return st;
}

const team = (st) => st.turn % 2;
const hasCanastra = (st, t, extra) => st.melds[t].some(isCanastra) || (extra && isCanastra(extra));
// Without a canastra, and with no morto left, a hand can never be played down below 2 cards.
const breaksKeepOne = (st, left, meld) => mortoGone(st) && left <= 1 && !hasCanastra(st, st.turn % 2, meld);

// Seats in st.manual keep their red 3s in hand: the player lays them down herself (actRed3).
const bump = (st, seat, key, n = 1) => { if (st.stats) st.stats[seat][key] += n; };
const isManual = (st, seat) => !!(st.manual && st.manual.includes(seat));

function layRed3(st, seat) {
  if (isManual(st, seat)) return 0;
  const t = seat % 2;
  let n = 0;
  const laid = [];
  for (;;) {
    const i = st.hands[seat].findIndex(isRed3);
    if (i < 0) break;
    const [c] = st.hands[seat].splice(i, 1);
    laid.push(c);
    st.red3[t].push(c);
    bump(st, seat, 'red3');
    n++;
    if (st.stock.length) st.hands[seat].push(st.stock.pop());
  }
  if (n) st.events.push({ type: 'red3', seat, n, cards: laid });
  return n;
}

function takeMorto(st, seat) {
  const t = seat % 2;
  st.hands[seat].push(...st.morto);
  st.morto = [];
  st.mortoTaken[t] = true;
  st.events.push({ type: 'morto', seat });
  layRed3(st, seat);
}

// Once it is gone, running out of cards means going out, for either team.
const mortoGone = (st) => st.morto.length === 0;

/** Brings a round saved under the old two-morto rule up to date. */
export function upgradeRound(st) {
  if (!st.mortos) return st;
  const left = st.mortos.filter((m) => m.length);
  st.morto = st.mortoTaken.some(Boolean) ? [] : left.shift() || [];
  st.stock.unshift(...left.flat()); // the spare one goes to the bottom of the stock
  delete st.mortos;
  return st;
}

// A red 3 with no card left to replace it can leave a hand that may neither discard nor go out.
// The stock is used up by then, so the round is over.
export function endIfStuck(st) {
  const seat = st.turn, t = seat % 2, hand = st.hands[seat];
  if (st.phase !== 'play' || st.stock.length || !mortoGone(st) || hasCanastra(st, t) || hand.length !== 1) return;
  if (st.melds[t].some((m) => { const r = extendMeld(m, hand); return r && isCanastra(r); })) return;
  endRound(st, 'stock');
}

function startTurn(st) {
  st.phase = 'draw';
  st.mustUse = null;
  layRed3(st, st.turn);
  if (st.hands[st.turn].length === 0) {
    if (!mortoGone(st)) takeMorto(st, st.turn);
    else endRound(st, 'out', st.turn);
  }
}

function nextTurn(st) {
  st.turn = (st.turn + 1) % 4;
  st.turns++;
  if (st.turns > 1500) { endRound(st, 'cap'); return; }
  startTurn(st);
}

function endRound(st, reason, outSeat = null) {
  st.phase = 'over';
  st.over = { reason, out: outSeat };
  st.over.score = scoreRound(st, true);
  st.over.stats = roundStats(st);
  st.events.push({ type: 'over', reason, seat: outSeat });
}

/** Numbers a canastra player likes to see at the end: one entry per team, plus your own best moves. */
export function roundStats(st) {
  const teamStat = (t) => {
    const a = st.stats ? st.stats[t] : {}, b = st.stats ? st.stats[t + 2] : {};
    const sum = (k) => (a[k] || 0) + (b[k] || 0);
    let biggest = 0, wilds = 0;
    for (const m of st.melds[t]) { biggest = Math.max(biggest, m.cards.length); wilds += m.cards.filter((x) => x.wild).length; }
    return {
      games: st.melds[t].length, cardsOnTable: st.melds[t].reduce((n, m) => n + m.cards.length, 0), biggest, wilds,
      pickups: sum('pickups'), pileCards: sum('pileCards'), draws: sum('draws'), discards: sum('discards'), red3: sum('red3'),
      turns: sum('draws') + sum('pickups'),
    };
  };
  return { teams: [teamStat(0), teamStat(1)], stockLeft: st.stock.length, turns: st.turns, seats: st.stats ? st.stats.map((x) => ({ ...x })) : null };
}

export function scoreRound(st, final = false) {
  return [0, 1].map((t) => {
    let meldPts = 0, canBonus = 0, nReal = 0, nSuja = 0;
    for (const m of st.melds[t]) {
      for (const x of m.cards) meldPts += points(x.c);
      if (isCanastra(m)) {
        if (isClean(m)) { canBonus += 500; nReal++; } else { canBonus += 300; nSuja++; }
      }
    }
    const n3 = st.red3[t].length;
    const red3Pts = (st.melds[t].length ? 100 : -100) * n3;
    let outBonus = 0, handPts = 0;
    if (final) {
      if (st.over && st.over.out != null && st.over.out % 2 === t) outBonus = 100;
      for (const seat of [t, t + 2]) for (const c of st.hands[seat]) handPts -= isRed3(c) ? 100 : points(c);
    }
    const total = meldPts + canBonus + red3Pts + outBonus + handPts;
    return { meldPts, canBonus, nReal, nSuja, n3, red3Pts, outBonus, handPts, total };
  });
}

// ---------------------------------------------------------------- the pile

export function topCard(st) { return st.discard[st.discard.length - 1] || null; }

function topUsable(st, seat, top) {
  const t = seat % 2;
  const hand = st.hands[seat];
  // the whole pile comes into the hand, so it all counts for the keep-one rule
  const fits = (used, meld) => !!meld && !breaksKeepOne(st, hand.length + st.discard.length - used, meld);
  for (const m of st.melds[t]) {
    if (fits(1, extendMeld(m, [top]))) return true;
    for (const h of hand) if (fits(2, extendMeld(m, [top, h]))) return true;
  }
  return enumerateMelds([...hand, top], top.id).some((e) => fits(e.meld.cards.length, e.meld));
}

/** Every single move that lays the pile card (st.mustUse) right now: { type, ids, idx, meld }. */
export function topMoves(st) {
  const seat = st.turn, t = seat % 2, hand = st.hands[seat];
  const top = hand.find((c) => c.id === st.mustUse);
  if (!top) return [];
  const moves = [];
  st.melds[t].forEach((m, idx) => {
    for (const other of [null, ...hand]) {
      if (other === top) continue;
      const cards = other ? [top, other] : [top];
      const meld = extendMeld(m, cards);
      if (meld && !breaksKeepOne(st, hand.length - cards.length, meld)) moves.push({ type: 'add', idx, ids: cards.map((c) => c.id), meld });
    }
  });
  for (const { meld } of enumerateMelds(hand, top.id)) {
    // three or more cards that carry on a game already on the table
    const run = meld.cards.map((x) => x.c);
    st.melds[t].forEach((m, idx) => {
      const longer = extendMeld(m, run);
      if (longer && !breaksKeepOne(st, hand.length - run.length, longer)) moves.push({ type: 'add', idx, ids: run.map((c) => c.id), meld: longer });
    });
    if (!breaksKeepOne(st, hand.length - meld.cards.length, meld)) moves.push({ type: 'meld', ids: meld.cards.map((x) => x.c.id), meld });
  }
  return moves;
}

export function pileCheck(st) {
  if (st.phase !== 'draw') return { ok: false, reason: 'phase' };
  const top = topCard(st);
  if (!top) return { ok: false, reason: 'empty' };
  if (isWild(top)) return { ok: false, reason: 'wild' };
  if (isBlack3(top)) return { ok: false, reason: 'black3' };
  if (!topUsable(st, st.turn, top)) return { ok: false, reason: 'unusable' };
  return { ok: true };
}

// ---------------------------------------------------------------- actions

export function actDraw(st) {
  if (st.phase !== 'draw') return err('phase');
  if (!st.stock.length) { endRound(st, 'stock'); return ok({ ended: true }); }
  const seat = st.turn;
  const c = st.stock.pop();
  st.hands[seat].push(c);
  bump(st, seat, 'draws');
  st.events.push({ type: 'draw', seat });
  layRed3(st, seat);
  st.phase = 'play';
  endIfStuck(st);
  return ok({ card: c });
}

export function actTakePile(st) {
  const pc = pileCheck(st);
  if (!pc.ok) return err(pc.reason);
  const seat = st.turn;
  const top = topCard(st);
  const n = st.discard.length;
  st.hands[seat].push(...st.discard);
  st.discard = [];
  st.mustUse = top.id;
  st.phase = 'play';
  bump(st, seat, 'pickups'); bump(st, seat, 'pileCards', n);
  st.events.push({ type: 'take', seat, n, top });
  return ok({ top });
}

function afterEmpty(st, seat) {
  if (st.hands[seat].length !== 0) return;
  if (!mortoGone(st)) takeMorto(st, seat);
  else endRound(st, 'out', seat);
}

function pickCards(st, ids) {
  const hand = st.hands[st.turn];
  if (new Set(ids).size !== ids.length) return null;
  const cards = ids.map((id) => hand.find((c) => c.id === id));
  return cards.some((c) => !c) ? null : cards;
}

function removeFromHand(st, ids) {
  const seat = st.turn;
  st.hands[seat] = st.hands[seat].filter((c) => !ids.includes(c.id));
  if (st.mustUse != null && ids.includes(st.mustUse)) st.mustUse = null;
}

// Two decks: laying the twin of the pile card counts, and the pile card is the one that goes to the table.
function withPileCard(st, ids) {
  if (st.mustUse == null || ids.includes(st.mustUse)) return ids;
  const hand = st.hands[st.turn];
  const must = hand.find((c) => c.id === st.mustUse);
  const twin = must && ids.find((id) => hand.some((c) => c.id === id && c.r === must.r && c.s === must.s));
  return twin == null ? ids : ids.map((id) => (id === twin ? must.id : id));
}

// A move that would leave the pile card with nowhere to go: that turn could never be finished.
function strandsPileCard(st, ids, place) {
  if (st.mustUse == null || ids.includes(st.mustUse) || !topMoves(st).length) return false;
  const copy = structuredClone(st);
  removeFromHand(copy, ids);
  place(copy);
  return !topMoves(copy).length;
}

export function actMeld(st, ids) {
  if (st.phase !== 'play') return err('phase');
  ids = withPileCard(st, ids);
  const cards = pickCards(st, ids);
  if (!cards) return err('cards');
  const meld = analyzeNewMeld(cards);
  if (!meld) return err('invalid');
  const seat = st.turn, t = seat % 2;
  if (breaksKeepOne(st, st.hands[seat].length - cards.length, meld)) return err('keepOne');
  if (strandsPileCard(st, ids, (copy) => copy.melds[t].push(meld))) return err('mustUse');
  removeFromHand(st, ids);
  meld.by = seat;
  st.melds[t].push(meld);
  bump(st, seat, 'melds'); bump(st, seat, 'laid', cards.length);
  st.events.push({ type: 'meld', seat, n: cards.length, idx: st.melds[t].length - 1, canastra: cards.length >= 7 });
  afterEmpty(st, seat);
  return ok({ idx: st.melds[t].length - 1 });
}

export function actAdd(st, idx, ids) {
  if (st.phase !== 'play') return err('phase');
  const seat = st.turn, t = seat % 2;
  const target = st.melds[t][idx];
  if (!target) return err('target');
  ids = withPileCard(st, ids);
  const cards = pickCards(st, ids);
  if (!cards) return err('cards');
  const meld = extendMeld(target, cards);
  if (!meld) return err('invalid');
  if (breaksKeepOne(st, st.hands[seat].length - cards.length, meld)) return err('keepOne');
  if (strandsPileCard(st, ids, (copy) => { copy.melds[t][idx] = meld; })) return err('mustUse');
  removeFromHand(st, ids);
  meld.by = target.by;
  st.melds[t][idx] = meld;
  bump(st, seat, 'adds'); bump(st, seat, 'laid', cards.length);
  st.events.push({ type: 'add', seat, n: cards.length, idx, canastra: isCanastra(meld) && !isCanastra(target) });
  afterEmpty(st, seat);
  return ok();
}

/** Lay red 3s from your hand on the table (+100 each) and draw a replacement for each. */
export function actRed3(st, ids) {
  if (st.phase !== 'draw' && st.phase !== 'play') return err('phase');
  const seat = st.turn, t = seat % 2;
  const cards = pickCards(st, ids);
  if (!cards || !cards.length || !cards.every(isRed3)) return err('cards');
  for (const c of cards) {
    st.hands[seat] = st.hands[seat].filter((x) => x.id !== c.id);
    st.red3[t].push(c);
    bump(st, seat, 'red3');
    if (st.stock.length) st.hands[seat].push(st.stock.pop());
  }
  st.events.push({ type: 'red3', seat, n: cards.length, cards });
  afterEmpty(st, seat);
  endIfStuck(st);
  return ok({ n: cards.length });
}

export function actDiscard(st, id) {
  if (st.phase !== 'play') return err('phase');
  const seat = st.turn, t = seat % 2;
  const hand = st.hands[seat];
  const c = hand.find((x) => x.id === id);
  if (!c) return err('cards');
  if (isRed3(c)) return err('red3');
  if (hand.some(isRed3)) return err('layRed3');
  if (topMoves(st).length) return err('mustUse');
  if (hand.length === 1 && mortoGone(st) && !hasCanastra(st, t)) return err('keepOne');
  st.hands[seat] = hand.filter((x) => x.id !== id);
  st.discard.push(c);
  bump(st, seat, 'discards');
  st.events.push({ type: 'discard', seat, card: c });
  if (st.hands[seat].length === 0) {
    if (mortoGone(st)) { endRound(st, 'out', seat); return ok({ out: true }); }
    takeMorto(st, seat);
  }
  nextTurn(st);
  return ok();
}

// ---------------------------------------------------------------- helpers for the screen

/** What can the selected cards do right now? */
export function selectionOptions(st, ids) {
  const seat = st.turn, t = seat % 2;
  const cards = pickCards(st, ids);
  const res = { newMeld: false, addTo: [], red3: false, blocked: null };
  const passes = (r) => { if (r.err === 'keepOne' || r.err === 'mustUse') res.blocked = r.err; return r.ok; };
  if (cards && cards.length && cards.every(isRed3) && (st.phase === 'play' || st.phase === 'draw')) res.red3 = true;
  if (!cards || !cards.length || st.phase !== 'play') return res;
  if (cards.length >= 3 && analyzeNewMeld(cards)) {
    const copy = structuredClone(st);
    res.newMeld = passes(actMeld(copy, ids));
  }
  st.melds[t].forEach((m, idx) => {
    if (extendMeld(m, cards)) {
      const copy = structuredClone(st);
      if (passes(actAdd(copy, idx, ids))) res.addTo.push(idx);
    }
  });
  return res;
}

// Points on the table right now (what the score boxes show). Red 3s count as +100 here.
export function liveScore(st) {
  return scoreRound(st, false).map((r) => ({ ...r, total: r.meldPts + r.canBonus + r.n3 * 100 }));
}

export function countCards(st) {
  let n = st.stock.length + st.discard.length;
  for (const h of st.hands) n += h.length;
  n += st.morto.length;
  for (const t of [0, 1]) { n += st.red3[t].length; for (const m of st.melds[t]) n += m.cards.length; }
  return n;
}
