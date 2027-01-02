// Classic Canasta rules engine (four players, two teams). No screen code in here.
// It answers to the same names as engine.js, so the screen can play either game.
// Seats: 0 = you, 1 = left, 2 = partner, 3 = right. Team = seat % 2.
// A meld is { rank, cards: [{ c, pos, wild }], by }: cards of one rank, naturals first, then the wilds.
import { rankNum, isWild, isRed3, isBlack3, makeDeck, shuffle, mulberry32 } from './cards.js';
import { roundStats } from './engine.js?v=4';

const ok = (extra) => ({ ok: true, ...extra });
const err = (e, extra) => ({ ok: false, err: e, ...extra });
const MAX_WILD = 3;

export const isCanastra = (m) => m.cards.length >= 7;
export const isClean = (m) => !m.cards.some((x) => x.wild);
export const wildsIn = (m) => m.cards.filter((x) => x.wild).length;
export const topCard = (st) => st.discard[st.discard.length - 1] || null;

export function points(c) {
  if (c.r === 'JK') return 50;
  if (c.r === '2' || c.r === 'A') return 20;
  return rankNum(c.r) >= 8 ? 10 : 5;
}
const sum = (cards) => cards.reduce((n, c) => n + points(c), 0);

/** Points the first melds of a team must be worth, by its score so far. */
export const firstMeld = (total) => (total < 0 ? 15 : total < 1500 ? 50 : total < 3000 ? 90 : 120);

export function newRound(opts = {}) {
  const rng = opts.rng || mulberry32(opts.seed ?? ((Math.random() * 2 ** 32) >>> 0));
  const deck = shuffle(makeDeck(), rng);
  const hands = [0, 1, 2, 3].map(() => deck.splice(0, 11));
  // a wild or a red 3 turned up freezes the pile; cards are turned until an ordinary one lies on top
  const discard = [];
  do discard.push(deck.pop()); while (isWild(topOf(discard)) || isRed3(topOf(discard)));
  const totals = opts.totals || [0, 0];
  const st = {
    hands, stock: deck, discard, morto: [], mortoTaken: [false, false], melds: [[], []], red3: [[], []],
    need: totals.map(firstMeld),
    turn: opts.starter ?? 0, phase: 'draw', mustUse: null, over: null, events: [], turns: 0,
    hidden: false, // the player whose turn it is has not laid a card this round yet
    manual: opts.manual || [],
    stats: [0, 1, 2, 3].map(() => ({ draws: 0, pickups: 0, pileCards: 0, melds: 0, adds: 0, laid: 0, discards: 0, red3: 0 })),
  };
  startTurn(st);
  return st;
}
const topOf = (pile) => pile[pile.length - 1];

const bump = (st, seat, key, n = 1) => { st.stats[seat][key] += n; };
export const hasOpened = (st, t = st.turn % 2) => st.melds[t].length > 0;
/** Frozen for everyone (a wild or red 3 lies in it), or only for a team that has nothing down yet. */
export const isFrozen = (st) => !hasOpened(st) || st.discard.some((c) => isWild(c) || isRed3(c));

function endRound(st, reason, outSeat = null) {
  st.phase = 'over';
  st.over = { reason, out: outSeat };
  st.over.score = scoreRound(st, true);
  st.over.stats = roundStats(st);
  st.events.push({ type: 'over', reason, seat: outSeat });
}

// Lays red 3s and draws a card for each. A red 3 that the stock can no longer replace ends the round.
function layRed3s(st, seat, cards) {
  let short = false;
  for (const c of cards) {
    st.hands[seat] = st.hands[seat].filter((x) => x.id !== c.id);
    st.red3[seat % 2].push(c);
    bump(st, seat, 'red3');
    if (st.stock.length) st.hands[seat].push(st.stock.pop()); else short = true;
  }
  if (cards.length) st.events.push({ type: 'red3', seat, n: cards.length, cards });
  if (short) endRound(st, 'stock');
}
function autoRed3(st, seat) {
  if (st.manual.includes(seat)) return;
  for (;;) {
    const cards = st.hands[seat].filter(isRed3);
    if (!cards.length || st.phase === 'over') return;
    layRed3s(st, seat, cards);
  }
}

function startTurn(st) {
  st.phase = 'draw';
  st.mustUse = null;
  st.hidden = st.stats[st.turn].laid === 0;
  autoRed3(st, st.turn);
}
function nextTurn(st) {
  st.turn = (st.turn + 1) % 4;
  st.turns++;
  if (st.turns > 1500) { endRound(st, 'cap'); return; }
  startTurn(st);
}

export function scoreRound(st, final = false) {
  return [0, 1].map((t) => {
    let meldPts = 0, canBonus = 0, nReal = 0, nSuja = 0;
    for (const m of st.melds[t]) {
      meldPts += sum(m.cards.map((x) => x.c));
      if (isCanastra(m)) { if (isClean(m)) { canBonus += 500; nReal++; } else { canBonus += 300; nSuja++; } }
    }
    // a red 3 nobody had the time to lay down counts as if it were on the table
    const held = [t, t + 2].flatMap((seat) => st.hands[seat]);
    const n3 = st.red3[t].length + (final ? held.filter(isRed3).length : 0);
    const red3Pts = (n3 === 4 ? 800 : n3 * 100) * (st.melds[t].length ? 1 : -1) || 0;
    let outBonus = 0, handPts = 0;
    if (final) {
      if (st.over && st.over.out != null && st.over.out % 2 === t) outBonus = st.over.hidden ? 200 : 100;
      handPts = -sum(held.filter((c) => !isRed3(c))) || 0;
    }
    return { meldPts, canBonus, nReal, nSuja, n3, red3Pts, outBonus, handPts, total: meldPts + canBonus + red3Pts + outBonus + handPts };
  });
}
export function liveScore(st) {
  return scoreRound(st).map((r) => ({ ...r, total: r.meldPts + r.canBonus + Math.abs(r.red3Pts) }));
}

// ---------------------------------------------------------------- melds

const buildMeld = (rank, cards, by) => ({
  rank, by,
  cards: [...cards.filter((c) => !isWild(c)), ...cards.filter(isWild)].map((c) => ({ c, pos: rankNum(rank), wild: isWild(c) })),
});
const cardsOf = (m) => m.cards.map((x) => x.c);

/**
 * What these cards make when laid down together: one or more games, some of them on games the team has.
 * The wilds go where they are needed first. Returns [{ idx, meld, cards }] (idx -1 = a new game), or null.
 */
export function sortIntoMelds(st, cards, t = st.turn % 2) {
  const wilds = cards.filter(isWild);
  const ranks = new Map();
  for (const c of cards) if (!isWild(c)) ranks.set(c.r, [...(ranks.get(c.r) || []), c]);
  if (!ranks.size) return null;
  const parts = [];
  for (const [rank, own] of ranks) {
    if (rank === '3' && !own.every(isBlack3)) return null;
    const idx = st.melds[t].findIndex((m) => m.rank === rank);
    const old = idx < 0 ? [] : cardsOf(st.melds[t][idx]);
    const all = [...old, ...own];
    if (idx < 0 && own.length < 2) return null;
    while (all.length < 3) {
      if (rank === '3' || !wilds.length) return null;
      all.push(wilds.pop());
    }
    parts.push({ idx, rank, all, old });
  }
  const nWild = (p) => p.all.filter(isWild).length;
  for (const w of wilds) {
    // first where it finishes a canasta, then on a game that has a wild already, then on the longest
    const room = parts.filter((p) => p.rank !== '3' && nWild(p) < MAX_WILD)
      .sort((a, b) => rate(b) - rate(a));
    if (!room.length) return null;
    room[0].all.push(w);
  }
  function rate(p) { return (p.all.length === 6 ? 100 : 0) + (nWild(p) ? 20 : 0) - (p.all.length >= 7 && !nWild(p) ? 500 : 0) + p.all.length; }
  return parts.map(({ idx, rank, all, old }) => ({
    idx, cards: all.filter((c) => !old.includes(c)), meld: buildMeld(rank, all, idx < 0 ? st.turn : st.melds[t][idx].by),
  }));
}

/** The same for cards that all go on one game of the team (the way to add only wilds). */
function addToMeld(st, idx, cards, t = st.turn % 2) {
  const m = st.melds[t][idx];
  if (!m || !cards.length || !cards.every((c) => isWild(c) || c.r === m.rank) || (m.rank === '3' && cards.some(isWild))) return null;
  const meld = buildMeld(m.rank, [...cardsOf(m), ...cards], m.by);
  return wildsIn(meld) > MAX_WILD ? null : [{ idx, cards, meld }];
}

const pickCards = (st, ids) => {
  const hand = st.hands[st.turn];
  if (new Set(ids).size !== ids.length) return null;
  const cards = ids.map((id) => hand.find((c) => c.id === id));
  return cards.some((c) => !c) ? null : cards;
};
// Two decks: laying the twin of the pile card counts as laying the pile card.
function withPileCard(st, ids) {
  if (st.mustUse == null || ids.includes(st.mustUse)) return ids;
  const hand = st.hands[st.turn];
  const must = hand.find((c) => c.id === st.mustUse);
  const twin = must && ids.find((id) => hand.some((c) => c.id === id && c.r === must.r && c.s === must.s));
  return twin == null ? ids : ids.map((id) => (id === twin ? must.id : id));
}

/** null when the plan may be laid down now, or the reason why not. */
function whyNot(st, plan, cards) {
  const t = st.turn % 2, hand = st.hands[st.turn];
  let left = hand.length - cards.length;
  if (st.mustUse != null) {
    const top = hand.find((c) => c.id === st.mustUse);
    const part = plan.find((p) => p.cards.includes(top));
    if (!part) return 'mustUse';
    const mates = part.cards.filter((c) => c !== top && c.r === top.r).length;
    if (isFrozen(st) && mates < 2) return 'pair';
    left += st.discard.filter((c) => !isRed3(c)).length; // the rest of the pile comes into the hand
  }
  const canasta = st.melds[t].some(isCanastra) || plan.some((p) => isCanastra(p.meld));
  if (plan.some((p) => p.meld.rank === '3') && !(canasta && left <= 1)) return 'black3';
  if (!hasOpened(st) && sum(cards) < st.need[t]) return 'need';
  if (left <= 1 && !canasta) return 'keepOne';
  return null;
}

function layDown(st, plan, cards) {
  const seat = st.turn, t = seat % 2;
  const ids = cards.map((c) => c.id);
  st.hands[seat] = st.hands[seat].filter((c) => !ids.includes(c.id));
  for (const p of plan) {
    const isNew = p.idx < 0, was = isNew ? null : st.melds[t][p.idx];
    if (isNew) { p.idx = st.melds[t].length; st.melds[t].push(p.meld); } else st.melds[t][p.idx] = p.meld;
    bump(st, seat, isNew ? 'melds' : 'adds'); bump(st, seat, 'laid', p.cards.length);
    st.events.push({ type: isNew ? 'meld' : 'add', seat, n: p.cards.length, idx: p.idx, canastra: isCanastra(p.meld) && !(was && isCanastra(was)) });
    if (!isNew && was.by !== seat) st.hidden = false; // going out on the partner's games is not "all at once"
  }
  if (st.mustUse != null) {
    // the pile card is down: now the rest of the pile is theirs. Its red 3s go to the table and bring no new card.
    st.mustUse = null;
    const red = st.discard.filter(isRed3), rest = st.discard.filter((c) => !isRed3(c));
    st.discard = [];
    st.hands[seat].push(...rest);
    st.red3[t].push(...red);
    bump(st, seat, 'red3', red.length);
    st.events.push({ type: 'pile', seat, n: rest.length + 1, ids: rest.map((c) => c.id) });
    if (red.length) st.events.push({ type: 'red3', seat, n: red.length, cards: red, fromPile: true });
  }
  if (!st.hands[seat].length) goOut(st, seat);
}
function goOut(st, seat) {
  const hidden = st.hidden && st.melds[seat % 2].some((m) => m.by === seat && isCanastra(m));
  st.phase = 'over';
  st.over = { reason: 'out', out: seat, hidden };
  st.over.score = scoreRound(st, true);
  st.over.stats = roundStats(st);
  st.events.push({ type: 'over', reason: 'out', seat });
}

// ---------------------------------------------------------------- the pile

/** Cards from `hand` that make the first melds of a team, or null. With `top`, two of its rank are among them. */
export function opening(hand, need, top = null) {
  const groups = new Map();
  for (const c of hand) if (!isWild(c) && c.r !== '3') groups.set(c.r, [...(groups.get(c.r) || []), c]);
  const wilds = hand.filter(isWild).sort((a, b) => points(a) - points(b));
  const chosen = [];
  const sets = []; // the chosen games, to hang extra wilds on
  const take = (cards) => { chosen.push(...cards); sets.push({ n: cards.filter(isWild).length }); };
  if (top) {
    const mates = groups.get(top.r) || [];
    if (mates.length < 2) return null;
    take([top, ...mates]);
    groups.delete(top.r);
  }
  const byValue = [...groups.values()].sort((a, b) => sum(b) - sum(a));
  for (const g of byValue) { if (sum(chosen) >= need) break; if (g.length >= 3) take(g); }
  for (const g of byValue) {
    if (sum(chosen) >= need || !wilds.length) break;
    if (g.length === 2) take([...g, wilds.shift()]);
  }
  while (sum(chosen) < need && wilds.length) {
    const s = sets.find((x) => x.n < MAX_WILD);
    if (!s) return null;
    s.n++; chosen.push(wilds.shift());
  }
  return chosen.length && sum(chosen) >= need ? chosen : null;
}

/** Cards from the hand that take the pile together with its top card (the top card included), or null. */
export function takingCards(st) {
  const top = topCard(st), hand = st.hands[st.turn], t = st.turn % 2;
  if (!hasOpened(st)) return opening(hand, st.need[t], top);
  const mates = hand.filter((c) => c.r === top.r);
  if (mates.length >= 2) return [top, ...mates];
  if (isFrozen(st)) return null;
  if (st.melds[t].some((m) => m.rank === top.r)) return [top, ...mates];
  const wild = hand.filter(isWild).sort((a, b) => points(a) - points(b))[0];
  return mates.length && wild ? [top, ...mates, wild] : null;
}

export function pileCheck(st) {
  if (st.phase !== 'draw') return { ok: false, reason: 'phase' };
  const top = topCard(st);
  if (!top) return { ok: false, reason: 'empty' };
  if (isWild(top)) return { ok: false, reason: 'wild' };
  if (isBlack3(top)) return { ok: false, reason: 'black3' };
  const hand = st.hands[st.turn];
  if (hand.length === 1 && st.discard.length === 1) return { ok: false, reason: 'unusable' };
  const cards = takingCards(st);
  if (!cards) {
    const pair = hand.filter((c) => c.r === top.r).length >= 2;
    return pair ? { ok: false, reason: 'need', need: st.need[st.turn % 2] } : { ok: false, reason: isFrozen(st) ? 'frozen' : 'unusable' };
  }
  const copy = structuredClone(st);
  liftTop(copy);
  const own = copy.hands[copy.turn].filter((c) => cards.some((x) => x.id === c.id));
  const plan = sortIntoMelds(copy, own);
  if (!plan || whyNot(copy, plan, own)) return { ok: false, reason: 'unusable' };
  return { ok: true };
}

// With the stock used up, a pile card that fits a game of the team has to be taken.
const mustTake = (st) => !isFrozen(st) && st.melds[st.turn % 2].some((m) => m.rank === topCard(st)?.r) && pileCheck(st).ok;

function liftTop(st) {
  const top = st.discard.pop();
  st.hands[st.turn].push(top);
  st.mustUse = top.id;
  st.phase = 'play';
  return top;
}

// ---------------------------------------------------------------- actions

export function actDraw(st) {
  if (st.phase !== 'draw') return err('phase');
  if (!st.stock.length) {
    if (mustTake(st)) return err('mustTake');
    endRound(st, 'stock');
    return ok({ ended: true });
  }
  const seat = st.turn, c = st.stock.pop();
  st.hands[seat].push(c);
  bump(st, seat, 'draws');
  st.events.push({ type: 'draw', seat });
  st.phase = 'play';
  autoRed3(st, seat);
  return ok({ card: c });
}

/** Lifts the top card. The rest of the pile follows once that card is laid down. */
export function actTakePile(st) {
  const pc = pileCheck(st);
  if (!pc.ok) return err(pc.reason);
  const seat = st.turn, n = st.discard.length;
  const top = liftTop(st);
  bump(st, seat, 'pickups'); bump(st, seat, 'pileCards', n);
  st.events.push({ type: 'take', seat, n, top });
  return ok({ top });
}

function check(st, ids, idx = null) {
  if (st.phase !== 'play') return err('phase');
  const cards = pickCards(st, withPileCard(st, ids));
  if (!cards || !cards.length) return err('cards');
  const plan = idx == null ? sortIntoMelds(st, cards) : addToMeld(st, idx, cards);
  if (!plan) return err('invalid');
  const why = whyNot(st, plan, cards);
  return why ? err(why, { have: sum(cards), plan }) : ok({ plan, cards });
}
export function actMeld(st, ids) {
  const r = check(st, ids);
  if (r.ok) layDown(st, r.plan, r.cards);
  return r.ok ? ok() : r;
}
export function actAdd(st, idx, ids) {
  const r = check(st, ids, idx);
  if (r.ok) layDown(st, r.plan, r.cards);
  return r.ok ? ok() : r;
}

export function actRed3(st, ids) {
  if (st.phase !== 'draw' && st.phase !== 'play') return err('phase');
  const cards = pickCards(st, ids);
  if (!cards || !cards.length || !cards.every(isRed3)) return err('cards');
  layRed3s(st, st.turn, cards);
  return ok({ n: cards.length });
}

export function actDiscard(st, id) {
  if (st.phase !== 'play') return err('phase');
  const seat = st.turn, t = seat % 2, hand = st.hands[seat];
  const c = hand.find((x) => x.id === id);
  if (!c) return err('cards');
  if (isRed3(c)) return err('red3');
  if (hand.some(isRed3)) return err('layRed3');
  if (st.mustUse != null) return err('mustUse');
  if (hand.length === 1 && !st.melds[t].some(isCanastra)) return err('keepOne');
  st.hands[seat] = hand.filter((x) => x.id !== id);
  st.discard.push(c);
  bump(st, seat, 'discards');
  st.events.push({ type: 'discard', seat, card: c });
  if (!st.hands[seat].length) { goOut(st, seat); return ok({ out: true }); }
  nextTurn(st);
  return ok();
}

// ---------------------------------------------------------------- helpers for the screen

/** What can the selected cards do right now? `first` = { have, need } while the team has nothing down yet. */
export function selectionOptions(st, ids) {
  const t = st.turn % 2, cards = pickCards(st, ids);
  const res = { newMeld: false, addTo: [], red3: false, blocked: null };
  if (cards && cards.length && cards.every(isRed3) && (st.phase === 'play' || st.phase === 'draw')) res.red3 = true;
  if (!cards || !cards.length || st.phase !== 'play') return res;
  const r = check(st, ids);
  if (r.ok) {
    if (r.plan.length === 1 && r.plan[0].idx >= 0) res.addTo.push(r.plan[0].idx); else res.newMeld = true;
  } else if (r.plan) { res.blocked = r.err; if (r.err === 'need') res.first = { have: r.have, need: st.need[t] }; }
  // wilds alone: the player says which game they go on
  if (cards.every(isWild)) st.melds[t].forEach((m, idx) => {
    const a = check(st, ids, idx);
    if (a.ok) res.addTo.push(idx); else if (a.plan) res.blocked = a.err;
  });
  return res;
}

export function countCards(st) {
  let n = st.stock.length + st.discard.length;
  for (const h of st.hands) n += h.length;
  for (const t of [0, 1]) { n += st.red3[t].length; for (const m of st.melds[t]) n += m.cards.length; }
  return n;
}
export const upgradeRound = (st) => st;
export const endIfStuck = () => {};
