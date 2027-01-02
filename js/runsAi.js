// Computer players for Buraco, Tranca and Italian Burraco. Three levels: 'easy', 'medium', 'hard'.
import { rankNum, isWild, isBlack3 } from './cards.js';
import * as games from './runs.js?v=1';

const ids = (cards) => cards.map((c) => c.id);
const cardsOf = (m) => m.cards.map((x) => x.c);
const wilds = (m) => m.cards.filter((x) => x.wild).length;

function makePlayer(E) {
  const { points, isSpecial, isCanastra, isClean, extendMeld, candidates } = E;

  function wildAllowed(level, isNew, meld, left, must) {
    if (must || left <= 1) return true;
    if (level === 'easy') return false;
    return isNew ? level === 'hard' && meld.cards.length >= 4 : meld.cards.length >= 7; // otherwise only to finish a canastra
  }
  // A new run right beside one the team already has in that suit: better to wait for the card that joins them.
  function crowdsOwnRun(st, meld) {
    if (meld.rank) return false;
    const lo = meld.cards[0].pos, hi = meld.cards[meld.cards.length - 1].pos;
    return st.melds[st.turn % 2].some((m) => {
      if (m.suit !== meld.suit) return false;
      const gap = Math.max(lo - m.cards[m.cards.length - 1].pos, m.cards[0].pos - hi) - 1;
      return gap < 0 ? meld.cards.length < 5 : gap <= 2;
    });
  }
  function additions(st, level) {
    const t = st.turn % 2, hand = st.hands[st.turn], out = [];
    if (!st.melds[t].length) return out;
    const runs = candidates(hand).map((e) => cardsOf(e.meld));
    st.melds[t].forEach((m, idx) => {
      const useful = hand.filter((c) => isWild(c) || (m.rank ? c.r === m.rank : c.s === m.suit));
      const tries = [...useful.map((c) => [c]), ...runs];
      if (level !== 'easy') for (let i = 0; i < useful.length; i++) for (let j = i + 1; j < useful.length; j++) tries.push([useful[i], useful[j]]);
      for (const cards of tries) {
        const r = extendMeld(m, cards);
        if (!r) continue;
        const addsWild = wilds(r) > wilds(m);
        if (addsWild && isCanastra(m) && isClean(m)) continue; // never dirty a clean canastra
        const must = st.mustUse != null && cards.some((c) => c.id === st.mustUse);
        if (addsWild && !wildAllowed(level, false, r, hand.length - cards.length, must)) continue;
        out.push({ idx, ids: ids(cards), score: (isCanastra(r) && !isCanastra(m) ? 100 : 0) + (addsWild ? -20 : 10) + m.cards.length + cards.length - 1 });
      }
    });
    return out.sort((a, b) => b.score - a.score);
  }
  function newMelds(st, level) {
    const t = st.turn % 2, hand = st.hands[st.turn], out = [];
    for (const { meld } of candidates(hand)) {
      const left = hand.length - meld.cards.length, hasWild = wilds(meld) > 0;
      if (E.doubleSet(st, t, meld) || (hasWild && !wildAllowed(level, true, meld, left, false))) continue;
      if (left > 1 && meld.cards.length < 7 && crowdsOwnRun(st, meld)) continue;
      // runs grow into clean canastras more easily than sets, so a set waits for a run with the same cards
      out.push({ ids: ids(cardsOf(meld)), score: meld.cards.length * 10 - (hasWild ? 15 : 0) - (meld.rank ? 4 : 0) });
    }
    return out.sort((a, b) => b.score - a.score);
  }

  const dist = (a, b) => {
    const pa = rankNum(a.r), pb = rankNum(b.r);
    return Math.min(Math.abs(pa - pb), a.r === 'A' ? Math.abs(14 - pb) : 99, b.r === 'A' ? Math.abs(14 - pa) : 99);
  };
  function discardOrder(st, level) {
    const t = st.turn % 2, hand = st.hands[st.turn], noise = level === 'easy' ? 35 : level === 'medium' ? 6 : 0;
    return hand.map((c) => {
      let keep = isWild(c) ? 100 : 0;
      for (const m of st.melds[t]) if (extendMeld(m, [c])) keep += 40;
      for (const o of hand) {
        if (o.id === c.id || o.r === 'JK' || c.r === 'JK') continue;
        if (E.hasSets && o.r === c.r && !isWild(c)) keep += 7;
        if (o.s !== c.s) continue;
        const d = dist(o, c);
        if (d === 0) keep += 4; else if (d === 1) keep += 10; else if (d === 2) keep += 6;
      }
      if (level !== 'easy') for (const m of st.melds[1 - t]) if (extendMeld(m, [c])) keep += E.openPile ? 15 + Math.min(25, st.discard.length * 2) : 25;
      if (E.blocks(c)) keep += st.discard.length >= 4 ? -60 : -12; // a black 3 is only good for locking the pile
      return { c, keep: keep - points(c) * 0.15 + Math.random() * noise };
    }).sort((a, b) => a.keep - b.keep).map((x) => x.c);
  }

  // The best move for the card that came from the pile. anyWay also allows dirtying a clean canastra.
  function pileCardMove(st, anyWay = false) {
    const t = st.turn % 2;
    return E.topMoves(st).map((move) => {
      const old = move.type === 'add' ? st.melds[t][move.idx] : null;
      const addsWild = wilds(move.meld) > (old ? wilds(old) : 0);
      const beside = !old && move.meld.cards.length < 7 && crowdsOwnRun(st, move.meld);
      return { move, dirties: addsWild && old && isCanastra(old) && isClean(old), score: (isCanastra(move.meld) && !(old && isCanastra(old)) ? 100 : 0) - (addsWild ? 50 : 0) - (beside ? 40 : 0) + (old ? 1 : 0) + move.ids.length * 2 };
    }).filter((x) => anyWay || !x.dirties).sort((a, b) => b.score - a.score)[0]?.move || null;
  }
  const onTable = (st, t) => E.scoreRound(st)[t].meldPts + E.scoreRound(st)[t].canBonus;

  function step(st, level, sim = false) {
    if (st.mustUse != null) {
      const m = pileCardMove(st) || (sim ? null : pileCardMove(st, true));
      return !!m && (m.type === 'add' ? E.actAdd(st, m.idx, m.ids) : E.actMeld(st, m.ids)).ok;
    }
    for (const c of additions(st, level)) if (E.actAdd(st, c.idx, c.ids).ok) return true;
    for (const c of newMelds(st, level)) if (E.actMeld(st, c.ids).ok) return true;
    for (const c of discardOrder(st, level)) if (E.actDiscard(st, c.id).ok) return true;
    return false;
  }
  // Plays the pile through in a copy: how much does it put on the table, compared with only drawing?
  function pileGain(st, level) {
    const sim = structuredClone(st), seat = sim.turn, t = seat % 2, before = onTable(sim, t);
    if (!E.actTakePile(sim).ok) return null;
    for (let i = 0; i < 40 && sim.turn === seat && sim.phase === 'play'; i++) if (!step(sim, level, true)) return null;
    return onTable(sim, t) - before;
  }
  function wantsPile(st, level) {
    if (!E.pileCheck(st).ok) return false;
    const n = st.discard.length, gain = pileGain(st, level === 'easy' ? 'easy' : 'hard');
    if (gain == null) return false;
    if (level === 'easy') return gain > 0 && Math.random() < 0.4;
    // near the end of the round more cards in the hand only cost points
    const late = st.stock.length < 8 || st.hands[(st.turn + 1) % 4].length <= 3 || st.hands[(st.turn + 3) % 4].length <= 3;
    const worth = gain + (late ? -n * 4 : n * 2);
    return worth >= (level === 'medium' ? 36 : 22) && (gain > 0 || n >= 8);
  }

  function aiAct(st, level) {
    if (st.phase !== 'over') {
      const red = st.hands[st.turn].filter(isSpecial); // only when the computer sits in for a player who lays them by hand
      if (red.length) return E.actRed3(st, ids(red));
    }
    if (st.phase === 'draw') return wantsPile(st, level) ? E.actTakePile(st) : E.actDraw(st);
    return st.phase === 'play' ? { ok: step(st, level) } : null;
  }
  function hint(st) {
    const red = st.hands[st.turn].filter(isSpecial);
    if (red.length && st.phase !== 'over') return { type: 'red3', ids: ids(red) };
    if (st.phase === 'draw') return { type: wantsPile(st, 'hard') ? 'take' : 'draw' };
    if (st.phase !== 'play') return null;
    if (st.mustUse != null) { const m = pileCardMove(st) || pileCardMove(st, true); return m && { type: m.type, ids: m.ids, idx: m.idx }; }
    const a = additions(st, 'hard').find((c) => E.actAdd(structuredClone(st), c.idx, c.ids).ok);
    if (a) return { type: 'add', ids: a.ids, idx: a.idx };
    const n = newMelds(st, 'hard').find((c) => E.actMeld(structuredClone(st), c.ids).ok);
    if (n) return { type: 'meld', ids: n.ids };
    const d = discardOrder(st, 'hard').find((c) => E.actDiscard(structuredClone(st), c.id).ok);
    return d ? { type: 'discard', ids: [d.id] } : null;
  }
  return { aiAct, hint };
}

export const buraco = makePlayer(games.buraco);
export const tranca = makePlayer(games.tranca);
export const burraco = makePlayer(games.burraco);
