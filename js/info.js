// The privacy, terms, refund and contact pages: the language is the one chosen in the game.
(() => {
  const KEY = 'canastra.settings';
  const saved = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
  const known = (l) => ['pt', 'en', 'es'].find((k) => String(l || '').toLowerCase().startsWith(k));
  let lang = known(new URLSearchParams(location.search).get('lang')) || known(saved().lang) || known(navigator.language) || 'pt';
  const show = () => {
    const html = document.documentElement;
    html.dataset.show = lang;
    html.lang = lang === 'pt' ? 'pt-BR' : lang;
    for (const b of document.querySelectorAll('[data-set]')) b.setAttribute('aria-pressed', b.dataset.set === lang);
  };
  show();
  addEventListener('DOMContentLoaded', () => {
    show();
    for (const b of document.querySelectorAll('[data-set]')) {
      b.onclick = () => { lang = b.dataset.set; localStorage.setItem(KEY, JSON.stringify({ ...saved(), lang })); show(); };
    }
  });
})();
