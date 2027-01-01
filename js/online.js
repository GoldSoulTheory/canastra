// Playing with people: the subscription screens, the waiting room and the line to the table server.
// The cards and the rules of an online game live on the server (server/); this file never sees them all.
import { t } from './i18n.js?v=17';

// The published game talks to the real table server. The testing copy (this computer, port 5192) talks
// to the one running here; port 5193 shows the published game against that one, as a rehearsal.
const HERE = ['localhost', '127.0.0.1'].includes(location.hostname);
export const TESTING = HERE && location.port === '5192';
export const SERVER = TESTING || (HERE && location.port === '5193') ? 'ws://' + location.hostname + ':8787'
  : location.hostname === 'goldsoultheory.github.io' ? 'wss://canastra-tables.loudmonkeygamesstudio.workers.dev' : '';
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

/** A question to the server about codes. */
const codeApi = (path, body, key) => fetch(SERVER.replace(/^ws/, 'http') + '/code/' + path, {
  method: 'POST', headers: key ? { Authorization: 'Bearer ' + encodeURIComponent(key) } : {}, body: JSON.stringify(body || {}),
}).then((r) => r.json()).catch(() => ({ why: 'noconn' }));
const spaced = (code) => code.slice(0, 4) + ' ' + code.slice(4);

// ------------------------------------------------------------ screens and the connection
export function createOnline(ui) {
  const { open, pbtn, esc } = ui;
  let ws = null;
  let room = null;     // the last waiting-room message
  let playing = false; // a 'game' message has arrived
  let tries = 0, retry = null, until = 0;
  let then = null;     // where to go once subscribed
  let code = '', codeWhy = '';
  let taken = false;   // this device's code was typed on another device since
  let gift = '', giftWhy = '', made = '';  // a free code being typed; the code just made
  // the password for making codes, typed once a visit (the testing copy has its own)
  let key = TESTING ? 'testing' : '';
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
    if (s.phase === 'code') return t('n_codeUntil', new Date(s.until).toLocaleDateString(t('n_locale'), { month: 'long', day: 'numeric', year: 'numeric' }));
    if (s.phase === 'trial') return t('n_trialLeft', s.days);
    if (s.phase === 'paid') return t('n_paid', price(s.plan), s.days);
    if (s.phase === 'ending') return t('n_ending', s.days);
    if (s.phase === 'ended') return t('n_ended');
    return t('n_none');
  }

  // the whole card is the button: one press starts the plan written on it
  const card = (p, name, cost, every, go) => `<button class="plan" data-act="net-subscribe" data-v="${p}">
    <span>${t(name)}</span><b>${t(cost)}</b><small>${t(every)}</small><span class="pbtn gold">${t(go)}</span></button>`;

  function subscribeScreen(next = then) {
    then = next;
    const phase = subState().phase;
    if (!PAY) return screen(t('n_subTitle'), `
      ${taken ? `<p class="free wrong">${t('n_codeTaken')}</p>` : `<p>${t('n_subWhat').replace('. ', '.<br>')}</p>`}
      ${pbtn('net-gift', t('n_haveCode'), 'gold')}
      ${backBtn()}`, ui.showTitle);
    screen(t('n_subTitle'), `
      ${phase === 'ended' ? `<p>${t('n_ended')}</p>` : ''}
      <p>${t('n_subWhat').replace('. ', '.<br>')}</p>
      ${phase === 'none' ? `<p class="free">${t('n_free')}</p>` : ''}
      <div class="plans">
        ${card('month', 'n_monthly', 'n_costM', 'n_everyM', 'n_startM')}
        ${card('year', 'n_yearly', 'n_costY', 'n_everyY', 'n_startY')}
      </div>
      ${note(t('n_howCancel'))}
      ${note(t('n_pretend'))}
      <div class="row backlast">${backBtn()}${pbtn('net-gift', t('n_haveCode'))}</div>`, ui.showTitle);
  }

  function accountScreen() {
    const s = subState();
    screen(mine(), `
      <p>${status(s)}</p>
      ${s.phase === 'code' || !PAY ? '' : s.phase === 'trial' || s.phase === 'paid' ? pbtn('net-cancel', t('n_cancel')) : pbtn('net-resume', t('n_seePlans'), 'gold')}
      ${PAY ? note(t('n_pretend')) : ''}
      ${backBtn()}`, ui.showTitle);
  }

  function cancelScreen() {
    screen(t('n_sure'), `
      <p>${t('n_sureWhat', subState().days)}</p>
      ${pbtn('net-back', t('n_keep'), 'gold')}
      ${pbtn('net-cancel-yes', t('n_yesCancel'))}`, accountScreen);
  }

  function onlineScreen() {
    const s = subState();
    if (!s.active) return subscribeScreen(onlineScreen);
    screen(t('n_online'), `
      <p>${status(s)}</p>
      ${pbtn('net-find', t('n_find'), 'gold')}
      ${s.phase === 'code' ? '' : pbtn('net-account', mine())}
      ${backBtn()}`, ui.showTitle);
  }

  function familyScreen() {
    screen(t('playFamily'), `
      <label class="field">${t('n_name')}<input class="pbtn" id="netName" maxlength="12" autocomplete="off" value="${esc(read(NAME) || '')}"></label>
      ${pbtn('net-host', t('n_newTable'), 'gold')}
      ${pbtn('net-join', t('n_joinTable'))}
      ${['none', 'code'].includes(subState().phase) ? '' : pbtn('net-account', mine())}
      ${backBtn()}`, ui.showTitle);
  }
  const typedName = () => {
    const el = document.getElementById('netName');
    if (el) write(NAME, el.value.trim() || null);
    return read(NAME) || '';
  };

  // the same number pad for a table code (4 digits) and a free code (8 digits)
  function pad(title, typed, length, act, goBack, why = '') {
    const key = (v, label = v) => `<button class="pbtn" data-act="${act}" data-v="${v}">${label}</button>`;
    screen(title, `
      <div class="code${length > 4 ? ' long' : ''}">${Array.from({ length }, (_, i) => `<b>${typed[i] || ''}</b>`).join('')}</div>
      ${why ? `<p class="free wrong">${why}</p>` : ''}
      <div class="keys">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => key(n)).join('')}<i></i>${key(0)}${key('x', '⌫')}</div>
      ${backBtn()}`, goBack);
  }
  const press = (typed, v, length) => (v === 'x' ? typed.slice(0, -1) : (typed + v).slice(0, length));
  const codeScreen = () => pad(t('n_code'), code, 4, 'net-key', familyScreen, codeWhy);
  const giftScreen = () => pad(t('n_yourCode'), gift, 8, 'net-gift-key', () => subscribeScreen(), giftWhy);

  async function redeem() {
    const typed = gift;
    const res = await codeApi('use', { code: typed });
    if (gift !== typed || !document.querySelector('.code.long')) return; // backed out meanwhile
    gift = '';
    if (!res.pass) {
      giftWhy = t({ nocode: 'n_codeWrong', old: 'n_codeOld', wait: 'n_codeWait' }[res.why] || 'n_noConn');
      return giftScreen();
    }
    write(PASS, { pass: res.pass, until: res.until });
    taken = false;
    (then && then !== ui.showTitle ? then : onlineScreen)();
  }

  // ---------------------------------------------------------- making codes (the owner's screen)
  async function makerScreen() {
    const res = key ? await codeApi('list', null, key) : {};
    if (!res.codes && !TESTING) return passScreen(res.why);
    const when = (ms) => new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    screen('Free codes', `
      <p>Each code gives 12&nbsp;months of online play and family tables, on one device at a time.</p>
      ${pbtn('net-make', 'Make a new code', 'gold')}
      ${made ? `<div class="newcode"><p class="gift">${spaced(made)}</p>${pbtn('net-copy', 'Copy the code')}</div>` : ''}
      ${!res.codes ? '<p>Could not reach the server.</p>'
        : `<ul class="codes">${res.codes.map((c) => `<li><b>${spaced(c.code)}</b><span>${c.until ? 'Used, ends ' + when(c.until) : 'Not used yet'}</span></li>`).join('')}</ul>`}
      ${pbtn('net-back', 'Back')}`, ui.showTitle);
  }

  function passScreen(why) {
    const says = { no: 'Wrong password.', wait: 'Too many tries. Wait an hour.', empty: 'Type your password first.' };
    const typed = key;
    key = '';
    screen('Free codes', `
      <label class="field">Password<input class="pbtn" id="netKey" type="password" autocomplete="current-password"></label>
      ${typed || why === 'empty' ? `<p class="free wrong">${says[why] || 'Could not reach the server.'}</p>` : ''}
      ${pbtn('net-open', 'Open', 'gold')}
      ${pbtn('net-back', 'Back')}`, ui.showTitle);
    document.getElementById('netKey').onkeydown = (e) => { if (e.key === 'Enter') actions['net-open'](); };
  }

  // ---------------------------------------------------------- the waiting room
  function chair(i) {
    const s = room.seats[i];
    const who = s.type === 'empty' ? null : i === 0 ? t('you') : esc(s.name) + (s.off ? ' (' + t('n_away') + ')' : '');
    const where = i === 2 ? t('n_partner') : '';
    const inner = who ? `<div class="pbtn info ${i === 0 ? 'me' : ''}">${who}</div>`
      : room.kind === 'family' ? `<button class="pbtn" data-act="net-sit" data-v="${i}">${t('n_sit')}</button>`
        : `<div class="pbtn info empty">${t('n_empty')}</div>`;
    return `<div class="chair c${i}">${inner}${where ? `<small>${where}</small>` : ''}</div>`;
  }
  function roomScreen() {
    const family = room.kind === 'family';
    const host = room.seats[0].host;
    screen(family ? t('n_familyTable') : t('n_waiting'), `
      ${family ? `<div class="code">${[...room.code].map((d) => `<b>${d}</b>`).join('')}</div>${note(t('n_codeShare'))}` : ''}
      <div class="chairs">${[2, 1, 3, 0].map(chair).join('')}</div>
      ${family ? (host ? pbtn('net-start', t('n_start'), 'gold') : note(t('n_hostWait')))
        : note(`<span id="netFill">${fillText()}</span>`)}
      ${pbtn('net-leave', t('n_leave'))}`, leave, false);
  }
  const fillText = () => t('n_fill', Math.max(1, Math.ceil((until - Date.now()) / 1000)));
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
      // a pass that no longer works (the code was typed on another device since) is forgotten
      if (m.why === 'sub') { if (query.pass) { write(PASS, null); taken = true; } return subscribeScreen(ui.showTitle); }
      // a wrong table number goes straight back to the number pad
      if (m.why === 'nocode' && query.mode === 'family-join') { code = ''; codeWhy = t('n_nocode'); return codeScreen(); }
      if (!was) ui.showTitle();
      return messageScreen(t({ full: 'n_full', nocode: 'n_nocode' }[m.why] || 'n_gone'), String(query.mode).startsWith('family') ? t('playFamily') : t('n_online'));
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
  const findPublic = () => find({ mode: 'public', ...proof() }, t('n_online'));
  const hostFamily = () => find({ mode: 'family-new', ...proof(), name: read(NAME) || '' }, t('playFamily'));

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
    'net-family'() { familyScreen(); },
    'net-back'() { (back || ui.showTitle)(); },
    'net-subscribe'(el) { subscribe(el.dataset.v); (then || ui.showTitle)(); },
    'net-account'() { accountScreen(); },
    'net-resume'() { subscribeScreen(accountScreen); },
    'net-cancel'() { cancelScreen(); },
    'net-cancel-yes'() { write(SUB, { ...read(SUB), cancelled: Date.now() }); accountScreen(); },
    'net-find'() { findPublic(); },
    'net-host'() { typedName(); if (!subState().active) return subscribeScreen(hostFamily); hostFamily(); },
    'net-join'() { typedName(); code = ''; codeWhy = ''; codeScreen(); },
    'net-key'(el) {
      code = press(code, el.dataset.v, 4);
      if (code.length < 4) return codeScreen();
      find({ mode: 'family-join', code, name: read(NAME) || '' }, t('playFamily'));
    },
    'net-gift'() { gift = ''; giftWhy = ''; giftScreen(); },
    'net-gift-key'(el) {
      if (gift.length === 8 && el.dataset.v !== 'x') return; // being checked
      gift = press(gift, el.dataset.v, 8); // the message stays, so the keys do not move under a finger
      giftScreen();
      if (gift.length === 8) redeem();
    },
    'net-open'() {
      key = document.getElementById('netKey').value.trim();
      if (key) makerScreen(); else passScreen('empty');
    },
    async 'net-make'() { made = (await codeApi('new', null, key)).code || ''; makerScreen(); },
    'net-copy'(el) {
      // the press always changes the button, whether the copy worked or not
      const done = (ok) => {
        el.textContent = ok ? 'Copied' : 'Could not copy: write it down';
        // grey while it says Copied, so it does not look like something left to press
        if (ok) { el.disabled = true; setTimeout(() => { el.disabled = false; el.textContent = 'Copy the code'; }, 2000); }
      };
      (navigator.clipboard?.writeText(made) || Promise.reject()).then(() => done(true), () => {
        const box = Object.assign(document.createElement('textarea'), { value: made });
        document.body.append(box); box.select();
        done(document.execCommand('copy')); box.remove();
      });
    },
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
    if (new URLSearchParams(location.search).has('codes')) return makerScreen();
    const seat = read(SEAT);
    if (seat) return connect({ mode: 'rejoin', ...seat });
  }

  return {
    actions, start, send, askLeave, leave,
    refresh() { if (room) roomScreen(); },
    goBack() { actions['net-back'](); },
  };
}
