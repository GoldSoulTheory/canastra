// The names strangers play under online. Picked from this list, never typed. Used by the game and the table server.
export const NAMES = [
  'Ana', 'Rita', 'Carlos', 'Lúcia', 'Marta', 'Paulo', 'Sônia', 'João', 'Vera', 'Luiz',
  'Célia', 'Jorge', 'Neusa', 'Sérgio', 'Tereza', 'Mário', 'Glória', 'Pedro', 'Helena', 'Antônio',
  'Rosa', 'Roberto', 'Cida', 'Marcos',
];

// The name filter. The server decides (cleanName in server/src/table.js); the name box only says so early.
// WORDS are turned away when a whole word of the name, or the whole name, is one of them.
// ANYWHERE are turned away even inside other letters, so only words no real name holds belong there.
const WORDS = [
  'ass', 'cock', 'cunt', 'dickhead', 'fag', 'nazi', 'penis', 'porn', 'rape', 'rapist', 'sex', 'shit', 'shithead', 'bullshit', 'tits', 'boobs', 'slut', 'pussy', 'retard', 'hitler',
  'bicha', 'bosta', 'buceta', 'cacete', 'corno', 'cu', 'cuzao', 'estupro', 'estuprador', 'fdp', 'foda', 'fodase', 'fuder', 'merda', 'otario', 'babaca', 'pica', 'piranha', 'porra', 'pqp', 'puta', 'putaria', 'putinha', 'putona', 'rola', 'vadia', 'vagabunda', 'veado', 'viado', 'vtnc', 'xereca', 'vagina',
  'cono', 'culo', 'carajo', 'joder', 'mamon', 'marica', 'pija', 'pinche', 'polla', 'puto', 'verga', 'zorra', 'mierda',
];
const ANYWHERE = [
  'fuck', 'bitch', 'asshole', 'whore', 'nigger', 'nigga', 'faggot', 'bullshit',
  'caralho', 'buceta', 'boceta', 'xoxota', 'piroca', 'foder', 'punheta', 'arrombad', 'filhodaputa', 'filhadaputa', 'merda',
  'mierda', 'pendejo', 'cabron', 'gilipolla', 'maricon', 'chinga', 'hijodeputa', 'hijueputa', 'malparid',
];
// digits and signs used as letters, and accents, do not get a word past
const LOOKALIKE = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's', '!': 'i' };
// a letter held down ("puuuta") still counts; a double letter in the list stays double
const stretched = (w) => w.replace(/(.)\1*/g, (run, c) => c + '{' + run.length + ',}');
const WHOLE = new RegExp('^(' + WORDS.map(stretched).join('|') + ')s?$');
const INSIDE = new RegExp(ANYWHERE.map(stretched).join('|'));

export function rude(name) {
  const plain = String(name || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const words = plain.replace(/[013457@$!]/g, (c) => LOOKALIKE[c]).split(/[^a-z]+/).filter(Boolean);
  const joined = words.join('');
  return words.some((w) => w !== 'porras' && WHOLE.test(w)) || WHOLE.test(joined) || INSIDE.test(joined);
}
