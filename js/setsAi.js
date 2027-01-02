// Computer players for American canasta and Hand and Foot. Three levels: 'easy', 'medium', 'hard'.
import { isWild, isBlack3 } from './cards.js';
import * as games from './sets.js?v=1';

const ids = (cards) => cards.map((c) => c.id);

function makePlayer(E) {
  const AM = E.american, { points, isSpecial, isCanastra, isClean, hasOpened } = E;
  const wildsIn = (m) => m.cards.filter((x) => x.wild).length;
  const byRank = (hand) => {
    const g = new Map();
    for (const c of hand) if (!isWild(c) && c.r !== '3') g.set(c.r, [...(g.get(c.r) || []), c]);
    return [...g.values()];
  };
  const fewest = (st) => Math.min(...[1, 3].map((d) => st.hands[(st.turn + d) % 4].length + (E.inFoot(st, (st.turn + d) % 4) ? 0 : 11)));
  const ending = (st) => st.stock.length < (AM ? 14 : 30) || fewest(st) <= 3;
  const costly = (r) => AM && (r === '7' || r === 'A'); // unfinished they cost 2500

  function wantsPile(st, level) {
    if (!E.pileCheck(st).ok) return false;
    if (!st.stock.length) return true;
    const top = E.topCard(st), n = st.discard.length;
    if (level === 'easy') return Math.random() < 0.45;
    if (costly(top.r) && !st.melds[st.turn % 2].some((m) => m.rank === top.r) && st.hands[st.turn].filter((c) => c.r === top.r).length < 6) return false;
    if (ending(st) && n > 8 && E.mayGoOut(st, st.turn)) return false;
    return level !== 'medium' || Math.random() < 0.7;
  }
  /** All of the hand but one card, when that ends the round now. */
  function goingOut(st) {
    const hand = st.hands[st.turn];
    if (hand.some(isSpecial) || !hasOpened(st) || !E.inFoot(st, st.turn)) return null;
    for (const last of [...hand.filter((c) => !isWild(c)), ...hand.filter(isWild)]) {
      const cards = hand.filter((c) => c !== last);
      if (!cards.length) return null; // one card: simply discard it
      const plan = E.plans(st, cards)[0];
      if (plan && E.mayGoOut(st, st.turn, plan)) return cards;
    }
    return null;
  }
  // Ending the round now would lock in a loss, and the others are not close to ending it themselves.
  function worthWaiting(st) {
    if (ending(st)) return false;
    const t = st.turn % 2, now = E.scoreRound(st, true);
    if (now[t].penalty) return st.stock.length > 20;
    return now[t].total + 100 < now[1 - t].total;
  }

  /** The next cards to lay down: { ids, idx } (idx only for cards put on one meld), best first. */
  function layings(st, level) {
    const t = st.turn % 2, hand = st.hands[st.turn], melds = st.melds[t], out = [];
    if (AM && E.specialHand(st)) return [{ ids: ids(hand) }];
    if (!melds.length) {
      const all = E.openings(st, hand);
      // a short meld of wilds costs 2000 when it stays unfinished: only to get going late
      const safe = all.filter((c) => c.filter(isWild).length < 3 || c.filter(isWild).length >= 5 || ending(st));
      if (AM) all.splice(0, all.length, ...safe);
      // a team that waits too long is left with everything in hand
      if (!all.length && ending(st)) all.push(...E.openings(st, hand, [], true));
      return all.map((c) => ({ ids: ids(c) }));
    }
    const going = level === 'easy' || (level === 'hard' && worthWaiting(st)) ? null : goingOut(st);
    if (going) return [{ ids: ids(going) }];
    const wilds = hand.filter(isWild).sort((a, b) => points(a) - points(b));
    const openAt = (r) => melds.findIndex((m) => m.rank === r && !isCanastra(m));
    for (const g of byRank(hand)) {
      const at = openAt(g[0].r), room = at < 0 ? 7 : 7 - melds[at].cards.length;
      if (at >= 0) { if (g.length > room) out.push({ ids: ids(g) }); out.push({ ids: ids(g.slice(0, room)) }); }
      else if (g.length >= 3 && (!costly(g[0].r) || g.length >= 7)) out.push({ ids: ids(g.slice(0, 7)) });
    }
    const wildAt = openAt('W');
    if (wildAt >= 0) { if (wilds.length) out.push({ ids: ids(wilds.slice(0, 7 - melds[wildAt].cards.length)), idx: wildAt }); return out; }
    // wilds finish canastas first. Hand and Foot needs a clean and a dirty one; the longest clean one stays clean.
    const cans = melds.filter(isCanastra), needClean = !AM && !cans.some(isClean), needDirty = !AM && !cans.some((m) => !isClean(m));
    const open = melds.map((m, idx) => ({ m, idx, short: 7 - m.cards.length })).filter((x) => x.short > 0);
    const bestClean = needClean ? open.filter((x) => isClean(x.m)).sort((a, b) => a.short - b.short)[0] : null;
    for (const { m, idx, short } of open.filter((x) => x !== bestClean).sort((a, b) => a.short - b.short)) {
      const k = Math.min(short, 2 - wildsIn(m), wilds.length);
      if (k < 1) continue;
      const done = k === short, waits = level === 'hard' && done && isClean(m) && !needDirty && (AM ? cans.length >= 2 : true) && !ending(st);
      if (done && !waits) out.push({ ids: ids(wilds.slice(0, k)), idx });
      else if (!AM && !E.inFoot(st, st.turn) && m.cards.length >= 4) out.push({ ids: ids(wilds.slice(0, 1)), idx }); // get to the foot
    }
    if (AM && wilds.length >= 5 && st.stock.length > 24) out.push({ ids: ids(wilds.slice(0, 7)) });
    if (!AM && wilds.length) for (const g of byRank(hand)) if (g.length === 2 && openAt(g[0].r) < 0) out.push({ ids: ids([...g, wilds[0]]) });
    return out;
  }

  function discardOrder(st, level) {
    const t = st.turn % 2, hand = st.hands[st.turn], noise = level === 'easy' ? 40 : level === 'medium' ? 25 : 0;
    const theirs = st.melds[1 - t], many = st.discard.length >= 5, gone = new Map();
    for (const c of st.discard) gone.set(c.r, (gone.get(c.r) || 0) + 1);
    return hand.map((c) => {
      let keep = 0;
      const same = hand.filter((x) => x.r === c.r).length;
      if (isWild(c)) keep += 200;
      else if (isBlack3(c)) keep += many ? -60 : -15; // it stops the next player from taking the pile
      else if (E.isDead(st, c.r)) keep -= 50; // nobody can use it any more
      else {
        keep += (costly(c.r) ? [0, -4, 4, -12, -4, 30] : [0, 0, 26, 45, 60, 60])[Math.min(same, 5)]; // three 7s or aces left in the hand cost 1500
        if (st.melds[t].some((m) => m.rank === c.r && !isCanastra(m))) keep += 50;
        if (costly(c.r) && same >= 3 && ending(st)) keep -= 90;
        if (level !== 'easy') {
          const m = theirs.find((x) => x.rank === c.r && !isCanastra(x));
          if (m) keep += AM && m.cards.length >= 5 ? -20 : many ? 70 : 38; // a meld of five cannot win the pile
          keep -= Math.min(3, gone.get(c.r) || 0) * 7;
        }
        keep -= points(c) * 0.25;
      }
      return { c, keep: keep + Math.random() * noise };
    }).sort((a, b) => a.keep - b.keep).map((x) => x.c);
  }

  const lay = (st, m) => (m.idx == null ? E.actMeld(st, m.ids) : E.actAdd(st, m.idx, m.ids));
  const pileMove = (st) => ({ ids: E.pileLaying(st) });

  function aiAct(st, level) {
    if (st.phase !== 'over') {
      const red = st.hands[st.turn].filter(isSpecial); // only when the computer sits in for a player who lays them by hand
      if (red.length) return E.actRed3(st, ids(red));
    }
    if (st.phase === 'draw') return wantsPile(st, level) ? E.actTakePile(st) : E.actDraw(st);
    if (st.phase !== 'play') return null;
    if (st.mustUse != null) return lay(st, pileMove(st));
    for (const m of layings(st, level)) { const r = lay(st, m); if (r.ok) return r; }
    for (const c of discardOrder(st, level)) { const r = E.actDiscard(st, c.id); if (r.ok) return r; }
    return { ok: false, err: 'stuck' };
  }
  function hint(st) {
    if (st.phase === 'over') return null;
    const red = st.hands[st.turn].filter(isSpecial);
    if (red.length && !(AM && E.specialHand(st))) return { type: 'red3', ids: ids(red) };
    if (st.phase === 'draw') return { type: wantsPile(st, 'hard') ? 'take' : 'draw' };
    for (const m of st.mustUse != null ? [pileMove(st)] : layings(st, 'hard')) {
      if (!lay(structuredClone(st), m).ok) continue;
      if (m.idx != null) return { type: 'add', ids: m.ids, idx: m.idx };
      const o = E.selectionOptions(st, m.ids);
      return o.addTo.length === 1 && !o.newMeld ? { type: 'add', ids: m.ids, idx: o.addTo[0] } : { type: 'meld', ids: m.ids };
    }
    const c = discardOrder(st, 'hard').find((x) => E.actDiscard(structuredClone(st), x.id).ok);
    return c ? { type: 'discard', ids: [c.id] } : null;
  }
  return { aiAct, hint };
}

export const american = makePlayer(games.american);
export const handfoot = makePlayer(games.handfoot);
