// Card basics shared by the engine, the CPU players and the screen.
// A card is { id, r, s }: r = rank ('A','2'..'9','T','J','Q','K','JK'), s = suit ('H','D','S','C' or null for jokers).

export const SUITS = ['H', 'D', 'S', 'C'];
export const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', 'T', 'J', 'Q', 'K'];
const RN = { A: 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9, T: 10, J: 11, Q: 12, K: 13 };

export const rankNum = (r) => RN[r];
export const isWild = (c) => c.r === 'JK' || c.r === '2';
export const isRed3 = (c) => c.r === '3' && (c.s === 'H' || c.s === 'D');
export const isBlack3 = (c) => c.r === '3' && (c.s === 'S' || c.s === 'C');
export const isRedSuit = (s) => s === 'H' || s === 'D';

export function points(c) {
  if (c.r === 'JK' || c.r === '2') return 20;
  if (c.r === 'A') return 15;
  return RN[c.r] >= 8 ? 10 : 5;
}

export function makeDeck() {
  let id = 0;
  const d = [];
  for (let k = 0; k < 2; k++) for (const s of SUITS) for (const r of RANKS) d.push({ id: id++, r, s });
  for (let k = 0; k < 4; k++) d.push({ id: id++, r: 'JK', s: null });
  return d;
}

export function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle(arr, rng = Math.random) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}
