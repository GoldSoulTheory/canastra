// Computer players for Classic Canasta. Three levels: 'easy', 'medium', 'hard'.
import { isWild, isBlack3, isRed3 } from './cards.js';
import {
  isCanastra, isClean, wildsIn, points, hasOpened, opening, takingCards, sortIntoMelds, pileCheck,
  actDraw, actTakePile, actMeld, actAdd, actRed3, actDiscard, scoreRound,
} from './classic.js?v=1';

const ids = (cards) => cards.map((c) => c.id);
const byRank = (hand) => {
  const g = new Map();
  for (const c of hand) if (!isWild(c) && c.r !== '3') g.set(c.r, [...(g.get(c.r) || []), c]);
  return [...g.values()];
};
const sum = (cards) => cards.reduce((n, c) => n + points(c), 0);

function wantsPile(st, level) {
  if (!pileCheck(st).ok) return false;
  if (!st.stock.length) return true;
  const n = st.discard.length;
  if (level === 'easy') return Math.random() < 0.45;
  if (level === 'medium' && Math.random() < 0.5) return false;
  const used = takingCards(st);
  // a wild for a small pile is a poor trade; a card for a game on the table is always welcome
  if (used.some(isWild) && hasOpened(st) && n < (level === 'hard' ? 4 : 5)) return false;
  return true;
}

/** Everything in the hand that can go down so that the round ends now: all of it, or all but one card to discard. */
function goingOut(st) {
  const t = st.turn % 2, hand = st.hands[st.turn];
  if (hand.some(isRed3) || !st.melds[t].length) return null;
  for (const last of [null, ...hand.filter((c) => !isWild(c)), ...hand.filter(isWild)]) {
    const cards = hand.filter((c) => c !== last);
    if (!cards.length) continue;
    const plan = sortIntoMelds(st, cards);
    if (!plan) continue;
    if (!st.melds[t].some(isCanastra) && !plan.some((p) => isCanastra(p.meld))) continue;
    if (plan.some((p) => p.idx >= 0 && !isClean(p.meld) && isCanastra(st.melds[t][p.idx]) && isClean(st.melds[t][p.idx]))) continue;
    return cards;
  }
  return null;
}

// Ending the round now would lock in a loss, and the others are not close to ending it themselves.
function worthWaiting(st) {
  const t = st.turn % 2, left = [1, 3].map((d) => st.hands[(st.turn + d) % 4].length);
  if (Math.min(...left) <= 4 || st.stock.length < 16) return false;
  const now = scoreRound(st, true);
  return now[t].total + 100 < now[1 - t].total;
}

/** The next cards to lay down: { ids, idx } (idx only for wilds put on a game), best first. */
function layings(st, level) {
  const t = st.turn % 2, hand = st.hands[st.turn], melds = st.melds[t];
  const out = [];
  if (!melds.length) {
    const first = opening(hand, st.need[t]);
    return first ? [{ ids: ids(first) }] : [];
  }
  const going = level === 'easy' || (level === 'hard' && worthWaiting(st)) ? null : goingOut(st);
  if (going) return [{ ids: ids(going) }];
  const groups = byRank(hand);
  const wilds = hand.filter(isWild).sort((a, b) => points(a) - points(b));
  for (const g of groups) if (melds.some((m) => m.rank === g[0].r)) out.push({ ids: ids(g) });
  for (const g of groups) if (g.length >= 3 && !melds.some((m) => m.rank === g[0].r)) out.push({ ids: ids(g) });
  if (level === 'easy') {
    for (const g of groups) if (g.length === 2 && wilds.length && hand.length > 5) out.push({ ids: ids([...g, wilds[0]]) });
    melds.forEach((m, idx) => { if (m.cards.length === 6 && wilds.length && wildsIn(m) < 3) out.push({ ids: ids([wilds[0]]), idx }); });
    return out;
  }
  // wilds finish a canasta; they never go on one that is already made, and a clean one of 5 or 6 may wait a while
  const has = melds.some(isCanastra), late = st.stock.length < 24 || Math.min(...[1, 3].map((d) => st.hands[(st.turn + d) % 4].length)) <= 4;
  melds.map((m, idx) => ({ m, idx, short: 7 - m.cards.length })).filter(({ m, short }) => short > 0 && short <= wilds.length && short <= 3 - wildsIn(m))
    .sort((a, b) => a.short - b.short)
    .forEach(({ m, idx, short }) => {
      const waits = isClean(m) && m.cards.length >= 5 && has && !late && level === 'hard';
      if (!waits && (short <= (level === 'medium' ? 1 : 2) || late || (!has && level === 'hard'))) out.push({ ids: ids(wilds.slice(0, short)), idx });
    });
  // a pair and a wild: a new game, when the team still has to get going or the end is near
  if (wilds.length && (late || melds.length < 2)) {
    for (const g of groups.filter((x) => x.length === 2 && !melds.some((m) => m.rank === x[0].r)).sort((a, b) => sum(b) - sum(a))) out.push({ ids: ids([...g, wilds[0]]) });
  }
  return out;
}

function discardOrder(st, level) {
  const t = st.turn % 2, hand = st.hands[st.turn];
  const noise = level === 'easy' ? 40 : level === 'medium' ? 80 : 0;
  const theirs = st.melds[1 - t], big = st.discard.length >= 5;
  const gone = new Map();
  for (const c of st.discard) gone.set(c.r, (gone.get(c.r) || 0) + 1);
  return hand.map((c) => {
    let keep = 0;
    if (isWild(c)) keep += 200;
    else if (isBlack3(c)) keep += big ? -60 : -15; // it stops the next player from taking the pile
    else {
      const same = hand.filter((x) => x.r === c.r).length;
      keep += [0, 0, 26, 45, 60][Math.min(same, 4)];
      if (st.melds[t].some((m) => m.rank === c.r)) keep += 50;
      if (level !== 'easy') {
        // never feed the others: their own ranks first of all
        if (theirs.some((m) => m.rank === c.r)) keep += big ? 70 : 38;
        keep -= Math.min(3, gone.get(c.r) || 0) * 7; // ranks already thrown are safer
      }
      keep -= points(c) * 0.25;
    }
    return { c, keep: keep + Math.random() * noise };
  }).sort((a, b) => a.keep - b.keep).map((x) => x.c);
}

// The move that lays the pile card. The cards are chosen again here: takingCards looks at the pile, not the hand.
function pileMove(st) {
  const copy = structuredClone(st), seat = copy.turn;
  const top = copy.hands[seat].find((c) => c.id === st.mustUse);
  copy.hands[seat] = copy.hands[seat].filter((c) => c !== top);
  copy.discard.push(top);
  copy.mustUse = null; copy.phase = 'draw';
  const cards = takingCards(copy);
  return cards && { ids: ids(cards) };
}

const lay = (st, m) => (m.idx == null ? actMeld(st, m.ids) : actAdd(st, m.idx, m.ids));

/** Do one step for whoever's turn it is. */
export function aiAct(st, level) {
  const hand = st.hands[st.turn];
  if (st.phase !== 'over') {
    const red = hand.filter(isRed3); // only when the computer sits in for a player who lays them by hand
    if (red.length) return actRed3(st, ids(red));
  }
  if (st.phase === 'draw') return wantsPile(st, level) ? actTakePile(st) : actDraw(st);
  if (st.phase !== 'play') return null;
  if (st.mustUse != null) return lay(st, pileMove(st));
  for (const m of layings(st, level)) { const r = lay(st, m); if (r.ok) return r; }
  for (const c of discardOrder(st, level)) { const r = actDiscard(st, c.id); if (r.ok) return r; }
  return { ok: false, err: 'stuck' };
}

/** A suggestion for the human, in the same words as the one in ai.js. */
export function hint(st) {
  const red = st.hands[st.turn].filter(isRed3);
  if (red.length && st.phase !== 'over') return { type: 'red3', ids: ids(red) };
  if (st.phase === 'draw') return { type: wantsPile(st, 'hard') ? 'take' : 'draw' };
  if (st.phase !== 'play') return null;
  const t = st.turn % 2;
  for (const m of st.mustUse != null ? [pileMove(st)] : layings(st, 'hard')) {
    const copy = structuredClone(st);
    if (!lay(copy, m).ok) continue;
    const plan = m.idx == null ? sortIntoMelds(st, st.hands[st.turn].filter((c) => m.ids.includes(c.id)), t) : null;
    const on = m.idx ?? (plan.length === 1 && plan[0].idx >= 0 ? plan[0].idx : null);
    return on == null ? { type: 'meld', ids: m.ids } : { type: 'add', ids: m.ids, idx: on };
  }
  const c = discardOrder(st, 'hard').find((x) => actDiscard(structuredClone(st), x.id).ok);
  return c ? { type: 'discard', ids: [c.id] } : null;
}
