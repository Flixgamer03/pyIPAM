/* pyIPAM – frontend (vanilla JS, no external dependencies). UI language: German, English via static/en.json. */
'use strict';
(() => {
  // ================================================================== Basics
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const state = {
    user: null, csrf: '', version: '', xlsx: false, statuses: {}, rangeColors: {}, mapMax: 4096, scanMax: 1024,
    subnets: [], sections: [], vlans: [],
    collapsed: load('ipam.collapsed', {}),
  };
  let cur = null;      // currently open subnet
  let logState = null; // change log view state

  function load(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }
  function save(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } }

  // ================================================================== Language
  // The German texts are the keys, static/en.json maps them to English. "Text|context" tells apart
  // texts that are the same in German only; the part after | is never shown.
  const lang = load('ipam.lang', 'de') === 'en' ? 'en' : 'de';
  const locale = lang === 'en' ? 'en-GB' : 'de-DE';
  let dict = { ui: {}, server: {} };
  let patterns = [];
  const fill = (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => v[k] ?? m);
  const tr = (s, v = {}) => fill(dict.ui[s] ?? s.split('|')[0], v);

  // Server texts (errors, change log) arrive in German, {msg} in a pattern is another server text.
  function trServer(s) {
    if (dict.server[s]) return dict.server[s];
    for (const [re, en] of patterns) {
      const g = re.exec(s)?.groups;
      if (g) return fill(en, g.msg === undefined ? g : { ...g, msg: trServer(g.msg) });
    }
    return dict.ui[s] ?? s;
  }

  async function loadLang(version) {
    document.documentElement.lang = lang;
    if (lang === 'de' || patterns.length) return;
    try { dict = await api('GET', `static/en.json?v=${version}`); } catch { return; } // stay with German
    // Patterns that start with a fixed text go first, "Zeile {n}: {msg}" has to win over "{ip} liegt nicht in {net}"
    const texts = Object.entries(dict.server).filter(([de]) => de.includes('{')).sort(([a], [b]) => a.startsWith('{') - b.startsWith('{'));
    patterns = texts.map(([de, en]) => [
      new RegExp(`^${de.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{(\w+)\}/g, '(?<$1>.*?)')}$`, 's'), en]);
  }

  const otherLang = lang === 'en' ? 'Deutsch' : 'English'; // each language is offered in its own words
  function switchLang() { save('ipam.lang', lang === 'en' ? 'de' : 'en'); location.reload(); }
  const exportUrl = (path) => `api/export/${path}${lang === 'en' ? `${path.includes('?') ? '&' : '?'}lang=en` : ''}`;

  const roleLabels = () => ({ admin: tr('Administrator'), editor: tr('Bearbeiter'), viewer: tr('Nur lesen') });
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const STATUS_COLOR = { active: 'var(--st-active)', reserved: 'var(--st-reserved)', dhcp: 'var(--st-dhcp)', offline: 'var(--st-offline)' };
  const canEdit = () => state.user && (state.user.role === 'admin' || state.user.role === 'editor');
  const isAdmin = () => state.user && state.user.role === 'admin';

  const ICONS = {
    plus: '<path d="M12 5v14M5 12h14"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    grid: '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
    layers: '<path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 13 9 5 9-5"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    sliders: '<path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/>',
    logout: '<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3"/><path d="m10 17-5-5 5-5"/><path d="M5 12h11"/>',
    moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z"/>',
    glass: '<rect x="3" y="3" width="18" height="18" rx="6"/><path d="M7 10q0-3 3-3m4 10q3 0 3-3"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    download: '<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/>',
    upload: '<path d="M12 16V4"/><path d="m7 9 5-5 5 5"/><path d="M5 21h14"/>',
    edit: '<path d="M4 20h4L19 9l-4-4L4 16v4Z"/><path d="m13.5 6.5 4 4"/>',
    trash: '<path d="M4 7h16"/><path d="M10 11v6M14 11v6"/><path d="m6 7 1 13h10l1-13"/><path d="M9 7V4h6v3"/>',
    more: '<circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/>',
    radar: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/><path d="m12 12 6-6"/>',
    x: '<path d="M18 6 6 18M6 6l12 12"/>',
    chev: '<path d="m6 9 6 6 6-6"/>',
    check: '<path d="m5 12 5 5 9-10"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a14 14 0 0 1 0 18 14 14 0 0 1 0-18Z"/>',
    menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
    key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 9-9M17 6l3 3"/>',
    network: '<rect x="9" y="3" width="6" height="5" rx="1"/><rect x="3" y="16" width="6" height="5" rx="1"/><rect x="15" y="16" width="6" height="5" rx="1"/><path d="M12 8v4M6 16v-2h12v2"/>',
    copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/>',
    users: '<circle cx="9" cy="8" r="4"/><path d="M2 21a7 7 0 0 1 14 0"/><path d="M16 4a4 4 0 0 1 0 8M22 21a7 7 0 0 0-4-6.3"/>',
    db: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5"/><path d="M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
    folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
    next: '<path d="M4 12h14m-6-6 6 6-6 6m9-14v16"/>',
    file: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9Z"/><path d="M14 3v6h6"/>',
    sheet: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M3 15h18M9 3v18"/>',
    alert: '<path d="M12 3 2 20h20L12 3Z"/><path d="M12 10v4M12 17h.01"/>',
    split: '<path d="M4 4h16v16H4z"/><path d="M12 4v16M4 12h8"/>',
    restore: '<path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/>',
  };
  const icon = (n, cls = '') => `<svg class="i ${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n] || ''}</svg>`;

  const fmtDate = (iso) => (iso ? new Date(iso).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }) : '–');
  const fmtNum = (n) => Number(n).toLocaleString(locale);
  const fmtPct = (n) => (lang === 'en' ? `${n}%` : `${String(n).replace('.', ',')} %`);
  function ago(iso) {
    if (!iso) return '–';
    const s = (Date.now() - new Date(iso).getTime()) / 1000;
    if (s < 60) return tr('gerade eben');
    if (s < 3600) return tr('vor {n} Min.', { n: Math.floor(s / 60) });
    if (s < 86400) return tr('vor {n} Std.', { n: Math.floor(s / 3600) });
    if (s < 86400 * 7) return tr('vor {n} Tg.', { n: Math.floor(s / 86400) });
    return fmtDate(iso);
  }
  function capLabel(sub) {
    const c = String(sub.capacity);
    return c.length > 10 ? `2^${(sub.version === 4 ? 32 : 128) - sub.prefix}` : fmtNum(c);
  }
  const barCls = (p) => (p >= 90 ? 'crit' : p >= 75 ? 'warn' : '');
  const intToIp = (n) => [Math.floor(n / 16777216) % 256, Math.floor(n / 65536) % 256, Math.floor(n / 256) % 256, n % 256].join('.');
  const ipToInt = (s) => s.split('.').reduce((a, o) => a * 256 + Number(o), 0);

  // ================================================================== API
  let relogin = null; // one login dialog for all requests that fail at the same time
  async function api(method, url, data, again = true) {
    const opt = { method, headers: {}, credentials: 'same-origin' };
    if (method !== 'GET') opt.headers['X-CSRF-Token'] = state.csrf;
    if (data !== undefined) {
      opt.headers['Content-Type'] = 'application/json';
      opt.body = JSON.stringify(data);
    }
    let r;
    try { r = await fetch(url, opt); } catch { throw new Error(tr('Server nicht erreichbar')); }
    let j = null;
    try { j = await r.json(); } catch { /* not a JSON response */ }
    if ((r.status === 401 || r.status === 403) && again && state.user && !/^api\/(session|login|logout|me)/.test(url)) {
      const s = await api('GET', 'api/session');
      const fresh = s.csrf !== state.csrf;
      state.csrf = s.csrf;
      if (!s.user) await (relogin ??= loginModal().finally(() => { relogin = null; }));
      if (!s.user || fresh) return api(method, url, data, false);
    }
    if ((r.status === 409 || r.status === 404) && data?.updated_at && cur && location.hash.startsWith(`#/subnet/${cur.id}`)) {
      reloadSubnet().catch(() => {}); // someone else was faster: show their state behind the open dialog
    }
    if (!r.ok) throw new Error(j && j.error ? trServer(j.error) : tr('Fehler {code}', { code: r.status }));
    return j;
  }

  // For the page itself: once the user has moved on, a late answer never arrives (and cannot overwrite the new page)
  let page = 0;
  async function pageGet(url) {
    const mine = page;
    try { return await api('GET', url); } finally { if (mine !== page) await new Promise(() => {}); }
  }

  // ================================================================== UI building blocks
  function toast(msg, type = 'ok') {
    const el = document.createElement('div');
    el.className = `toast ${type === 'err' ? 'err' : ''}`;
    el.innerHTML = `${icon(type === 'err' ? 'alert' : 'check')}<span>${esc(msg)}</span>`;
    const box = $('#toasts');
    box.appendChild(el);
    if (box.showPopover) { // top layer again, above an open dialog (Firefox before 125 does not have it)
      if (box.matches(':popover-open')) box.hidePopover();
      box.showPopover();
    }
    setTimeout(() => { el.style.opacity = '0'; }, type === 'err' ? 5000 : 2600);
    setTimeout(() => el.remove(), type === 'err' ? 5400 : 3000);
  }

  let fieldId = 0;
  function linkLabels(root) {
    $$('.field', root).forEach((f) => {
      const [label, group, input] = [$('label', f), $('.segmented', f), $('input, select, textarea', f)];
      if (group) { group.setAttribute('role', 'radiogroup'); group.setAttribute('aria-label', label.textContent); } else { input.id ||= `f${++fieldId}`; label.htmlFor = input.id; }
    });
  }

  function openModal({ title, sub = '', size = '', body, onMount, onClose }) {
    const el = document.createElement('dialog');
    el.className = `modal ${size}`;
    el.setAttribute('aria-label', title);
    el.innerHTML = `<div class="modal-head"><div><h3>${esc(title)}</h3>${sub ? `<div class="sub">${sub}</div>` : ''}</div>
      <button type="button" class="btn ghost icon sm x" data-close title="${tr('Schließen')}">${icon('x')}</button></div>${body}`;
    $('#modal-root').appendChild(el);
    const m = { el, close: () => el.close() };
    // A click beside the dialog closes it. It has to start there too: selecting text can end outside.
    const beside = (e) => { const r = el.getBoundingClientRect(); return e.target === el && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom); };
    let typed = false;
    let started = false;
    el.addEventListener('input', () => { typed = true; });
    el.addEventListener('pointerdown', (e) => { started = beside(e); });
    el.addEventListener('click', async (e) => {
      if (e.target.closest('[data-close]')) el.close();
      else if (started && beside(e) && (!typed || await confirmBox({ title: tr('Eingaben verwerfen?'), text: tr('Du hast etwas eingetragen, das noch nicht gespeichert ist.'), ok: tr('Verwerfen') }))) el.close();
    });
    el.addEventListener('close', () => { setTimeout(() => el.remove(), 140); onClose && onClose(); }); // stays for the fade out
    linkLabels(el);
    onMount && onMount(m);
    el.showModal();
    return m;
  }

  function formModal({ title, sub, size, fields, submit = tr('Speichern'), danger = false, left = '', onSubmit, onMount, onClose }) {
    const body = `<form novalidate autocomplete="off"><div class="modal-body"><div class="err hidden"></div>${fields}</div>
      <div class="modal-foot">${left ? `<div class="left">${left}</div>` : ''}
      <button type="button" class="btn" data-close ${danger ? 'autofocus' : ''}>${submit ? tr('Abbrechen') : tr('Schließen')}</button>
      ${submit ? `<button type="submit" class="btn ${danger ? 'solid-danger' : 'primary'}">${esc(submit)}</button>` : ''}</div></form>`;
    const modal = openModal({
      title, sub, size, body, onClose,
      onMount: (m) => {
        const form = m.el.querySelector('form');
        m.form = form;
        m.error = (msg) => { const e = form.querySelector('.err'); e.textContent = msg || ''; e.classList.toggle('hidden', !msg); };
        form.addEventListener('submit', async (ev) => {
          ev.preventDefault();
          const btn = form.querySelector('[type=submit]') || {};
          if (btn.disabled) return;
          btn.disabled = true;
          m.error('');
          try {
            const res = await onSubmit(Object.fromEntries(new FormData(form)), m);
            if (res !== false) m.close();
          } catch (e) { m.error(e.message); } finally { btn.disabled = false; }
        });
        onMount && onMount(m);
      },
    });
    const f = $('input[autofocus]', modal.form) || $('input:not([type=hidden]):not([type=radio]):not([type=checkbox]), select, textarea', modal.form);
    if (f) { f.focus(); if (f.select && f.value) f.select(); }
    return modal;
  }

  function confirmBox({ title, text, ok = tr('Löschen'), danger = true }) {
    return new Promise((resolve) => {
      let done = false;
      formModal({
        title, size: 'sm', fields: `<p style="margin:0 0 8px;color:var(--text-2)">${text}</p>`, submit: ok, danger,
        onSubmit: () => { done = true; resolve(true); },
        onClose: () => { if (!done) resolve(false); },
      });
    });
  }

  // The session has ended while a dialog was open: sign in on top of it, nothing that was typed gets lost
  function loginModal() {
    return new Promise((resolve, reject) => {
      formModal({
        title: tr('Bitte erneut anmelden'), sub: tr('Die Sitzung ist abgelaufen. Deine Eingaben bleiben erhalten.'), size: 'sm', submit: tr('Anmelden'),
        fields: `<div class="field"><label>${tr('Benutzername')}</label><input class="input" name="username" autocomplete="username" value="${esc(state.user.username)}" readonly></div>
          <div class="field"><label>${tr('Passwort')}</label><input class="input" type="password" name="password" autocomplete="current-password" autofocus></div>`,
        onSubmit: async (f) => { const s = await api('POST', 'api/login', f); Object.assign(state, { csrf: s.csrf, user: s.user }); resolve(); },
        onClose: () => reject(new Error(tr('Bitte erneut anmelden'))),
      });
    });
  }

  function infoModal(title, html) {
    openModal({ title, size: 'sm', body: `<div class="modal-body">${html}</div><div class="modal-foot"><button class="btn primary" data-close>${tr('OK')}</button></div>` });
  }

  function closeMenus() { $$('.dd-menu').forEach((m) => m.remove()); }
  function openMenu(anchor, items, opts = {}) {
    const open = anchor.parentElement.querySelector('.dd-menu');
    closeMenus();
    if (open) return; // toggle
    const m = document.createElement('div');
    m.className = `dd-menu${opts.up ? ' up' : ''}`;
    m.innerHTML = items.filter(Boolean).map((it, i) => {
      if (it.sep) return '<hr>';
      if (it.lbl) return `<div class="lbl">${esc(it.lbl)}</div>`;
      const inner = `${icon(it.icon || 'file')}<span>${esc(it.label)}</span>${it.small ? `<small>${esc(it.small)}</small>` : ''}`;
      if (it.href) return `<a href="${esc(it.href)}" ${it.download ? 'download' : ''} data-i="${i}">${inner}</a>`;
      const pressed = it.pressed == null ? '' : ` aria-pressed="${it.pressed}"`;
      return `<button type="button" data-i="${i}" class="${it.danger ? 'danger' : ''}"${pressed}>${inner}${it.pressed ? icon('check') : ''}</button>`;
    }).join('');
    const list = items.filter(Boolean);
    m.addEventListener('click', (e) => {
      const el = e.target.closest('[data-i]');
      if (!el) return;
      const it = list[+el.dataset.i];
      if (it.onClick) { e.preventDefault(); it.onClick(); }
      setTimeout(closeMenus, 0);
    });
    anchor.parentElement.appendChild(m);
    const rect = m.getBoundingClientRect();
    const trigger = anchor.getBoundingClientRect();
    const above = opts.up || (rect.bottom > innerHeight && trigger.top > innerHeight - trigger.bottom);
    m.classList.toggle('up', !!above);
    m.style.maxHeight = `${(above ? trigger.top : innerHeight - trigger.bottom) - 16}px`;
    // Measure the full width even while the menu scales from its right edge.
    const left = m.getBoundingClientRect().right - m.offsetWidth;
    if (left < 8) m.style.right = `${left - 8}px`;
  }
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.dd')) closeMenus();
    if (!e.target.closest('.search')) hideSearch();
  });

  async function copyText(t) {
    try {
      await navigator.clipboard.writeText(t);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = t; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); } catch { /* ignore */ }
      ta.remove();
    }
    toast(tr('„{v}“ kopiert', { v: t }));
  }

  async function readFileText(file) {
    const buf = await file.arrayBuffer();
    try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { return new TextDecoder('windows-1252').decode(buf); }
  }

  function setTitle(t) { document.title = t ? `${t} · pyIPAM` : 'pyIPAM'; }

  // ================================================================== Boot & login
  const appEl = $('#app');

  async function boot() {
    const s = await api('GET', 'api/session').catch((e) => {
      appEl.innerHTML = `<div class="auth"><div class="auth-card"><h1>${tr('Keine Verbindung')}</h1><p>${esc(e.message)}</p><button class="btn primary" id="retry">${tr('Erneut versuchen')}</button></div></div>`;
      $('#retry').addEventListener('click', () => location.reload());
      return null;
    });
    if (!s) return;
    await loadLang(s.version);
    const labels = (o) => Object.fromEntries(Object.entries(o).map(([k, l]) => [k, tr(l)]));
    Object.assign(state, { csrf: s.csrf, version: s.version, xlsx: s.xlsx, statuses: labels(s.statuses), rangeColors: labels(s.range_colors), mapMax: s.map_max, scanMax: s.scan_max, user: s.user });
    if (!s.user) return renderAuth(s.setup_required);
    renderShell();
    await refreshMeta();
    route();
  }

  function renderAuth(setup) {
    stopRack?.();
    setTitle(setup ? tr('Einrichtung') : tr('Anmelden'));
    appEl.innerHTML = `<div class="auth"><form class="auth-card" id="auth-form" novalidate>
      <div class="brand"><img class="logo" src="static/favicon.svg?v=${esc(state.version)}" alt="">pyIPAM</div>
      <h1>${setup ? tr('pyIPAM einrichten') : tr('Anmelden')}</h1>
      <p>${setup ? tr('Lege den ersten Administrator an. Der Zugang wird lokal gespeichert und funktioniert unabhängig von SSO.') : tr('Verwende dein lokales Konto')}</p>
      <div class="err hidden"></div>
      <div class="field"><label>${tr('Benutzername')}</label><input class="input" name="username" autocomplete="username" required ${setup ? 'value="admin"' : ''}></div>
      <div class="field"><label>${tr('Passwort')}</label><input class="input" type="password" name="password" autocomplete="${setup ? 'new-password' : 'current-password'}" required></div>
      ${setup ? `<div class="field"><label>${tr('Passwort wiederholen')}</label><input class="input" type="password" name="password2" autocomplete="new-password" required><span class="hint">${tr('Mindestens 8 Zeichen')}</span></div>` : ''}
      <button class="btn primary" type="submit">${setup ? tr('Admin anlegen & starten') : tr('Anmelden')}</button>
      <div class="auth-foot"><span>v${esc(state.version)}</span><a href="#" id="lang-link">${icon('globe')} ${otherLang}</a></div>
    </form><img class="lead" src="static/plug.svg?v=${esc(state.version)}" alt=""></div>`;
    $('#lang-link').addEventListener('click', (e) => { e.preventDefault(); switchLang(); });
    const f = $('#auth-form');
    linkLabels(f);
    (setup ? f.password : f.username).focus();
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = $('.err', f);
      const btn = $('button[type=submit]', f);
      err.classList.add('hidden');
      const d = Object.fromEntries(new FormData(f));
      try {
        if (setup && d.password !== d.password2) throw new Error(tr('Passwörter stimmen nicht überein'));
        btn.disabled = true;
        const s = await api('POST', setup ? 'api/setup' : 'api/login', { username: d.username, password: d.password });
        state.csrf = s.csrf;
        state.user = s.user;
        renderShell();
        await refreshMeta();
        route();
      } catch (ex) {
        err.textContent = ex.message;
        err.classList.remove('hidden');
        const plug = $('.lead');
        plug.classList.remove('refused'); void plug.offsetWidth; plug.classList.add('refused');
        f.password.select();
      } finally { btn.disabled = false; }
    });
  }

  async function logout() {
    const r = await api('POST', 'api/logout', {});
    state.csrf = r.csrf;
    state.user = null;
    cur = null;
    location.hash = '#/';
    renderAuth(false);
  }

  // ================================================================== Shell
  function renderShell() {
    stopRack?.();
    const u = state.user;
    const theme = document.documentElement.getAttribute('data-theme');
    appEl.innerHTML = `<div class="shell" id="shell">
      <aside class="sidebar">
        <div class="brand"><img class="logo" src="static/favicon.svg?v=${esc(state.version)}" alt=""> pyIPAM <small>v${esc(state.version)}</small></div>
        <nav class="nav" id="nav">
          <a href="#/" data-nav="dash">${icon('grid')} ${tr('Übersicht')}</a>
          <a href="#/vlans" data-nav="vlans">${icon('layers')} ${tr('VLANs')}</a>
          <a href="#/log" data-nav="log">${icon('clock')} ${tr('Änderungsprotokoll')}</a>
          ${canEdit() ? `<a href="#/admin" data-nav="admin">${icon('sliders')} ${tr('Verwaltung')}</a>` : ''}
        </nav>
        <div class="side-head"><span>${tr('Subnetze')}</span>${canEdit() ? `<button class="btn ghost icon sm" data-act="new-subnet" title="${tr('Subnetz anlegen')}">${icon('plus')}</button>` : ''}</div>
        <div class="tree" id="tree"></div>
        <div class="side-foot">
          <div class="avatar">${esc(u.username.slice(0, 1).toUpperCase())}</div>
          <div class="who"><b>${esc(u.username)}</b><span>${esc(roleLabels()[u.role] || u.role)}</span></div>
          <button class="btn ghost icon sm" id="theme-btn" title="${tr('Hell / Dunkel')}">${icon(theme === 'dark' ? 'sun' : 'moon')}</button>
          <div class="dd"><button class="btn ghost icon sm" id="user-menu" title="${tr('Konto')}">${icon('more')}</button></div>
        </div>
      </aside>
      <div class="main">
        <header class="topbar">
          <button class="btn ghost icon menu-btn" id="menu-btn" title="${tr('Menü')}">${icon('menu')}</button>
          <div class="search">${icon('search')}<input id="q" aria-label="${tr('Suche')}" placeholder="${tr('IP, Hostname, MAC oder Netz')}" autocomplete="off" spellcheck="false"><kbd>/</kbd>
            <div class="search-results hidden" id="qres"></div></div>
          <div class="spacer"></div>
          <div class="dd"><button class="btn" id="export-all" title="${tr('Export')}">${icon('download')} <span class="long">${tr('Export')}</span></button></div>
        </header>
        <section class="view" id="view"></section>
      </div>
    </div>`;

    $('#theme-btn').addEventListener('click', (e) => {
      const btn = e.currentTarget;
      const root = document.documentElement;
      const t = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      const apply = () => { root.setAttribute('data-theme', t); btn.innerHTML = icon(t === 'dark' ? 'sun' : 'moon'); };
      try { localStorage.setItem('ipam.theme', t); } catch { /* ignore */ }
      if (!document.startViewTransition || reduced.matches) { apply(); return; }
      const r = btn.getBoundingClientRect(); // the new theme spreads from the button
      root.style.setProperty('--x', `${r.x + r.width / 2}px`);
      root.style.setProperty('--y', `${r.y + r.height / 2}px`);
      document.startViewTransition(apply);
    });
    $('#user-menu').addEventListener('click', (e) => openMenu(e.currentTarget, [
      { lbl: u.username },
      { label: tr('Passwort ändern'), icon: 'key', onClick: passwordModal },
      { label: otherLang, icon: 'globe', onClick: switchLang },
      { label: tr('Glas-Optik'), icon: 'glass', pressed: document.documentElement.hasAttribute('data-glass'), onClick: () => {
        save('ipam.glass', document.documentElement.toggleAttribute('data-glass') ? 1 : 0);
        $('#user-menu').focus();
      } },
      { sep: true },
      { label: tr('Abmelden'), icon: 'logout', onClick: logout, danger: true },
    ], { up: true }));
    $('#export-all').addEventListener('click', (e) => openMenu(e.currentTarget, [
      { lbl: tr('Alle Netze exportieren') },
      state.xlsx && { label: 'Excel (.xlsx)', small: tr('ein Blatt pro Netz'), icon: 'sheet', href: exportUrl('all?format=xlsx'), download: true },
      state.xlsx && { label: tr('Excel inkl. freier IPs'), small: tr('Offline-Liste'), icon: 'sheet', href: exportUrl('all?format=xlsx&free=1'), download: true },
      { label: tr('CSV (Excel, Semikolon)'), icon: 'file', href: exportUrl('all'), download: true },
      { label: tr('CSV inkl. freier IPs'), icon: 'file', href: exportUrl('all?free=1'), download: true },
      isAdmin() && { sep: true },
      isAdmin() && { lbl: tr('Vollständige Sicherung') },
      isAdmin() && { label: tr('JSON-Backup'), small: tr('wiederherstellbar'), icon: 'db', href: 'api/backup/json', download: true },
      isAdmin() && { label: tr('SQLite-Datenbank'), icon: 'db', href: 'api/backup/db', download: true },
    ]));
    $('#menu-btn').addEventListener('click', () => {
      if ($('#shell').classList.toggle('nav-open')) $('#nav a').focus();
    });
    $('#shell').addEventListener('click', (e) => { if (e.target.id === 'shell' || e.target.closest('.sidebar a')) $('#shell').classList.remove('nav-open'); });
    $('#tree').addEventListener('click', (e) => {
      const h = e.target.closest('.tree-sec-head');
      if (!h) return;
      const id = h.dataset.sec;
      state.collapsed[id] = !state.collapsed[id];
      save('ipam.collapsed', state.collapsed);
      h.setAttribute('aria-expanded', !state.collapsed[id]);
      h.parentElement.classList.toggle('collapsed', state.collapsed[id]);
      h.parentElement.classList.add('toggled');
    });

    const view = $('#view');
    view.addEventListener('click', onViewClick);
    view.addEventListener('input', onViewInput);
    view.addEventListener('change', onViewChange);
    view.addEventListener('mouseover', (e) => { const t = e.target.closest('.tile'); if (t || !e.target.closest('.panel')) showTile(t); });
    view.addEventListener('mouseleave', () => showTile(null));
    view.addEventListener('focusin', (e) => { if (e.target.matches('.tile:focus-visible')) showTile(e.target); });
    view.addEventListener('focusout', (e) => { if (e.target.matches('.tile')) showTile(null); });
    view.addEventListener('keydown', onTileKey);
    $('.sidebar').addEventListener('click', onViewClick);
    setupSearch();
  }

  async function refreshMeta() {
    const [subnets, sections, vlans] = await Promise.all([api('GET', 'api/subnets'), api('GET', 'api/sections'), api('GET', 'api/vlans')]);
    Object.assign(state, { subnets, sections, vlans });
    renderTree();
  }

  function renderTree() {
    const tree = $('#tree');
    if (!tree) return;
    const activeId = cur ? cur.id : null;
    const html = state.sections.map((sec) => {
      const items = state.subnets.filter((s) => s.section_id === sec.id);
      const kids = (pid) => items.filter((s) => s.parent_id === pid);
      const out = [];
      const walk = (pid, depth) => kids(pid).forEach((s) => {
        out.push(`<a class="tree-item depth-${Math.min(depth, 4)} ${s.id === activeId ? 'active' : ''}" href="#/subnet/${s.id}" title="${esc(s.cidr)} ${esc(s.name)}">
          <span class="cidr">${esc(s.cidr)}</span><span class="pct">${s.version === 4 ? fmtPct(Math.round(s.usage)) : fmtNum(s.used)}</span>
          ${s.name ? `<span class="tname">${esc(s.name)}</span>` : ''}</a>`);
        walk(s.id, depth + 1);
      });
      walk(null, 0);
      return `<div class="tree-section ${state.collapsed[sec.id] ? 'collapsed' : ''}">
        <button class="tree-sec-head" aria-expanded="${!state.collapsed[sec.id]}" data-sec="${sec.id}">${icon('chev', 'chev')}${icon('folder')} ${esc(sec.name)}<span class="count">${items.length}</span></button>
        <div class="tree-items">${out.join('') || `<div class="tree-empty">${tr('Noch keine Subnetze')}</div>`}</div></div>`;
    }).join('');
    tree.innerHTML = html;
  }

  function markNav(key) {
    $$('#nav a').forEach((a) => a.classList.toggle('active', a.dataset.nav === key));
    $$('.tree-item').forEach((a) => a.classList.toggle('active', key === 'subnet' && cur && a.getAttribute('href') === `#/subnet/${cur.id}`));
  }

  // ================================================================== Router
  let freshTimer = null;
  async function route() {
    stopRack?.();
    if (!state.user) return;
    page++;
    clearTimeout(filterTimer);
    clearTimeout(logState?.timer);
    $$('dialog').forEach((d) => d.close());
    const h = location.hash.replace(/^#/, '') || '/';
    const [path, qs] = h.split('?');
    const parts = path.split('/').filter(Boolean);
    const params = new URLSearchParams(qs || '');
    const view = $('#view');
    closeMenus();
    view.classList.add('fresh'); // entrances play once per page, not after every save
    clearTimeout(freshTimer);
    try {
      if (!parts.length) { markNav('dash'); cur = null; await viewDashboard(); }
      else if (parts[0] === 'subnet') { await viewSubnet(Number(parts[1]), params); markNav('subnet'); }
      else if (parts[0] === 'vlans') { markNav('vlans'); cur = null; await viewVlans(); }
      else if (parts[0] === 'log') { markNav('log'); cur = null; await viewLog(); }
      else if (parts[0] === 'admin') { markNav('admin'); cur = null; await viewAdmin(parts[1] || (isAdmin() ? 'users' : 'sections')); }
      else { view.innerHTML = emptyState('alert', tr('Seite nicht gefunden')); }
    } catch (e) {
      view.innerHTML = `<div class="card"><div class="empty-state">${icon('alert')}<div>${esc(e.message)}</div><p><a href="#/">${tr('Zur Übersicht')}</a></p></div></div>`;
    }
    if (!$('#addr-table .flash')) window.scrollTo(0, 0);
    freshTimer = setTimeout(() => view.classList.remove('fresh'), 600);
  }
  window.addEventListener('hashchange', route);

  const emptyState = (ic, text, extra = '') => `<div class="empty-state">${icon(ic)}<div>${text}</div>${extra}</div>`;

  // ================================================================== Dashboard
  async function viewDashboard() {
    setTitle(tr('Übersicht'));
    const d = await pageGet('api/dashboard');
    const view = $('#view');
    if (!d.subnet_count) {
      view.innerHTML = `<div class="card"><div class="welcome">
        <img class="logo" src="static/favicon.svg?v=${esc(state.version)}" alt="" style="width:56px;height:56px;margin:0 auto">
        <h2>${tr("Los geht's")}</h2><p>${!canEdit() ? tr('Noch sind keine Netze eingetragen.') : tr('Lege dein erstes Subnetz an, z. B. {net}. Danach kannst du Adressen direkt in der Belegungskarte per Klick erfassen.', { net: '<span class="mono">192.0.2.0/24</span>' })}</p>
        ${canEdit() ? `<button class="btn primary" data-act="new-subnet">${icon('plus')} ${tr('Erstes Subnetz anlegen')}</button>` : ''}
      </div></div>`;
      return;
    }
    const pct = d.v4_capacity ? (d.v4_used * 100) / d.v4_capacity : 0;
    const total = d.address_count || 0;
    const single = d.subnet_count === 1; // ranking one net against itself says nothing
    const stack = Object.keys(state.statuses).map((k) => (total ? `<i style="width:${(d.status[k] * 100) / total}%;background:${STATUS_COLOR[k]}"></i>` : '')).join('');
    view.innerHTML = `
      <div class="page-head"><div class="titles"><h1>${tr('Übersicht')}</h1></div>
        <div class="actions">${canEdit() ? `<button class="btn primary" data-act="new-subnet">${icon('plus')} ${tr('Subnetz')}</button>` : ''}</div></div>
      <div class="overview">
        <div class="totals">
          <div class="k">${single ? esc(d.top[0].name || d.top[0].cidr) : tr('IPv4-Auslastung (Endnetze)')}</div>
          <div class="usage">${fmtPct(pct.toFixed(1))}</div>
          <div class="muted">${tr('{n} von {max} nutzbaren Adressen', { n: fmtNum(d.v4_used), max: fmtNum(d.v4_capacity) })}</div>
          <h2>${tr('Adressen nach Status')}</h2>
          <div class="bar stack">${stack}</div>
          <div class="status-legend">${Object.entries(state.statuses).map(([k, l]) =>
            `<div><i class="dot st-${k}"></i>${esc(l)}<b>${fmtNum(d.status[k] || 0)}</b></div>`).join('')}</div>
        </div>
        ${single && d.top[0].version === 4 ? switchHTML(d.top[0]) : rackHTML(d.top)}
      </div>
      <div class="${single ? '' : 'dash-grid'}">
        ${single ? '' : `<div class="card"><div class="card-head"><h2>${tr('Am stärksten ausgelastet')}</h2></div>
          ${d.top.map((s) => `<a class="util-row" aria-label="${esc(s.cidr)} ${esc(s.name || s.section_name)}, ${fmtPct(s.usage)}, ${tr('{n} / {max} belegt', { n: fmtNum(s.used), max: capLabel(s) })}" href="#/subnet/${s.id}">
            <div><div class="mono">${esc(s.cidr)}</div><div class="muted">${esc(s.name || s.section_name)}</div></div>
            <div class="bar ${barCls(s.usage)}" title="${fmtPct(s.usage)}"><i style="width:${s.usage}%"></i></div><div class="pct">${fmtNum(s.used)} / ${capLabel(s)}</div></a>`).join('')}
        </div>`}
        <div class="card"><div class="card-head"><h2>${tr('Letzte Änderungen')}</h2><span class="spacer"></span><a href="#/log">${tr('Alle anzeigen')}</a></div>
          <ul class="feed">${d.recent.slice(0, 6).map(feedItem).join('') || `<li class="muted">${tr('Noch keine Änderungen')}</li>`}</ul></div>
      </div>`;
    const stage = $('.rack-stage');
    const rows = $$('.util-row', view);
    $$('.bay', stage).forEach((bay, i) => {
      const row = rows[i];
      const sync = () => bay.classList.toggle('selected', !!row?.matches(':hover, :focus-visible') || bay.matches(':hover'));
      for (const event of ['pointerenter', 'pointerleave', 'focus', 'blur']) { row?.addEventListener(event, sync); bay.addEventListener(event, sync); }
    });
    observeRack(stage);
    if ($('.ports', stage)) lightPorts($('.ports', stage), d.top[0]).catch(() => {}); // decoration, the figures are already there
  }

  // One net: a single device with a port per address. Larger nets share a port between neighbours.
  const portCount = (net) => Math.min(256, 2 ** (32 - net.cidr.split('/')[1]));
  function switchHTML(net) {
    return `<div class="rack-stage" aria-hidden="true">
      <div class="rack">
        <div class="lid"></div><div class="side"></div>
        <div class="bays"><a class="bay switch" tabindex="-1" href="#/subnet/${net.id}" style="--slot:0">
          <span class="tag">${esc(net.cidr)}</span>
          <span class="ports">${Array.from({ length: portCount(net) }, (_, i) => `<i style="--c:${i % 32}"></i>`).join('')}</span>
        </a></div>
      </div>
    </div>`;
  }

  async function lightPorts(box, net) {
    const { addresses } = await pageGet(`api/subnets/${net.id}`);
    const [ip, prefix] = net.cidr.split('/');
    const perPort = 2 ** (32 - prefix) / portCount(net);
    addresses.forEach((a) => { box.children[Math.floor((ipToInt(a.ip) - ipToInt(ip)) / perPort)].className = a.status; });
  }

  // The segments are a usage gauge, not a sample of individual hosts.
  function rackHTML(nets) {
    return `<div class="rack-stage" aria-hidden="true">
      <div class="rack">
        <div class="lid"></div><div class="side"></div>
        <div class="bays">${nets.slice(0, 6).map((s, i) => `
          <a class="bay" tabindex="-1" href="#/subnet/${s.id}" style="--slot:${i}">
            <span class="tag">${esc(s.cidr)}</span>
            <span class="meter"><i style="width:${s.usage}%"></i></span>
            <span class="reading">${fmtPct(s.usage)}</span>
          </a>`).join('')}</div>
      </div>
    </div>`;
  }

  // Assemble once. Off screen, selection changes go straight to their final state.
  let stopRack;
  function observeRack(stage) {
    if (!window.IntersectionObserver) return;
    let first = true;
    let visible = false;
    function update() {
      const active = visible && !document.hidden && !reduced.matches;
      stage.classList.toggle('visible', active);
      if (!active) stage.classList.remove('assembling');
      else if (first) stage.classList.add('assembling');
      first = false;
    }
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      update();
    });
    document.addEventListener('visibilitychange', update);
    reduced.addEventListener('change', update);
    observer.observe(stage);
    stopRack = () => {
      observer.disconnect();
      document.removeEventListener('visibilitychange', update);
      reduced.removeEventListener('change', update);
      stopRack = null;
    };
  }

  function feedItem(r) {
    const ic = { create: 'plus', delete: 'trash', update: 'edit', scan: 'radar', import: 'upload', restore: 'restore' }[r.action] || 'clock';
    return `<li><div class="ic ${esc(r.action)}">${icon(ic)}</div><div><div>${esc(trServer(r.summary))}</div><div class="meta">${esc(r.username)} · ${ago(r.ts)}</div></div></li>`;
  }

  // ================================================================== Subnet view
  async function viewSubnet(id, params) {
    const d = await pageGet(`api/subnets/${id}`);
    const keep = cur && cur.id === id && !params.has('ip'); // a filter must not hide the hit
    cur = { id, d, filter: keep ? cur.filter : '', status: keep ? cur.status : '', sort: keep ? cur.sort : { k: 'ip', dir: 1 }, sel: new Set() };
    renderSubnet(params.get('ip'));
  }

  async function reloadSubnet() {
    if (!cur) return;
    const previous = cur.d.addresses;
    cur.d = await pageGet(`api/subnets/${cur.id}`);
    cur.sel.clear();
    renderSubnet(null, previous);
    refreshMeta();
  }

  function renderSubnet(highlightIp, previous) {
    const { subnet: s, calc: c, children, parents, map_enabled: mapOn, scan } = cur.d;
    setTitle(s.cidr);
    const used = s.used;
    const capNum = Number(s.capacity);
    const free = s.version === 4 ? capNum - used : null;
    const canScan = canEdit() && s.version === 4 && capNum <= state.scanMax;
    const crumbs = [`<span>${icon('folder')} ${esc(s.section_name)}</span>`, ...parents.map((p) => `<span>›</span><a href="#/subnet/${p.id}" class="mono">${esc(p.cidr)}</a>`)];
    const meta = [s.location && `${tr('Standort')}: ${esc(s.location)}`, s.dns && `DNS: <span class="mono">${esc(s.dns)}</span>`].filter(Boolean).join(' · ');

    $('#view').innerHTML = `
      <div class="page-head">
        <div class="titles">
          <div class="eyebrow">${crumbs.join(' ')}${s.vlan_number != null ? ` <span class="badge accent">VLAN ${esc(s.vlan_number)}${s.vlan_name ? ` · ${esc(s.vlan_name)}` : ''}</span>` : ''}</div>
          <h1><span class="mono">${esc(s.cidr)}</span>${s.name ? `<span class="sub">${esc(s.name)}</span>` : ''}</h1>
          ${s.description ? `<p class="desc">${esc(s.description)}</p>` : ''}
          ${meta ? `<p class="desc" style="font-size:13px">${meta}</p>` : ''}
        </div>
        <div class="actions">
          ${canEdit() ? `<button class="btn primary" data-act="add-address" title="${tr('Adresse manuell anlegen (Taste N)')}">${icon('plus')} ${tr('Adresse')}</button>` : ''}
          ${canScan ? `<button class="btn" data-act="scan" id="scan-btn" title="${tr('Alle Hosts per Ping prüfen')}">${icon('radar')} ${tr('Scan')}</button>` : ''}
          <div class="dd"><button class="btn" data-act="export-menu">${icon('download')} ${tr('Export')}</button></div>
          ${canEdit() ? `<div class="dd"><button class="btn icon" data-act="subnet-menu" title="${tr('Weitere Aktionen')}">${icon('more')}</button></div>` : ''}
        </div>
      </div>

      <div class="stats details">
        <button class="btn sm more-details" data-act="details" aria-expanded="false">${tr('Netzdetails')} ${icon('chev')}</button>
        <div class="stat wide"><div class="k">${tr('Belegung')}</div><div class="v">${fmtNum(used)} <span class="muted" style="font-size:14px;font-weight:500">${tr('von {n}', { n: capLabel(s) })}</span></div>
          <div class="s">${s.version === 4 ? tr('{free} frei · {pct} belegt', { free: fmtNum(free), pct: fmtPct(s.usage) }) : tr('IPv6-Netz')}</div>
          <div class="bar ${barCls(s.usage)}"><i style="width:${Math.max(s.usage, used ? 1 : 0)}%"></i></div></div>
        <div class="stat"><div class="k">${tr('Netzmaske')}</div><div class="v mono">${esc(c.netmask)}</div><div class="s">/${c.prefix}${c.wildcard !== '–' ? ` · Wildcard ${esc(c.wildcard)}` : ''}</div></div>
        <div class="stat"><div class="k">${tr('Gateway')}</div><div class="v mono">${esc(s.gateway || '–')}</div><div class="s">${s.version === 4 ? `Broadcast ${esc(c.broadcast)}` : '&nbsp;'}</div></div>
        <div class="stat"><div class="k">${tr('Hostbereich')}</div><div class="v mono" title="${esc(c.first)} – ${esc(c.last)}">${esc(c.first)}</div><div class="s mono">${tr('bis {ip}', { ip: esc(c.last) })}</div></div>
        ${s.version === 4 && capNum <= state.scanMax ? `<div class="stat"><div class="k">${tr('Letzter Scan')}</div><div class="v">${scan ? ago(scan.ts) : tr('noch nie')}</div>
          <div class="s">${scan ? tr('{n} Hosts online', { n: scan.alive.length }) : tr('Ping-Scan über „Scan“')}</div></div>` : ''}
      </div>

      ${children.length ? `<div class="card"><div class="card-head"><h2>${icon('split')} ${tr('Unternetze')} <span class="count">${children.length}</span></h2></div>
        <div class="card-body"><div class="children">${children.map((ch) => `<a class="child-card" href="#/subnet/${ch.id}">
          <div class="mono">${esc(ch.cidr)}</div><div class="muted">${esc(ch.name || '—')}${ch.vlan_number != null ? ` · VLAN ${esc(ch.vlan_number)}` : ''}</div>
          <div class="bar ${barCls(ch.usage)}"><i style="width:${ch.usage}%"></i></div><div class="muted" style="margin-top:8px">${tr('{n} / {max} belegt', { n: fmtNum(ch.used), max: capLabel(ch) })}</div></a>`).join('')}</div></div></div>` : ''}

      ${mapOn ? `<div class="card" id="map-card" tabindex="-1">
        <div class="card-head"><h2>${tr('Adressbelegung')}</h2>
          <span class="spacer"></span>
          <button class="btn sm" data-act="to-table">${icon('sheet')} ${tr('Zur Tabelle')}</button>
        </div>
        <div class="card-body">${rangesHTML()}<div class="panel"><div class="readout"></div>${hostmapHTML()}</div>
          <div class="legend">
            ${Object.entries(state.statuses).map(([k, l]) => `<span><i class="${k}"></i>${esc(l)}</span>`).join('')}
            <span><i class="gw"></i>${tr('Gateway')}</span>
            ${children.length ? `<span><i class="child"></i>${tr('Unternetz')}</span>` : ''}
            ${scan ? `<span><i class="found"></i>${tr('online, nicht erfasst')}</span>` : ''}
          </div>
        </div></div>`
        : `<div class="card"><div class="card-body faint">${rangesHTML()}${icon('grid')} ${tr('Die Belegungskarte wird für IPv4-Netze bis /20 angezeigt. Für dieses Netz nutze „+ Adresse“ bzw. „Nächste freie“.')}</div></div>`}

      <div class="card" id="addr-card" tabindex="-1">
        <div class="card-head">
          <h2>${tr('Adressen')} <span class="count" id="addr-count"></span></h2>
          ${mapOn ? `<button class="btn sm ghost" data-act="to-map" title="${tr('Zur Belegungskarte springen')}">${icon('grid')} ${tr('Zur Karte')}</button>` : ''}
          <span class="spacer"></span>
          <div class="toolbar">
            <div class="chips" id="status-chips"></div>
            <input class="input" data-act="addr-filter" aria-label="${tr('Filter')}" placeholder="${tr('Filtern…')}" value="${esc(cur.filter)}">
          </div>
        </div>
        <div id="bulkbar"></div>
        <div class="table-wrap" id="addr-table"></div>
      </div>
    `;
    renderAddrTable(highlightIp, previous && rows.n);
    if (mapOn) showTile(null);
    if (mapOn && !reduced.matches) {
      if (!previous && !highlightIp) $('.hm-block').classList.add('unfold');
      if (previous) {
        const old = new Map(previous.map((a) => [a.ip, a.status]));
        const changed = cur.d.addresses.filter((a) => old.get(a.ip) !== a.status);
        if (changed.length <= 8) changed.forEach((a) => $(`.tile[data-ip="${CSS.escape(a.ip)}"]`)?.classList.add('changed'));
      }
    }
    if (highlightIp) {
      const row = $(`#addr-table tr[data-ip="${CSS.escape(highlightIp)}"]`);
      if (row) { row.classList.add('flash'); row.scrollIntoView({ block: 'center' }); }
    }
  }

  function filteredAddresses() {
    const { addresses } = cur.d;
    const q = cur.filter.trim().toLowerCase();
    let list = addresses.filter((a) => (!cur.status || a.status === cur.status)
      && (!q || [a.ip, a.hostname, a.description, a.mac, a.owner, a.device_type, a.note].some((v) => (v || '').toLowerCase().includes(q))));
    const { k, dir } = cur.sort;
    const key = k === 'ip' ? 'ip_key' : k;
    const cmp = k === 'ip'
      ? (a, b) => (a.ip_key < b.ip_key ? -1 : a.ip_key > b.ip_key ? 1 : 0)
      : (a, b) => String(a[key] || '').localeCompare(String(b[key] || ''), lang, { numeric: true }) || (a.ip_key < b.ip_key ? -1 : 1);
    list = [...list].sort((a, b) => cmp(a, b) * dir);
    return list;
  }

  // A /20 can hold thousands of rows: draw what is needed now, the rest when the end comes near
  // shortcut: the browser's own search only finds drawn rows, the filter above the table finds all
  const CHUNK = 200;
  let rows = { list: [], draw: null, n: 0 };
  function showRows(until) {
    const body = $('#addr-table tbody');
    if (!body) return;
    const to = until === undefined ? rows.n + CHUNK : until === Infinity ? Infinity : rows.list.findIndex((a) => a.ip === until) + 1;
    if (to <= rows.n || rows.n >= rows.list.length) return;
    body.insertAdjacentHTML('beforeend', rows.list.slice(rows.n, to).map(rows.draw).join(''));
    rows.n = Math.min(to, rows.list.length);
    rowsEnd.disconnect();
    if (rows.n < rows.list.length) rowsEnd.observe(body.lastElementChild);
  }
  const rowsEnd = new IntersectionObserver((seen) => { if (seen.some((x) => x.isIntersecting)) showRows(); }, { rootMargin: '1200px' });
  window.addEventListener('beforeprint', () => showRows(Infinity));

  // drawn: rows to draw at once, after a save as many as before so that the page does not jump
  function renderAddrTable(highlightIp, drawn = 0) {
    const { addresses, subnet: s, scan } = cur.d;
    const alive = new Set((scan ? scan.alive : []).map((x) => x.ip));
    const counts = {};
    addresses.forEach((a) => { counts[a.status] = (counts[a.status] || 0) + 1; });
    $('#status-chips').innerHTML = [['', tr('Alle'), addresses.length], ...Object.entries(state.statuses).map(([k, l]) => [k, l, counts[k] || 0])]
      .filter(([k, , n]) => !k || n)
      .map(([k, l, n]) => `<button class="chip ${cur.status === k ? 'on' : ''}" aria-pressed="${cur.status === k}" data-act="status-chip" data-s="${k}">${k ? `<span class="dot st-${k}"></span>` : ''}${esc(l)} ${fmtNum(n)}</button>`).join('');

    const list = filteredAddresses();
    const count = $('#addr-count');
    const value = list.length === addresses.length ? fmtNum(list.length) : `${fmtNum(list.length)} / ${fmtNum(addresses.length)}`;
    count.textContent = value;
    const th = (k, l) => `<th aria-sort="${cur.sort.k !== k ? 'none' : cur.sort.dir > 0 ? 'ascending' : 'descending'}"><button class="sortable" data-act="sort" data-k="${k}">${l}${cur.sort.k === k ? `<span class="arrow">${cur.sort.dir > 0 ? '▲' : '▼'}</span>` : ''}</button></th>`;
    const ed = canEdit();
    if (!addresses.length) {
      $('#addr-table').innerHTML = emptyState('grid', tr('Noch keine Adressen in diesem Netz.'),
        ed ? `<p><button class="btn primary" data-act="add-address">${icon('plus')} ${tr('Adresse anlegen')}</button></p>` : '');
    } else if (!list.length) {
      $('#addr-table').innerHTML = emptyState('search', tr('Keine Treffer für diesen Filter.'));
    } else {
      $('#addr-table').innerHTML = `<table class="t"><thead><tr>
        ${ed ? `<th class="chk"><input type="checkbox" data-act="sel-all" aria-label="${tr('Alle auswählen')}" ${list.every((a) => cur.sel.has(a.id)) ? 'checked' : ''}></th>` : ''}
        ${th('ip', tr('IP-Adresse'))}${th('hostname', tr('Hostname'))}${th('status', tr('Status'))}${th('description', tr('Beschreibung'))}${th('mac', tr('MAC'))}${th('device_type', tr('Typ'))}${th('owner', tr('Besitzer'))}${th('last_seen', tr('Zuletzt online'))}<th></th>
      </tr></thead><tbody class="${list.length > 256 ? 'dense' : ''}"></tbody></table>`;
      const draw = (a) => `<tr data-ip="${esc(a.ip)}">
        ${ed ? `<td class="chk"><input type="checkbox" data-act="sel" aria-label="${tr('{v} auswählen', { v: esc(a.ip) })}" data-id="${a.id}" ${cur.sel.has(a.id) ? 'checked' : ''}></td>` : ''}
        <td class="ip">${alive.has(a.ip) ? `<span class="online-dot" title="${tr('Antwortet auf Ping')}"></span>` : ''}<button class="copy" data-act="copy" data-v="${esc(a.ip)}" title="${tr('Kopieren')}">${esc(a.ip)}</button>
          ${a.ip === s.gateway ? ` <span class="badge outline" title="${tr('Gateway')}">${tr('GW')}</span>` : ''}
          ${a.subnet_id !== s.id ? ` <a class="badge outline" href="#/subnet/${a.subnet_id}" title="${tr('Gehört zu Unternetz')}">${esc(a.subnet_cidr)}</a>` : ''}</td>
        <td><b style="font-weight:600">${esc(a.hostname)}</b></td>
        <td><span class="badge"><span class="dot st-${esc(a.status)}"></span>${esc(state.statuses[a.status] || a.status)}</span></td>
        <td><div class="trunc" title="${esc(a.description)}${a.note ? `\n\n${esc(a.note)}` : ''}">${esc(a.description)}${a.note ? ` <span class="faint" aria-label="${tr('Notiz')}">${icon('file')}</span>` : ''}</div></td>
        <td class="mono nowrap">${a.mac ? `<button class="copy" title="${tr('Kopieren')}" data-act="copy" data-v="${esc(a.mac)}">${esc(a.mac)}</button>` : ''}</td>
        <td>${esc(a.device_type)}</td>
        <td>${a.owner ? `<span class="phone-label">${tr('Besitzer')} </span>${esc(a.owner)}` : ''}</td>
        <td class="nowrap muted" title="${esc(fmtDate(a.last_seen))}"><span class="phone-label">${tr('Zuletzt online')} </span>${a.last_seen ? ago(a.last_seen) : '–'}</td>
        <td class="actions-col"><div class="row-actions">
          <button class="btn ghost icon sm" data-act="edit-addr" data-id="${a.id}" title="${ed ? tr('Bearbeiten') : tr('Details')}">${icon('edit')}</button>
          ${ed ? `<button class="btn ghost icon sm danger" data-act="del-addr" data-id="${a.id}" title="${tr('Löschen')}">${icon('trash')}</button>` : ''}
        </div></td></tr>`;
      rows = { list, draw, n: 0 };
      showRows(list[Math.min(Math.max(drawn, CHUNK), list.length) - 1].ip);
      if (highlightIp) showRows(highlightIp);
    }
    renderBulkbar();
  }

  function renderBulkbar() {
    const n = cur.sel.size;
    const open = $('.bulkbar');
    $('#bulkbar').innerHTML = n ? `<div class="bulkbar ${open ? '' : 'new'}">${tr('{n} ausgewählt', { n })} <span class="spacer" style="flex:1"></span>
      <div class="dd"><button class="btn sm" data-act="bulk-status">${tr('Status setzen')}</button></div>
      <button class="btn sm danger" data-act="bulk-delete">${icon('trash')} ${tr('Löschen')}</button>
      <button class="btn sm ghost" data-act="bulk-clear">${tr('Aufheben')}</button></div>` : '';
  }

  // IP ranges: legend of the host map, for editors also the place to manage them
  function rangeSpan(r) {
    const { subnet: s } = cur.d;
    if (s.version !== 4 || s.prefix < 24) return `${r.first_ip} – ${r.last_ip}`;
    return [r.first_ip, r.last_ip].map((ip) => `.${ip.split('.')[3]}`).join(' – ');
  }

  function rangesHTML() {
    const { ranges } = cur.d;
    const ed = canEdit();
    if (!ranges.length && !ed) return '';
    const inner = (r) => `<i style="background:var(--rg-${esc(r.color)})"></i><b>${esc(r.name)}</b><span class="mono">${esc(rangeSpan(r))}</span>`;
    return `<div class="ranges"><span>${tr('IP-Bereiche')}</span>
      ${ranges.map((r) => (ed ? `<button class="chip" data-act="range-edit" data-id="${r.id}" title="${tr('IP-Bereich bearbeiten')}">${inner(r)}</button>` : `<span class="chip">${inner(r)}</span>`)).join('')}
      ${ed ? `<button class="btn sm ghost" data-act="range-add">${icon('plus')} ${tr('IP-Bereich')}</button>` : ''}</div>`;
  }

  function hostmapHTML() {
    const { calc: c, subnet: s, addresses, scan, children } = cur.d;
    const ranges = cur.d.ranges.map((r) => [ipToInt(r.first_ip), ipToInt(r.last_ip), r.color, r.name]);
    const base = c.network_int;
    const size = Number(c.size);
    const sys = c.prefix <= 30;
    const byIp = new Map(addresses.map((a) => [a.ip, a]));
    const alive = new Map((scan ? scan.alive : []).map((x) => [x.ip, x]));
    const kids = children.map((ch) => {
      const [n, p] = ch.cidr.split('/');
      const st = ipToInt(n);
      return [st, st + 2 ** (32 - Number(p)) - 1];
    });
    let html = '';
    for (let b = 0; b < size; b += 256) {
      const end = Math.min(b + 256, size);
      const tiles = [];
      for (let i = b; i < end; i++) {
        const n = base + i;
        const ip = intToIp(n);
        const a = byIp.get(ip);
        const cls = ['tile'];
        if (sys && (i === 0 || i === size - 1)) cls.push('sys');
        else if (a) {
          cls.push(a.status);
          if (alive.has(ip)) cls.push('alive');
        } else if (alive.has(ip)) cls.push('found');
        else cls.push('free');
        if (ip === s.gateway) cls.push('gw');
        if (kids.some(([x, y]) => n >= x && n <= y)) cls.push('child');
        const rg = !cls.includes('sys') && ranges.find(([x, y]) => n >= x && n <= y);
        if (rg) cls.push('rg');
        const label = [ip, a ? a.hostname : '', a ? state.statuses[a.status] : tr(cls.includes('sys') ? 'Netz- oder Broadcastadresse' : cls.includes('found') ? 'online, nicht erfasst' : 'frei'),
          rg && rg[3], ip === s.gateway && tr('Gateway'), cls.includes('child') && tr('Unternetz'), a && alive.has(ip) && tr('Antwortet auf Ping')].filter(Boolean).join(', ');
        const host = n % 256;
        if (i === b || host % 10 === 0) tiles.push(`${i === b ? '' : '</div>'}<div class="ten">`);
        tiles.push(`<button type="button" class="${cls.join(' ')}" data-ip="${ip}" tabindex="${i ? -1 : 0}" aria-label="${esc(label)}" style="--col:${host % 10 + 1}${rg ? `;--rg:var(--rg-${esc(rg[2])})` : ''}">${host}</button>`);
      }
      html += `<div class="hm-block">${size > 256 ? `<h4>${intToIp(base + b)}/24</h4>` : ''}<div class="hostmap">${tiles.join('')}</div></div></div>`;
    }
    return html;
  }

  // The display above the sockets: the address being pointed at, otherwise the net itself
  let shown = null;
  function showTile(t) {
    const box = $('.readout');
    if (!box || !cur || (t && t === shown)) return; // cur is gone while the next page loads
    shown = t;
    const { subnet: s, calc: c, addresses, scan, ranges } = cur.d;
    if (!t) {
      box.innerHTML = `<b>${esc(s.cidr)}</b><span>${canEdit() ? tr('Freie Adresse zum Belegen auswählen, belegte zum Bearbeiten.') : tr('Belegte Adresse anklicken, um sie in der Liste zu zeigen.')}</span>`;
      return;
    }
    const ip = t.dataset.ip;
    const a = addresses.find((x) => x.ip === ip);
    const sc = scan && scan.alive.find((x) => x.ip === ip);
    const rg = ranges.find((r) => ipToInt(ip) >= ipToInt(r.first_ip) && ipToInt(ip) <= ipToInt(r.last_ip));
    const name = a ? a.hostname || a.description : sc && sc.dns;
    const facts = [
      t.classList.contains('sys') ? (ip === c.network ? tr('Netzadresse') : tr('Broadcast')) : a ? state.statuses[a.status] : sc ? tr('Online, aber nicht erfasst') : tr('frei'),
      ip === s.gateway && tr('Gateway'), a && sc && tr('antwortet auf Ping'), rg && rg.name, a && a.hostname && a.description].filter(Boolean);
    box.innerHTML = `<b>${esc(ip)}</b>${name ? `<strong>${esc(name)}</strong>` : ''}<span>${facts.map(esc).join(' · ')}</span>`;
  }

  // One tab stop for the whole map, the arrow keys move inside it
  function onTileKey(e) {
    const t = e.target.closest('.tile');
    if (!t) return;
    const row = 10 * getComputedStyle(t.closest('.hostmap')).gridTemplateColumns.split(' ').length;
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -row, ArrowDown: row }[e.key];
    if (!step) return;
    const tiles = $$('.tile');
    const next = tiles[tiles.indexOf(t) + step];
    e.preventDefault();
    if (next) { t.tabIndex = -1; next.tabIndex = 0; next.focus(); }
  }

  function onTileClick(t) {
    const ip = t.dataset.ip;
    if (t.classList.contains('sys')) return;
    $('.tile[tabindex="0"]').tabIndex = -1;
    t.tabIndex = 0;
    const a = cur.d.addresses.find((x) => x.ip === ip);
    if (a) {
      if (canEdit()) addressModal({ address: a });
      else {
        showRows(ip);
        const row = $(`#addr-table tr[data-ip="${CSS.escape(ip)}"]`);
        if (row) { row.classList.remove('flash'); void row.offsetWidth; row.classList.add('flash'); row.scrollIntoView({ block: 'center', behavior: reduced.matches ? 'instant' : 'smooth' }); }
      }
      return;
    }
    if (!canEdit()) return;
    const sc = cur.d.scan && cur.d.scan.alive.find((x) => x.ip === ip);
    addressModal({ ip, preset: sc ? { hostname: sc.dns || '' } : {} });
  }

  // ------------------------------------------------------------------ Address dialog
  function addressModal({ address = null, ip = null, preset = {} }) {
    const s = cur.d.subnet;
    const c = cur.d.calc;
    const a = address || {};
    const isNew = !address;
    const quick = isNew && !!ip;
    const ed = canEdit();
    const v = (k) => esc(a[k] ?? preset[k] ?? '');
    const st = a.status || preset.status || 'active';
    const seg = `<div class="segmented status">${Object.entries(state.statuses).map(([k, l]) => `<label><input type="radio" name="status" value="${k}" ${k === st ? 'checked' : ''} ${ed ? '' : 'disabled'}><span><i class="dot st-${k}"></i>${esc(l)}</span></label>`).join('')}</div>`;
    const dis = ed ? '' : 'disabled';
    const fields = `
      ${quick ? `<div class="ip-hero"><span class="port-number">${esc(ip.split('.').pop())}</span><div><div class="mono">${esc(ip)}</div><div class="muted">${esc(s.cidr)}${s.name ? ` · ${esc(s.name)}` : ''}</div></div></div><input type="hidden" name="ip" value="${esc(ip)}">`
        : `<div class="field"><label>${tr('IP-Adresse')}</label><div class="input-group"><input class="input mono" name="ip" value="${v('ip')}" placeholder="${esc(c.first)}" ${dis} ${isNew ? 'autofocus' : ''}>
           ${isNew ? `<button type="button" class="btn" data-x="nextfree" title="${tr('Nächste freie Adresse einsetzen')}">${icon('next')} ${tr('Nächste freie')}</button>` : ''}</div></div>
          ${isNew && cur.d.ranges.length ? `<div class="field"><label>${tr('„Nächste freie“ suchen in')}</label><select class="input" name="range"><option value="">${tr('– ganzes Netz –')}</option>
            ${cur.d.ranges.map((r) => `<option value="${r.id}">${esc(r.name)} (${esc(rangeSpan(r))})</option>`).join('')}</select></div>` : ''}`}
      <div class="field"><label>${tr('Hostname')}</label><div class="input-group"><input class="input" name="hostname" value="${v('hostname')}" placeholder="${tr('z. B. {v}', { v: 'nas01' })}" ${quick ? 'autofocus' : ''} ${dis}>
        ${ed ? `<button type="button" class="btn icon" data-x="dns" title="${tr('Hostname per Reverse-DNS ermitteln')}">${icon('globe')}</button>` : ''}</div></div>
      <div class="field"><label>${tr('Status')}</label>${seg}</div>
      <div class="field"><label>${tr('Beschreibung')}</label><input class="input" name="description" value="${v('description')}" ${dis}></div>
      <div class="grid-2">
        <div class="field"><label>${tr('MAC-Adresse')}</label><input class="input mono" name="mac" value="${v('mac')}" placeholder="AA:BB:CC:DD:EE:FF" ${dis}></div>
        <div class="field"><label>${tr('Gerätetyp')}</label><input class="input" name="device_type" list="dtypes" value="${v('device_type')}" placeholder="Server, Switch, AP …" ${dis}>
          <datalist id="dtypes">${[...new Set(['Server', 'Switch', 'Router', 'Firewall', 'Access Point', tr('Drucker'), 'NAS', 'VM', 'Container', 'Client', 'IoT', tr('Kamera'), ...cur.d.device_types])].map((t) => `<option value="${esc(t)}">`).join('')}</datalist></div>
      </div>
      <div class="field"><label>${tr('Besitzer / Verantwortlich')}</label><input class="input" name="owner" value="${v('owner')}" ${dis}></div>
      <div class="field"><label>${tr('Notiz')}</label><textarea class="input" name="note" rows="2" ${dis}>${v('note')}</textarea></div>
      ${!isNew ? `<div class="faint" style="font-size:12px;margin:-4px 0 12px">${tr('Angelegt {ts}', { ts: fmtDate(a.created_at) })} · ${tr(a.updated_by ? 'geändert {ts} von {user}' : 'geändert {ts}', { ts: fmtDate(a.updated_at), user: esc(a.updated_by) })}${a.last_seen ? ` · ${tr('zuletzt online {ts}', { ts: fmtDate(a.last_seen) })}` : ''}</div>` : ''}
      ${isNew && !quick ? `<label class="check" style="margin-bottom:8px"><input type="checkbox" name="again"> ${tr('Danach direkt die nächste freie Adresse anlegen')}</label>` : ''}`;

    const m = formModal({
      title: isNew ? tr('Adresse hinzufügen') : (ed ? tr('Adresse bearbeiten') : tr('Adresse')),
      sub: !isNew ? `<span class="mono">${esc(a.ip)}</span> in ${esc(a.subnet_cidr || s.cidr)}` : (quick ? '' : `in <span class="mono">${esc(s.cidr)}</span>`),
      fields,
      submit: ed && (isNew ? tr('Hinzufügen') : tr('Speichern')),
      left: !isNew && ed ? `<button type="button" class="btn danger" data-x="delete">${icon('trash')} ${tr('Löschen')}</button>` : '',
      onSubmit: async (f, mm) => {
        const payload = { subnet_id: s.id, ip: f.ip, hostname: f.hostname, status: f.status, description: f.description, mac: f.mac, device_type: f.device_type, owner: f.owner, note: f.note };
        if (isNew) await api('POST', 'api/addresses', payload);
        else await api('PUT', `api/addresses/${a.id}`, { ...payload, updated_at: a.updated_at });
        toast(tr('{v} gespeichert', { v: `${f.ip}${f.hostname ? ` (${f.hostname})` : ''}` }));
        await reloadSubnet();
        if (isNew && f.again) {
          ['hostname', 'description', 'mac', 'note'].forEach((k) => { mm.form[k].value = ''; });
          await fillNextFree(mm.form.ip);
          mm.form.hostname.focus();
          return false;
        }
        return true;
      },
      onMount: (mm) => {
        mm.el.addEventListener('click', async (e) => {
          const b = e.target.closest('[data-x]');
          if (!b) return;
          if (b.dataset.x === 'nextfree') fillNextFree(mm.form.ip, true);
          if (b.dataset.x === 'dns') {
            const ipv = mm.form.ip.value.trim();
            if (!ipv) return;
            b.disabled = true;
            try {
              const r = await api('GET', `api/dns?ip=${encodeURIComponent(ipv)}`);
              if (r.hostname) { mm.form.hostname.value = r.hostname; toast(`PTR: ${r.hostname}`); } else toast(tr('Kein PTR-Eintrag gefunden'), 'err');
            } catch (ex) { toast(ex.message, 'err'); } finally { b.disabled = false; }
          }
          if (b.dataset.x === 'delete') {
            mm.close();
            deleteAddress(a);
          }
        });
        if (mm.form.range) mm.form.range.addEventListener('change', () => fillNextFree(mm.form.ip));
        if (isNew && !quick) fillNextFree(mm.form.ip, false);
      },
    });
    return m;
  }

  async function fillNextFree(input, notify = true) {
    const chosen = () => `${input.form.range?.value || ''}|${input.value}`;
    const before = chosen();
    const range = input.form.range ? input.form.range.value : '';
    try {
      const r = await api('GET', `api/subnets/${cur.id}/next-free${range ? `?range=${range}` : ''}`);
      if (chosen() !== before) return; // typed or chosen something else in the meantime
      input.value = r.ip;
      if (document.activeElement === input || notify) { input.focus(); input.select(); }
    } catch (e) {
      if (chosen() !== before) return;
      if (range) input.value = ''; // do not keep an address from outside the chosen range
      if (notify) toast(e.message, 'err');
    }
  }

  async function deleteAddress(a) {
    if (!(await confirmBox({ title: tr('Adresse löschen?'), text: tr('{v} wird entfernt.', { v: `<span class="mono">${esc(a.ip)}</span>${a.hostname ? ` (${esc(a.hostname)})` : ''}` }) }))) return;
    try {
      await api('DELETE', `api/addresses/${a.id}`, { updated_at: a.updated_at });
      toast(tr('{v} gelöscht', { v: a.ip }));
      reloadSubnet();
    } catch (e) { toast(e.message, 'err'); }
  }

  // ------------------------------------------------------------------ IP range dialog
  function rangeModal(r = null) {
    const { subnet: s, calc: c, ranges } = cur.d;
    const v = (k) => esc(r ? r[k] : '');
    const colors = Object.keys(state.rangeColors);
    const uses = (k) => ranges.filter((x) => x.color === k).length;
    const color = r ? r.color : colors.reduce((a, b) => (uses(b) < uses(a) ? b : a));
    formModal({
      title: r ? tr('IP-Bereich bearbeiten') : tr('IP-Bereich anlegen'),
      sub: `in <span class="mono">${esc(s.cidr)}</span>`,
      fields: `
        <div class="grid-2">
          <div class="field"><label>${tr('Von')}</label><input class="input mono" name="first_ip" value="${v('first_ip')}" placeholder="${esc(c.first)}" autofocus></div>
          <div class="field"><label>${tr('Bis')}</label><input class="input mono" name="last_ip" value="${v('last_ip')}" placeholder="${esc(c.last)}"></div>
        </div>
        <div class="field"><label>${tr('Name')}</label><input class="input" name="name" value="${v('name')}" placeholder="${tr('z. B. Server, VMs, DHCP-Pool')}"></div>
        <div class="field"><label>${tr('Farbe')}</label><div class="segmented">${Object.entries(state.rangeColors).map(([k, l]) => `<label><input type="radio" name="color" value="${k}" ${k === color ? 'checked' : ''}><span><i class="sdot" style="background:var(--rg-${k})"></i>${esc(l)}</span></label>`).join('')}</div></div>`,
      submit: r ? tr('Speichern') : tr('Anlegen'),
      left: r ? `<button type="button" class="btn danger" data-x="delete">${icon('trash')} ${tr('Löschen')}</button>` : '',
      onMount: (m) => m.el.addEventListener('click', (e) => { if (e.target.closest('[data-x="delete"]')) { m.close(); deleteRange(r); } }),
      onSubmit: async (f) => {
        if (r) await api('PUT', `api/ranges/${r.id}`, f); else await api('POST', `api/subnets/${s.id}/ranges`, f);
        toast(tr('IP-Bereich „{name}“ gespeichert', { name: f.name }));
        await reloadSubnet();
      },
    });
  }

  async function deleteRange(r) {
    if (!(await confirmBox({ title: tr('IP-Bereich löschen?'), text: tr('„{name}“ ({span}) wird entfernt. Die Adressen darin bleiben erhalten.', { name: esc(r.name), span: `<span class="mono">${esc(r.first_ip)} – ${esc(r.last_ip)}</span>` }) }))) return;
    try {
      await api('DELETE', `api/ranges/${r.id}`);
      toast(tr('IP-Bereich gelöscht'));
      reloadSubnet();
    } catch (e) { toast(e.message, 'err'); }
  }

  // ------------------------------------------------------------------ Subnet dialog
  function calcPreview(v) {
    const m = /^(\d{1,3}(?:\.\d{1,3}){3})\/(\d{1,2})$/.exec(v.trim());
    if (!m) return v.includes(':') ? tr('IPv6-Netz') : '';
    const p = Number(m[2]);
    if (p > 32 || m[1].split('.').some((o) => Number(o) > 255)) return tr('Ungültiges Netz');
    const ip = ipToInt(m[1]);
    const size = 2 ** (32 - p);
    const net = Math.floor(ip / size) * size;
    const usable = p <= 30 ? size - 2 : size;
    const norm = `${intToIp(net)}/${p}`;
    return `${norm !== v.trim() ? `→ ${norm} · ` : ''}${intToIp(net)} – ${intToIp(net + size - 1)} · ${tr('{n} nutzbar', { n: fmtNum(usable) })}`;
  }

  function subnetModal(sub = null, preset = {}) {
    const isNew = !sub;
    const x = sub || preset;
    const v = (k) => esc(x[k] ?? '');
    const secSel = state.sections.map((s) => `<option value="${s.id}" ${s.id === (x.section_id ?? state.sections[0]?.id) ? 'selected' : ''}>${esc(s.name)}</option>`).join('');
    const vlanSel = `<option value="">${tr('– kein VLAN –')}</option>${state.vlans.map((vl) => `<option value="${vl.id}" ${vl.id === x.vlan_id ? 'selected' : ''}>${esc(vl.number)}${vl.name ? ` – ${esc(vl.name)}` : ''}</option>`).join('')}`;
    formModal({
      title: isNew ? (preset.parent ? tr('Unternetz anlegen') : tr('Subnetz anlegen')) : tr('Subnetz bearbeiten'),
      sub: preset.parent ? tr('innerhalb von {net}', { net: `<span class="mono">${esc(preset.parent)}</span>` }) : '',
      fields: `
        <div class="field"><label>${tr('Netz (CIDR)')}</label><input class="input mono" name="cidr" value="${v('cidr')}" placeholder="192.0.2.0/24" autofocus>
          <div class="calc-preview" id="calcp">${x.cidr ? esc(calcPreview(x.cidr)) : ''}</div></div>
        <div class="field"><label>${tr('Name')}</label><input class="input" name="name" value="${v('name')}" placeholder="${tr('z. B. LAN, Server, IoT, Management')}"></div>
        <div class="grid-2">
          <div class="field"><label>${tr('Bereich')}</label><select class="input" name="section_id">${secSel}</select></div>
          <div class="field"><label>${tr('VLAN')}</label><select class="input" name="vlan_id">${vlanSel}</select></div>
        </div>
        <div class="grid-2">
          <div class="field"><label>${tr('Gateway')}</label><input class="input mono" name="gateway" value="${v('gateway')}" placeholder="${tr('optional')}"></div>
          <div class="field"><label>${tr('DNS-Server')}</label><input class="input mono" name="dns" value="${v('dns')}" placeholder="${tr('optional')}"></div>
        </div>
        <div class="field"><label>${tr('Standort')}</label><input class="input" name="location" value="${v('location')}" placeholder="${tr('optional, z. B. Keller-Rack')}"></div>
        <div class="field"><label>${tr('Beschreibung')}</label><textarea class="input" name="description" rows="2">${v('description')}</textarea></div>`,
      submit: isNew ? tr('Anlegen') : tr('Speichern'),
      onMount: (m) => {
        const inp = m.form.cidr;
        const gw = m.form.gateway;
        const upd = () => {
          $('#calcp', m.el).textContent = calcPreview(inp.value);
          const mm = /^(\d{1,3}(?:\.\d{1,3}){3})\/(\d{1,2})$/.exec(inp.value.trim());
          if (mm && Number(mm[2]) <= 30) {
            const size = 2 ** (32 - Number(mm[2]));
            gw.placeholder = tr('z. B. {v}', { v: intToIp(Math.floor(ipToInt(mm[1]) / size) * size + 1) });
          }
        };
        inp.addEventListener('input', upd);
        upd();
      },
      onSubmit: async (f) => {
        const payload = { ...f, section_id: Number(f.section_id), vlan_id: f.vlan_id ? Number(f.vlan_id) : null };
        let id = sub && sub.id;
        if (isNew) id = (await api('POST', 'api/subnets', payload)).id;
        else await api('PUT', `api/subnets/${sub.id}`, { ...payload, updated_at: sub.updated_at });
        toast(isNew ? tr('Subnetz angelegt') : tr('Subnetz gespeichert'));
        await refreshMeta();
        if (location.hash === `#/subnet/${id}`) reloadSubnet(); else location.hash = `#/subnet/${id}`;
      },
    });
  }

  async function deleteSubnet() {
    const { subnet: s, parents } = cur.d;
    const own = cur.d.addresses.filter((a) => a.subnet_id === s.id).length;
    const parent = parents[parents.length - 1];
    const mono = (net) => `<span class="mono">${esc(net)}</span>`;
    const text = `${tr('{net} wird gelöscht.', { net: `${mono(s.cidr)}${s.name ? ` „${esc(s.name)}“` : ''}` })}<br><br>${own
      ? (parent ? tr('Die {n} Adresse(n) werden in das übergeordnete Netz {net} verschoben.', { n: own, net: mono(parent.cidr) }) : `<b>${tr('Die {n} Adresse(n) werden ebenfalls gelöscht.', { n: own })}</b>`)
      : tr('Das Netz enthält keine eigenen Adressen.')}${cur.d.ranges.length ? `<br>${tr('Die IP-Bereiche des Netzes ({n}) werden mit gelöscht.', { n: cur.d.ranges.length })}` : ''}`;
    if (!(await confirmBox({ title: tr('Subnetz löschen?'), text }))) return;
    try {
      await api('DELETE', `api/subnets/${s.id}`, { updated_at: s.updated_at });
      toast(tr('Subnetz gelöscht'));
      cur = null;
      await refreshMeta();
      location.hash = parent ? `#/subnet/${parent.id}` : '#/';
    } catch (e) { toast(e.message, 'err'); }
  }

  // ------------------------------------------------------------------ Import
  function importModal() {
    const s = cur.d.subnet;
    formModal({
      title: tr('CSV importieren'), sub: tr('nach {net}', { net: `<span class="mono">${esc(s.cidr)}</span>` }), size: 'lg', submit: tr('Importieren'),
      fields: `
        <label class="dropzone" id="dz">${icon('upload')}<div style="margin-top:8px">${tr('{file} oder hierher ziehen', { file: `<b>${tr('CSV-Datei auswählen')}</b>` })}</div>
          <div class="faint" style="font-size:12px;margin-top:4px" id="dz-name">${tr('Trennzeichen ; oder , werden automatisch erkannt')}</div>
          <input type="file" accept=".csv,.txt,text/csv" class="visually-hidden" id="dz-file"></label>
        <div class="field" style="margin-top:16px"><label>${tr('… oder Inhalt einfügen')}</label>
          <textarea class="input mono" name="csv" rows="6" placeholder="${tr('IP-Adresse;Hostname;Beschreibung;MAC-Adresse;Status')}&#10;192.0.2.10;nas01;Synology;AA:BB:CC:DD:EE:FF;${tr('Aktiv')}"></textarea>
          <span class="hint">${tr('Erkannte Spalten: IP-Adresse/ip, Hostname, Beschreibung, MAC, Besitzer, Gerätetyp, Status, Notiz – auch die eigene CSV-Exportdatei und phpIPAM-Exporte funktionieren. Zeilen mit Status „frei“ werden übersprungen.')}</span></div>
        <label class="check"><input type="checkbox" name="update"> ${tr('Bereits vorhandene IPs aktualisieren (sonst überspringen)')}</label>`,
      onMount: (m) => {
        const dz = $('#dz', m.el);
        const fi = $('#dz-file', m.el);
        const take = async (file) => {
          if (!file) return;
          m.form.csv.value = await readFileText(file);
          $('#dz-name', m.el).textContent = `${file.name} · ${tr('{n} Zeilen', { n: m.form.csv.value.split(/\r?\n/).filter(Boolean).length - 1 })}`;
        };
        fi.addEventListener('change', () => take(fi.files[0]));
        dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('over'); });
        dz.addEventListener('dragleave', () => dz.classList.remove('over'));
        dz.addEventListener('drop', (e) => { e.preventDefault(); dz.classList.remove('over'); take(e.dataTransfer.files[0]); });
      },
      onSubmit: async (f) => {
        if (!f.csv.trim()) throw new Error(tr('Bitte eine Datei wählen oder Inhalt einfügen'));
        const r = await api('POST', `api/subnets/${s.id}/import`, { csv: f.csv, update: !!f.update });
        await reloadSubnet();
        const sum = tr('{created} neu · {updated} aktualisiert · {skipped} übersprungen', r);
        if (r.failed) infoModal(tr('Import abgeschlossen'), `<p>${sum}</p><p><b>${tr(r.failed > r.errors.length ? '{n} Fehler, die ersten {max}:' : '{n} Fehler:', { n: r.failed, max: r.errors.length })}</b></p><div class="result-list">${r.errors.map((e) => esc(trServer(e))).join('<br>')}</div>`);
        else toast(`Import: ${sum}`);
      },
    });
  }

  // ------------------------------------------------------------------ Scan
  async function runScan(btn) {
    btn.disabled = true;
    btn.innerHTML = `<span class="spinner"></span> ${tr('Scanne…')}`;
    $('.panel')?.classList.add('scanning');
    try {
      const r = await api('POST', `api/subnets/${cur.id}/scan`, {});
      toast(`${tr('{alive} von {scanned} Hosts online', r)}${r.unknown ? `, ${tr('{n} davon nicht erfasst', { n: r.unknown })}` : ''}`);
      await reloadSubnet();
      $('.panel')?.classList.add('scanned');
    } catch (e) {
      toast(e.message, 'err');
      $('.panel')?.classList.remove('scanning');
      btn.disabled = false;
      btn.innerHTML = `${icon('radar')} ${tr('Scan')}`;
    }
  }

  // ================================================================== Event delegation
  function jumpTo(selector) {
    const target = $(selector);
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'start' });
  }

  const ACTIONS = {
    'new-subnet': () => subnetModal(),
    'add-address': () => addressModal({}),
    scan: (t) => runScan(t),
    copy: (t) => copyText(t.dataset.v),
    details: (t) => t.setAttribute('aria-expanded', t.parentElement.classList.toggle('expanded')),
    'to-map': () => jumpTo('#map-card'),
    'to-table': () => jumpTo('#addr-card'),
    sort: (t) => {
      const k = t.dataset.k;
      cur.sort = cur.sort.k === k ? { k, dir: -cur.sort.dir } : { k, dir: 1 };
      renderAddrTable();
      $(`[data-act="sort"][data-k="${k}"]`).focus({ preventScroll: true });
    },
    'status-chip': (t) => { cur.status = t.dataset.s; renderAddrTable(); $('.chip.on').focus({ preventScroll: true }); },
    'edit-addr': (t) => addressModal({ address: cur.d.addresses.find((a) => a.id === Number(t.dataset.id)) }),
    'del-addr': (t) => deleteAddress(cur.d.addresses.find((a) => a.id === Number(t.dataset.id))),
    'bulk-clear': () => { cur.sel.clear(); renderAddrTable(null, rows.n); },
    'bulk-delete': async () => {
      const n = cur.sel.size;
      if (!(await confirmBox({ title: tr('{n} Adressen löschen?', { n }), text: tr('Die ausgewählten Einträge werden dauerhaft entfernt.') }))) return;
      try { await api('POST', 'api/addresses/bulk', { ids: [...cur.sel], action: 'delete' }); toast(tr('{n} Adressen gelöscht', { n })); reloadSubnet(); } catch (e) { toast(e.message, 'err'); }
    },
    'bulk-status': (t) => openMenu(t, Object.entries(state.statuses).map(([k, l]) => ({
      label: l, icon: 'check',
      onClick: async () => {
        try { await api('POST', 'api/addresses/bulk', { ids: [...cur.sel], action: 'status', status: k }); toast(`Status → ${l}`); reloadSubnet(); } catch (e) { toast(e.message, 'err'); }
      },
    }))),
    'range-add': () => rangeModal(),
    'range-edit': (t) => rangeModal(cur.d.ranges.find((r) => r.id === Number(t.dataset.id))),
    'export-menu': (t) => {
      const s = cur.d.subnet;
      const base = `subnet/${s.id}`;
      const free = cur.d.map_enabled;
      openMenu(t, [
        { lbl: `Export ${s.cidr}` },
        state.xlsx && { label: 'Excel (.xlsx)', icon: 'sheet', href: exportUrl(`${base}?format=xlsx`), download: true },
        state.xlsx && free && { label: tr('Excel inkl. freier IPs'), small: tr('Offline-Liste'), icon: 'sheet', href: exportUrl(`${base}?format=xlsx&free=1`), download: true },
        { label: tr('CSV (Excel, Semikolon)'), icon: 'file', href: exportUrl(base), download: true },
        free && { label: tr('CSV inkl. freier IPs'), icon: 'file', href: exportUrl(`${base}?free=1`), download: true },
        { label: tr('CSV mit Komma'), small: 'international', icon: 'file', href: exportUrl(`${base}?sep=comma`), download: true },
        { sep: true },
        { label: tr('Drucken / PDF'), icon: 'file', onClick: () => window.print() },
      ]);
    },
    'subnet-menu': (t) => {
      const s = cur.d.subnet;
      openMenu(t, [
        { label: tr('Bearbeiten'), icon: 'edit', onClick: () => subnetModal(s) },
        { label: tr('Unternetz anlegen'), icon: 'split', onClick: () => subnetModal(null, { section_id: s.section_id, vlan_id: s.vlan_id, parent: s.cidr, cidr: s.version === 4 ? `${s.cidr.split('/')[0]}/${Math.min(s.prefix + 1, 32)}` : '' }) },
        { label: tr('CSV importieren'), icon: 'upload', onClick: importModal },
        { sep: true },
        { label: tr('Subnetz löschen'), icon: 'trash', danger: true, onClick: deleteSubnet },
      ]);
    },
    'vlan-add': () => vlanModal(),
    'vlan-edit': (t) => vlanModal(state.vlans.find((v) => v.id === Number(t.dataset.id))),
    'vlan-del': async (t) => {
      const v = state.vlans.find((x) => x.id === Number(t.dataset.id));
      if (!(await confirmBox({ title: tr('VLAN löschen?'), text: tr('VLAN {number} „{name}“ wird gelöscht. Zugeordnete Subnetze bleiben erhalten.', { number: esc(v.number), name: esc(v.name) }) }))) return;
      try { await api('DELETE', `api/vlans/${v.id}`); toast(tr('VLAN gelöscht')); await refreshMeta(); viewVlans(); } catch (e) { toast(e.message, 'err'); }
    },
    'sec-add': () => sectionModal(),
    'sec-edit': (t) => sectionModal(state.sections.find((s) => s.id === Number(t.dataset.id))),
    'sec-del': async (t) => {
      const s = state.sections.find((x) => x.id === Number(t.dataset.id));
      if (!(await confirmBox({ title: tr('Bereich löschen?'), text: tr('Bereich „{name}“ wird gelöscht.', { name: esc(s.name) }) }))) return;
      try { await api('DELETE', `api/sections/${s.id}`); toast(tr('Bereich gelöscht')); await refreshMeta(); viewAdmin('sections'); } catch (e) { toast(e.message, 'err'); }
    },
    'user-add': () => userModal(),
    'user-edit': (t) => userModal(adminUsers.find((u) => u.id === Number(t.dataset.id))),
    'user-del': async (t) => {
      const u = adminUsers.find((x) => x.id === Number(t.dataset.id));
      if (!(await confirmBox({ title: tr('Benutzer löschen?'), text: tr('„{name}“ verliert sofort den Zugang.', { name: esc(u.username) }) }))) return;
      try { await api('DELETE', `api/users/${u.id}`); toast(tr('Benutzer gelöscht')); viewAdmin('users'); } catch (e) { toast(e.message, 'err'); }
    },
    restore: () => $('#restore-file').click(),
    'restore-copy': (t) => restore({ file: t.dataset.f }, esc(t.dataset.f)),
    'log-more': () => loadLog(true),
  };

  function onViewClick(e) {
    const tile = e.target.closest('.tile');
    if (tile && cur) { onTileClick(tile); return; }
    const t = e.target.closest('[data-act]');
    if (!t || t.tagName === 'INPUT') return;
    const fn = ACTIONS[t.dataset.act];
    if (fn) { e.preventDefault(); e.stopPropagation(); fn(t, e); }
  }
  let filterTimer = null;
  function onViewInput(e) {
    const t = e.target;
    if (t.dataset.act === 'addr-filter') { cur.filter = t.value; clearTimeout(filterTimer); filterTimer = setTimeout(() => renderAddrTable(), 120); }
    if (t.dataset.act === 'log-filter') { clearTimeout(logState.timer); logState.timer = setTimeout(() => { logState.q = t.value; loadLog(false); }, 250); }
  }
  function onViewChange(e) {
    const t = e.target;
    if (t.dataset.act === 'sel') {
      const id = Number(t.dataset.id);
      if (t.checked) cur.sel.add(id); else cur.sel.delete(id);
      const all = $('[data-act="sel-all"]');
      if (all) all.checked = filteredAddresses().every((a) => cur.sel.has(a.id));
      renderBulkbar();
    }
    if (t.dataset.act === 'sel-all') {
      filteredAddresses().forEach((a) => (t.checked ? cur.sel.add(a.id) : cur.sel.delete(a.id)));
      $$('[data-act="sel"]').forEach((c) => { c.checked = t.checked; });
      renderBulkbar();
    }
    if (t.id === 'restore-file') doRestore(t);
  }

  // ================================================================== VLANs
  async function viewVlans() {
    setTitle(tr('VLANs'));
    state.vlans = await pageGet('api/vlans');
    const ed = canEdit();
    $('#view').innerHTML = `
      <div class="page-head"><div class="titles"><h1>${tr('VLANs')}</h1><p class="desc">${tr('VLANs beim Bearbeiten eines Subnetzes zuweisen')}</p></div>
        <div class="actions">${ed ? `<button class="btn primary" data-act="vlan-add">${icon('plus')} ${tr('VLAN')}</button>` : ''}</div></div>
      <div class="card"><div class="table-wrap">${state.vlans.length ? `<table class="t"><thead><tr><th>${tr('VLAN-ID')}</th><th>${tr('Name')}</th><th>${tr('Beschreibung')}</th><th>${tr('Subnetze')}</th><th></th></tr></thead><tbody>
        ${state.vlans.map((v) => `<tr><td><span class="badge accent mono">${esc(v.number)}</span></td><td><b style="font-weight:600">${esc(v.name)}</b></td>
          <td class="muted"><div class="trunc">${esc(v.description)}</div></td>
          <td>${v.subnets.map((s) => `<a class="mono" href="#/subnet/${s.id}">${esc(s.cidr)}</a>`).join(', ') || '<span class="faint">–</span>'}</td>
          <td class="actions-col">${ed ? `<div class="row-actions"><button class="btn ghost icon sm" data-act="vlan-edit" data-id="${v.id}" title="${tr('Bearbeiten')}">${icon('edit')}</button>
            <button class="btn ghost icon sm danger" data-act="vlan-del" data-id="${v.id}" title="${tr('Löschen')}">${icon('trash')}</button></div>` : ''}</td></tr>`).join('')}
        </tbody></table>` : emptyState('layers', tr('Noch keine VLANs angelegt.'))}</div></div>`;
  }

  function vlanModal(v = null) {
    formModal({
      title: v ? tr('VLAN bearbeiten') : tr('VLAN anlegen'), size: 'sm',
      fields: `<div class="grid-2"><div class="field"><label>${tr('VLAN-ID')}</label><input class="input mono" name="number" type="number" min="1" max="4094" value="${esc(v ? v.number : '')}" autofocus></div>
        <div class="field"><label>${tr('Name')}</label><input class="input" name="name" value="${esc(v ? v.name : '')}"></div></div>
        <div class="field"><label>${tr('Beschreibung')}</label><input class="input" name="description" value="${esc(v ? v.description : '')}"></div>`,
      onSubmit: async (f) => {
        if (v) await api('PUT', `api/vlans/${v.id}`, f); else await api('POST', 'api/vlans', f);
        toast(tr('VLAN gespeichert'));
        await refreshMeta();
        if (location.hash.startsWith('#/vlans')) viewVlans();
      },
    });
  }

  // ================================================================== Change log
  async function viewLog() {
    setTitle(tr('Änderungsprotokoll'));
    logState = { rows: [], q: '', timer: null, done: false };
    $('#view').innerHTML = `<div class="page-head"><div class="titles"><h1>${tr('Änderungsprotokoll')}</h1><p class="desc">${tr('Änderungen an Netzen, Adressen und Konten')}</p></div></div>
      <div class="card"><div class="card-head"><input class="input" style="max-width:320px;height:32px" data-act="log-filter" aria-label="${tr('Filter')}" placeholder="${tr('Filtern nach Text oder Benutzer…')}"></div>
      <div class="table-wrap" id="log-table"></div><div class="card-body" id="log-more" style="text-align:center"></div></div>`;
    await loadLog(false);
  }

  async function loadLog(more) {
    const before = more && logState.rows.length ? logState.rows[logState.rows.length - 1].id : '';
    const { q } = logState;
    const rows = await pageGet(`api/log?limit=100&q=${encodeURIComponent(logState.q)}${before ? `&before=${before}` : ''}`);
    if (q !== logState.q) return; // typed on in the meantime
    logState.rows = more ? logState.rows.concat(rows) : rows;
    const lbl = { create: tr('Angelegt'), update: tr('Geändert'), delete: tr('Gelöscht'), scan: tr('Scan'), import: tr('Import'), restore: tr('Wiederherstellung') };
    $('#log-table').innerHTML = logState.rows.length ? `<table class="t"><thead><tr><th>${tr('Zeitpunkt')}</th><th>${tr('Benutzer')}</th><th>${tr('Aktion')}</th><th>${tr('Details')}</th></tr></thead><tbody>
      ${logState.rows.map((r) => `<tr><td class="nowrap muted">${esc(fmtDate(r.ts))}</td><td>${esc(r.username)}</td><td><span class="badge">${esc(lbl[r.action] || r.action)}</span></td><td>${esc(trServer(r.summary))}</td></tr>`).join('')}
      </tbody></table>` : emptyState('clock', tr('Keine Einträge'));
    $('#log-more').innerHTML = rows.length === 100 ? `<button class="btn" data-act="log-more">${tr('Ältere laden')}</button>` : '';
  }

  // ================================================================== Administration
  let adminUsers = [];
  async function viewAdmin(tab) {
    if (!canEdit()) { location.hash = '#/'; return; }
    if (!isAdmin() && tab !== 'sections') tab = 'sections';
    setTitle(tr('Verwaltung'));
    const tabs = [isAdmin() && ['users', tr('Benutzer|plural')], ['sections', tr('Bereiche')], isAdmin() && ['backup', tr('Backup & Wiederherstellung')]].filter(Boolean);
    let body = '';
    if (tab === 'users') {
      adminUsers = await pageGet('api/users');
      body = `<div class="card"><div class="card-head"><h2>${icon('users')} ${tr('Benutzer|plural')}</h2><span class="spacer"></span><button class="btn primary sm" data-act="user-add">${icon('plus')} ${tr('Benutzer')}</button></div>
        <div class="table-wrap"><table class="t"><thead><tr><th>${tr('Benutzername')}</th><th>${tr('Rolle')}</th><th>${tr('Letzter Login')}</th><th>${tr('Angelegt')}</th><th></th></tr></thead><tbody>
        ${adminUsers.map((u) => `<tr><td><b style="font-weight:600">${esc(u.username)}</b>${u.id === state.user.id ? ` <span class="badge outline">${tr('du')}</span>` : ''}</td>
          <td><span class="badge ${u.role === 'admin' ? 'accent' : ''}">${esc(roleLabels()[u.role] || u.role)}</span></td>
          <td class="muted"><span class="phone-label">${tr('Letzter Login')} </span>${u.last_login ? ago(u.last_login) : tr('nie')}</td>
          <td class="muted"><span class="phone-label">${tr('Angelegt')} </span>${esc(fmtDate(u.created_at))}</td>
          <td class="actions-col"><div class="row-actions"><button class="btn ghost icon sm" data-act="user-edit" data-id="${u.id}" title="${tr('Bearbeiten')}">${icon('edit')}</button>
          ${u.id !== state.user.id ? `<button class="btn ghost icon sm danger" data-act="user-del" data-id="${u.id}" title="${tr('Löschen')}">${icon('trash')}</button>` : ''}</div></td></tr>`).join('')}
        </tbody></table></div>
        <div class="card-body faint" style="font-size:13px;border-top:1px solid var(--border)"><b>${tr('Rollen:')}</b> ${tr('Administrator – alles inkl. Benutzer &amp; Backups · Bearbeiter – Netze, Adressen, VLANs pflegen · Nur lesen – ansehen &amp; exportieren.')}</div></div>`;
    } else if (tab === 'sections') {
      state.sections = await pageGet('api/sections');
      body = `<div class="card"><div class="card-head"><h2>${icon('folder')} ${tr('Bereiche')}</h2><span class="muted" style="font-size:13px">${tr('Gruppieren Subnetze, z. B. nach Standort oder Zweck. Gleiche Netze dürfen in verschiedenen Bereichen vorkommen.')}</span><span class="spacer"></span>
        <button class="btn primary sm" data-act="sec-add">${icon('plus')} ${tr('Bereich')}</button></div>
        <div class="table-wrap"><table class="t"><thead><tr><th>${tr('Name')}</th><th>${tr('Beschreibung')}</th><th>${tr('Sortierung')}</th><th>${tr('Subnetze')}</th><th></th></tr></thead><tbody>
        ${state.sections.map((s) => `<tr><td><b style="font-weight:600">${esc(s.name)}</b></td><td class="muted">${esc(s.description)}</td><td><span class="phone-label">${tr('Sortierung')} </span>${s.sort}</td><td><span class="phone-label">${tr('Subnetze')} </span>${fmtNum(s.subnet_count)}</td>
          <td class="actions-col"><div class="row-actions"><button class="btn ghost icon sm" data-act="sec-edit" data-id="${s.id}" title="${tr('Bearbeiten')}">${icon('edit')}</button>
          <button class="btn ghost icon sm danger" data-act="sec-del" data-id="${s.id}" title="${tr('Löschen')}">${icon('trash')}</button></div></td></tr>`).join('')}
        </tbody></table></div></div>`;
    } else if (tab === 'backup') {
      const b = await pageGet('api/backup/list');
      body = `<div class="dash-grid">
        <div>
          <div class="card"><div class="card-head"><h2>${icon('download')} ${tr('Herunterladen')}</h2></div><div class="card-body" style="display:grid;gap:8px">
            ${state.xlsx ? `<a class="btn" href="${exportUrl('all?format=xlsx&free=1')}" download>${icon('sheet')} ${tr('Excel komplett inkl. freier IPs')}</a>` : ''}
            <a class="btn" href="${exportUrl('all')}" download>${icon('file')} ${tr('CSV komplett')}</a>
            <a class="btn" href="api/backup/json" download>${icon('db')} ${tr('JSON-Backup (wiederherstellbar)')}</a>
            <a class="btn" href="api/backup/db" download>${icon('db')} ${tr('SQLite-Datenbank')}</a>
            <p class="faint" style="font-size:13px;margin:8px 0 0">${tr('Excel/CSV sind zum Nachschlagen, wenn das IPAM selbst nicht läuft. Das JSON-Backup kann hier wieder eingespielt werden.')}</p>
          </div></div>
          <div class="card"><div class="card-head"><h2>${icon('restore')} ${tr('Wiederherstellen')}</h2></div><div class="card-body">
            <p style="margin-top:0">${tr('Spielt ein JSON-Backup ein und <b>ersetzt</b> alle Bereiche, VLANs, Subnetze, IP-Bereiche und Adressen. Benutzer bleiben unverändert. Vorher wird automatisch eine Sicherung der aktuellen Datenbank angelegt.')}</p>
            <button class="btn danger" data-act="restore">${icon('upload')} ${tr('JSON-Backup einspielen…')}</button>
            <input type="file" id="restore-file" accept=".json,application/json" hidden>
          </div></div>
        </div>
        <div class="card"><div class="card-head"><h2>${icon('clock')} ${tr('Automatische Sicherungen')}</h2></div><div class="card-body">
          <p style="margin-top:0" class="muted">${b.keep ? tr('Täglich wird eine Kopie der Datenbank auf dem Server abgelegt (die letzten {n} werden behalten):', { n: b.keep }) : tr('Die tägliche Sicherung ist abgeschaltet (IPAM_BACKUP_KEEP=0). Ordner:')}<br><span class="mono" style="font-size:12px">${esc(b.dir)}</span></p>
          ${b.files.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>${tr('Datei')}</th><th></th></tr></thead><tbody>${b.files.slice(0, 30).map((f) => `<tr><td><span class="mono">${esc(f.name)}</span><div class="muted">${esc(fmtDate(f.mtime))} · ${fmtNum(Math.round(f.size / 1024))} KB</div></td><td class="actions-col"><button class="btn sm" data-act="restore-copy" data-f="${esc(f.name)}">${tr('Einspielen…')}</button></td></tr>`).join('')}</tbody></table></div>` : `<p class="faint">${tr('Noch keine Sicherungen.')}</p>`}
          <p class="faint" style="font-size:13px">${tr('Notfallzugang ohne Weboberfläche:')}<br><span class="mono">python app.py reset-password &lt;${tr('benutzer')}&gt;</span></p>
        </div></div></div>`;
    }
    $('#view').innerHTML = `<div class="page-head"><div class="titles"><h1>${tr('Verwaltung')}</h1></div></div>
      <div class="tabs">${tabs.map(([k, l]) => `<a href="#/admin/${k}" class="${k === tab ? 'active' : ''}">${l}</a>`).join('')}</div>${body}`;
  }

  async function doRestore(input) {
    const file = input.files[0];
    input.value = '';
    if (!file) return;
    let data;
    try { data = JSON.parse(await readFileText(file)); } catch { toast(tr('Datei ist kein gültiges JSON'), 'err'); return; }
    restore(data, tr('{subnets} Subnetze, {addresses} Adressen, Stand {ts}', { subnets: (data.subnets || []).length, addresses: (data.addresses || []).length, ts: esc(data.created ? fmtDate(data.created) : '?') }));
  }

  async function restore(data, what) {
    if (!(await confirmBox({ title: tr('Backup wiederherstellen?'), text: `${tr('Alle aktuellen Netzdaten werden durch die Sicherung ersetzt:')}<br><b>${what}</b>`, ok: tr('Wiederherstellen') }))) return;
    try { await api('POST', 'api/backup/restore', data); toast(tr('Wiederherstellung abgeschlossen')); cur = null; await refreshMeta(); viewAdmin('backup'); } catch (e) { toast(e.message, 'err'); }
  }

  function sectionModal(s = null) {
    formModal({
      title: s ? tr('Bereich bearbeiten') : tr('Bereich anlegen'), size: 'sm',
      fields: `<div class="field"><label>${tr('Name')}</label><input class="input" name="name" value="${esc(s ? s.name : '')}" autofocus placeholder="${tr('z. B. Zuhause, Rechenzentrum, VPN')}"></div>
        <div class="field"><label>${tr('Beschreibung')}</label><input class="input" name="description" value="${esc(s ? s.description : '')}"></div>
        <div class="field"><label>${tr('Sortierung')}</label><input class="input" type="number" name="sort" value="${esc(s ? s.sort : 0)}"><span class="hint">${tr('Kleinere Zahl = weiter oben')}</span></div>`,
      onSubmit: async (f) => {
        if (s) await api('PUT', `api/sections/${s.id}`, f); else await api('POST', 'api/sections', f);
        toast(tr('Bereich gespeichert'));
        await refreshMeta();
        if (location.hash.startsWith('#/admin')) viewAdmin('sections');
      },
    });
  }

  function userModal(u = null) {
    const roles = Object.entries(roleLabels()).map(([k, l]) => `<option value="${k}" ${(u ? u.role : 'editor') === k ? 'selected' : ''}>${l}</option>`).join('');
    formModal({
      title: u ? tr('Benutzer „{name}“', { name: u.username }) : tr('Benutzer anlegen'), size: 'sm', submit: u ? tr('Speichern') : tr('Anlegen'),
      fields: `${u ? '' : `<div class="field"><label>${tr('Benutzername')}</label><input class="input" name="username" autofocus></div>`}
        <div class="field"><label>${tr('Rolle')}</label><select class="input" name="role">${roles}</select></div>
        <div class="field"><label>${u ? tr('Neues Passwort') : tr('Passwort')}</label><input class="input" type="password" name="password" autocomplete="new-password" placeholder="${u ? tr('leer lassen = unverändert') : tr('mind. 8 Zeichen')}"></div>`,
      onSubmit: async (f) => {
        if (u) await api('PUT', `api/users/${u.id}`, { role: f.role, password: f.password || undefined });
        else await api('POST', 'api/users', f);
        toast(tr('Benutzer gespeichert'));
        if (u && u.id === state.user.id) await boot(); else viewAdmin('users'); // own role or password: new session
      },
    });
  }

  function passwordModal() {
    formModal({
      title: tr('Passwort ändern'), size: 'sm',
      fields: `<div class="field"><label>${tr('Aktuelles Passwort')}</label><input class="input" type="password" name="current" autocomplete="current-password" autofocus></div>
        <div class="field"><label>${tr('Neues Passwort')}</label><input class="input" type="password" name="new" autocomplete="new-password"><span class="hint">${tr('Mindestens 8 Zeichen. Andere Sitzungen werden abgemeldet.')}</span></div>
        <div class="field"><label>${tr('Wiederholen')}</label><input class="input" type="password" name="new2" autocomplete="new-password"></div>`,
      onSubmit: async (f) => {
        if (f.new !== f.new2) throw new Error(tr('Neue Passwörter stimmen nicht überein'));
        const s = await api('POST', 'api/me/password', { current: f.current, new: f.new });
        state.csrf = s.csrf;
        toast(tr('Passwort geändert'));
      },
    });
  }

  // ================================================================== Search
  let searchSel = -1;
  let searchTimer = null;
  function hideSearch() { const r = $('#qres'); if (r) r.classList.add('hidden'); }
  function setupSearch() {
    const q = $('#q');
    const res = $('#qres');
    q.addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(async () => {
        const v = q.value.trim();
        if (v.length < 2) { hideSearch(); return; }
        try {
          const r = await api('GET', `api/search?q=${encodeURIComponent(v)}`);
          if (q.value.trim() !== v) return; // typed on in the meantime
          const items = [];
          if (r.addresses.length) {
            items.push(`<h6>${tr('Adressen')}</h6>`);
            r.addresses.slice(0, 12).forEach((a) => items.push(`<a href="#/subnet/${a.subnet_id}?ip=${encodeURIComponent(a.ip)}"><span class="badge" title="${esc(state.statuses[a.status])}"><span class="dot st-${esc(a.status)}"></span></span><span class="r-main">${esc(a.ip)}</span><span class="r-sub">${esc(a.hostname || a.description || a.mac)} · ${esc(a.subnet_cidr)}</span></a>`));
          }
          if (r.subnets.length) {
            items.push(`<h6>${tr('Subnetze')}</h6>`);
            r.subnets.slice(0, 8).forEach((s) => items.push(`<a href="#/subnet/${s.id}">${icon('network')}<span class="r-main">${esc(s.cidr)}</span><span class="r-sub">${esc(s.name)} · ${esc(s.section_name)}</span></a>`));
          }
          if (r.vlans.length) {
            items.push(`<h6>${tr('VLANs')}</h6>`);
            r.vlans.slice(0, 5).forEach((v2) => items.push(`<a href="#/vlans">${icon('layers')}<span class="r-main">VLAN ${esc(v2.number)}</span><span class="r-sub">${esc(v2.name)}</span></a>`));
          }
          res.innerHTML = items.join('') || `<div class="empty">${tr('Keine Treffer')}</div>`;
          res.classList.remove('hidden');
          searchSel = -1;
        } catch (e) { toast(e.message, 'err'); }
      }, 160);
    });
    q.addEventListener('focus', () => { if (res.innerHTML && q.value.trim().length >= 2) res.classList.remove('hidden'); });
    q.addEventListener('keydown', (e) => {
      const links = $$('a', res);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        searchSel = Math.max(0, Math.min(links.length - 1, searchSel + (e.key === 'ArrowDown' ? 1 : -1)));
        links.forEach((l, i) => l.classList.toggle('sel', i === searchSel));
        links[searchSel]?.scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'Enter') {
        const l = links[Math.max(0, searchSel)];
        if (l) l.click();
      } else if (e.key === 'Escape') { hideSearch(); q.blur(); }
    });
    res.addEventListener('click', (e) => {
      const l = e.target.closest('a');
      if (!l) return;
      hideSearch(); q.value = ''; q.blur();
      if (l.getAttribute('href') === location.hash) route(); // same hit again: no hashchange
    });
  }

  // ================================================================== Keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('dialog[open]')) {
      showTile(null);
      const menu = $('.dd-menu');
      if (menu) { menu.previousElementSibling.focus(); closeMenus(); }
      else if ($('.nav-open')) { $('#shell').classList.remove('nav-open'); $('#menu-btn').focus(); }
    }
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
    if (typing || e.ctrlKey || e.metaKey || e.altKey || $('dialog[open]')) return;
    if (e.key === '/' && $('#q')) { e.preventDefault(); $('#q').focus(); }
    if ((e.key === 'n' || e.key === '+') && cur && canEdit() && location.hash.startsWith('#/subnet/')) { e.preventDefault(); addressModal({}); }
  });

  boot();
})();
