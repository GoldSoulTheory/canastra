// American canasta (the modern rules) and Hand and Foot: one rules engine, two games. No screen code in here.
// It answers to the same names as engine.js (Brazilian), so the screen can play any of them.
// Seats: 0 = you, 1 = left, 2 = partner, 3 = right. Team = seat % 2.
// A meld is { rank, cards: [{ c, pos, wild }], by }, naturals first. Rank 'W' is a meld of only wilds (American).
// Seven cards close a meld for good.
import { rankNum, isWild, isRed3, SUITS, RANKS, shuffle, mulberry32 } from './cards.js';
import { roundStats } from './engine.js?v=4';

const ok = (extra) => ({ ok: true, ...extra });
const err = (e, extra) => ({ ok: false, err: e, ...extra });
const FULL = 7;
const ROUNDS = 4; // Hand and Foot

function makeDecks(packs, jokers) {
  let id = 0;
  const d = [];
  for (let k = 0; k < packs; k++) for (const s of SUITS) for (const r of RANKS) d.push({ id: id++, r, s });
  for (let k = 0; k < jokers; k++) d.push({ id: id++, r: 'JK', s: null });
  return d;
}
const points = (c) => (c.r === 'JK' ? 50 : c.r === '2' || c.r === 'A' ? 20 : rankNum(c.r) >= 8 ? 10 : 5);
const sum = (cards) => cards.reduce((n, c) => n + points(c), 0);
const isThree = (c) => c.r === '3';
const cardsOf = (m) => m.cards.map((x) => x.c);
const isCanastra = (m) => m.cards.length >= FULL;
const isClean = (m) => m.rank === 'W' || !m.cards.some((x) => x.wild);
const topCard = (st) => st.discard[st.discard.length - 1] || null;
const hasOpened = (st, t = st.turn % 2) => st.melds[t].length > 0;

function makeRules(AM) { // AM: American, otherwise Hand and Foot
  const isSpecial = AM ? isThree : isRed3;
  /** What the first melds of a team must add up to. */
  const firstMeld = (total, round) => (AM ? (total < 3000 ? 125 : total < 5000 ? 155 : 180) : [50, 90, 120, 150][Math.min(round, ROUNDS) - 1]);
  function bonus(m) {
    if (!isCanastra(m)) return 0;
    if (m.rank === 'W') { const j = cardsOf(m).filter((c) => c.r === 'JK').length; return j === 0 ? 3000 : j === 4 ? 2500 : 2000; }
    if (!isClean(m)) return 300;
    return AM && (m.rank === '7' || m.rank === 'A') ? 2500 : 500;
  }

  function newRound(opts = {}) {
    const rng = opts.rng || mulberry32(opts.seed ?? ((Math.random() * 2 ** 32) >>> 0));
    const deck = shuffle(AM ? makeDecks(2, 4) : makeDecks(5, 10), rng);
    const hands = [0, 1, 2, 3].map(() => deck.splice(0, AM ? 13 : 11));
    const feet = AM ? null : [0, 1, 2, 3].map(() => deck.splice(0, 11));
    const discard = [];
    while (!AM && !discard.length) { const c = deck.pop(); if (isWild(c) || isRed3(c)) deck.splice(Math.floor(rng() * deck.length), 0, c); else discard.push(c); }
    const totals = opts.totals || [0, 0];
    const st = {
      hands, feet, extra: [[], [], [], []], stock: deck, discard, melds: [[], []], red3: [[], []],
      need: totals.map((n) => firstMeld(n, opts.round || 1)), mortoTaken: [false, false],
      turn: opts.starter ?? 0, phase: 'draw', mustUse: null, over: null, events: [], turns: 0,
      manual: opts.manual || [],
      stats: [0, 1, 2, 3].map(() => ({ draws: 0, pickups: 0, pileCards: 0, melds: 0, adds: 0, laid: 0, discards: 0, red3: 0 })),
    };
    startTurn(st);
    return st;
  }
  const bump = (st, seat, key, n = 1) => { st.stats[seat][key] += n; };
  const inFoot = (st, seat) => AM || !st.feet[seat].length;

  function endRound(st, reason, outSeat = null, special = null) {
    st.phase = 'over';
    st.over = { reason, out: outSeat, special };
    st.over.score = scoreRound(st, true);
    st.over.stats = roundStats(st);
    st.events.push({ type: 'over', reason, seat: outSeat });
  }
  /** Lays 3s and draws a card for each. One that can no longer be replaced ends the round. */
  function layThrees(st, seat, cards) {
    const laid = [];
    let short = false;
    for (const c of cards) {
      if (AM && !st.stock.length) { short = true; break; } // it stays in the hand and counts against the team
      st.hands[seat] = st.hands[seat].filter((x) => x.id !== c.id);
      st.red3[seat % 2].push(c);
      laid.push(c);
      bump(st, seat, 'red3');
      if (st.stock.length) st.hands[seat].push(st.stock.pop()); else short = true;
    }
    if (laid.length) st.events.push({ type: 'red3', seat, n: laid.length, cards: laid });
    if (short) endRound(st, 'stock');
  }
  function autoThrees(st, seat) {
    while (!st.manual.includes(seat) && st.phase !== 'over') {
      const cards = st.hands[seat].filter(isSpecial);
      if (!cards.length) return;
      layThrees(st, seat, cards);
    }
  }
  function startTurn(st) {
    st.phase = 'draw'; st.mustUse = null;
    const seat = st.turn, more = st.extra[seat].splice(0);
    if (more.length) { st.hands[seat].push(...more); st.events.push({ type: 'extra', seat, n: more.length, ids: more.map((c) => c.id) }); }
    autoThrees(st, seat);
  }
  function nextTurn(st) {
    st.turn = (st.turn + 1) % 4;
    st.turns++;
    if (st.turns > 1500) { endRound(st, 'cap'); return; }
    startTurn(st);
  }
  function takeFoot(st, seat) {
    st.hands[seat].push(...st.feet[seat].splice(0));
    st.events.push({ type: 'morto', seat });
    autoThrees(st, seat);
  }

  function scoreRound(st, final = false) {
    return [0, 1].map((t) => {
      const melds = st.melds[t], cans = melds.filter(isCanastra), seats = [t, t + 2];
      const sp = st.over && st.over.special, mine = st.over && st.over.out != null && st.over.out % 2 === t;
      const none = { meldPts: 0, canBonus: 0, nReal: 0, nSuja: 0, n3: 0, red3Pts: 0, outBonus: 0, handPts: 0, penalty: 0 };
      if (final && sp && mine) return { ...none, special: sp.points, total: sp.points };
      let meldPts = sum(melds.flatMap(cardsOf)), canBonus = 0, nReal = 0, nSuja = 0;
      for (const m of cans) { canBonus += bonus(m); if (isClean(m)) nReal++; else nSuja++; }
      const held = seats.map((seat) => [...st.hands[seat], ...st.extra[seat], ...(st.feet ? st.feet[seat] : [])]);
      const lost = final && !AM ? held.flat().filter(isRed3).length : 0; // Hand and Foot: a red 3 never laid down costs 100
      const n3 = st.red3[t].length;
      let red3Pts = n3 * 100 - lost * 100, penalty = 0, outBonus = 0, handPts = 0;
      if (AM) {
        const worth = n3 <= 3 ? [0, 100, 300, 500][n3] : 1000;
        red3Pts = cans.length >= 2 ? worth : cans.length === 1 ? 0 : -worth || 0;
        if (!cans.length) meldPts = -meldPts || 0;
        if (final) {
          for (const m of melds) if (!isCanastra(m)) {
            if (m.rank === '7' || (m.rank === 'A' && isClean(m))) penalty -= 2500;
            if (m.rank === 'W') penalty -= cardsOf(m).filter((c) => c.r === 'JK').length === 4 ? 2500 : 2000;
          }
          for (const h of held) for (const r of ['7', 'A']) if (h.filter((c) => c.r === r).length >= 3) penalty -= 1500;
        }
      }
      if (final) {
        if (mine) outBonus = 100;
        handPts = -sum(held.flat().filter((c) => AM || !isRed3(c))) || 0;
      }
      return { meldPts, canBonus, nReal, nSuja, n3, red3Pts, outBonus, handPts, penalty, total: meldPts + canBonus + red3Pts + outBonus + handPts + penalty };
    });
  }
  // while playing: what lies on the table, as if it all will count
  const liveScore = (st) => scoreRound(st).map((r) => ({ ...r, total: AM ? Math.abs(r.meldPts) + r.canBonus : r.meldPts + r.canBonus + r.red3Pts }));

  // -------------------------------------------------------------- melds
  const build = (rank, cards, by) => ({
    rank, by,
    cards: [...cards.filter((c) => !isWild(c)), ...cards.filter(isWild)].map((c) => ({ c, pos: rank === 'W' ? 2 : rankNum(rank), wild: rank !== 'W' && isWild(c) })),
  });
  const openMeld = (st, t, rank) => st.melds[t].findIndex((m) => m.rank === rank && !isCanastra(m));
  /** American: nobody may lay a rank that either team has closed. */
  const isDead = (st, rank) => AM && rank !== 'W' && st.melds.some((ms) => ms.some((m) => m.rank === rank && isCanastra(m)));
  const nW = (p) => p.all.filter(isWild).length;
  /** May this part { rank, all, old } take its wilds? */
  function wildsOk(st, t, p) {
    const w = nW(p), nat = p.all.length - w, before = p.old.filter(isWild).length;
    if (w === before) return true; // nothing added
    if (!AM) return nat >= 2 * w;
    if (p.rank === '7' || w > 2) return false;
    if (!hasOpened(st, t)) return nat >= 2;
    const wildMeld = st.melds[t].some((m) => m.rank === 'W' && !isCanastra(m));
    return !wildMeld && nat >= 5 && (p.rank !== 'A' || before > 0);
  }
  const finish = (st, t, p) => ({ idx: p.idx, cards: p.all.filter((c) => !p.old.includes(c)), old: p.old, meld: build(p.rank, p.all, p.idx < 0 ? st.turn : st.melds[t][p.idx].by) });

  function wildPart(st, t, wilds) {
    if (!AM) return null;
    const idx = openMeld(st, t, 'W'), old = idx < 0 ? [] : cardsOf(st.melds[t][idx]), all = [...old, ...wilds];
    return all.length >= 3 && all.length <= FULL ? { idx, rank: 'W', all, old } : null;
  }
  /** Every way to lay these cards down together: each a list of { idx, cards, old, meld } (idx -1 = a new meld). */
  function plans(st, cards, t = st.turn % 2) {
    const wilds = cards.filter(isWild), ranks = new Map();
    for (const c of cards) if (!isWild(c)) ranks.set(c.r, [...(ranks.get(c.r) || []), c]);
    if (!ranks.size) { const p = wildPart(st, t, wilds); return p ? [[finish(st, t, p)]] : []; }
    const parts = [];
    for (const [rank, own] of ranks) {
      if (rank === '3' || isDead(st, rank)) return [];
      const idx = openMeld(st, t, rank), old = idx < 0 ? [] : cardsOf(st.melds[t][idx]), room = FULL - old.length;
      parts.push({ idx, rank, old, all: [...old, ...own.slice(0, room)] });
      if (own.length > room) { if (AM) return []; parts.push({ idx: -1, rank, old: [], all: own.slice(room) }); }
    }
    if (parts.some((p) => p.all.length > FULL)) return [];
    for (const p of parts) while (p.all.length < 3) { if (!wilds.length) return []; p.all.push(wilds.pop()); }
    const rate = (p) => (p.all.length === 6 ? 100 : 0) + (nW(p) ? 20 : 0) + p.all.length;
    const out = [];
    // the wilds on the melds with cards, or (American) the ones left over as a meld of their own
    for (const apart of AM && wilds.length >= 1 ? [false, true] : [false]) {
      const mine = parts.map((p) => ({ ...p, all: p.all.slice() }));
      if (apart) { const w = wildPart(st, t, wilds); if (!w) continue; mine.push(w); } else {
        let fine = true;
        for (const w of wilds) {
          const p = mine.filter((x) => x.all.length < FULL && wildsOk(st, t, { ...x, all: [...x.all, w] })).sort((a, b) => rate(b) - rate(a))[0];
          if (!p) { fine = false; break; }
          p.all.push(w);
        }
        if (!fine) continue;
      }
      if (mine.every((p) => p.rank === 'W' || wildsOk(st, t, p))) out.push(mine.map((p) => finish(st, t, p)));
    }
    return out;
  }
  /** The same for cards that all go on one chosen meld (the way to add only wilds). */
  function addTo(st, idx, cards, t = st.turn % 2) {
    const m = st.melds[t][idx];
    if (!m || isCanastra(m) || !cards.length || (m.rank !== 'W' && isDead(st, m.rank))) return [];
    if (!cards.every((c) => (isWild(c) || c.r === m.rank))) return [];
    const old = cardsOf(m), p = { idx, rank: m.rank, old, all: [...old, ...cards] };
    return p.all.length <= FULL && (m.rank === 'W' || wildsOk(st, t, p)) ? [[finish(st, t, p)]] : [];
  }

  /** American: a whole hand of 14 that ends the round at once, for a team with nothing down. */
  function specialHand(st) {
    const h = st.hands[st.turn];
    if (!AM || st.phase !== 'play' || st.mustUse != null || st.pileTurn || h.length !== 14 || hasOpened(st)) return null;
    const n = new Map();
    for (const c of h) n.set(c.r, (n.get(c.r) || 0) + 1);
    const counts = [...n.values()].sort().join(''), has = (r) => n.has(r);
    if (n.size === 14) return { name: 'straight', points: 3000 };
    if (has('JK') || has('3')) return null;
    if (counts === '2222222') { if (!has('2')) return { name: 'pairs', points: 2500 }; if (has('7') && has('A')) return { name: 'pairs', points: 2000 }; }
    return counts === '3344' && !has('2') ? { name: 'garbage', points: 2000 } : null;
  }

  // -------------------------------------------------------------- what may be laid down
  const pickCards = (st, ids) => {
    const hand = st.hands[st.turn];
    if (new Set(ids).size !== ids.length) return null;
    const cards = ids.map((id) => hand.find((c) => c.id === id));
    return cards.some((c) => !c) ? null : cards;
  };
  // More than one deck: laying a twin of the pile card counts as laying the pile card.
  function withPileCard(st, ids) {
    if (st.mustUse == null || ids.includes(st.mustUse)) return ids;
    const hand = st.hands[st.turn], must = hand.find((c) => c.id === st.mustUse);
    const twin = must && ids.find((id) => hand.some((c) => c.id === id && c.r === must.r && c.s === must.s));
    return twin == null ? ids : ids.map((id) => (id === twin ? must.id : id));
  }
  /** Does the team have what it takes to end the round? */
  function mayGoOut(st, seat, plan = []) {
    const melds = [...st.melds[seat % 2].filter((_, i) => !plan.some((p) => p.idx === i)), ...plan.map((p) => p.meld)].filter(isCanastra);
    return AM ? melds.length >= 2 : inFoot(st, seat) && melds.some(isClean) && melds.some((m) => !isClean(m));
  }
  const pileRest = (st) => (AM ? st.discard.length : Math.min(6, st.discard.length)); // Hand and Foot: seven cards at most
  const getsExtra = (st, t) => AM && !hasOpened(st, t) && st.stock.length >= 9;

  /** null when the plan may be laid down now, or { why, have }. */
  function whyNot(st, plan, cards) {
    const seat = st.turn, t = seat % 2, hand = st.hands[seat];
    const top = st.mustUse != null ? hand.find((c) => c.id === st.mustUse) : null;
    let left = hand.length - cards.length;
    if (top) {
      const part = plan.find((p) => p.cards.includes(top));
      if (!part) return { why: 'mustUse' };
      if (part.cards.filter((c) => c !== top && c.r === top.r).length < 2) return { why: 'pair' };
      left += pileRest(st);
    }
    if (!hasOpened(st)) {
      if (AM) { // without the pile card: it has to be there in the hand already
        const own = plan.map((p) => p.cards.filter((c) => c !== top)).filter((p) => p.length >= 3);
        const pure = own.filter((p) => p.every(isWild) || !p.some(isWild)), have = sum(own.flat());
        if (!pure.some((p) => p.length === FULL)) { // a whole canasta from the hand needs no minimum
          if (have < st.need[t]) return { why: 'need', have };
          if (!pure.length) return { why: 'pure' };
        }
      } else if (sum(cards) < st.need[t]) return { why: 'need', have: sum(cards) };
    }
    if (!inFoot(st, seat) || (left >= 1 && getsExtra(st, t))) return null;
    return left >= 2 || (left === 1 && mayGoOut(st, seat, plan)) ? null : { why: mayGoOut(st, seat, plan) ? 'keepLast' : 'keepOne' };
  }
  function check(st, ids, idx = null) {
    if (st.phase !== 'play') return err('phase');
    const cards = pickCards(st, withPileCard(st, ids));
    if (!cards || !cards.length) return err('cards');
    const ways = idx == null ? plans(st, cards) : addTo(st, idx, cards);
    if (!ways.length) return err('invalid');
    let first = null;
    for (const plan of ways) { const no = whyNot(st, plan, cards); if (!no) return ok({ plan, cards }); first ||= no; }
    return err(first.why, { have: first.have, fits: true });
  }
  function layDown(st, plan, cards) {
    const seat = st.turn, t = seat % 2, ids = cards.map((c) => c.id), extra = getsExtra(st, t);
    st.hands[seat] = st.hands[seat].filter((c) => !ids.includes(c.id));
    for (const p of plan) {
      const isNew = p.idx < 0;
      if (isNew) { p.idx = st.melds[t].length; st.melds[t].push(p.meld); } else st.melds[t][p.idx] = p.meld;
      bump(st, seat, isNew ? 'melds' : 'adds'); bump(st, seat, 'laid', p.cards.length);
      st.events.push({ type: isNew ? 'meld' : 'add', seat, n: p.cards.length, idx: p.idx, canastra: isCanastra(p.meld) });
    }
    if (st.mustUse != null) { // the pile card is down: now the rest follows
      st.mustUse = null;
      const rest = st.discard.splice(st.discard.length - pileRest(st));
      st.hands[seat].push(...rest);
      bump(st, seat, 'pileCards', rest.length + 1);
      st.events.push({ type: 'pile', seat, n: rest.length + 1, ids: rest.map((c) => c.id) });
    }
    if (extra) { // cards for the first meld, to be picked up at the next turn
      st.extra[seat] = st.stock.splice(-(hasOpened(st, 1 - t) ? 3 : 4));
      st.events.push({ type: 'bonus', seat, n: st.extra[seat].length });
    }
    if (!st.hands[seat].length) takeFoot(st, seat);
  }

  // -------------------------------------------------------------- the pile
  /** Cards from `hand` for the first melds of a team, best first tries. `mates` go with the pile card. */
  function openings(st, hand, mates = [], risky = false) {
    const t = st.turn % 2, need = st.need[t], out = [];
    const groups = new Map();
    for (const c of hand) if (!isWild(c) && !isThree(c) && !mates.includes(c) && !isDead(st, c.r)) groups.set(c.r, [...(groups.get(c.r) || []), c]);
    for (const c of mates) groups.delete(c.r);
    // sevens and pure aces cost dearly when they stay unfinished
    const scary = (g) => AM && !risky && (g[0].r === '7' || g[0].r === 'A') && g.length < 6;
    const byValue = [...groups.values()].map((g) => g.slice(0, FULL)).sort((a, b) => sum(b) - sum(a));
    const wilds = hand.filter(isWild).sort((a, b) => points(a) - points(b));
    for (const wildMeld of AM && wilds.length >= 3 ? [false, true] : [false]) {
      const spare = wildMeld ? [] : wilds.slice(), sets = [];
      const value = () => sum(sets.filter((s) => s.length >= 3).flat());
      const pure = () => !AM || sets.some((s) => s.length >= 3 && (s.every(isWild) || !s.some(isWild)));
      if (mates.length) sets.push(mates.slice());
      if (wildMeld) sets.push(wilds.slice(0, FULL));
      for (const g of byValue) if ((value() < need || !pure()) && g.length >= 3 && !scary(g)) sets.push(g.slice());
      for (const g of byValue) if (value() < need && g.length === 2 && spare.length && !(AM && g[0].r === '7')) sets.push([...g, spare.shift()]);
      while (value() < need && spare.length) {
        const s = sets.filter((x) => x.length < FULL && !x.every(isWild)).find((x) => { const w = x.filter(isWild).length + 1, nat = x.length + 1 - w; return AM ? x[0].r !== '7' && w <= 2 && nat >= 2 && (w > 1 || sets.filter((y) => !y.some(isWild) && y.length >= 3).length > 1 || x.length === 2) : nat >= 2 * w; });
        if (!s) break;
        s.push(spare.shift());
      }
      if (sets.some((s) => s !== sets[0] || !mates.length) && value() >= need && pure()) out.push(sets.flat());
      else if (mates.length && value() >= need && pure()) out.push(sets.flat());
    }
    for (const g of byValue) if (AM && g.length === FULL) out.push([...mates, ...g]);
    if (AM && wilds.length >= FULL) out.push([...mates, ...wilds.slice(0, FULL)]);
    return out;
  }
  /** With the pile card lifted: the cards (ids) that win the pile, or null. */
  function pileLaying(st) {
    const hand = st.hands[st.turn], top = hand.find((c) => c.id === st.mustUse);
    const mates = hand.filter((c) => c !== top && c.r === top.r);
    for (const risky of [false, true]) for (let k = mates.length; k >= 2; k--) {
      const used = mates.slice(0, k), rest = hand.filter((c) => c !== top);
      const tries = hasOpened(st) ? [used] : AM ? openings(st, rest, used, risky) : openings(st, rest, [top, ...used], risky);
      for (const cards of tries) {
        const ids = [...new Set([top, ...cards])].map((c) => c.id);
        if (check(st, ids).ok) return ids;
      }
    }
    return null;
  }
  function pileCheck(st) {
    if (st.phase !== 'draw') return { ok: false, reason: 'phase' };
    const top = topCard(st), t = st.turn % 2;
    if (!top) return { ok: false, reason: 'empty' };
    if (isWild(top)) return { ok: false, reason: 'wild' };
    if (isThree(top)) return { ok: false, reason: 'black3' };
    if (isDead(st, top.r)) return { ok: false, reason: 'dead' };
    if (st.hands[st.turn].filter((c) => c.r === top.r).length < 2) return { ok: false, reason: 'frozen' };
    const copy = structuredClone(st);
    lift(copy);
    if (pileLaying(copy)) return { ok: true };
    return hasOpened(st) ? { ok: false, reason: 'unusable' } : { ok: false, reason: 'need', need: st.need[t] };
  }
  function lift(st) {
    const top = st.discard.pop();
    st.hands[st.turn].push(top);
    st.mustUse = top.id;
    st.phase = 'play'; st.pileTurn = true;
    return top;
  }

  // -------------------------------------------------------------- actions
  function actDraw(st) {
    if (st.phase !== 'draw') return err('phase');
    const n = AM ? 1 : 2, seat = st.turn;
    if (st.stock.length < n) { endRound(st, 'stock'); return ok({ ended: true }); }
    const got = Array.from({ length: n }, () => st.stock.pop());
    st.hands[seat].push(...got);
    st.pileTurn = false;
    bump(st, seat, 'draws');
    st.events.push({ type: 'draw', seat });
    st.phase = 'play';
    if (AM && isThree(got[0]) && !st.stock.length) endRound(st, 'stock');
    autoThrees(st, seat);
    return ok({ card: got[0] });
  }
  /** Lifts the top card. The rest of the pile follows once that card is laid down. */
  function actTakePile(st) {
    const pc = pileCheck(st);
    if (!pc.ok) return err(pc.reason);
    const seat = st.turn, n = pileRest(st) - (AM ? 0 : 0);
    const top = lift(st);
    bump(st, seat, 'pickups');
    st.events.push({ type: 'take', seat, n: AM ? n : Math.min(FULL, st.discard.length + 1), top });
    return ok({ top });
  }
  function actMeld(st, ids) {
    const sp = ids.length === 14 && specialHand(st);
    if (sp) {
      const seat = st.turn;
      st.special = { ...sp, seat, cards: st.hands[seat].splice(0) };
      endRound(st, 'out', seat, sp);
      return ok();
    }
    const r = check(st, ids);
    if (r.ok) layDown(st, r.plan, r.cards);
    return r.ok ? ok() : r;
  }
  function actAdd(st, idx, ids) {
    const r = check(st, ids, idx);
    if (r.ok) layDown(st, r.plan, r.cards);
    return r.ok ? ok() : r;
  }
  function actRed3(st, ids) {
    if (st.phase !== 'draw' && st.phase !== 'play') return err('phase');
    const cards = pickCards(st, ids);
    if (!cards || !cards.length || !cards.every(isSpecial)) return err('cards');
    layThrees(st, st.turn, cards);
    return ok({ n: cards.length });
  }
  function actDiscard(st, id) {
    if (st.phase !== 'play') return err('phase');
    const seat = st.turn, hand = st.hands[seat], c = hand.find((x) => x.id === id);
    if (!c) return err('cards');
    if (isSpecial(c)) return err('red3');
    // American: one 3 may wait in the hand for a straight while the team has nothing down
    if (hand.filter(isSpecial).length > (AM && !hasOpened(st) ? 1 : 0)) return err('layRed3');
    if (st.mustUse != null) return err('mustUse');
    const last = hand.length === 1, footNext = last && !inFoot(st, seat), moreNext = last && st.extra[seat].length > 0;
    const out = last && !footNext && !moreNext;
    if (out && !mayGoOut(st, seat)) return err('keepOne');
    if (AM && isWild(c) && !out && hand.some((x) => !isWild(x) && !isThree(x))) return err('wildDisc');
    st.hands[seat] = hand.filter((x) => x.id !== id);
    st.discard.push(c);
    bump(st, seat, 'discards');
    st.events.push({ type: 'discard', seat, card: c });
    if (out) { endRound(st, 'out', seat); return ok({ out: true }); }
    if (footNext) takeFoot(st, seat);
    if (st.phase !== 'over') nextTurn(st);
    return ok();
  }

  // -------------------------------------------------------------- helpers for the screen
  function selectionOptions(st, ids) {
    const t = st.turn % 2, cards = pickCards(st, ids);
    const res = { newMeld: false, addTo: [], red3: false, blocked: null };
    if (cards && cards.length && cards.every(isSpecial) && (st.phase === 'play' || st.phase === 'draw')) res.red3 = true;
    if (!cards || !cards.length || st.phase !== 'play') return res;
    if (cards.length === 14 && specialHand(st)) { res.newMeld = true; return res; }
    const r = check(st, ids);
    if (r.ok) {
      if (r.plan.length === 1 && r.plan[0].idx >= 0) res.addTo.push(r.plan[0].idx); else res.newMeld = true;
    } else if (r.fits) { res.blocked = r.err; if (r.err === 'need') res.first = { have: r.have, need: st.need[t] }; }
    // wilds alone: the player says which meld they go on
    if (cards.every(isWild)) st.melds[t].forEach((m, idx) => {
      if (res.addTo.includes(idx)) return;
      const a = check(st, ids, idx);
      if (a.ok) res.addTo.push(idx); else if (a.fits) res.blocked = a.err;
    });
    if (res.addTo.length || res.newMeld) res.blocked = null;
    return res;
  }
  function countCards(st) {
    let n = st.stock.length + st.discard.length + (st.special ? st.special.cards.length : 0);
    for (const h of [...st.hands, ...st.extra, ...(st.feet || [])]) n += h.length;
    for (const t of [0, 1]) { n += st.red3[t].length; for (const m of st.melds[t]) n += m.cards.length; }
    return n;
  }
  return {
    target: AM ? 8500 : 0, rounds: AM ? 0 : ROUNDS, american: AM, stacks: true, firstCard: true,
    points, isSpecial, isCanastra, isClean, bonus, hasOpened, isDead, inFoot, blocks: (c) => !!c && (isWild(c) || isThree(c)),
    newRound, topCard, pileCheck, pileLaying, openings, plans, mayGoOut, specialHand, scoreRound, liveScore,
    actDraw, actTakePile, actMeld, actAdd, actRed3, actDiscard, selectionOptions, countCards, upgradeRound: (st) => st, endIfStuck() {},
  };
}

export const american = makeRules(true);
export const handfoot = makeRules(false);
