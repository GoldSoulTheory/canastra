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
  const rng = mulberry32(opts.seed ?? ((Math.random() * 2 ** 32) >>> 0));
  const deck = shuffle(makeDeck(), rng);
  const hands = [0, 1, 2, 3].map(() => deck.splice(0, 11));
  const mortos = [deck.splice(0, 11), deck.splice(0, 11)];
  let up = null;
  while (deck.length) {
    const c = deck.pop();
    if (isRed3(c)) { deck.unshift(c); continue; }
    up = c;
    break;
  }
  const st = {
    hands, stock: deck, discard: [up], mortos,
    mortoTaken: [false, false], melds: [[], []], red3: [[], []],
    turn: opts.starter ?? 0, phase: 'draw', mustUse: null, over: null, events: [], turns: 0,
  };
  startTurn(st);
  return st;
}

const team = (st) => st.turn % 2;
const hasCanastra = (st, t, extra) => st.melds[t].some(isCanastra) || (extra && isCanastra(extra));

function layRed3(st, seat) {
  const t = seat % 2;
  let n = 0;
  for (;;) {
    const i = st.hands[seat].findIndex(isRed3);
    if (i < 0) break;
    const [c] = st.hands[seat].splice(i, 1);
    st.red3[t].push(c);
    n++;
    if (st.stock.length) st.hands[seat].push(st.stock.pop());
  }
  if (n) st.events.push({ type: 'red3', seat, n });
  return n;
}

function takeMorto(st, seat) {
  const t = seat % 2;
  st.hands[seat].push(...st.mortos[t]);
  st.mortos[t] = [];
  st.mortoTaken[t] = true;
  st.events.push({ type: 'morto', seat });
  layRed3(st, seat);
}

function startTurn(st) {
  st.phase = 'draw';
  st.mustUse = null;
  layRed3(st, st.turn);
  if (st.hands[st.turn].length === 0) {
    if (!st.mortoTaken[st.turn % 2]) takeMorto(st, st.turn);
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
  st.events.push({ type: 'over', reason, seat: outSeat });
}

export function scoreRound(st, final = false) {
  return [0, 1].map((t) => {
    let meldPts = 0, canBonus = 0, nReal = 0, nSuja = 0;
    for (const m of st.melds[t]) {
      for (const x of m.cards) meldPts += points(x.c);
      if (isCanastra(m)) {
        if (isClean(m)) { canBonus += 500; nReal++; } else { canBonus += 100; nSuja++; }
      }
    }
    const n3 = st.red3[t].length;
    const red3Pts = (st.melds[t].length ? 100 : -100) * n3;
    let outBonus = 0, mortoPenalty = 0, handPts = 0;
    if (final) {
      if (st.over && st.over.out != null && st.over.out % 2 === t) outBonus = 100;
      if (!st.mortoTaken[t]) mortoPenalty = -100;
      for (const seat of [t, t + 2]) for (const c of st.hands[seat]) handPts -= points(c);
    }
    const total = meldPts + canBonus + red3Pts + outBonus + mortoPenalty + handPts;
    return { meldPts, canBonus, nReal, nSuja, n3, red3Pts, outBonus, mortoPenalty, handPts, total };
  });
}

// ---------------------------------------------------------------- the pile

export function topCard(st) { return st.discard[st.discard.length - 1] || null; }

function topUsable(st, seat, top) {
  const t = seat % 2;
  const hand = st.hands[seat];
  for (const m of st.melds[t]) {
    if (extendMeld(m, [top])) return true;
    for (const h of hand) if (extendMeld(m, [top, h])) return true;
  }
  return enumerateMelds([...hand, top], top.id).length > 0;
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
  st.events.push({ type: 'draw', seat });
  layRed3(st, seat);
  st.phase = 'play';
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
  st.events.push({ type: 'take', seat, n, top });
  return ok({ top });
}

function afterEmpty(st, seat) {
  if (st.hands[seat].length !== 0) return;
  if (!st.mortoTaken[seat % 2]) takeMorto(st, seat);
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

export function actMeld(st, ids) {
  if (st.phase !== 'play') return err('phase');
  const cards = pickCards(st, ids);
  if (!cards) return err('cards');
  const meld = analyzeNewMeld(cards);
  if (!meld) return err('invalid');
  const seat = st.turn, t = seat % 2;
  if (st.mortoTaken[t] && st.hands[seat].length - cards.length <= 1 && !hasCanastra(st, t, meld)) return err('keepOne');
  removeFromHand(st, ids);
  st.melds[t].push(meld);
  st.events.push({ type: 'meld', seat, n: cards.length, idx: st.melds[t].length - 1 });
  afterEmpty(st, seat);
  return ok({ idx: st.melds[t].length - 1 });
}

export function actAdd(st, idx, ids) {
  if (st.phase !== 'play') return err('phase');
  const seat = st.turn, t = seat % 2;
  const target = st.melds[t][idx];
  if (!target) return err('target');
  const cards = pickCards(st, ids);
  if (!cards) return err('cards');
  const meld = extendMeld(target, cards);
  if (!meld) return err('invalid');
  if (st.mortoTaken[t] && st.hands[seat].length - cards.length <= 1 && !hasCanastra(st, t, meld)) return err('keepOne');
  removeFromHand(st, ids);
  st.melds[t][idx] = meld;
  st.events.push({ type: 'add', seat, n: cards.length, idx, canastra: isCanastra(meld) && !isCanastra(target) });
  afterEmpty(st, seat);
  return ok();
}

export function actDiscard(st, id) {
  if (st.phase !== 'play') return err('phase');
  const seat = st.turn, t = seat % 2;
  const hand = st.hands[seat];
  const c = hand.find((x) => x.id === id);
  if (!c) return err('cards');
  if (st.mustUse != null && hand.some((x) => x.id === st.mustUse)) return err('mustUse');
  if (hand.length === 1 && st.mortoTaken[t] && !hasCanastra(st, t)) return err('keepOne');
  st.hands[seat] = hand.filter((x) => x.id !== id);
  st.discard.push(c);
  st.events.push({ type: 'discard', seat, card: c });
  if (st.hands[seat].length === 0) {
    if (st.mortoTaken[t]) { endRound(st, 'out', seat); return ok({ out: true }); }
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
  const res = { newMeld: false, addTo: [] };
  if (!cards || !cards.length || st.phase !== 'play') return res;
  if (cards.length >= 3 && analyzeNewMeld(cards)) {
    const copy = structuredClone(st);
    res.newMeld = actMeld(copy, ids).ok;
  }
  st.melds[t].forEach((m, idx) => {
    if (extendMeld(m, cards)) {
      const copy = structuredClone(st);
      if (actAdd(copy, idx, ids).ok) res.addTo.push(idx);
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
  for (const m of st.mortos) n += m.length;
  for (const t of [0, 1]) { n += st.red3[t].length; for (const m of st.melds[t]) n += m.cards.length; }
  return n;
}
