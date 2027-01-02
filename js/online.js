// Playing with people: the subscription screens, the waiting room and the line to the table server.
// The cards and the rules of an online game live on the server (server/); this file never sees them all.
import { rude } from './names.js?v=2';
import { t } from './i18n.js?v=26';

// The published game talks to the real table server. The testing copy (this computer, port 5192) talks
// to the one running here; port 5193 shows the published game against that one, as a rehearsal.
const HERE = ['localhost', '127.0.0.1'].includes(location.hostname);
export const TESTING = HERE && location.port === '5192';
export const SERVER = TESTING || (HERE && location.port === '5193') ? 'ws://' + location.hostname + ':8787'
  : ['goldsoultheory.github.io', 'canastra.loudmonkeygames.com'].includes(location.hostname) ? 'wss://canastra-tables.loudmonkeygamesstudio.workers.dev' : '';
// Paying is not built yet: the plans with their pretend buttons are on the testing copy only.
// Everywhere else a free code is the way in.
const PAY = TESTING;

const DAY = 86400000;
const TRIAL = 7 * DAY;
const PERIOD = { month: 30 * DAY, year: 365 * DAY };
const SUB = 'canastra.sub', SEAT = 'canastra.table', NAME = 'canastra.name', PASS = 'canastra.pass';
const read = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
const write = (k, v) => (v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)));

// ------------------------------------------------------------ the subscription
// Pretend for now: nothing is charged. Google Play purchases take the place of this later.
// A free code (made on the server) is kept as a pass with the date it runs out.
export function subState(now = Date.now()) {
  const pass = read(PASS);
  if (pass && now < pass.until) return { phase: 'code', active: true, until: pass.until, days: Math.ceil((pass.until - now) / DAY) };
  const s = PAY ? read(SUB) : null;
  if (!s) return { phase: 'none', active: false, plan: 'month' };
  const trialEnd = s.start + TRIAL, period = PERIOD[s.plan];
  const days = (until) => Math.max(1, Math.ceil((until - now) / DAY));
  if (s.cancelled) {
    const end = s.cancelled < trialEnd ? trialEnd : trialEnd + Math.max(1, Math.ceil((s.cancelled - trialEnd) / period)) * period;
    return { phase: now < end ? 'ending' : 'ended', active: now < end, plan: s.plan, days: days(end) };
  }
  if (now < trialEnd) return { phase: 'trial', active: true, plan: s.plan, days: days(trialEnd) };
  return { phase: 'paid', active: true, plan: s.plan, days: days(trialEnd + (Math.floor((now - trialEnd) / period) + 1) * period) };
}
// the free week is given once: whoever had it before pays from the first day
const subscribe = (plan) => write(SUB, { plan, start: Date.now() - (read(SUB) ? TRIAL : 0), cancelled: null });

/** A free code typed in by a player, sent to the server. */
const useCode = (body) => fetch(SERVER.replace(/^ws/, 'http') + '/code/use', { method: 'POST', body: JSON.stringify(body) })
  .then((r) => r.json()).catch(() => ({ why: 'noconn' }));

// ------------------------------------------------------------ screens and the connection
export function createOnline(ui) {
  const { open, pbtn, esc } = ui;
  let ws = null;
  let room = null;     // the last waiting-room message
  let playing = false; // a 'game' message has arrived
  let tries = 0, retry = null, until = 0;
  let then = null;     // where to go once subscribed
  let code = '', codeWhy = '';
  let gift = '', giftWhy = '';  // a free code being typed
  let back = null;     // what the Back button of the screen on show does

  const screen = (title, body, goBack, wide = false, full = true) => {
    back = goBack;
    open('net', `<div class="modal ${wide ? '' : 'narrow'} net" role="dialog"><div class="body"><h2>${title}</h2>${body}</div></div>`, full);
  };
  const backBtn = () => pbtn('net-back', t('back'));
  const note = (s) => `<p class="note">${s}</p>`;
  const price = (p) => t(p === 'year' ? 'n_year' : 'n_month');

  const mine = () => t(subState().phase === 'code' ? 'n_myFree' : 'n_mySub'); // a code is not a subscription
  function status(s) {
    if (forLife(s)) return t('n_codeLife');
    if (s.phase === 'code') return t('n_codeUntil', new Date(s.until).toLocaleDateString(t('n_locale'), { month: 'long', day: 'numeric', year: 'numeric' }));
    if (s.phase === 'trial') return t('n_trialLeft', s.days);
    if (s.phase === 'paid') return t('n_paid', price(s.plan), s.days);
    if (s.phase === 'ending') return t('n_ending', s.days);
    if (s.phase === 'ended') return t('n_ended');
    return t('n_none');
  }

  // the whole card is the button: one press starts the plan written on it. Where paying is not built
  // yet the card cannot be pressed and says so.
  const forLife = (s) => s.phase === 'code' && s.until > Date.UTC(2150, 0);
  const card = (p, name, cost, every, go) => `<button class="plan" data-act="net-subscribe" data-v="${p}"${PAY ? '' : ' disabled'}>
    <span>${t(name)}</span><b>${t(cost)}</b><small>${t(every)}</small><span class="pbtn ${PAY ? 'gold' : 'soon'}">${t(PAY ? go : 'n_soonPay')}</span></button>`;
  // free codes go in behind a small gift box beside Back: those who have one know
  const giftBox = () => `<button class="giftbox" data-act="net-gift" aria-label="${t('n_haveCode')}"><img src="art/ic-gift.svg" alt=""></button>`;

  // privacy, terms, refunds and contact: pages of their own, beside the prices
  const pageLinks = () => `<p class="pages">${['privacy', 'terms', 'refunds', 'contact']
    .map((page, i) => `<a href="${page}.html">${t('n_pages')[i]}</a>`).join('')}</p>`;

  function subscribeScreen(next = then) {
    then = next;
    const phase = subState().phase;
    screen(t('n_subTitle'), `
      ${phase === 'ended' ? `<p>${t('n_ended')}</p>` : ''}
      <p>${t('n_subWhat').replace('. ', '.<br>')}</p>
      ${phase === 'none' ? `<p class="free">${t('n_free')}</p>` : ''}
      <div class="plans">
        ${card('month', 'n_monthly', 'n_costM', 'n_everyM', 'n_startM')}
        ${card('year', 'n_yearly', 'n_costY', 'n_everyY', 'n_startY')}
      </div>
      ${PAY ? note(t('n_howCancel')) + note(t('n_pretend')) : ''}
      <div class="giftrow">${backBtn()}${giftBox()}</div>
      ${pageLinks()}`, onlineScreen);
  }

  function accountScreen() {
    const s = subState();
    screen(mine(), `
      <p>${status(s)}</p>
      ${s.phase === 'code' ? pbtn('net-resume', t('n_seePlans')) : !PAY ? '' : s.phase === 'trial' || s.phase === 'paid' ? pbtn('net-cancel', t('n_cancel')) : pbtn('net-resume', t('n_seePlans'), 'gold')}
      ${PAY ? note(t('n_pretend')) : ''}
      ${backBtn()}`, onlineScreen);
  }

  function cancelScreen() {
    screen(t('n_sure'), `
      <p>${t('n_sureWhat', subState().days)}</p>
      ${pbtn('net-back', t('n_keep'), 'gold')}
      ${pbtn('net-cancel-yes', t('n_yesCancel'))}`, accountScreen);
  }

  // one screen for playing with people. A name comes first: nothing that sits you down works without one.
  const nameOf = (s) => String(s || '').replace(/[<>]/g, '').trim();
  const savedName = () => { const n = nameOf(read(NAME)); return rude(n) ? '' : n; };
  function onlineScreen() {
    const s = subState();
    const need = (act, label, cls = '') => pbtn(act, label, cls + ' needs-name', !savedName());
    screen(t('n_online'), `
      <p>${s.active ? status(s) : t('n_plansToPlay')}</p>
      <label class="field"><span id="netAsk">${t('n_needName')}</span><input class="pbtn" id="netName" maxlength="12" autocomplete="off" value="${esc(savedName())}"></label>
      <div class="netmenu">
        ${s.active ? need('net-find', t('n_find'), 'gold') + need('net-host', t('n_newTable')) : ''}
        ${need('net-join', t('n_joinTable'))}
        ${s.active ? (forLife(s) ? '' : pbtn('net-account', mine())) : need('net-plans', t('n_seePlans'), 'gold')}
        ${backBtn()}
      </div>
      ${s.active ? '' : note(t('n_joinFree'))}`, ui.showTitle);
    const field = document.getElementById('netName');
    field.oninput = () => {
      write(NAME, nameOf(field.value) || null);
      const bad = rude(field.value), ask = document.getElementById('netAsk');
      ask.textContent = t(bad ? 'n_badName' : 'n_needName');
      ask.classList.toggle('bad', bad);
      for (const b of document.querySelectorAll('.needs-name')) b.disabled = !savedName();
    };
    field.onkeydown = (e) => { if (e.key === 'Enter') field.blur(); };
  }

  // the same number pad for a table code (4 digits) and a free code (8 digits)
  function pad(title, typed, length, act, goBack, why = '') {
    const key = (v, label = v) => `<button class="pbtn" data-act="${act}" data-v="${v}">${label}</button>`;
    screen(title, `
      <div class="code${length > 4 ? ' long' : ''}">${Array.from({ length }, (_, i) => `<b>${typed[i] || ''}</b>`).join('')}</div>
      <p class="free wrong">${why || '&nbsp;'}</p>
      <div class="keys">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => key(n)).join('')}<i></i>${key(0)}${key('x', '⌫')}</div>
      ${backBtn()}`, goBack);
  }
  const press = (typed, v, length) => (v === 'x' ? typed.slice(0, -1) : (typed + v).slice(0, length));
  const codeScreen = () => pad(t('n_code'), code, 4, 'net-key', onlineScreen, codeWhy);
  const giftScreen = () => pad(t('n_yourCode'), gift, 8, 'net-gift-key', () => subscribeScreen(), giftWhy);

  async function redeem() {
    const typed = gift;
    // the pass already held goes along, so typing the same code again never adds time
    const res = await useCode({ code: typed, had: read(PASS)?.pass, name: savedName() });
    if (gift !== typed || !document.querySelector('.code.long')) return; // backed out meanwhile
    gift = '';
    if (!res.pass) {
      giftWhy = t({ nocode: 'n_codeWrong', old: 'n_codeOld', wait: 'n_codeWait' }[res.why] || 'n_noConn');
      return giftScreen();
    }
    write(PASS, { pass: res.pass, until: res.until });
    (then && then !== ui.showTitle ? then : onlineScreen)();
  }

  // ---------------------------------------------------------- the waiting room
  function chair(i) {
    const s = room.seats[i];
    const who = s.type === 'empty' ? null : i === 0 ? t('you') : esc(s.name) + (s.off ? ' (' + t('n_away') + ')' : '');
    const where = i === 2 ? t('n_partner') : '';
    const inner = who ? `<div class="pbtn info ${i === 0 ? 'me' : ''}">${who}</div>`
      : room.kind === 'family' && !room.seats[0].stranger ? `<button class="pbtn" data-act="net-sit" data-v="${i}">${t('n_sit')}</button>`
        : `<div class="pbtn info empty">${t('n_empty')}</div>`;
    return `<div class="chair c${i}">${inner}${where ? `<small>${where}</small>` : ''}</div>`;
  }
  function copy(el, text, label, copied, failed) {
    // the press always changes the button, whether the copy worked or not
    const done = (ok) => {
      el.textContent = ok ? copied : failed;
      // grey while it says Copied, so it does not look like something left to press
      if (ok) { el.disabled = true; setTimeout(() => { el.disabled = false; el.textContent = label; }, 2000); }
    };
    (navigator.clipboard?.writeText(text) || Promise.reject()).then(() => done(true), () => {
      const box = Object.assign(document.createElement('textarea'), { value: text });
      document.body.append(box); box.select();
      done(document.execCommand('copy')); box.remove();
    });
  }

  function roomScreen() {
    const family = room.kind === 'family' && !room.seats[0].stranger;
    const host = room.seats[0].host;
    // a stranger sent to a friends' table is not given its number
    const withCode = family && room.code;
    // the countdown takes the place of a line that is already there, so the buttons never move off the panel
    const fill = room.clock === 'fill' ? `<span id="netFill">${fillText()}</span>` : '';
    screen(family ? t('n_familyTable') : t('n_waiting'), `
      <div class="roominfo">${withCode ? `<div class="codebar"><div class="code">${[...room.code].map((d) => `<b>${d}</b>`).join('')}</div>${pbtn('net-code-copy', t('n_copy'), 'gold')}${navigator.share ? pbtn('net-code-share', t('n_share'), 'gold') : ''}</div>${note(fill || t(room.open ? 'n_codeShareAll' : 'n_codeShare'))}` : ''}${
        family && host ? `<div class="who"><small>${t('n_who')}</small>${ui.seg('net-who', [[0, t('n_onlyFriends')], [1, t('n_anyone')]], room.open ? 1 : 0)}</div>` : ''}</div>
      <div class="chairs">${[2, 1, 3, 0].map(chair).join('')}</div>
      <div class="roomfoot">${family && !host && !fill ? note(t('n_hostWait')) : ''}${
        fill && !withCode ? note(fill) : ''}
        ${pbtn('net-leave', t('n_leave'))}${family && host ? pbtn('net-start', t('n_start'), 'gold') : ''}</div>`, leave, false);
  }
  const fillText = () => t(room?.kind === 'family' ? 'n_startsIn' : 'n_fill', Math.max(1, Math.ceil((until - Date.now()) / 1000)));
  setInterval(() => {
    const el = document.getElementById('netFill');
    if (el) el.textContent = fillText();
  }, 500);
  setInterval(() => { if (ws && ws.readyState === 1) ws.send('ping'); }, 25000);

  function messageScreen(text, title = t('n_online')) {
    screen(title, `<p>${text}</p>${pbtn('net-back', 'OK', 'gold')}`, ui.showTitle);
  }

  // ---------------------------------------------------------- the line to the server
  function connect(query) {
    drop();
    const sock = new WebSocket(SERVER + '/ws?' + new URLSearchParams(query));
    ws = sock;
    sock.onmessage = (e) => { if (ws === sock && e.data !== 'pong') receive(JSON.parse(e.data), query); };
    sock.onclose = (e) => { if (ws === sock) lost(e); };
  }
  function drop() {
    clearTimeout(retry);
    const old = ws;
    ws = null;
    if (old) old.close();
  }
  function end() {
    drop();
    write(SEAT, null);
    room = null; tries = 0;
    const was = playing;
    playing = false;
    if (was) ui.left();
    return was;
  }
  function receive(m, query) {
    if (m.t === 'no') {
      const silent = m.why === 'gone' && query.mode === 'rejoin' && !playing && !room;
      const was = end();
      if (silent) return; // an old table from before: say nothing
      // a pass that no longer works stops counting, but is kept so its code cannot start over
      if (m.why === 'sub') {
        if (query.pass && read(PASS)) write(PASS, { ...read(PASS), until: 0 });
        return subscribeScreen(onlineScreen);
      }
      // a wrong table number goes straight back to the number pad, and so do too many of them
      if ((m.why === 'nocode' || m.why === 'wait') && query.mode === 'family-join') {
        code = ''; codeWhy = t(m.why === 'wait' ? 'n_codeWait' : 'n_nocode'); return codeScreen();
      }
      if (!was) ui.showTitle();
      return messageScreen(t({ full: 'n_full', nocode: 'n_nocode', private: 'n_private' }[m.why] || 'n_gone'));
    }
    if (m.t === 'err') return ui.error(m.err);
    tries = 0;
    until = Date.now() + m.left;
    write(SEAT, { table: m.table, token: m.token });
    if (m.t === 'room') { room = m; return roomScreen(); }
    room = null;
    playing = true;
    ui.game(m);
  }
  function lost(e) {
    ws = null;
    const seat = read(SEAT);
    // 4000: the same player opened the table in another window
    if (e.code === 4000) { const was = playing; playing = false; room = null; if (was) ui.left(); else ui.showTitle(); return messageScreen(t('n_moved')); }
    if (!seat || tries >= 20) { const was = end(); if (!was) ui.showTitle(); return messageScreen(t('n_noConn')); }
    tries++;
    ui.flash(t('n_reconnect'));
    retry = setTimeout(() => connect({ mode: 'rejoin', ...seat }), 1500);
  }
  function send(o) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); }
  function leave() {
    send({ t: 'leave' });
    const was = end();
    if (!was) ui.showTitle();
  }
  function find(query, title) {
    screen(title, `<p>${t('n_connecting')}</p>${pbtn('net-leave', t('back'))}`, leave);
    connect(query);
  }
  // what shows the server this player may play: the pass from a code, or the pretend subscription
  const proof = () => (subState().phase === 'code' ? { pass: read(PASS).pass } : { sub: 'pretend' });
  const findPublic = () => find({ mode: 'public', ...proof(), name: savedName() }, t('n_online'));
  const hostTable = () => find({ mode: 'family-new', ...proof(), name: savedName() }, t('n_online'));

  function askLeave() {
    screen(t('n_leave'), `<p>${t('n_leaveAsk')}</p>
      <div class="row">${pbtn('net-leave', t('yesLeave'))}${pbtn('net-stay', t('noStay'), 'gold')}</div>`, ui.resume, false, false);
  }

  // a keyboard types on the number pad too
  document.addEventListener('keydown', (e) => {
    const v = e.key === 'Backspace' ? 'x' : /^\d$/.test(e.key) ? e.key : null;
    const btn = v && document.querySelector(`.keys [data-v="${v}"]`);
    if (btn && btn.offsetParent) btn.click();
  });

  const actions = {
    'net-online'() { onlineScreen(); },
    'net-back'() { (back || ui.showTitle)(); },
    'net-subscribe'(el) { subscribe(el.dataset.v); (then || ui.showTitle)(); },
    'net-account'() { accountScreen(); },
    'net-resume'() { subscribeScreen(accountScreen); },
    'net-plans'() { if (savedName()) subscribeScreen(onlineScreen); },
    'net-cancel'() { cancelScreen(); },
    'net-cancel-yes'() { write(SUB, { ...read(SUB), cancelled: Date.now() }); accountScreen(); },
    'net-find'() { if (savedName()) findPublic(); },
    'net-host'() { if (savedName()) hostTable(); },
    'net-join'() { if (!savedName()) return; code = ''; codeWhy = ''; codeScreen(); },
    'net-key'(el) {
      code = press(code, el.dataset.v, 4);
      if (code.length < 4) return codeScreen();
      find({ mode: 'family-join', code, name: savedName(), ...(subState().phase === 'code' ? proof() : {}) }, t('n_online'));
    },
    // a code is listed under a name, so the name comes first
    'net-gift'() { if (!savedName()) return onlineScreen(); gift = ''; giftWhy = ''; giftScreen(); },
    'net-gift-key'(el) {
      if (gift.length === 8 && el.dataset.v !== 'x') return; // being checked
      gift = press(gift, el.dataset.v, 8); // the message stays, so the keys do not move under a finger
      giftScreen();
      if (gift.length === 8) redeem();
    },
    'net-code-copy'(el) { copy(el, room.code, t('n_copy'), t('n_copied'), t('n_copyFail')); },
    // the link of this page goes with the number, so a friend knows where to type it
    'net-code-share'() {
      const text = t('n_shareText', room.code, t('n_online'), t('n_joinTable'));
      navigator.share({ text, url: location.origin + location.pathname }).catch(() => {}); // closing the menu is not an error
    },
    'net-who'(el) { send({ t: 'open', open: el.dataset.v === '1' }); },
    'net-sit'(el) { send({ t: 'sit', seat: (Number(el.dataset.v) + room.seat) % 4 }); },
    'net-start'() { send({ t: 'start' }); },
    'net-leave'() { leave(); },
    'net-stay'() { ui.resume(); },
  };

  /** After the page opens: go back to a table this player was at. A testing copy opened anew is a new player again. */
  function start() {
    if (!SERVER) return;
    const reloaded = performance.getEntriesByType('navigation')[0]?.type === 'reload';
    if (TESTING && !reloaded) { write(SEAT, null); write(SUB, null); write(PASS, null); } // opened anew: a new player, no old table
    const seat = read(SEAT);
    if (seat) return connect({ mode: 'rejoin', ...seat });
  }

  return {
    actions, start, send, askLeave, leave,
    refresh() { if (room) roomScreen(); },
    goBack() { actions['net-back'](); },
  };
}
