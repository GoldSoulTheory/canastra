// Buraco, Tranca and Italian Burraco: one rules engine, three sets of settings. No screen code in here.
// It answers to the same names as engine.js (Brazilian), so the screen can play any of them.
// Seats: 0 = you, 1 = left, 2 = partner, 3 = right. Team = seat % 2.
// A run is { suit, cards: [{ c, pos, wild }] }, a set { rank, cards }. pos 1..14 (the ace is 1 or 14).
import { rankNum, isWild, isRed3, isBlack3, makeDeck, shuffle, mulberry32 } from './cards.js';
import { enumerateMelds, roundStats } from './engine.js?v=4';

const ok = (extra) => ({ ok: true, ...extra });
const err = (e) => ({ ok: false, err: e });
const big = (c, joker, two) => (c.r === 'JK' ? joker : c.r === '2' ? two : c.r === 'A' ? 15 : rankNum(c.r) >= 8 ? 10 : 5);

const SETTINGS = {
  // open pile, runs only; you go out on a clean canastra
  buraco: { target: 3000, values: [50, 10], lowest: 1, twoAces: true, long: true, openPile: true, cleanOut: true, lastDiscard: true },
  // runs and sets, no jokers; red 3s are a bonus, a black 3 locks the pile, a wild never moves again
  tranca: { target: 3000, values: [0, 10], noJokers: true, sets: true, lowest: 4, threes: true, fixedWild: true, cleanOut: true },
  // runs and sets, open pile; the round stops with two cards left in the stock
  burraco: { target: 2000, values: [30, 20], sets: true, oneSetPerRank: true, lowest: 1, openPile: true, turnUp: true, lastDiscard: true, lastNotWild: true, stopAt: 2, mortoPaysCards: true },
};

function makeRules(cfg) {
  const stopAt = cfg.stopAt || 0;
  const points = (c) => big(c, ...cfg.values);
  const isSpecial = (c) => !!cfg.threes && isRed3(c);
  const neverInMelds = (c) => !!cfg.threes && c.r === '3';
  const isCanastra = (m) => m.cards.length >= 7;
  const isClean = (m) => !m.cards.some((x) => x.wild);
  const bonus = (m) => (!isCanastra(m) ? 0 : !isClean(m) ? 100 : cfg.long && m.cards.length >= 14 ? 1000 : cfg.long && m.cards.length >= 13 ? 500 : 200);

  // -------------------------------------------------------------- melds
  /** These cards as one run of suit s, or null. `keep` (id -> pos) pins cards that may not move any more. */
  function arrangeRun(s, cards, keep = null) {
    if (cards.length < 3) return null;
    for (const w of [null, ...cards.filter(isWild)]) { // without a wild first: a clean run wins
      const nat = cards.filter((c) => c !== w);
      if (nat.length < 2 || nat.some((c) => c.r === 'JK' || c.s !== s || (c.r !== 'A' && rankNum(c.r) < cfg.lowest))) continue;
      const aces = nat.filter((c) => c.r === 'A'), rest = nat.filter((c) => c.r !== 'A');
      if (new Set(rest.map((c) => c.r)).size < rest.length) continue;
      const spots = aces.length === 0 ? [[]] : aces.length === 1 ? (cfg.lowest === 1 ? [[14], [1]] : [[14]]) : aces.length === 2 && cfg.twoAces ? [[1, 14]] : [];
      for (const spot of spots) {
        const items = [...rest.map((c) => ({ c, pos: rankNum(c.r), wild: false })), ...aces.map((c, i) => ({ c, pos: spot[i], wild: false }))].sort((a, b) => a.pos - b.pos);
        const lo = items[0].pos, hi = items[items.length - 1].pos, holes = hi - lo + 1 - items.length;
        let places;
        if (!w) places = holes === 0 ? [null] : [];
        else if (holes === 0) places = [hi + 1, lo - 1].filter((p) => p >= cfg.lowest && p <= 14);
        else if (holes === 1) places = [items.find((x, i) => i && x.pos !== items[i - 1].pos + 1).pos - 1];
        else places = [];
        for (const p of places) {
          const all = p == null ? items : [...items, { c: w, pos: p, wild: true }].sort((a, b) => a.pos - b.pos);
          if (keep && all.some((x) => keep.has(x.c.id) && keep.get(x.c.id) !== x.pos)) continue;
          return { suit: s, cards: all };
        }
      }
    }
    return null;
  }
  function arrangeSet(cards) {
    if (!cfg.sets || cards.length < 3) return null;
    const nat = cards.filter((c) => !isWild(c)), wild = cards.filter(isWild);
    if (wild.length > 1 || nat.length < 2 || nat.some((c) => c.r !== nat[0].r || neverInMelds(c))) return null;
    return { rank: nat[0].r, cards: [...nat, ...wild].map((c) => ({ c, pos: rankNum(nat[0].r), wild: isWild(c) })) };
  }
  /** The meld these exact cards make, or null. */
  function analyze(cards) {
    const own = cards.find((c) => !isWild(c)) || cards.find((c) => c.r === '2');
    return own ? arrangeRun(own.s, cards) || arrangeSet(cards) : null;
  }
  /** The meld after adding `cards`, or null. A wild moves over when its real card comes (not in Tranca). */
  function extendMeld(m, cards) {
    const all = [...m.cards.map((x) => x.c), ...cards];
    if (m.rank) { const r = arrangeSet(all); return r && r.rank === m.rank ? r : null; }
    return arrangeRun(m.suit, all, cfg.fixedWild ? new Map(m.cards.map((x) => [x.c.id, x.pos])) : null);
  }
  /** Every new meld these cards can make, as { meld }. With mustId, only melds that use that card. */
  function candidates(cards, mustId = null) {
    const out = enumerateMelds(cards, mustId).filter(({ meld }) => meld.cards[0].pos >= cfg.lowest
      && (cfg.twoAces || !(meld.cards[0].pos === 1 && meld.cards[meld.cards.length - 1].pos === 14 && meld.cards.filter((x) => x.c.r === 'A').length > 1)));
    if (!cfg.sets) return out;
    const groups = new Map();
    for (const c of cards) if (!isWild(c) && !neverInMelds(c)) groups.set(c.r, [...(groups.get(c.r) || []), c]);
    const must = mustId == null ? null : cards.find((c) => c.id === mustId);
    for (const g of groups.values()) for (const w of [null, must && isWild(must) ? must : cards.find(isWild)]) {
      const meld = (w || w === null) && arrangeSet(w ? [...g, w] : g);
      if (meld && (!must || meld.cards.some((x) => x.c === must))) out.push({ meld });
    }
    return out;
  }
  const doubleSet = (st, t, meld) => cfg.oneSetPerRank && meld.rank && st.melds[t].some((m) => m.rank === meld.rank);

  // -------------------------------------------------------------- state
  function newRound(opts = {}) {
    const rng = opts.rng || mulberry32(opts.seed ?? ((Math.random() * 2 ** 32) >>> 0));
    const deck = shuffle(makeDeck().filter((c) => !cfg.noJokers || c.r !== 'JK'), rng);
    const hands = [0, 1, 2, 3].map(() => deck.splice(0, 11));
    const mortos = [deck.splice(0, 11), deck.splice(0, 11)];
    const st = {
      hands, mortos, stock: deck, discard: cfg.turnUp ? [deck.pop()] : [],
      mortoTaken: [false, false], unseen: [false, false, false, false], melds: [[], []], red3: [[], []],
      turn: opts.starter ?? 0, phase: 'draw', mustUse: null, notBack: null, last: false, over: null, events: [], turns: 0,
      manual: opts.manual || [],
      stats: [0, 1, 2, 3].map(() => ({ draws: 0, pickups: 0, pileCards: 0, melds: 0, adds: 0, laid: 0, discards: 0, red3: 0 })),
    };
    startTurn(st);
    return st;
  }
  const bump = (st, seat, key, n = 1) => { st.stats[seat][key] += n; };
  const canTakeMorto = (st, t) => !st.mortoTaken[t] && st.mortos.length > 0;
  const mayGoOut = (st, t, extra = null) => [...st.melds[t], extra].some((m) => m && isCanastra(m) && (!cfg.cleanOut || isClean(m)));
  const topCard = (st) => st.discard[st.discard.length - 1] || null;

  // The next stock card. When the stock runs dry, a dead hand nobody took becomes the new one.
  function fromStock(st) {
    const c = st.stock.pop();
    if (!stopAt && !st.stock.length && st.mortos.length) st.stock = st.mortos.shift();
    return c;
  }
  /** Lays red 3s and draws a card for each. One that can no longer be replaced ends the round. */
  function layThrees(st, seat, cards) {
    let short = false;
    for (const c of cards) {
      st.hands[seat] = st.hands[seat].filter((x) => x.id !== c.id);
      st.red3[seat % 2].push(c);
      bump(st, seat, 'red3');
      if (st.stock.length) st.hands[seat].push(fromStock(st)); else short = true;
    }
    if (cards.length) st.events.push({ type: 'red3', seat, n: cards.length, cards });
    if (short) endRound(st, 'stock');
  }
  function autoThrees(st, seat) {
    while (!st.manual.includes(seat) && st.phase !== 'over') {
      const cards = st.hands[seat].filter(isSpecial);
      if (!cards.length) return;
      layThrees(st, seat, cards);
    }
  }
  function takeMorto(st, seat, unseen) {
    st.hands[seat].push(...st.mortos.shift());
    st.mortoTaken[seat % 2] = true;
    st.unseen[seat] = unseen;
    st.events.push({ type: 'morto', seat });
    autoThrees(st, seat);
  }
  function startTurn(st) {
    st.phase = 'draw'; st.mustUse = null; st.notBack = null;
    st.unseen[st.turn] = false;
    autoThrees(st, st.turn);
  }
  function nextTurn(st) {
    if (st.last) { endRound(st, 'stock'); return; }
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

  function scoreRound(st, final = false) {
    return [0, 1].map((t) => {
      let meldPts = 0, canBonus = 0, nReal = 0, nSuja = 0;
      for (const m of st.melds[t]) {
        for (const x of m.cards) meldPts += points(x.c);
        canBonus += bonus(m);
        if (isCanastra(m)) { if (isClean(m)) nReal++; else nSuja++; }
      }
      let n3 = st.red3[t].length, outBonus = 0, handPts = 0, mortoPts = 0;
      if (final) {
        if (st.over && st.over.out != null && st.over.out % 2 === t) outBonus = 100;
        if (!st.mortoTaken[t]) mortoPts = -100;
        for (const seat of [t, t + 2]) {
          // a dead hand nobody had the chance to play costs 100 flat (Italian Burraco counts its cards)
          if (st.unseen[seat] && !cfg.mortoPaysCards) { mortoPts -= 100; continue; }
          for (const c of st.hands[seat]) { if (isSpecial(c)) n3++; else handPts -= points(c); }
        }
      }
      const red3Pts = n3 * (st.melds[t].some(isCanastra) ? 100 : -100) || 0;
      return { meldPts, canBonus, nReal, nSuja, n3, red3Pts, outBonus, handPts, mortoPts, total: meldPts + canBonus + red3Pts + outBonus + handPts + mortoPts };
    });
  }
  const liveScore = (st) => scoreRound(st).map((r) => ({ ...r, total: r.meldPts + r.canBonus + r.n3 * 100 }));

  // -------------------------------------------------------------- what may be laid down
  /** With nothing left to pick up, a hand may only run low when the team can go out. */
  function leftOk(st, rest, meld) {
    const t = st.turn % 2;
    if (rest.length >= 2 || canTakeMorto(st, t)) return true;
    if (!mayGoOut(st, t, meld)) return false;
    return rest.length === 1 ? !(cfg.lastNotWild && isWild(rest[0])) : !cfg.lastDiscard;
  }
  const without = (hand, cards) => hand.filter((c) => !cards.includes(c));
  /** Every single move that lays card `top` now: { type, idx, ids, meld }. */
  function movesWith(st, top) {
    const t = st.turn % 2, hand = st.hands[st.turn], out = [];
    const put = (type, idx, cards, meld) => { if (meld && leftOk(st, without(hand, cards), meld)) out.push({ type, idx, ids: cards.map((c) => c.id), meld }); };
    st.melds[t].forEach((m, idx) => { for (const o of [null, ...hand]) if (o !== top) { const cards = o ? [top, o] : [top]; put('add', idx, cards, extendMeld(m, cards)); } });
    for (const { meld } of candidates(hand, top.id)) {
      const cards = meld.cards.map((x) => x.c);
      st.melds[t].forEach((m, idx) => put('add', idx, cards, extendMeld(m, cards)));
      if (!doubleSet(st, t, meld)) put('meld', undefined, cards, meld);
    }
    return out;
  }
  const topMoves = (st) => { const top = st.mustUse != null && st.hands[st.turn].find((c) => c.id === st.mustUse); return top ? movesWith(st, top) : []; };

  const blocks = (c) => !!cfg.threes && !!c && isBlack3(c);
  function pileCheck(st) {
    if (st.phase !== 'draw') return { ok: false, reason: 'phase' };
    const top = topCard(st);
    if (!top) return { ok: false, reason: 'empty' };
    if (cfg.openPile) return { ok: true };
    if (blocks(top)) return { ok: false, reason: 'black3' };
    const copy = structuredClone(st);
    copy.hands[copy.turn].push(...copy.discard);
    return movesWith(copy, copy.hands[copy.turn].find((c) => c.id === top.id)).length ? { ok: true } : { ok: false, reason: 'unusable' };
  }

  // -------------------------------------------------------------- actions
  function actDraw(st) {
    if (st.phase !== 'draw') return err('phase');
    if (!st.stock.length) { endRound(st, 'stock'); return ok({ ended: true }); }
    const seat = st.turn, c = fromStock(st);
    st.hands[seat].push(c);
    bump(st, seat, 'draws');
    st.events.push({ type: 'draw', seat });
    st.phase = 'play';
    autoThrees(st, seat);
    if (st.stock.length <= stopAt) st.last = true; // this player finishes the turn, then the round is over
    return ok({ card: c });
  }
  function actTakePile(st) {
    const pc = pileCheck(st);
    if (!pc.ok) return err(pc.reason);
    const seat = st.turn, top = topCard(st), n = st.discard.length;
    st.hands[seat].push(...st.discard);
    st.discard = [];
    if (cfg.openPile) { if (n === 1) st.notBack = top.id; } else st.mustUse = top.id;
    st.phase = 'play';
    bump(st, seat, 'pickups'); bump(st, seat, 'pileCards', n);
    st.events.push({ type: 'take', seat, n, top });
    return ok({ top });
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
    const hand = st.hands[st.turn], must = hand.find((c) => c.id === st.mustUse);
    const twin = must && ids.find((id) => hand.some((c) => c.id === id && c.r === must.r && c.s === must.s));
    return twin == null ? ids : ids.map((id) => (id === twin ? must.id : id));
  }
  function lay(st, ids, idx) {
    if (st.phase !== 'play') return err('phase');
    const seat = st.turn, t = seat % 2, old = idx == null ? null : st.melds[t][idx];
    if (idx != null && !old) return err('target');
    ids = withPileCard(st, ids);
    const cards = pickCards(st, ids);
    if (!cards || !cards.length) return err('cards');
    const meld = old ? extendMeld(old, cards) : analyze(cards);
    if (!meld || (!old && doubleSet(st, t, meld))) return err('invalid');
    const rest = without(st.hands[seat], cards);
    if (!leftOk(st, rest, meld)) return err(mayGoOut(st, t, meld) ? 'keepLast' : 'keepOne');
    meld.by = old ? old.by : seat;
    const put = (s) => {
      s.hands[seat] = s.hands[seat].filter((c) => !ids.includes(c.id));
      if (old) s.melds[t][idx] = meld; else s.melds[t].push(meld);
    };
    if (st.mustUse != null && !ids.includes(st.mustUse)) { // the pile card must still have somewhere to go
      const copy = structuredClone(st);
      put(copy);
      if (!topMoves(copy).length) return err('mustUse');
    }
    put(st);
    if (ids.includes(st.mustUse)) st.mustUse = null;
    bump(st, seat, old ? 'adds' : 'melds'); bump(st, seat, 'laid', cards.length);
    st.events.push({ type: old ? 'add' : 'meld', seat, n: cards.length, idx: old ? idx : st.melds[t].length - 1, canastra: isCanastra(meld) && !(old && isCanastra(old)) });
    if (!st.hands[seat].length) { if (canTakeMorto(st, t)) takeMorto(st, seat, false); else endRound(st, 'out', seat); }
    return ok();
  }
  const actMeld = (st, ids) => lay(st, ids, null);
  const actAdd = (st, idx, ids) => lay(st, ids, idx);
  function actRed3(st, ids) {
    if (st.phase !== 'draw' && st.phase !== 'play') return err('phase');
    const cards = pickCards(st, ids);
    if (!cards || !cards.length || !cards.every(isSpecial)) return err('cards');
    layThrees(st, st.turn, cards);
    if (st.phase === 'play' && st.stock.length <= stopAt) st.last = true;
    return ok({ n: cards.length });
  }
  function actDiscard(st, id) {
    if (st.phase !== 'play') return err('phase');
    const seat = st.turn, t = seat % 2, hand = st.hands[seat];
    const c = hand.find((x) => x.id === id);
    if (!c) return err('cards');
    if (isSpecial(c)) return err('red3');
    if (hand.some(isSpecial)) return err('layRed3');
    if (st.mustUse != null) return err('mustUse');
    if (id === st.notBack) return err('notBack');
    const ends = hand.length === 1 && !canTakeMorto(st, t);
    if (ends && !mayGoOut(st, t)) return err('keepOne');
    if (ends && cfg.lastNotWild && isWild(c)) return err('lastWild');
    st.hands[seat] = hand.filter((x) => x.id !== id);
    st.discard.push(c);
    bump(st, seat, 'discards');
    st.events.push({ type: 'discard', seat, card: c });
    if (ends) { endRound(st, 'out', seat); return ok({ out: true }); }
    if (!st.hands[seat].length) takeMorto(st, seat, true);
    if (st.phase !== 'over') nextTurn(st);
    return ok();
  }

  // -------------------------------------------------------------- helpers for the screen
  function selectionOptions(st, ids) {
    const t = st.turn % 2, cards = pickCards(st, ids);
    const res = { newMeld: false, addTo: [], red3: false, blocked: null };
    if (cards && cards.length && cards.every(isSpecial) && (st.phase === 'play' || st.phase === 'draw')) res.red3 = true;
    if (!cards || !cards.length || st.phase !== 'play') return res;
    const fits = (idx) => {
      const r = lay(structuredClone(st), ids, idx);
      if (!r.ok && ['keepOne', 'keepLast', 'mustUse'].includes(r.err)) res.blocked = r.err;
      return r.ok;
    };
    if (analyze(cards)) res.newMeld = fits(null);
    st.melds[t].forEach((m, idx) => { if (extendMeld(m, cards) && fits(idx)) res.addTo.push(idx); });
    return res;
  }
  function countCards(st) {
    let n = st.stock.length + st.discard.length;
    for (const h of [...st.hands, ...st.mortos]) n += h.length;
    for (const t of [0, 1]) { n += st.red3[t].length; for (const m of st.melds[t]) n += m.cards.length; }
    return n;
  }
  return {
    target: cfg.target, openPile: !!cfg.openPile, hasSets: !!cfg.sets, points, isSpecial, isCanastra, isClean, bonus, blocks, analyze, extendMeld, candidates, doubleSet,
    newRound, topCard, topMoves, pileCheck, mayGoOut, canTakeMorto, scoreRound, liveScore, actDraw, actTakePile, actMeld, actAdd, actRed3, actDiscard,
    selectionOptions, countCards, upgradeRound: (st) => st, endIfStuck() {},
  };
}

export const buraco = makeRules(SETTINGS.buraco);
export const tranca = makeRules(SETTINGS.tranca);
export const burraco = makeRules(SETTINGS.burraco);
