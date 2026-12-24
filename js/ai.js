// Computer players. Three levels: 'easy', 'medium', 'hard'.
import { rankNum, isWild, isBlack3, isRed3, points } from './cards.js';
import {
  enumerateMelds, extendMeld, isCanastra, pileCheck, actDraw, actTakePile, actMeld, actAdd, actDiscard,
} from './engine.js';

const wildCount = (m) => m.cards.filter((x) => x.wild).length;

// May the CPU of this level use a wild card in this move?
function wildAllowed(level, kind, resulting, handLeft, mustHit) {
  if (mustHit) return true;
  if (handLeft <= 1) return true;
  if (level === 'easy') return false;
  if (kind === 'new') return level === 'hard' && resulting.cards.length >= 4;
  return resulting.cards.length >= 7; // adding a wild: only to finish a canastra
}

function extCandidates(st, level) {
  const seat = st.turn, t = seat % 2, hand = st.hands[seat];
  const out = [];
  st.melds[t].forEach((m, idx) => {
    for (const c of hand) {
      const r = extendMeld(m, [c]);
      if (!r) continue;
      const addsWild = wildCount(r) > wildCount(m);
      const mustHit = st.mustUse === c.id;
      if (addsWild && !wildAllowed(level, 'ext', r, hand.length - 1, mustHit)) continue;
      const makesCan = r.cards.length >= 7 && m.cards.length < 7;
      const score = (mustHit ? 1000 : 0) + (makesCan ? 100 : 0) + (addsWild ? -20 : 10) + m.cards.length;
      out.push({ idx, ids: [c.id], score });
    }
  });
  return out.sort((a, b) => b.score - a.score);
}

function newCandidates(st, level) {
  const hand = st.hands[st.turn];
  const out = [];
  for (const e of enumerateMelds(hand)) {
    const ids = e.meld.cards.map((x) => x.c.id);
    const hasWild = wildCount(e.meld) > 0;
    const mustHit = st.mustUse != null && ids.includes(st.mustUse);
    if (hasWild && !wildAllowed(level, 'new', e.meld, hand.length - ids.length, mustHit)) continue;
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
  if (level === 'easy') return Math.random() < 0.3;
  const gain = simulateTake(st, level);
  if (gain == null) return false;
  const n = st.discard.length;
  const g = gain + n * 3;
  return level === 'medium' ? g >= 40 : g >= 28;
}

/** One play-phase action. Returns 'acted' or 'stuck' (only in simulation). */
function playStep(st, level, sim = false) {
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
