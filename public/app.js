/* ShiShop frontend — a small vanilla-JS single page app. */
(() => {
  'use strict';

  // ---------- utilities ----------
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const esc = (v) =>
    String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad = (n) => String(n).padStart(2, '0');
  const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const todayStr = () => ymd(new Date());

  async function api(method, url, body) {
    const res = await fetch(url, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
      credentials: 'same-origin',
    });
    let data = null;
    try { data = await res.json(); } catch { /* empty body */ }
    if (!res.ok) {
      if (res.status === 401 && !url.startsWith('/api/auth/')) {
        state.user = null;
        go('/login');
      }
      throw new Error((data && data.error) || `Request failed (${res.status})`);
    }
    return data;
  }

  function toast(msg, isErr = false) {
    const el = document.createElement('div');
    el.className = 'toast' + (isErr ? ' err' : '');
    el.innerHTML = `${icon(isErr ? 'alert' : 'check', 'sm')}<span></span>`;
    el.querySelector('span').textContent = msg;
    $('#toast-root').appendChild(el);
    setTimeout(() => el.remove(), 3200);
  }

  const money = (v) => {
    const cur = state.shop?.currency || 'USD';
    try {
      return new Intl.NumberFormat(undefined, { style: 'currency', currency: cur, maximumFractionDigits: 2 }).format(v || 0);
    } catch {
      return `${cur} ${(Number(v) || 0).toFixed(2)}`;
    }
  };
  const qtyFmt = (v) => (Number.isInteger(Number(v)) ? String(Number(v)) : Number(v).toFixed(2));
  const pct = (v) => `${(Number(v) || 0).toFixed(1)}%`;
  const signCls = (v) => (v > 0 ? 'pos' : v < 0 ? 'neg' : '');
  const fmtDate = (s) => {
    if (!s) return '';
    const d = new Date(s + 'T00:00:00');
    return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  };

  function formData(form) {
    const out = {};
    for (const el of form.elements) {
      if (!el.name) continue;
      out[el.name] = el.type === 'checkbox' ? el.checked : el.value;
    }
    return out;
  }

  // Wrap a submit handler with a disabled button + error display.
  function onSubmit(form, handler) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = form.querySelector('button[type=submit]') || document.querySelector(`button[form="${form.id}"]`);
      const errBox = form.querySelector('.form-error');
      if (errBox) errBox.classList.add('hidden');
      if (btn) btn.disabled = true;
      try {
        await handler(formData(form));
      } catch (err) {
        if (errBox) {
          errBox.textContent = err.message;
          errBox.classList.remove('hidden');
        } else toast(err.message, true);
      } finally {
        if (btn) btn.disabled = false;
      }
    });
  }

  // ---------- icons (line icons, 24px grid) ----------
  const ICONS = {
    grid: '<rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/>',
    cart: '<circle cx="9" cy="20" r="1.4"/><circle cx="18" cy="20" r="1.4"/><path d="M2.5 3h2.6l2.4 12.2a2 2 0 0 0 2 1.6h8.1a2 2 0 0 0 2-1.5L21.5 8H6"/>',
    box: '<path d="M21 8 12 3 3 8v8l9 5 9-5z"/><path d="m3 8 9 5 9-5M12 13v8"/>',
    receipt: '<path d="M5 3h14v18l-3-2-2 2-2-2-2 2-2-2-3 2z"/><path d="M9 8h6M9 12h6"/>',
    truck: '<path d="M2 6h11v10H2zM13 10h4l4 4v2h-8z"/><circle cx="6" cy="18" r="2"/><circle cx="17" cy="18" r="2"/>',
    wallet: '<path d="M19 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-3"/><path d="M3 7h16a2 2 0 0 1 2 2v3h-4a2 2 0 0 0 0 4h4"/>',
    chart: '<path d="M3 3v18h18"/><path d="M8 16v-5M13 16V8M18 16v-3"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
    bell: '<path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 16v-4M12 8h.01"/>',
    logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
    edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
    trash: '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v5M14 11v5"/>',
    history: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    chevron: '<path d="m6 9 6 6 6-6"/>',
    arrowUp: '<path d="M7 17 17 7M8 7h9v9"/>',
    arrowDown: '<path d="M7 7l10 10M17 8v9H8"/>',
    arrowRight: '<path d="M5 12h14M13 6l6 6-6 6"/>',
    store: '<path d="M3 9l1.5-5h15L21 9M3 9h18a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0M5 12v8h14v-8"/>',
    tag: '<path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z"/><circle cx="7.5" cy="7.5" r="1.3"/>',
    alert: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
    coins: '<circle cx="9" cy="9" r="6"/><path d="M15.5 9.3A6 6 0 1 1 9.3 15.5"/>',
    trend: '<path d="m22 7-8.5 8.5-5-5L2 17"/><path d="M16 7h6v6"/>',
    swap: '<path d="M7 4 3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7"/>',
    sliders: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>',
    x: '<path d="M18 6 6 18M6 6l12 12"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    tool: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.8-3.8a6 6 0 0 1-7.9 7.9l-6.9 6.9a2.1 2.1 0 0 1-3-3l6.9-6.9a6 6 0 0 1 7.9-7.9z"/>',
    sparkle: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 17l.8 2.2L22 20l-2.2.8L19 23l-.8-2.2L16 20l2.2-.8z"/>',
    bag: '<path d="M5 8h14l-1 13H6z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/>',
  };
  const icon = (name, size = '') => `<svg class="i ${size}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] || ''}</svg>`;
  const logo = () => `<span class="logo">${icon('bag')}</span>`;

  // ---------- theme ----------
  const theme = () => document.documentElement.dataset.theme || 'light';
  function setTheme(t) {
    document.documentElement.dataset.theme = t;
    localStorage.setItem('theme', t);
  }
  setTheme(localStorage.getItem('theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));

  // ---------- modal ----------
  function openModal({ title, body, foot = '', wide = false, onMount }) {
    const root = $('#modal-root');
    root.innerHTML = `
      <div class="modal-bg">
        <div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true">
          <div class="modal-head"><h2>${esc(title)}</h2><span class="spacer"></span>
            <button class="ghost icon sm" data-close aria-label="Close">${icon('x')}</button></div>
          <div class="modal-body">${body}</div>
          ${foot ? `<div class="modal-foot">${foot}</div>` : ''}
        </div>
      </div>`;
    const bg = $('.modal-bg', root);
    const close = () => { root.innerHTML = ''; document.removeEventListener('keydown', onKey); };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    bg.addEventListener('mousedown', (e) => { if (e.target === bg) close(); });
    $$('[data-close]', root).forEach((b) => b.addEventListener('click', close));
    if (onMount) onMount($('.modal', root), close);
    const first = $('.modal-body input:not([type=hidden]), .modal-body select', root);
    if (first) first.focus();
    return close;
  }

  function confirmBox(message, { okText = 'Delete', danger = true } = {}) {
    return new Promise((resolve) => {
      let answered = false;
      openModal({
        title: 'Are you sure?',
        body: `<p style="margin:0">${esc(message)}</p>`,
        foot: `<button data-close>Cancel</button><button class="${danger ? 'primary' : 'primary'}" id="cb-ok">${esc(okText)}</button>`,
        onMount: (m, close) => {
          $('#cb-ok', m).addEventListener('click', () => { answered = true; close(); resolve(true); });
          $$('[data-close]', m).forEach((b) => b.addEventListener('click', () => { if (!answered) resolve(false); }));
        },
      });
    });
  }

  // ---------- state & routing ----------
  const state = {
    user: null,
    shops: [],
    shop: null,
    period: { key: '30d', from: '', to: '' },
  };

  const PERIODS = [
    ['today', 'Today'],
    ['7d', '7 days'],
    ['30d', '30 days'],
    ['month', 'This month'],
    ['lastmonth', 'Last month'],
    ['year', 'This year'],
    ['all', 'All time'],
    ['custom', 'Custom'],
  ];

  function periodRange(p = state.period) {
    const now = new Date();
    const t = ymd(now);
    const daysAgo = (n) => { const d = new Date(now); d.setDate(d.getDate() - n); return ymd(d); };
    switch (p.key) {
      case 'today': return { from: t, to: t };
      case '7d': return { from: daysAgo(6), to: t };
      case '30d': return { from: daysAgo(29), to: t };
      case 'month': return { from: ymd(new Date(now.getFullYear(), now.getMonth(), 1)), to: t };
      case 'lastmonth': return {
        from: ymd(new Date(now.getFullYear(), now.getMonth() - 1, 1)),
        to: ymd(new Date(now.getFullYear(), now.getMonth(), 0)),
      };
      case 'year': return { from: `${now.getFullYear()}-01-01`, to: t };
      case 'custom': return { from: p.from || daysAgo(29), to: p.to || t };
      default: return { from: '', to: '' };
    }
  }
  const rangeQuery = () => {
    const r = periodRange();
    return new URLSearchParams(Object.entries(r).filter(([, v]) => v)).toString();
  };
  const periodLabel = () => {
    const p = PERIODS.find(([k]) => k === state.period.key);
    if (state.period.key === 'custom') { const r = periodRange(); return `${fmtDate(r.from)} – ${fmtDate(r.to)}`; }
    return p ? p[1] : '';
  };

  function periodPicker(onChange) {
    const wrap = document.createElement('div');
    wrap.className = 'row';
    const r = periodRange();
    wrap.innerHTML = `
      <div class="seg">${PERIODS.map(([k, l]) => `<button data-k="${k}" class="${state.period.key === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      <div class="row ${state.period.key === 'custom' ? '' : 'hidden'}" data-custom>
        <input type="date" value="${r.from}" data-from style="width:auto" /> <span class="muted">to</span>
        <input type="date" value="${r.to}" data-to style="width:auto" />
      </div>`;
    $$('[data-k]', wrap).forEach((b) =>
      b.addEventListener('click', () => {
        state.period = { ...state.period, key: b.dataset.k };
        if (b.dataset.k === 'custom') {
          const cur = periodRange({ key: 'custom', from: state.period.from, to: state.period.to });
          state.period.from = cur.from; state.period.to = cur.to;
        }
        onChange();
      })
    );
    $$('[data-from],[data-to]', wrap).forEach((inp) =>
      inp.addEventListener('change', () => {
        state.period.from = $('[data-from]', wrap).value;
        state.period.to = $('[data-to]', wrap).value;
        onChange();
      })
    );
    return wrap;
  }

  function go(path) {
    if (location.hash !== '#' + path) location.hash = path;
    else route();
  }

  async function loadShops() {
    state.shops = await api('GET', '/api/shops');
  }

  const SHOP_PAGES = {
    dashboard: ['grid', 'Overview', renderDashboard],
    sell: ['cart', 'Sell', renderSell],
    inventory: ['box', 'Inventory', renderInventory],
    sales: ['receipt', 'Sales', renderSales],
    purchases: ['truck', 'Purchases', renderPurchases],
    expenses: ['wallet', 'Expenses', renderExpenses],
    reports: ['chart', 'Reports', renderReports],
    settings: ['settings', 'Settings', renderSettings],
  };

  async function route() {
    const path = location.hash.replace(/^#/, '') || '/';
    $('#modal-root').innerHTML = '';
    if (path === '/login' || path === '/signup') {
      if (state.user) return go('/shops');
      return renderAuth(path === '/signup' ? 'signup' : 'login');
    }
    if (!state.user) return go('/login');
    if (path === '/' || path === '/shops') {
      await loadShops();
      return renderShops();
    }
    const m = path.match(/^\/shop\/(\d+)(?:\/(\w+))?/);
    if (m) {
      const id = Number(m[1]);
      const page = SHOP_PAGES[m[2]] ? m[2] : 'dashboard';
      if (!state.shops.length || !state.shops.find((s) => s.id === id)) await loadShops();
      const shop = state.shops.find((s) => s.id === id);
      if (!shop) return go('/shops');
      state.shop = shop;
      localStorage.setItem('lastShop', String(id));
      return renderShopLayout(page);
    }
    go('/shops');
  }

  // ---------- auth ----------
  function renderAuth(mode) {
    const signup = mode === 'signup';
    $('#app').innerHTML = `
      <div class="auth-wrap">
        <div class="auth-side">
          <div class="brand">${logo()} ShiShop</div>
          <div>
            <h2>Run your shop with clear numbers.</h2>
            <p>Inventory, sales, purchases and expenses in one place, with your real profit worked out for you.</p>
          </div>
          <div class="stats">
            <div class="stat">Products &amp; services<b>One catalog</b></div>
            <div class="stat">Profit<b>Live, per sale</b></div>
            <div class="stat">Reports<b>P&amp;L + CSV</b></div>
          </div>
        </div>
        <div class="auth-main">
          <div class="auth-card">
            <div class="brand">${logo()} ShiShop</div>
            <h1>${signup ? 'Create your account' : 'Welcome back'}</h1>
            <p class="muted" style="margin:0">${signup ? 'Start managing your shop in minutes.' : 'Log in to manage your shop.'}</p>
            <form id="auth-form">
              <div class="error form-error hidden"></div>
              ${signup ? `<div class="field"><label>Your name</label><input name="name" required autocomplete="name" placeholder="Sara Ahmed" /></div>` : ''}
              <div class="field"><label>Email</label><input name="email" type="email" required autocomplete="email" placeholder="you@example.com" /></div>
              <div class="field"><label>Password</label><input name="password" type="password" required minlength="${signup ? 8 : 1}"
                autocomplete="${signup ? 'new-password' : 'current-password'}" placeholder="${signup ? 'At least 8 characters' : '••••••••'}" /></div>
              <button class="primary" type="submit">${signup ? 'Create account' : 'Log in'}</button>
            </form>
            <p class="small muted" style="text-align:center;margin:20px 0 0">
              ${signup ? 'Already have an account? <a href="#/login" style="color:var(--text);font-weight:600">Log in</a>'
                : 'New here? <a href="#/signup" style="color:var(--text);font-weight:600">Create an account</a>'}
            </p>
          </div>
        </div>
      </div>`;
    onSubmit($('#auth-form'), async (d) => {
      const { user } = await api('POST', signup ? '/api/auth/signup' : '/api/auth/login', d);
      state.user = user;
      await loadShops();
      const last = Number(localStorage.getItem('lastShop'));
      if (state.shops.length === 1) go(`/shop/${state.shops[0].id}/dashboard`);
      else if (state.shops.find((s) => s.id === last)) go(`/shop/${last}/dashboard`);
      else go('/shops');
    });
  }

  async function logout() {
    await api('POST', '/api/auth/logout').catch(() => {});
    state.user = null; state.shops = []; state.shop = null;
    go('/login');
  }

  // ---------- shops list ----------
  const CURRENCIES = ['USD', 'EUR', 'GBP', 'ETB', 'KES', 'NGN', 'ZAR', 'EGP', 'AED', 'SAR', 'INR', 'PKR', 'TRY', 'CAD', 'AUD', 'JPY', 'CNY', 'BRL', 'MXN'];
  const currencyOptions = (sel) =>
    [...new Set([sel, ...CURRENCIES].filter(Boolean))].map((c) => `<option ${c === sel ? 'selected' : ''}>${esc(c)}</option>`).join('');
  const initials = (name) => esc(String(name || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase());

  function userChip() {
    return `<button class="pill user-chip" id="user-chip" aria-haspopup="menu">
      <span class="avatar">${initials(state.user.name)}</span>
      <span class="who"><b>${esc(state.user.name)}</b><span>${esc(state.user.email)}</span></span>
      ${icon('chevron', 'sm')}
    </button>`;
  }

  function bindUserMenu() {
    const chip = $('#user-chip');
    chip.addEventListener('click', (e) => {
      e.stopPropagation();
      const open = $('.menu', chip.parentElement);
      if (open) { open.remove(); return; }
      const m = document.createElement('div');
      m.className = 'menu';
      m.innerHTML = `
        ${state.shops.map((s) => `<a href="#/shop/${s.id}/dashboard">${icon('store', 'sm')} ${esc(s.name)}</a>`).join('')}
        <a href="#/shops">${icon('grid', 'sm')} All shops</a>
        <hr />
        ${state.shop ? `<a href="#/shop/${state.shop.id}/settings">${icon('settings', 'sm')} Shop settings</a>` : ''}
        <button data-theme-toggle>${icon(theme() === 'dark' ? 'sun' : 'moon', 'sm')} ${theme() === 'dark' ? 'Light' : 'Dark'} mode</button>
        <button data-logout>${icon('logout', 'sm')} Log out</button>`;
      chip.parentElement.appendChild(m);
      $('[data-logout]', m).addEventListener('click', logout);
      $('[data-theme-toggle]', m).addEventListener('click', () => { setTheme(theme() === 'dark' ? 'light' : 'dark'); m.remove(); });
      $$('a', m).forEach((a) => a.addEventListener('click', () => m.remove()));
      setTimeout(() => document.addEventListener('click', function off(ev) {
        if (!m.contains(ev.target)) { m.remove(); document.removeEventListener('click', off); }
      }));
    });
  }

  function renderShops() {
    state.shop = null;
    const none = !state.shops.length;
    $('#app').innerHTML = `
      <div class="shell">
        <div class="topbar">
          <div class="pill logo-pill"><span class="brand">${logo()} ShiShop</span></div>
          <span class="spacer"></span>
          <div style="position:relative">${userChip()}</div>
        </div>
        <div style="max-width:1080px;margin:0 auto">
          <div class="page-head"><div><h1>${none ? `Welcome, ${esc(state.user.name.split(' ')[0])}` : 'Your shops'}</h1>
            <p>${none ? 'Create your first shop to start tracking stock, sales and profit.' : 'Pick a shop to manage, or start a new one.'}</p></div></div>
          ${none ? `<div class="card" style="max-width:520px">${shopForm()}</div>` : `
          <div class="shop-grid">
            ${state.shops.map((s) => `
              <div class="card shop-card" data-id="${s.id}">
                <div class="avatar">${initials(s.name)}</div>
                <h2>${esc(s.name)}</h2>
                <div class="muted small" style="margin-top:6px">${esc(s.description || 'No description')}</div>
                <div class="row" style="margin-top:16px"><span class="badge">${esc(s.currency)}</span><span class="spacer"></span>${icon('arrowRight', 'sm')}</div>
              </div>`).join('')}
            <button class="card shop-card new" id="new-shop">${icon('plus', 'lg')}<span>New shop</span></button>
          </div>`}
        </div>
      </div>`;
    bindUserMenu();
    $$('.shop-card[data-id]').forEach((c) => c.addEventListener('click', () => go(`/shop/${c.dataset.id}/dashboard`)));
    if (none) bindShopForm($('#shop-form'));
    else $('#new-shop').addEventListener('click', () =>
      openModal({ title: 'New shop', body: shopForm(), onMount: (m) => bindShopForm($('#shop-form', m)) }));
  }

  function shopForm() {
    return `
      <form id="shop-form">
        <div class="error form-error hidden"></div>
        <div class="field"><label>Shop name</label><input name="name" required placeholder="e.g. Sara's Boutique" /></div>
        <div class="field"><label>What do you sell? <span class="muted">(optional)</span></label>
          <input name="description" placeholder="Clothes, phone repair, groceries…" /></div>
        <div class="field"><label>Currency</label><select name="currency">${currencyOptions('USD')}</select></div>
        <button class="primary" type="submit">Create shop</button>
      </form>`;
  }

  function bindShopForm(form) {
    onSubmit(form, async (d) => {
      const s = await api('POST', '/api/shops', d);
      state.shops.push(s);
      toast('Shop created');
      go(`/shop/${s.id}/dashboard`);
    });
  }

  // ---------- shop layout ----------
  const base = () => `/api/shops/${state.shop.id}`;

  function renderShopLayout(page) {
    const id = state.shop.id;
    const dark = theme() === 'dark';
    $('#app').innerHTML = `
      <div class="shell">
        <header class="topbar">
          <a class="pill logo-pill" href="#/shop/${id}/dashboard">
            <span class="brand">${logo()}</span>
            <span class="shop-name"><b>${esc(state.shop.name)}</b><small>ShiShop</small></span>
          </a>
          <nav class="pill nav-pill">
            ${Object.entries(SHOP_PAGES).filter(([k]) => k !== 'settings').map(([k, [ico, label]]) =>
              `<a href="#/shop/${id}/${k}" class="${k === page ? 'active' : ''}">${icon(ico, 'sm')}${label}</a>`).join('')}
          </nav>
          <div class="pill icon-pill">
            <button title="Search inventory" id="tb-search">${icon('search')}</button>
            <button title="Low stock alerts" id="tb-bell">${icon('bell')}<span class="dot hidden"></span></button>
            <button title="How profit is calculated" id="tb-help">${icon('info')}</button>
          </div>
          <div style="position:relative">${userChip()}</div>
        </header>
        <div class="body">
          <aside class="rail">
            <div class="pill">
              <button title="Light mode" data-set-theme="light" class="${dark ? '' : 'active'}">${icon('sun')}</button>
              <button title="Dark mode" data-set-theme="dark" class="${dark ? 'active' : ''}">${icon('moon')}</button>
            </div>
            <div class="pill">
              <a href="#/shop/${id}/dashboard" title="Overview" class="${page === 'dashboard' ? 'active' : ''}">${icon('grid')}</a>
              <button title="New sale" data-q="sale">${icon('cart')}</button>
              <button title="Add item" data-q="item">${icon('tag')}</button>
              <button title="Record purchase" data-q="purchase">${icon('truck')}</button>
              <button title="Add expense" data-q="expense">${icon('wallet')}</button>
              <a href="#/shop/${id}/settings" title="Shop settings" class="${page === 'settings' ? 'active' : ''}">${icon('settings')}</a>
            </div>
            <div class="pill">
              <a href="#/shops" title="Switch shop">${icon('swap')}</a>
              <button title="Log out" data-logout>${icon('logout')}</button>
            </div>
          </aside>
          <main class="content" id="main"></main>
        </div>
      </div>`;
    const main = $('#main');
    const refresh = () => SHOP_PAGES[page][2](main);
    bindUserMenu();
    $$('[data-set-theme]').forEach((b) => b.addEventListener('click', () => {
      setTheme(b.dataset.setTheme);
      $$('[data-set-theme]').forEach((x) => x.classList.toggle('active', x === b));
    }));
    $('[data-logout]').addEventListener('click', logout);
    $$('[data-q]').forEach((b) => b.addEventListener('click', () => {
      const q = b.dataset.q;
      if (q === 'sale') go(`/shop/${id}/sell`);
      if (q === 'item') itemModal(null, refresh);
      if (q === 'purchase') purchaseModal(null, refresh);
      if (q === 'expense') expenseModal(null, refresh);
    }));
    $('#tb-search').addEventListener('click', () => {
      if (page === 'inventory') { const q = $('#q'); if (q) q.focus(); } else go(`/shop/${id}/inventory`);
    });
    $('#tb-help').addEventListener('click', () => openModal({
      title: 'How your profit is calculated',
      body: `<div class="pl" style="max-width:none">
        <div><span>Revenue</span><span class="muted">Sales after discounts</span></div>
        <div><span>− Cost of goods sold</span><span class="muted">Purchase price of what you sold</span></div>
        <div class="total"><span>= Gross profit</span><span></span></div>
        <div><span>− Expenses</span><span class="muted">Rent, salaries, bills…</span></div>
        <div class="final"><span>= Net profit</span><span></span></div></div>
        <p class="muted small" style="margin-bottom:0">Buying stock is not an expense on the day you buy it. It is counted as cost of goods sold when those items sell.</p>`,
    }));
    // Low-stock alerts in the bell
    let lowStock = [];
    api('GET', `${base()}/summary?from=${todayStr()}&to=${todayStr()}`).then((s) => {
      lowStock = s.low_stock;
      const dot = $('#tb-bell .dot');
      if (dot) dot.classList.toggle('hidden', !lowStock.length);
    }).catch(() => {});
    $('#tb-bell').addEventListener('click', () => openModal({
      title: 'Low stock alerts',
      body: lowStock.length ? `<div class="table-wrap plain"><table><tbody>${lowStock.map((i) => `
        <tr><td><strong>${esc(i.name)}</strong><div class="small muted">Alert at ${qtyFmt(i.low_stock)} ${esc(i.unit)}</div></td>
        <td class="right"><span class="badge ${i.stock_qty <= 0 ? 'out' : 'low'}">${qtyFmt(i.stock_qty)} ${esc(i.unit)} left</span></td></tr>`).join('')}
        </tbody></table></div>` : emptyState('check', 'All stocked up. Nothing is running low.'),
    }));
    refresh().catch((err) => {
      main.innerHTML = `<div class="error">${esc(err.message)}</div>`;
    });
  }

  function pageHead(title, actionsHtml = '', sub = '') {
    return `<div class="page-head"><div><h1>${esc(title)}</h1>${sub ? `<p>${sub}</p>` : ''}</div><span class="spacer"></span><div class="row">${actionsHtml}</div></div>`;
  }

  const emptyState = (ico, text) => `<div class="empty"><div class="chip-ico">${icon(ico)}</div>${text}</div>`;

  // ---------- dashboard ----------
  function greeting() {
    const h = new Date().getHours();
    return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
  }

  // The period of the same length just before the selected one, for comparisons.
  function previousRange() {
    const r = periodRange();
    if (!r.from || !r.to) return null;
    const from = new Date(r.from + 'T00:00:00'), to = new Date(r.to + 'T00:00:00');
    const days = Math.round((to - from) / 86400e3) + 1;
    const pTo = new Date(from); pTo.setDate(pTo.getDate() - 1);
    const pFrom = new Date(pTo); pFrom.setDate(pFrom.getDate() - days + 1);
    return { from: ymd(pFrom), to: ymd(pTo) };
  }

  function delta(cur, prev, { invert = false } = {}) {
    if (prev == null) return '';
    if (!prev) return cur ? `<span class="delta flat">new</span>` : `<span class="delta flat">–</span>`;
    const ch = ((cur - prev) / Math.abs(prev)) * 100;
    if (Math.abs(ch) < 0.05) return `<span class="delta flat">0%</span>`;
    const good = invert ? ch < 0 : ch > 0;
    return `<span class="delta ${good ? '' : 'down'}">${icon(ch > 0 ? 'arrowUp' : 'arrowDown', 'sm')}${Math.abs(ch).toFixed(Math.abs(ch) >= 10 ? 0 : 1)}%</span>`;
  }

  const PAY_STATUS = { cash: 'green', card: 'violet', mobile: 'accent', bank: 'amber', credit: 'red', other: '' };
  const saleNo = (id) => `INV-${String(id).padStart(5, '0')}`;

  async function renderDashboard(main) {
    const firstName = esc(state.user.name.split(' ')[0]);
    main.innerHTML = pageHead(`${greeting()}, ${firstName}`, '', `Here's how <strong style="color:var(--text);font-weight:600">${esc(state.shop.name)}</strong> is doing. Track stock, sales and profit at a glance.`) +
      '<div class="toolbar" id="pp"></div><div id="dash"><div class="muted">Loading…</div></div>';
    $('#pp').appendChild(periodPicker(() => renderDashboard(main)));

    const prev = previousRange();
    const [s, p, sales] = await Promise.all([
      api('GET', `${base()}/summary?${rangeQuery()}`),
      prev ? api('GET', `${base()}/summary?from=${prev.from}&to=${prev.to}`) : Promise.resolve(null),
      api('GET', `${base()}/sales?${rangeQuery()}`),
    ]);
    const vs = prev ? 'vs previous period' : esc(periodLabel());
    const loss = s.net_profit < 0;
    const empty = s.product_count + s.service_count === 0;
    const spendPct = s.revenue > 0 ? Math.min(((s.cogs + s.expenses) / s.revenue) * 100, 100) : (s.expenses > 0 ? 100 : 0);
    const kpi = (cls, label, ico, value, d, valueCls = '') => `
      <div class="kpi ${cls}">
        <div class="top"><span class="label">${label}</span><span class="chip-ico">${icon(ico, 'sm')}</span></div>
        <div class="value ${valueCls}">${value}</div>
        <div class="sub">${d}<span>${esc(periodLabel())}</span></div>
      </div>`;

    $('#dash').innerHTML = `
      ${empty ? `<div class="card" style="margin-bottom:16px;display:flex;gap:16px;align-items:center;flex-wrap:wrap">
        <span class="chip-ico" style="background:var(--accent-soft);color:var(--accent);width:44px;height:44px">${icon('sparkle')}</span>
        <div style="flex:1;min-width:220px"><h2>Let's set up your shop</h2>
        <p class="muted" style="margin:4px 0 0">Add the products or services you sell, record sales and expenses, and your profit is worked out automatically.</p></div>
        <button class="primary" id="start-item">${icon('plus', 'sm')} Add your first item</button></div>` : ''}
      <div class="dash">
        <div class="left-stack" style="grid-row: span 3">
          <div class="card balance">
            <div class="row"><span class="muted">Net profit</span><span class="spacer"></span><span class="badge">${esc(state.shop.currency)}</span></div>
            <div class="big ${loss ? 'neg' : ''}">${money(s.net_profit)}</div>
            <div class="sub row small muted">${p ? delta(s.net_profit, p.net_profit) : ''}<span>${vs}</span></div>
            <div class="actions">
              <button class="primary" id="q-sale">${icon('cart', 'sm')} New sale</button>
              <button class="soft" id="q-expense">${icon('wallet', 'sm')} Expense</button>
            </div>
            <div class="tile">
              <div class="row small" style="margin-bottom:12px"><strong style="font-weight:600">Stock</strong><span class="muted">|&nbsp; ${s.product_count} products · ${s.service_count} services</span>
                <span class="spacer"></span><button class="ghost sm icon" id="q-item" title="Add item">${icon('plus', 'sm')}</button></div>
              <div class="mini-tiles">
                <div class="mini"><div class="t">${icon('coins', 'sm')} At cost</div><div class="v" title="${esc(money(s.inventory_value_cost))}">${money(s.inventory_value_cost)}</div><div class="s muted">Your cost</div></div>
                <div class="mini"><div class="t">${icon('tag', 'sm')} At retail</div><div class="v" title="${esc(money(s.inventory_value_retail))}">${money(s.inventory_value_retail)}</div><div class="s pos">+${money(s.inventory_value_retail - s.inventory_value_cost)}</div></div>
                <div class="mini"><div class="t">${icon('alert', 'sm')} Low</div><div class="v">${s.low_stock.length}</div><div class="s ${s.low_stock.length ? 'neg' : 'pos'}">${s.low_stock.length ? 'Need restock' : 'All good'}</div></div>
              </div>
            </div>
          </div>
          <div class="card">
            <div class="card-head"><h2>Spending vs. revenue</h2></div>
            <div class="progress"><span style="width:${spendPct}%"></span></div>
            <div class="row small" style="margin-top:10px"><span><strong>${money(s.cogs + s.expenses)}</strong> <span class="muted">costs out of</span></span>
              <span class="spacer"></span><strong>${money(s.revenue)}</strong></div>
            <div class="hint">Cost of goods sold plus expenses, against what you took in.</div>
          </div>
          <div class="card">
            <div class="card-head"><h2>Low stock</h2><span class="spacer"></span><a class="small muted" href="#/shop/${state.shop.id}/inventory">View all</a></div>
            ${s.low_stock.length ? `<div class="table-wrap plain"><table><tbody>${s.low_stock.slice(0, 6).map((i) => `
              <tr><td><strong>${esc(i.name)}</strong></td><td class="right"><span class="badge ${i.stock_qty <= 0 ? 'out' : 'low'}">${qtyFmt(i.stock_qty)} ${esc(i.unit)}</span></td></tr>`).join('')}
              </tbody></table></div>` : emptyState('check', 'All stocked up')}
          </div>
          <div class="card">
          <div class="card-head"><h2>Most profitable</h2></div>
          ${s.top_items.length ? `<div class="table-wrap plain"><table><tbody>${s.top_items.map((t) => `
            <tr><td><div class="item-cell"><span class="thumb ${t.type}">${icon(t.type === 'service' ? 'tool' : 'box', 'sm')}</span>
              <div><strong>${esc(t.name)}</strong><div class="small muted">${qtyFmt(t.qty)} sold · ${money(t.revenue)}</div></div></div></td>
              <td class="right"><strong class="${signCls(t.profit)}">${money(t.profit)}</strong></td></tr>`).join('')}
            </tbody></table></div>` : emptyState('trend', 'No sales in this period yet.')}
        </div>
        </div>

        <div class="card">
          <div class="quad">
            ${kpi('hero', 'Revenue', 'trend', money(s.revenue), p ? delta(s.revenue, p.revenue) : '')}
            ${kpi('', 'Cost of goods', 'box', money(s.cogs), p ? delta(s.cogs, p.cogs, { invert: true }) : '')}
            ${kpi('', 'Gross profit', 'coins', money(s.gross_profit), p ? delta(s.gross_profit, p.gross_profit) : '')}
            ${kpi('', 'Expenses', 'wallet', money(s.expenses), p ? delta(s.expenses, p.expenses, { invert: true }) : '')}
          </div>
        </div>

        <div class="card chart-card">
          <div class="card-head" style="margin-bottom:12px"><div><h2>Revenue &amp; profit</h2><p>${s.sales_count} sale${s.sales_count === 1 ? '' : 's'} · ${pct(s.gross_margin)} gross margin · by ${s.granularity}</p></div></div>
          <div class="chart-box">
            <div class="head">Profit and costs<span class="spacer"></span>
              <span class="legend"><span><i style="background:var(--accent)"></i>Profit</span><span><i style="background:var(--ink)"></i>Costs</span></span></div>
            <div class="chart">${chartSvg(s.series, s.granularity)}</div>
          </div>
        </div>

        <div class="card span-2">
          <div class="card-head"><h2>Recent sales</h2><span class="spacer"></span>
            <div class="input-icon" style="width:220px">${icon('search', 'sm')}<input id="rs-q" placeholder="Search" style="height:38px" /></div>
            <button class="sm" style="height:38px" id="rs-all">View all ${icon('arrowRight', 'sm')}</button></div>
          <div class="table-wrap" id="rs-table"></div>
        </div>

        <div class="card span-2">
          <div class="card-head"><h2>Expenses by category</h2><span class="spacer"></span><a class="small muted" href="#/shop/${state.shop.id}/expenses">Manage</a></div>
          ${barList(s.expense_categories.map((c) => [c.category, c.amount]))}
        </div>
      </div>`;

    const drawSales = (q = '') => {
      const rows = sales.filter((x) => !q || (saleNo(x.id) + ' ' + x.customer + ' ' + x.lines.map((l) => l.item_name).join(' ')).toLowerCase().includes(q)).slice(0, 6);
      $('#rs-table').innerHTML = rows.length ? `<table>
        <thead><tr><th>Sale ID</th><th>Items</th><th class="right">Amount</th><th class="right">Profit</th><th>Payment</th><th>Date</th></tr></thead>
        <tbody>${rows.map((x) => {
          const first = x.lines[0] || { item_name: '', item_type: 'product' };
          return `<tr class="clickable" data-id="${x.id}"><td class="nowrap">${saleNo(x.id)}</td>
            <td><div class="item-cell"><span class="thumb ${first.item_type}">${icon(first.item_type === 'service' ? 'tool' : 'box', 'sm')}</span>
              <span><strong>${esc(first.item_name)}</strong>${x.lines.length > 1 ? ` <span class="muted small">+${x.lines.length - 1} more</span>` : ''}
              ${x.customer ? `<div class="small muted">${esc(x.customer)}</div>` : ''}</span></div></td>
            <td class="right"><strong>${money(x.total)}</strong></td><td class="right ${signCls(x.profit)}">${money(x.profit)}</td>
            <td><span class="status ${PAY_STATUS[x.payment_method] || ''}">${esc(PAY[x.payment_method] || x.payment_method)}</span></td>
            <td class="nowrap">${fmtDate(x.date)}</td></tr>`;
        }).join('')}</tbody></table>`
        : `<div class="empty">${q ? 'No sales match your search.' : 'No sales in this period yet.'}</div>`;
      $$('#rs-table tr[data-id]').forEach((tr) => tr.addEventListener('click', () => saleModal(sales.find((x) => x.id === Number(tr.dataset.id)))));
    };
    drawSales();
    $('#rs-q').addEventListener('input', (e) => drawSales(e.target.value.toLowerCase()));
    $('#rs-all').addEventListener('click', () => go(`/shop/${state.shop.id}/sales`));
    $('#q-sale').addEventListener('click', () => go(`/shop/${state.shop.id}/sell`));
    $('#q-item').addEventListener('click', () => itemModal(null, () => renderDashboard(main)));
    $('#q-expense').addEventListener('click', () => expenseModal(null, () => renderDashboard(main)));
    const startBtn = $('#start-item');
    if (startBtn) startBtn.addEventListener('click', () => itemModal(null, () => renderDashboard(main)));
  }

  function barList(rows) {
    if (!rows.length) return emptyState('wallet', 'Nothing recorded in this period.');
    const max = Math.max(...rows.map((r) => r[1]), 1);
    return `<div class="bar-list">${rows.map(([label, v]) => `
      <div class="bar-row"><div class="bar-top"><span>${esc(label)}</span><strong>${money(v)}</strong></div>
      <div class="bar"><span style="width:${(v / max) * 100}%"></span></div></div>`).join('')}</div>`;
  }

  // Stacked bars: costs (ink) at the bottom, net profit (hatched orange) on top. Pure HTML/CSS so it stays crisp at any width.
  function chartSvg(series, gran) {
    if (!series.length) return emptyState('chart', 'No data for this period yet.');
    const rows = series.map((r) => ({ ...r, costs: Math.max(r.revenue - r.net, 0), profit: Math.max(r.net, 0) }));
    const maxV = Math.max(...rows.map((r) => r.costs + r.profit), 1);
    const step = niceStep(maxV / 4);
    const max = Math.ceil(maxV / step) * step;
    const ticks = [];
    for (let v = max; v >= 0; v -= step) ticks.push(v);
    const labelEvery = rows.length > 8 ? Math.ceil(rows.length / 8) : 1;
    const label = (p) => {
      if (gran === 'month') { const [yy, mm] = p.split('-'); return new Date(yy, mm - 1, 1).toLocaleDateString(undefined, { month: 'short' }); }
      return new Date(p + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    };
    const h = (v) => (v / max) * 100;
    return `<div class="cchart" style="--n:${rows.length}">
      <div class="y">${ticks.map((v) => `<span>${esc(shortMoney(v))}</span>`).join('')}</div>
      <div class="plot">
        <div class="grid-lines">${ticks.map(() => '<i></i>').join('')}</div>
        <div class="bars">${rows.map((r, i) => `
          <div class="col" title="${esc(`${label(r.period)}\nRevenue ${money(r.revenue)}\nCosts ${money(r.costs)}\nNet ${money(r.net)}`)}">
            <div class="stack">
              ${r.profit > 0 ? `<div class="seg-profit" style="height:${h(r.profit)}%"></div>` : ''}
              ${r.costs > 0 ? `<div class="seg-cost ${r.net < 0 ? 'loss' : ''}" style="height:${h(r.costs)}%"></div>` : ''}
            </div>
            <span class="x">${i % labelEvery === 0 ? esc(label(r.period)) : ''}</span>
          </div>`).join('')}</div>
      </div></div>`;
  }
  function niceStep(raw) {
    if (raw <= 0) return 1;
    const mag = 10 ** Math.floor(Math.log10(raw));
    const n = raw / mag;
    return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * mag;
  }
  function shortMoney(v) {
    const a = Math.abs(v);
    const s = a >= 1e6 ? +(a / 1e6).toFixed(1) + 'M' : a >= 1e3 ? +(a / 1e3).toFixed(1) + 'k' : String(+a.toFixed(0));
    return (v < 0 ? '-' : '') + s;
  }

  // ---------- inventory ----------
  let invFilter = { type: '', q: '', archived: false };

  async function renderInventory(main) {
    main.innerHTML = pageHead('Inventory', `<button id="restock">${icon('truck', 'sm')} Record purchase</button><button class="primary" id="add">${icon('plus', 'sm')} Add item</button>`,
      'Everything you sell, with what it costs you, what you charge and how much is in stock.') + `
      <div class="card">
        <div class="card-head">
          <div class="seg">
            <button data-t="" class="${invFilter.type === '' ? 'on' : ''}">All</button>
            <button data-t="product" class="${invFilter.type === 'product' ? 'on' : ''}">Products</button>
            <button data-t="service" class="${invFilter.type === 'service' ? 'on' : ''}">Services</button>
          </div>
          <span class="spacer"></span>
          <label class="check small"><input type="checkbox" id="arch" ${invFilter.archived ? 'checked' : ''}/> Show archived</label>
          <div class="input-icon search">${icon('search', 'sm')}<input id="q" placeholder="Search name, SKU, category…" value="${esc(invFilter.q)}" /></div>
        </div>
        <div class="table-wrap" id="inv-table"><div class="muted">Loading…</div></div>
      </div>`;
    const reload = () => renderInventory(main);
    $('#add').addEventListener('click', () => itemModal(null, reload));
    $('#restock').addEventListener('click', () => purchaseModal(null, reload));
    $$('[data-t]').forEach((b) => b.addEventListener('click', () => { invFilter.type = b.dataset.t; reload(); }));
    $('#arch').addEventListener('change', (e) => { invFilter.archived = e.target.checked; loadTable(); });
    let timer;
    $('#q').addEventListener('input', (e) => { clearTimeout(timer); timer = setTimeout(() => { invFilter.q = e.target.value; loadTable(); }, 250); });

    async function loadTable() {
      const qs = new URLSearchParams({ type: invFilter.type, q: invFilter.q, archived: invFilter.archived ? '1' : '' });
      const items = await api('GET', `${base()}/items?${qs}`);
      const el = $('#inv-table');
      if (!el) return;
      if (!items.length) {
        el.innerHTML = emptyState('box', invFilter.q ? 'No items match your search.' : 'No items yet. Add a product or service to get started.');
        return;
      }
      el.innerHTML = `<table>
        <thead><tr><th>Item</th><th>Type</th><th class="right">Purchase price</th><th class="right">Selling price</th>
          <th class="right">Profit / unit</th><th class="right">In stock</th><th></th></tr></thead>
        <tbody>${items.map((i) => {
          const unitProfit = i.sell_price - i.cost_price;
          const margin = i.sell_price > 0 ? (unitProfit / i.sell_price) * 100 : 0;
          const stock = !i.track_stock ? '<span class="muted">—</span>'
            : `<span class="badge ${i.stock_qty <= 0 ? 'out' : i.stock_qty <= i.low_stock ? 'low' : 'ok'}">${qtyFmt(i.stock_qty)} ${esc(i.unit)}</span>`;
          return `<tr data-id="${i.id}">
            <td><div class="item-cell"><span class="thumb ${i.type}">${icon(i.type === 'service' ? 'tool' : 'box', 'sm')}</span><div>
              <strong>${esc(i.name)}</strong>${i.active ? '' : ' <span class="badge">archived</span>'}
              <div class="small muted">${[i.category, i.sku && 'SKU ' + i.sku].filter(Boolean).map(esc).join(' · ') || '&nbsp;'}</div></div></div></td>
            <td><span class="badge ${i.type}">${i.type}</span></td>
            <td class="right">${money(i.cost_price)}</td>
            <td class="right">${money(i.sell_price)}<div class="small muted">per ${esc(i.unit)}</div></td>
            <td class="right ${signCls(unitProfit)}">${money(unitProfit)}<div class="small muted">${pct(margin)}</div></td>
            <td class="right">${stock}</td>
            <td class="actions">
              ${i.track_stock ? `<button data-act="restock" title="Record purchase">${icon('plus', 'sm')} Stock</button>
                <button class="icon" data-act="adjust" title="Adjust stock">${icon('sliders', 'sm')}</button>` : ''}
              <button class="icon" data-act="history" title="History">${icon('history', 'sm')}</button>
              <button class="icon" data-act="edit" title="Edit">${icon('edit', 'sm')}</button>
              ${i.active ? `<button class="icon danger" data-act="delete" title="Delete">${icon('trash', 'sm')}</button>` : '<button data-act="restore">Restore</button>'}
            </td></tr>`;
        }).join('')}</tbody></table>`;
      $$('[data-act]', el).forEach((b) => b.addEventListener('click', async () => {
        const id = Number(b.closest('tr').dataset.id);
        const item = items.find((x) => x.id === id);
        const act = b.dataset.act;
        if (act === 'edit') itemModal(item, loadTable);
        if (act === 'restock') purchaseModal(item, loadTable);
        if (act === 'adjust') adjustModal(item, loadTable);
        if (act === 'history') historyModal(item);
        if (act === 'restore') { await api('PUT', `${base()}/items/${id}`, { active: true }); toast('Item restored'); loadTable(); }
        if (act === 'delete' && await confirmBox(`Delete "${item.name}"? If it has sales or purchases it will be archived instead, so your history and profit stay correct.`)) {
          try {
            const r = await api('DELETE', `${base()}/items/${id}`);
            toast(r.archived ? 'Item archived (it has history)' : 'Item deleted');
            loadTable();
          } catch (e) { toast(e.message, true); }
        }
      }));
    }
    await loadTable();
  }

  let catCache = null;
  async function categories() {
    if (!catCache || catCache.shop !== state.shop.id) catCache = { shop: state.shop.id, data: await api('GET', `${base()}/categories`) };
    return catCache.data;
  }

  async function itemModal(item, onDone) {
    const isNew = !item;
    const it = item || { type: 'product', track_stock: 1, unit: 'pcs', cost_price: '', sell_price: '', low_stock: 0 };
    const cats = (await categories()).items;
    openModal({
      title: isNew ? 'Add item' : `Edit ${item.name}`,
      body: `
        <form id="item-form">
          <div class="error form-error hidden"></div>
          <input type="hidden" name="type" value="${it.type}" />
          <div class="type-pick">
            <button type="button" data-type="product" class="${it.type === 'product' ? 'on' : ''}"><span class="row" style="gap:8px">${icon('box', 'sm')} <b style="font-weight:600">Product</b></span><small>Physical goods you keep in stock</small></button>
            <button type="button" data-type="service" class="${it.type === 'service' ? 'on' : ''}"><span class="row" style="gap:8px">${icon('tool', 'sm')} <b style="font-weight:600">Service</b></span><small>Work you do: repairs, haircuts, delivery…</small></button>
          </div>
          <div class="fields">
            <div class="field full"><label>Name</label><input name="name" required value="${esc(it.name || '')}" /></div>
            <div class="field"><label>Category</label><input name="category" list="cat-list" value="${esc(it.category || '')}" placeholder="e.g. Drinks" />
              <datalist id="cat-list">${cats.map((c) => `<option value="${esc(c)}">`).join('')}</datalist></div>
            <div class="field"><label>SKU / code <span class="muted">(optional)</span></label><input name="sku" value="${esc(it.sku || '')}" /></div>
            <div class="field"><label data-cost-label>${it.type === 'service' ? 'Your cost per job' : 'Purchase price (cost)'}</label>
              <input name="cost_price" type="number" step="any" min="0" value="${it.cost_price}" placeholder="0.00" />
              <div class="hint" data-cost-hint>${it.type === 'service' ? 'Materials or labour it costs you (0 if none).' : 'What you pay your supplier per unit.'}</div></div>
            <div class="field"><label>Selling price</label><input name="sell_price" type="number" step="any" min="0" required value="${it.sell_price}" placeholder="0.00" /></div>
            <div class="field"><label>Unit</label><input name="unit" value="${esc(it.unit || '')}" list="unit-list" placeholder="pcs, kg, hour…" />
              <datalist id="unit-list">${['pcs', 'kg', 'g', 'litre', 'box', 'pack', 'pair', 'metre', 'hour', 'job', 'session'].map((u) => `<option value="${u}">`).join('')}</datalist></div>
          </div>
          <div class="margin-preview" id="mp"></div>
          <div class="field"><label class="check"><input type="checkbox" name="track_stock" ${it.track_stock ? 'checked' : ''}/> Track stock quantity</label></div>
          <div class="fields" data-stock>
            ${isNew ? `<div class="field"><label>Opening stock</label><input name="stock_qty" type="number" step="any" min="0" value="0" />
              <div class="hint">How many you have right now.</div></div>` : ''}
            <div class="field"><label>Low stock alert at</label><input name="low_stock" type="number" step="any" min="0" value="${it.low_stock}" />
              <div class="hint">Warn me when stock drops to this.</div></div>
          </div>
          <div class="field"><label>Notes <span class="muted">(optional)</span></label><textarea name="description">${esc(it.description || '')}</textarea></div>
        </form>`,
      foot: `<button data-close>Cancel</button><button class="primary" type="submit" form="item-form">${isNew ? 'Add item' : 'Save changes'}</button>`,
      onMount: (m, close) => {
        const form = $('#item-form', m);
        const track = form.elements.track_stock;
        const sync = () => {
          $('[data-stock]', m).classList.toggle('hidden', !track.checked);
          const c = Number(form.elements.cost_price.value) || 0, s = Number(form.elements.sell_price.value) || 0;
          const p = s - c;
          $('#mp', m).innerHTML = `<span>Profit per unit: <strong class="${signCls(p)}">${money(p)}</strong></span>
            <span>Margin: <strong>${s > 0 ? pct((p / s) * 100) : '—'}</strong></span>
            <span>Markup: <strong>${c > 0 ? pct((p / c) * 100) : '—'}</strong></span>`;
        };
        $$('[data-type]', m).forEach((b) => b.addEventListener('click', () => {
          const t = b.dataset.type;
          form.elements.type.value = t;
          $$('[data-type]', m).forEach((x) => x.classList.toggle('on', x === b));
          $('[data-cost-label]', m).textContent = t === 'service' ? 'Your cost per job' : 'Purchase price (cost)';
          $('[data-cost-hint]', m).textContent = t === 'service' ? 'Materials or labour it costs you (0 if none).' : 'What you pay your supplier per unit.';
          if (isNew) {
            track.checked = t === 'product';
            const u = form.elements.unit;
            if (!u.value || u.value === 'pcs' || u.value === 'job') u.value = t === 'service' ? 'job' : 'pcs';
          }
          sync();
        }));
        form.addEventListener('input', sync);
        track.addEventListener('change', sync);
        sync();
        onSubmit(form, async (d) => {
          if (isNew) await api('POST', `${base()}/items`, d);
          else await api('PUT', `${base()}/items/${item.id}`, d);
          catCache = null;
          close();
          toast(isNew ? 'Item added' : 'Item updated');
          onDone && onDone();
        });
      },
    });
  }

  function adjustModal(item, onDone) {
    openModal({
      title: `Adjust stock — ${item.name}`,
      body: `<form id="adj-form">
        <div class="error form-error hidden"></div>
        <p class="muted" style="margin-top:0">Current stock: <strong>${qtyFmt(item.stock_qty)} ${esc(item.unit)}</strong>.
          Use this for damaged, lost or returned goods, or after a stock count. To record buying new stock use <em>Record purchase</em>.</p>
        <div class="fields">
          <div class="field"><label>Mode</label><select name="mode"><option value="remove">Remove from stock</option><option value="add">Add to stock</option><option value="set">Set exact count</option></select></div>
          <div class="field"><label>Quantity</label><input name="qty" type="number" step="any" min="0" required /></div>
          <div class="field full"><label>Reason</label><input name="reason" list="reason-list" placeholder="Damaged, expired, stock count…" />
            <datalist id="reason-list"><option value="Damaged"><option value="Expired"><option value="Lost / stolen"><option value="Customer return"><option value="Stock count"><option value="Own use"></datalist></div>
        </div></form>`,
      foot: `<button data-close>Cancel</button><button class="primary" type="submit" form="adj-form">Save</button>`,
      onMount: (m, close) => onSubmit($('#adj-form', m), async (d) => {
        const q = Number(d.qty);
        const change = d.mode === 'add' ? q : d.mode === 'remove' ? -q : q - item.stock_qty;
        await api('POST', `${base()}/items/${item.id}/adjust`, { change, reason: d.reason });
        close(); toast('Stock updated'); onDone && onDone();
      }),
    });
  }

  async function historyModal(item) {
    const { history } = await api('GET', `${base()}/items/${item.id}/history`);
    const kindLabel = { purchase: '<span class="status amber">Purchase</span>', sale: '<span class="status green">Sale</span>', adjustment: '<span class="status violet">Adjustment</span>' };
    openModal({
      title: `History — ${item.name}`,
      wide: true,
      body: history.length ? `<div class="table-wrap"><table><thead><tr><th>Date</th><th>Type</th><th class="right">Qty</th><th class="right">Price</th><th>Details</th></tr></thead>
        <tbody>${history.map((h) => `<tr><td class="nowrap">${fmtDate(h.date)}</td><td>${kindLabel[h.kind]}</td>
          <td class="right ${signCls(h.change)}">${h.change > 0 ? '+' : ''}${qtyFmt(h.change)}</td>
          <td class="right">${h.price == null ? '' : money(h.price)}</td><td>${esc(h.detail || '')}</td></tr>`).join('')}</tbody></table></div>`
        : emptyState('history', 'No history yet.'),
    });
  }

  // ---------- purchases ----------
  async function purchaseModal(item, onDone) {
    const items = item ? [item] : await api('GET', `${base()}/items`);
    if (!items.length) { toast('Add an item first', true); return; }
    const opts = items.map((i) => `<option value="${i.id}" ${item && i.id === item.id ? 'selected' : ''}>${esc(i.name)}${i.type === 'service' ? ' (service)' : ''}</option>`).join('');
    openModal({
      title: 'Record purchase (stock in)',
      body: `<form id="pur-form">
        <div class="error form-error hidden"></div>
        <div class="fields">
          <div class="field full"><label>Item</label><select name="item_id" ${item ? 'disabled' : ''}>${opts}</select>
            ${item ? `<input type="hidden" name="item_id" value="${item.id}" />` : ''}</div>
          <div class="field"><label>Quantity</label><input name="qty" type="number" step="any" min="0" required /></div>
          <div class="field"><label>Purchase price per unit</label><input name="unit_cost" type="number" step="any" min="0" required /></div>
          <div class="field"><label>Supplier <span class="muted">(optional)</span></label><input name="supplier" /></div>
          <div class="field"><label>Date</label><input name="date" type="date" value="${todayStr()}" /></div>
          <div class="field"><label>New selling price <span class="muted">(optional)</span></label><input name="sell_price" type="number" step="any" min="0" placeholder="Keep current" /></div>
          <div class="field"><label>Note</label><input name="note" /></div>
        </div>
        <div class="margin-preview" id="pur-total"></div>
        <div class="hint">Stock goes up, and the item's purchase price becomes the average of old and new stock, so profit stays accurate.</div>
      </form>`,
      foot: `<button data-close>Cancel</button><button class="primary" type="submit" form="pur-form">Save purchase</button>`,
      onMount: (m, close) => {
        const form = $('#pur-form', m);
        const sel = $('select[name=item_id]', form);
        const fill = () => {
          const it = items.find((x) => x.id === Number(sel.value));
          if (it) { form.elements.unit_cost.value = it.cost_price || ''; form.elements.sell_price.placeholder = `Keep ${money(it.sell_price)}`; }
          total();
        };
        const total = () => {
          const t = (Number(form.elements.qty.value) || 0) * (Number(form.elements.unit_cost.value) || 0);
          $('#pur-total', m).innerHTML = `Total cost: <strong>${money(t)}</strong>`;
        };
        sel.addEventListener('change', fill);
        form.addEventListener('input', total);
        fill();
        onSubmit(form, async (d) => {
          if (item) d.item_id = item.id;
          await api('POST', `${base()}/purchases`, d);
          close(); toast('Purchase recorded'); onDone && onDone();
        });
      },
    });
  }

  async function renderPurchases(main) {
    main.innerHTML = pageHead('Purchases', `<button class="primary" id="add">${icon('plus', 'sm')} Record purchase</button>`, 'Stock you bought from suppliers. Each purchase raises stock and updates the average cost.') +
      '<div class="toolbar" id="pp"></div><div class="card"><div class="table-wrap" id="tbl">Loading…</div></div>';
    const reload = () => renderPurchases(main);
    $('#pp').appendChild(periodPicker(reload));
    $('#add').addEventListener('click', () => purchaseModal(null, reload));
    const rows = await api('GET', `${base()}/purchases?${rangeQuery()}`);
    const total = rows.reduce((s, r) => s + r.qty * r.unit_cost, 0);
    $('#tbl').innerHTML = rows.length ? `<table>
      <thead><tr><th>Date</th><th>Item</th><th>Supplier</th><th class="right">Qty</th><th class="right">Unit cost</th><th class="right">Total</th><th></th></tr></thead>
      <tbody>${rows.map((r) => `<tr><td class="nowrap">${fmtDate(r.date)}</td><td>${esc(r.item_name)}${r.note ? `<div class="small muted">${esc(r.note)}</div>` : ''}</td>
        <td>${esc(r.supplier)}</td><td class="right">${qtyFmt(r.qty)} ${esc(r.unit)}</td><td class="right">${money(r.unit_cost)}</td>
        <td class="right">${money(r.qty * r.unit_cost)}</td>
        <td class="actions"><button class="icon danger" data-del="${r.id}" title="Delete">${icon('trash', 'sm')}</button></td></tr>`).join('')}</tbody>
      <tfoot><tr><td colspan="5">Total spent on stock</td><td class="right">${money(total)}</td><td></td></tr></tfoot></table>`
      : emptyState('truck', 'No purchases in this period.');
    $$('[data-del]').forEach((b) => b.addEventListener('click', async () => {
      if (!(await confirmBox('Delete this purchase? The stock it added will be removed.'))) return;
      try { await api('DELETE', `${base()}/purchases/${b.dataset.del}`); toast('Purchase deleted'); reload(); }
      catch (e) { toast(e.message, true); }
    }));
  }

  // ---------- point of sale ----------
  let cart = [];
  let cartShop = null;

  async function renderSell(main) {
    if (cartShop !== state.shop.id) { cart = []; cartShop = state.shop.id; }
    const items = await api('GET', `${base()}/items`);
    main.innerHTML = pageHead('New sale', '', 'Tap items to add them to the cart. You see the profit before you complete the sale.') + `
      <div class="pos-layout">
        <div class="card">
          <div class="row"><div class="input-icon" style="flex:1;min-width:200px">${icon('search', 'sm')}<input id="pos-q" placeholder="Search items…" /></div>
            <div class="seg"><button data-t="" class="on">All</button><button data-t="product">Products</button><button data-t="service">Services</button></div></div>
          <div class="pos-items" id="pos-items"></div>
        </div>
        <div class="card cart">
          <div class="card-head"><h2>Current sale</h2><span class="spacer"></span><button class="sm soft" id="clear">Clear</button></div>
          <div id="cart-lines"></div>
          <form id="sale-form">
            <div class="error form-error hidden"></div>
            <div class="fields" style="margin-top:12px">
              <div class="field"><label>Discount</label><input name="discount" type="number" step="any" min="0" value="0" /></div>
              <div class="field"><label>Payment</label><select name="payment_method">
                <option value="cash">Cash</option><option value="card">Card</option><option value="mobile">Mobile money</option>
                <option value="bank">Bank transfer</option><option value="credit">On credit</option><option value="other">Other</option></select></div>
              <div class="field"><label>Customer <span class="muted">(optional)</span></label><input name="customer" /></div>
              <div class="field"><label>Date</label><input name="date" type="date" value="${todayStr()}" /></div>
            </div>
            <div class="totals" id="totals"></div>
            <button class="primary lg" type="submit" style="width:100%">${icon('check', 'sm')} Complete sale</button>
          </form>
        </div>
      </div>`;
    let type = '', q = '';
    const grid = $('#pos-items');
    const drawItems = () => {
      const list = items.filter((i) => (!type || i.type === type) && (!q || (i.name + ' ' + i.sku + ' ' + i.category).toLowerCase().includes(q)));
      grid.innerHTML = list.length ? list.map((i) => `
        <button class="pos-item" data-id="${i.id}" ${i.track_stock && i.stock_qty <= 0 ? 'disabled' : ''}>
          <div class="top"><span class="badge ${i.type}">${i.type}</span><span class="add">${icon('plus', 'sm')}</span></div>
          <div class="name" title="${esc(i.name)}">${esc(i.name)}</div>
          <div class="price">${money(i.sell_price)}</div>
          <div class="small muted">${i.track_stock ? `${qtyFmt(i.stock_qty)} ${esc(i.unit)} left` : `per ${esc(i.unit)}`}</div>
        </button>`).join('')
        : `<div style="grid-column:1/-1">${emptyState('box', items.length ? 'No matches.' : 'No items yet. Add products or services in Inventory first.')}</div>`;
      $$('.pos-item', grid).forEach((b) => b.addEventListener('click', () => {
        const it = items.find((x) => x.id === Number(b.dataset.id));
        const line = cart.find((l) => l.item.id === it.id);
        if (line) line.qty += 1; else cart.push({ item: it, qty: 1, price: it.sell_price });
        drawCart();
      }));
    };
    const form = $('#sale-form');
    const drawCart = () => {
      // refresh item references (stock) after reload
      cart = cart.filter((l) => items.find((i) => i.id === l.item.id)).map((l) => ({ ...l, item: items.find((i) => i.id === l.item.id) }));
      $('#cart-lines').innerHTML = cart.length ? `
        <div class="cart-line small muted" style="padding-top:0"><span>Item</span><span>Qty</span><span>Price</span><span></span></div>
        ${cart.map((l, idx) => `<div class="cart-line" data-i="${idx}">
          <div class="nm" title="${esc(l.item.name)}">${esc(l.item.name)}
            ${l.item.track_stock && l.qty > l.item.stock_qty ? `<div class="small neg">Only ${qtyFmt(l.item.stock_qty)} in stock</div>` : ''}</div>
          <input type="number" step="any" min="0" value="${l.qty}" data-f="qty" />
          <input type="number" step="any" min="0" value="${l.price}" data-f="price" />
          <button class="ghost" data-rm title="Remove">${icon('x', 'sm')}</button></div>`).join('')}`
        : emptyState('cart', 'Tap an item to add it.');
      $$('.cart-line[data-i]').forEach((row) => {
        const l = cart[Number(row.dataset.i)];
        $$('input', row).forEach((inp) => inp.addEventListener('change', () => {
          l[inp.dataset.f] = Number(inp.value) || 0;
          drawCart();
        }));
        $('[data-rm]', row).addEventListener('click', () => { cart.splice(Number(row.dataset.i), 1); drawCart(); });
      });
      drawTotals();
    };
    const drawTotals = () => {
      const sub = cart.reduce((s, l) => s + l.qty * l.price, 0);
      const disc = Number(form.elements.discount.value) || 0;
      const cost = cart.reduce((s, l) => s + l.qty * l.item.cost_price, 0);
      const total = sub - disc;
      $('#totals').innerHTML = `
        <div><span>Subtotal</span><span>${money(sub)}</span></div>
        ${disc ? `<div><span>Discount</span><span>−${money(disc)}</span></div>` : ''}
        <div class="small muted"><span>Your cost</span><span>${money(cost)}</span></div>
        <div class="small"><span>Profit on this sale</span><strong class="${signCls(total - cost)}">${money(total - cost)}</strong></div>
        <div class="grand"><span>Total</span><span>${money(total)}</span></div>`;
    };
    form.elements.discount.addEventListener('input', drawTotals);
    $('#pos-q').addEventListener('input', (e) => { q = e.target.value.toLowerCase(); drawItems(); });
    $$('[data-t]', main).forEach((b) => b.addEventListener('click', () => {
      type = b.dataset.t; $$('[data-t]', main).forEach((x) => x.classList.toggle('on', x === b)); drawItems();
    }));
    $('#clear').addEventListener('click', () => { cart = []; drawCart(); });
    onSubmit(form, async (d) => {
      if (!cart.length) throw new Error('Add at least one item to the cart');
      const sale = await api('POST', `${base()}/sales`, {
        ...d, lines: cart.map((l) => ({ item_id: l.item.id, qty: l.qty, unit_price: l.price })),
      });
      cart = [];
      toast(`Sale saved — ${money(sale.total)} (profit ${money(sale.profit)})`);
      renderSell(main);
    });
    drawItems();
    drawCart();
  }

  // ---------- sales list ----------
  const PAY = { cash: 'Cash', card: 'Card', mobile: 'Mobile money', bank: 'Bank transfer', credit: 'On credit', other: 'Other' };

  async function renderSales(main) {
    main.innerHTML = pageHead('Sales', `<button id="csv">${icon('download', 'sm')} Export CSV</button><button class="primary" id="new">${icon('cart', 'sm')} New sale</button>`, 'Every sale with what it earned you. Click a sale to see its details.') +
      '<div class="toolbar" id="pp"></div><div id="sales-kpis"></div><div class="card"><div class="card-head"><h2>All sales</h2></div><div class="table-wrap" id="tbl">Loading…</div></div>';
    const reload = () => renderSales(main);
    $('#pp').appendChild(periodPicker(reload));
    $('#new').addEventListener('click', () => go(`/shop/${state.shop.id}/sell`));
    const sales = await api('GET', `${base()}/sales?${rangeQuery()}`);
    $('#csv').addEventListener('click', () => downloadCsv(`sales-${todayStr()}.csv`,
      [['Sale #', 'Date', 'Customer', 'Payment', 'Item', 'Type', 'Qty', 'Unit price', 'Unit cost', 'Line total', 'Line profit']].concat(
        sales.flatMap((s) => s.lines.map((l) => [s.id, s.date, s.customer, PAY[s.payment_method] || s.payment_method, l.item_name, l.item_type,
          l.qty, l.unit_price, l.unit_cost, (l.qty * l.unit_price).toFixed(2), (l.qty * (l.unit_price - l.unit_cost)).toFixed(2)])))));
    const rev = sales.reduce((s, x) => s + x.total, 0), cost = sales.reduce((s, x) => s + x.cost_total, 0);
    const k = (cls, label, ico, v) => `<div class="kpi ${cls}"><div class="top"><span class="label">${label}</span><span class="chip-ico">${icon(ico, 'sm')}</span></div><div class="value">${v}</div></div>`;
    $('#sales-kpis').innerHTML = `<div class="kpis">
      ${k('hero', 'Gross profit', 'coins', money(rev - cost))}
      ${k('', 'Revenue', 'trend', money(rev))}
      ${k('', 'Cost', 'box', money(cost))}
      ${k('', 'Sales', 'receipt', sales.length)}
      ${k('', 'Average sale', 'tag', money(sales.length ? rev / sales.length : 0))}</div>`;
    $('#tbl').innerHTML = sales.length ? `<table>
      <thead><tr><th>Sale ID</th><th>Items</th><th>Customer</th><th>Payment</th><th>Date</th><th class="right">Total</th><th class="right">Profit</th><th></th></tr></thead>
      <tbody>${sales.map((s) => `<tr class="clickable" data-id="${s.id}"><td class="nowrap">${saleNo(s.id)}</td>
        <td><div class="item-cell"><span class="thumb ${s.lines[0]?.item_type || 'product'}">${icon(s.lines[0]?.item_type === 'service' ? 'tool' : 'box', 'sm')}</span>
          <span>${esc(s.lines.map((l) => `${qtyFmt(l.qty)}× ${l.item_name}`).join(', ').slice(0, 70))}</span></div></td>
        <td>${esc(s.customer) || '<span class="muted">Walk-in</span>'}</td><td><span class="status ${PAY_STATUS[s.payment_method] || ''}">${esc(PAY[s.payment_method] || s.payment_method)}</span></td>
        <td class="nowrap">${fmtDate(s.date)}</td>
        <td class="right"><strong>${money(s.total)}</strong></td><td class="right ${signCls(s.profit)}">${money(s.profit)}</td>
        <td class="actions"><button class="icon danger" data-del title="Delete sale">${icon('trash', 'sm')}</button></td></tr>`).join('')}</tbody></table>`
      : emptyState('receipt', 'No sales in this period.');
    $$('#tbl tr[data-id]').forEach((tr) => tr.addEventListener('click', async (e) => {
      const sale = sales.find((s) => s.id === Number(tr.dataset.id));
      if (e.target.closest('[data-del]')) {
        if (!(await confirmBox(`Delete sale ${saleNo(sale.id)}? Stock will be returned to inventory.`))) return;
        await api('DELETE', `${base()}/sales/${sale.id}`); toast('Sale deleted'); reload(); return;
      }
      saleModal(sale);
    }));
  }

  function saleModal(s) {
    openModal({
      title: 'Sale details',
      wide: true,
      body: `<div class="row small muted" style="margin-bottom:12px"><span class="badge">${saleNo(s.id)}</span><span>${fmtDate(s.date)}</span><span class="status ${PAY_STATUS[s.payment_method] || ''}">${esc(PAY[s.payment_method] || s.payment_method)}</span>
          ${s.customer ? `<span>Customer: <strong>${esc(s.customer)}</strong></span>` : ''}</div>
        <div class="table-wrap"><table><thead><tr><th>Item</th><th class="right">Qty</th><th class="right">Price</th><th class="right">Cost</th><th class="right">Total</th><th class="right">Profit</th></tr></thead>
        <tbody>${s.lines.map((l) => `<tr><td>${esc(l.item_name)} <span class="badge ${l.item_type}">${l.item_type}</span></td>
          <td class="right">${qtyFmt(l.qty)}</td><td class="right">${money(l.unit_price)}</td><td class="right">${money(l.unit_cost)}</td>
          <td class="right">${money(l.qty * l.unit_price)}</td><td class="right ${signCls(l.unit_price - l.unit_cost)}">${money(l.qty * (l.unit_price - l.unit_cost))}</td></tr>`).join('')}</tbody></table></div>
        <div class="totals" style="max-width:300px;margin-left:auto">
          <div><span>Subtotal</span><span>${money(s.subtotal)}</span></div>
          <div><span>Discount</span><span>−${money(s.discount)}</span></div>
          <div class="grand"><span>Total</span><span>${money(s.total)}</span></div>
          <div><span>Cost</span><span>${money(s.cost_total)}</span></div>
          <div><strong>Profit</strong><strong class="${signCls(s.profit)}">${money(s.profit)}</strong></div>
        </div>`,
    });
  }

  // ---------- expenses ----------
  const EXPENSE_CATS = ['Rent', 'Salaries', 'Utilities', 'Transport', 'Marketing', 'Supplies', 'Maintenance', 'Taxes & fees', 'Internet & phone', 'Other'];

  async function expenseModal(exp, onDone) {
    const cats = [...new Set([...EXPENSE_CATS, ...(await categories()).expenses])];
    const e = exp || { category: 'Rent', amount: '', date: todayStr(), description: '' };
    openModal({
      title: exp ? 'Edit expense' : 'Add expense',
      body: `<form id="exp-form"><div class="error form-error hidden"></div>
        <div class="fields">
          <div class="field"><label>Category</label><input name="category" list="exp-cats" value="${esc(e.category)}" required />
            <datalist id="exp-cats">${cats.map((c) => `<option value="${esc(c)}">`).join('')}</datalist></div>
          <div class="field"><label>Amount</label><input name="amount" type="number" step="any" min="0" required value="${e.amount}" /></div>
          <div class="field"><label>Date</label><input name="date" type="date" value="${e.date}" /></div>
          <div class="field"><label>Description <span class="muted">(optional)</span></label><input name="description" value="${esc(e.description)}" /></div>
        </div></form>`,
      foot: `<button data-close>Cancel</button><button class="primary" type="submit" form="exp-form">${exp ? 'Save' : 'Add expense'}</button>`,
      onMount: (m, close) => onSubmit($('#exp-form', m), async (d) => {
        if (exp) await api('PUT', `${base()}/expenses/${exp.id}`, d);
        else await api('POST', `${base()}/expenses`, d);
        catCache = null;
        close(); toast(exp ? 'Expense updated' : 'Expense added'); onDone && onDone();
      }),
    });
  }

  async function renderExpenses(main) {
    main.innerHTML = pageHead('Expenses', `<button id="csv">${icon('download', 'sm')} Export CSV</button><button class="primary" id="add">${icon('plus', 'sm')} Add expense</button>`, 'Running costs like rent, salaries and bills. They come out of your gross profit.') +
      '<div class="toolbar" id="pp"></div><div class="two-col"><div class="card"><div class="table-wrap" id="tbl">Loading…</div></div><div class="card" id="cats"></div></div>';
    const reload = () => renderExpenses(main);
    $('#pp').appendChild(periodPicker(reload));
    $('#add').addEventListener('click', () => expenseModal(null, reload));
    const rows = await api('GET', `${base()}/expenses?${rangeQuery()}`);
    $('#csv').addEventListener('click', () => downloadCsv(`expenses-${todayStr()}.csv`,
      [['Date', 'Category', 'Description', 'Amount']].concat(rows.map((r) => [r.date, r.category, r.description, r.amount]))));
    const total = rows.reduce((s, r) => s + r.amount, 0);
    $('#tbl').innerHTML = rows.length ? `<table>
      <thead><tr><th>Date</th><th>Category</th><th>Description</th><th class="right">Amount</th><th></th></tr></thead>
      <tbody>${rows.map((r) => `<tr data-id="${r.id}"><td class="nowrap">${fmtDate(r.date)}</td><td><span class="badge">${esc(r.category)}</span></td>
        <td>${esc(r.description)}</td><td class="right">${money(r.amount)}</td>
        <td class="actions"><button class="icon" data-edit title="Edit">${icon('edit', 'sm')}</button><button class="icon danger" data-del title="Delete">${icon('trash', 'sm')}</button></td></tr>`).join('')}</tbody>
      <tfoot><tr><td colspan="3">Total</td><td class="right">${money(total)}</td><td></td></tr></tfoot></table>`
      : emptyState('wallet', 'No expenses in this period.');
    const byCat = {};
    rows.forEach((r) => { byCat[r.category] = (byCat[r.category] || 0) + r.amount; });
    $('#cats').innerHTML = '<div class="card-head"><h2>By category</h2></div>' + barList(Object.entries(byCat).sort((a, b) => b[1] - a[1]));
    $$('#tbl tr[data-id]').forEach((tr) => {
      const r = rows.find((x) => x.id === Number(tr.dataset.id));
      $('[data-edit]', tr).addEventListener('click', () => expenseModal(r, reload));
      $('[data-del]', tr).addEventListener('click', async () => {
        if (!(await confirmBox('Delete this expense?'))) return;
        await api('DELETE', `${base()}/expenses/${r.id}`); toast('Expense deleted'); reload();
      });
    });
  }

  // ---------- reports ----------
  async function renderReports(main) {
    main.innerHTML = pageHead('Reports', `<button id="csv">${icon('download', 'sm')} Export item report</button>`, 'Your profit and loss statement and how much each item earned.') +
      '<div class="toolbar" id="pp"></div><div class="grid" id="rep">Loading…</div>';
    const reload = () => renderReports(main);
    $('#pp').appendChild(periodPicker(reload));
    const qs = rangeQuery();
    const [s, items] = await Promise.all([api('GET', `${base()}/summary?${qs}`), api('GET', `${base()}/reports/items?${qs}`)]);
    $('#csv').addEventListener('click', () => downloadCsv(`item-report-${todayStr()}.csv`,
      [['Item', 'Type', 'Category', 'Purchase price', 'Selling price', 'In stock', 'Qty sold', 'Revenue', 'Cost', 'Profit']].concat(
        items.map((i) => [i.name, i.type, i.category, i.cost_price, i.sell_price, i.track_stock ? i.stock_qty : '', i.qty_sold, i.revenue, i.cost, i.profit]))));
    const sold = items.filter((i) => i.qty_sold > 0);
    $('#rep').innerHTML = `
      <div class="kpis" style="margin:0">
        <div class="kpi hero ${s.net_profit < 0 ? 'loss' : ''}"><div class="top"><span class="label">Net profit</span><span class="chip-ico">${icon('coins', 'sm')}</span></div><div class="value">${money(s.net_profit)}</div><div class="sub">${pct(s.net_margin)} net margin</div></div>
        <div class="kpi"><div class="top"><span class="label">Revenue</span><span class="chip-ico">${icon('trend', 'sm')}</span></div><div class="value">${money(s.revenue)}</div><div class="sub">${s.sales_count} sales</div></div>
        <div class="kpi"><div class="top"><span class="label">Gross profit</span><span class="chip-ico">${icon('chart', 'sm')}</span></div><div class="value">${money(s.gross_profit)}</div><div class="sub">${pct(s.gross_margin)} gross margin</div></div>
        <div class="kpi"><div class="top"><span class="label">Expenses</span><span class="chip-ico">${icon('wallet', 'sm')}</span></div><div class="value">${money(s.expenses)}</div><div class="sub">${s.expense_categories.length} categories</div></div>
      </div>
      <div class="card"><div class="card-head"><h2>Profit &amp; loss</h2><span class="spacer"></span><span class="badge">${esc(periodLabel())}</span></div>
        <div class="pl">
          <div><span>Sales (before discounts)</span><span>${money(s.revenue + s.discounts)}</span></div>
          <div class="indent"><span>Discounts given</span><span>−${money(s.discounts)}</span></div>
          <div class="total"><span>Revenue</span><span>${money(s.revenue)}</span></div>
          <div class="indent"><span>Cost of goods / services sold</span><span>−${money(s.cogs)}</span></div>
          <div class="total"><span>Gross profit <span class="muted small">(${pct(s.gross_margin)})</span></span><span class="${signCls(s.gross_profit)}">${money(s.gross_profit)}</span></div>
          ${s.expense_categories.map((c) => `<div class="indent"><span>${esc(c.category)}</span><span>−${money(c.amount)}</span></div>`).join('')}
          <div class="total"><span>Total expenses</span><span>−${money(s.expenses)}</span></div>
          <div class="final"><span>Net profit <span class="muted small">(${pct(s.net_margin)})</span></span><span class="${signCls(s.net_profit)}">${money(s.net_profit)}</span></div>
        </div>
        <p class="hint" style="margin-top:12px">Money spent buying stock (${money(s.purchases)} this period) isn't an expense until those items are sold — it shows up as "cost of goods sold" when you sell them.</p>
      </div>
      <div class="card"><div class="card-head"><h2>Profit by item</h2></div>
        <div class="table-wrap">${items.length ? `<table>
          <thead><tr><th>Item</th><th class="right">Buy price</th><th class="right">Sell price</th><th class="right">In stock</th><th class="right">Sold</th>
            <th class="right">Revenue</th><th class="right">Cost</th><th class="right">Profit</th></tr></thead>
          <tbody>${items.map((i) => `<tr><td><div class="item-cell"><span class="thumb ${i.type}">${icon(i.type === 'service' ? 'tool' : 'box', 'sm')}</span><strong>${esc(i.name)}</strong></div></td>
            <td class="right">${money(i.cost_price)}</td><td class="right">${money(i.sell_price)}</td>
            <td class="right">${i.track_stock ? qtyFmt(i.stock_qty) : '—'}</td><td class="right">${qtyFmt(i.qty_sold)}</td>
            <td class="right">${money(i.revenue)}</td><td class="right">${money(i.cost)}</td><td class="right ${signCls(i.profit)}">${money(i.profit)}</td></tr>`).join('')}</tbody>
          <tfoot><tr><td colspan="5">Total (${sold.length} item${sold.length === 1 ? '' : 's'} sold)</td>
            <td class="right">${money(items.reduce((a, i) => a + i.revenue, 0))}</td><td class="right">${money(items.reduce((a, i) => a + i.cost, 0))}</td>
            <td class="right">${money(items.reduce((a, i) => a + i.profit, 0))}</td></tr></tfoot></table>` : emptyState('box', 'No items yet.')}</div>
        <p class="hint">Item totals are before sale-level discounts.</p>
      </div>`;
  }

  function downloadCsv(name, rows) {
    const csv = rows.map((r) => r.map((v) => {
      const s = String(v ?? '');
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    }).join(',')).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // ---------- settings ----------
  async function renderSettings(main) {
    const s = state.shop;
    main.innerHTML = pageHead('Shop settings', '', 'Your shop name, description and currency.') + `
      <div class="grid" style="max-width:620px">
        <div class="card"><div class="card-head"><h2>General</h2></div><form id="set-form"><div class="error form-error hidden"></div>
          <div class="field"><label>Shop name</label><input name="name" required value="${esc(s.name)}" /></div>
          <div class="field"><label>Description</label><input name="description" value="${esc(s.description)}" /></div>
          <div class="field"><label>Currency</label><select name="currency">${currencyOptions(s.currency)}</select></div>
          <button class="primary" type="submit">Save</button></form></div>
        <div class="card"><h2 class="neg">Danger zone</h2>
          <p class="muted">Deleting the shop removes all its items, sales, purchases and expenses forever.</p>
          <button class="danger" id="del">${icon('trash', 'sm')} Delete this shop</button></div>
      </div>`;
    onSubmit($('#set-form'), async (d) => {
      const upd = await api('PUT', base(), d);
      Object.assign(state.shop, upd);
      toast('Settings saved');
      renderShopLayout('settings');
    });
    $('#del').addEventListener('click', () => openModal({
      title: 'Delete shop',
      body: `<form id="del-form"><div class="error form-error hidden"></div>
        <p style="margin-top:0">Type <strong>${esc(s.name)}</strong> to confirm.</p><input name="confirm" autocomplete="off" /></form>`,
      foot: `<button data-close>Cancel</button><button class="primary" type="submit" form="del-form">Delete forever</button>`,
      onMount: (m, close) => onSubmit($('#del-form', m), async (d) => {
        if (d.confirm.trim() !== s.name) throw new Error('Name does not match');
        await api('DELETE', base());
        close(); toast('Shop deleted');
        state.shops = state.shops.filter((x) => x.id !== s.id);
        go('/shops');
      }),
    }));
  }

  // ---------- boot ----------
  window.addEventListener('hashchange', route);
  (async () => {
    try { state.user = (await api('GET', '/api/auth/me')).user || null; } catch { state.user = null; }
    route();
  })();
})();
