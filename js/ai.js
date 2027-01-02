// Computer players. Three levels: 'easy', 'medium', 'hard'.
import { rankNum, isWild, isBlack3, isRed3, points } from './cards.js';
import {
  enumerateMelds, extendMeld, isCanastra, isClean, pileCheck, topMoves, actDraw, actTakePile, actMeld, actAdd, actDiscard,
} from './engine.js?v=4';

const wildCount = (m) => m.cards.filter((x) => x.wild).length;

// May the CPU of this level use a wild card in this move?
function wildAllowed(level, kind, resulting, handLeft, mustHit) {
  if (mustHit) return true;
  if (handLeft <= 1) return true;
  if (level === 'easy') return false;
  if (kind === 'new') return level === 'hard' && resulting.cards.length >= 4;
  return resulting.cards.length >= 7; // adding a wild: only to finish a canastra
}

// Cards to try adding together: one at a time, plus pairs (a card that bridges a gap and the one after it).
// extCandidates adds whole runs: what could be a game of its own belongs on the one it carries on.
function additions(hand, m, level) {
  const list = hand.map((c) => [c]);
  if (level === 'easy') return list;
  const useful = hand.filter((c) => isWild(c) || c.s === m.suit);
  for (let i = 0; i < useful.length; i++) for (let j = i + 1; j < useful.length; j++) list.push([useful[i], useful[j]]);
  return list;
}

function extCandidates(st, level) {
  const seat = st.turn, t = seat % 2, hand = st.hands[seat];
  const out = [];
  const runs = st.melds[t].length ? enumerateMelds(hand).map((e) => e.meld.cards.map((x) => x.c)) : [];
  st.melds[t].forEach((m, idx) => {
    for (const cards of [...additions(hand, m, level), ...runs]) {
      const r = extendMeld(m, cards);
      if (!r) continue;
      const addsWild = wildCount(r) > wildCount(m);
      // never dirty a clean canastra, whatever the level
      if (addsWild && isCanastra(m) && isClean(m)) continue;
      const ids = cards.map((c) => c.id);
      const mustHit = st.mustUse != null && ids.includes(st.mustUse);
      if (addsWild && !wildAllowed(level, 'ext', r, hand.length - cards.length, mustHit)) continue;
      const makesCan = r.cards.length >= 7 && m.cards.length < 7;
      const score = (mustHit ? 1000 : 0) + (makesCan ? 100 : 0) + (addsWild ? -20 : 10) + m.cards.length + (cards.length - 1);
      out.push({ idx, ids, score });
    }
  });
  return out.sort((a, b) => b.score - a.score);
}

// Would this new game sit right next to (or on top of) one the team already has in that suit?
// Then it is better to keep the cards and join them to that one when the missing card shows up.
function crowdsOwnGame(st, meld) {
  const lo = meld.cards[0].pos, hi = meld.cards[meld.cards.length - 1].pos;
  return st.melds[st.turn % 2].some((m) => {
    if (m.suit !== meld.suit) return false;
    const gap = Math.max(lo - m.cards[m.cards.length - 1].pos, m.cards[0].pos - hi) - 1;
    if (gap < 0) return meld.cards.length < 5; // overlapping: only worth it if already long
    return gap <= 2;
  });
}

function newCandidates(st, level) {
  const hand = st.hands[st.turn];
  const out = [];
  for (const e of enumerateMelds(hand)) {
    const ids = e.meld.cards.map((x) => x.c.id);
    const hasWild = wildCount(e.meld) > 0;
    const mustHit = st.mustUse != null && ids.includes(st.mustUse);
    if (hasWild && !wildAllowed(level, 'new', e.meld, hand.length - ids.length, mustHit)) continue;
    const emptying = hand.length - ids.length <= 1; // going for the dead hand or going out
    if (!mustHit && !emptying && e.meld.cards.length < 7 && crowdsOwnGame(st, e.meld)) continue;
    out.push({ ids, score: (mustHit ? 1000 : 0) + e.meld.cards.length * 10 - (hasWild ? 15 : 0) });
  }
  return out.sort((a, b) => b.score - a.score);
}

function dist(a, b) {
  const pa = rankNum(a.r), pb = rankNum(b.r);
  let d = Math.abs(pa - pb);
  if (a.r === 'A') d = Math.min(d, Math.abs(14 - pb));
  if (b.r === 'A') d = Math.min(d, Math.abs(14 - pa));
  return d;
}

function discardOrder(st, level) {
  const seat = st.turn, t = seat % 2, hand = st.hands[seat];
  const noise = level === 'easy' ? 35 : level === 'medium' ? 6 : 0;
  return hand
    .map((c) => {
      let keep = 0;
      if (isWild(c)) keep += 100;
      for (const m of st.melds[t]) if (extendMeld(m, [c])) keep += 40;
      for (const o of hand) {
        if (o.id === c.id || o.r === 'JK' || c.r === 'JK' || o.s !== c.s) continue;
        const d = dist(o, c);
        if (d === 0) keep += 4; else if (d === 1) keep += 10; else if (d === 2) keep += 6;
      }
      if (level !== 'easy') for (const m of st.melds[1 - t]) if (extendMeld(m, [c])) keep += 25;
      if (level === 'hard' && isBlack3(c) && st.discard.length >= 4) keep -= 45;
      keep -= points(c) * 0.15;
      keep += Math.random() * noise;
      return { c, keep };
    })
    .sort((a, b) => a.keep - b.keep)
    .map((x) => x.c);
}

const tableValue = (st, t) => {
  let v = 0;
  for (const m of st.melds[t]) for (const x of m.cards) v += points(x.c);
  return v + st.red3[t].length * 100;
};

// Try the pile in a copy of the game and see how much it would put on the table.
function simulateTake(st, level) {
  const sim = structuredClone(st);
  const seat = sim.turn, t = seat % 2;
  const before = tableValue(sim, t);
  if (!actTakePile(sim).ok) return null;
  let guard = 0;
  while (sim.turn === seat && sim.phase === 'play' && guard++ < 40) {
    if (playStep(sim, level, true) === 'stuck') return null;
  }
  if (sim.turn === seat && sim.mustUse != null) return null;
  return tableValue(sim, t) - before;
}

function wantsPile(st, level) {
  if (!pileCheck(st).ok) return false;
  // a small pile is not worth a second game right beside one the team already has
  if (st.discard.length < 6) {
    const sim = structuredClone(st);
    actTakePile(sim);
    const m = pileCardMove(sim);
    if (m && m.type === 'meld' && m.meld.cards.length < 7 && crowdsOwnGame(sim, m.meld)) return false;
  }
  if (level === 'easy') return Math.random() < 0.3 && simulateTake(st, level) != null;
  const gain = simulateTake(st, level);
  if (gain == null) return false;
  const n = st.discard.length;
  const g = gain + n * 3;
  return level === 'medium' ? g >= 40 : g >= 28;
}

const pileCardWaiting = (st) => st.mustUse != null && st.hands[st.turn].some((c) => c.id === st.mustUse);

// The best single move that lays the pile card. anyWay also allows dirtying a clean canastra.
function pileCardMove(st, anyWay = false) {
  const t = st.turn % 2;
  const scored = topMoves(st).map((move) => {
    const old = move.type === 'add' ? st.melds[t][move.idx] : null;
    const addsWild = wildCount(move.meld) > (old ? wildCount(old) : 0);
    const makesCan = move.meld.cards.length >= 7 && !(old && isCanastra(old));
    // a good partner carries on the team's game instead of starting another one beside it
    const beside = !old && move.meld.cards.length < 7 && crowdsOwnGame(st, move.meld);
    const score = (makesCan ? 100 : 0) - (addsWild ? 50 : 0) - (beside ? 40 : 0) + (old ? 1 : 0) + move.ids.length * 2;
    return { move, score, dirties: addsWild && !!old && isCanastra(old) && isClean(old) };
  }).filter((x) => anyWay || !x.dirties).sort((a, b) => b.score - a.score);
  return scored.length ? scored[0].move : null;
}

/** One play-phase action. Returns 'acted' or 'stuck' (only in simulation). */
function playStep(st, level, sim = false) {
  // the card from the pile goes down first, before anything else uses up the cards it needs
  if (pileCardWaiting(st)) {
    const m = pileCardMove(st);
    if (m && (m.type === 'add' ? actAdd(st, m.idx, m.ids) : actMeld(st, m.ids)).ok) return 'acted';
    if (sim) return 'stuck';
  }
  for (const c of extCandidates(st, level)) if (actAdd(st, c.idx, c.ids).ok) return 'acted';
  for (const c of newCandidates(st, level)) if (actMeld(st, c.ids).ok) return 'acted';
  for (const c of discardOrder(st, level)) if (actDiscard(st, c.id).ok) return 'acted';
  if (sim) return 'stuck';
  st.mustUse = null; // should not happen; never leave the game stuck
  for (const c of st.hands[st.turn]) if (actDiscard(st, c.id).ok) return 'acted';
  return 'stuck';
}

/** Do one step for whoever's turn it is. */
export function aiAct(st, level) {
  if (st.phase === 'draw') {
    if (wantsPile(st, level)) return actTakePile(st);
    return actDraw(st);
  }
  if (st.phase === 'play') return playStep(st, level);
  return null;
}

/** A suggestion for the human: { type:'draw'|'take'|'select'|'discard', ids?, idx? } */
export function hint(st) {
  if (st.manual && st.manual.includes(st.turn)) {
    const r3 = st.hands[st.turn].filter(isRed3);
    if (r3.length) return { type: 'red3', ids: r3.map((c) => c.id) };
  }
  if (st.phase === 'draw') return { type: wantsPile(st, 'hard') ? 'take' : 'draw' };
  if (st.phase !== 'play') return null;
  if (pileCardWaiting(st)) {
    const m = pileCardMove(st) || pileCardMove(st, true);
    if (m) return { type: m.type, ids: m.ids, idx: m.idx };
  }
  for (const c of extCandidates(st, 'hard')) {
    const copy = structuredClone(st);
    if (actAdd(copy, c.idx, c.ids).ok) return { type: 'add', ids: c.ids, idx: c.idx };
  }
  for (const c of newCandidates(st, 'hard')) {
    const copy = structuredClone(st);
    if (actMeld(copy, c.ids).ok) return { type: 'meld', ids: c.ids };
  }
  for (const c of discardOrder(st, 'hard')) {
    const copy = structuredClone(st);
    if (actDiscard(copy, c.id).ok) return { type: 'discard', ids: [c.id] };
  }
  return null;
}
