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
    el.textContent = msg;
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

  // ---------- modal ----------
  function openModal({ title, body, foot = '', wide = false, onMount }) {
    const root = $('#modal-root');
    root.innerHTML = `
      <div class="modal-bg">
        <div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true">
          <div class="modal-head"><h2>${esc(title)}</h2><span class="spacer"></span>
            <button class="ghost sm" data-close aria-label="Close">✕</button></div>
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
    dashboard: ['📊', 'Dashboard', renderDashboard],
    sell: ['🧾', 'New sale', renderSell],
    inventory: ['📦', 'Inventory', renderInventory],
    sales: ['💰', 'Sales', renderSales],
    purchases: ['🚚', 'Purchases', renderPurchases],
    expenses: ['💸', 'Expenses', renderExpenses],
    reports: ['📈', 'Reports', renderReports],
    settings: ['⚙️', 'Shop settings', renderSettings],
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
        <div class="card auth-card">
          <div class="brand"><div class="logo">🛍️</div> ShiShop</div>
          <h1>${signup ? 'Create your account' : 'Welcome back'}</h1>
          <p class="muted" style="margin:0">${signup ? 'Start managing your shop in minutes.' : 'Log in to manage your shop.'}</p>
          <form id="auth-form">
            <div class="error form-error hidden"></div>
            ${signup ? `<div class="field"><label>Your name</label><input name="name" required autocomplete="name" /></div>` : ''}
            <div class="field"><label>Email</label><input name="email" type="email" required autocomplete="email" /></div>
            <div class="field"><label>Password</label><input name="password" type="password" required minlength="${signup ? 8 : 1}"
              autocomplete="${signup ? 'new-password' : 'current-password'}" />
              ${signup ? '<div class="hint">At least 8 characters.</div>' : ''}</div>
            <button class="primary" type="submit">${signup ? 'Sign up' : 'Log in'}</button>
          </form>
          <p class="small muted" style="text-align:center;margin:16px 0 0">
            ${signup ? 'Already have an account? <a href="#/login">Log in</a>' : 'New here? <a href="#/signup">Create an account</a>'}
          </p>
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

  function renderShops() {
    state.shop = null;
    const none = !state.shops.length;
    $('#app').innerHTML = `
      <div class="page-narrow">
        <div class="topline">
          <div class="brand"><div class="logo">🛍️</div> ShiShop</div>
          <span class="spacer"></span>
          <span class="muted small">${esc(state.user.name)}</span>
          <button class="sm" id="logout">Log out</button>
        </div>
        <div class="page-head"><h1>${none ? 'Create your first shop' : 'Your shops'}</h1><span class="spacer"></span>
          ${none ? '' : '<button class="primary" id="new-shop">+ New shop</button>'}</div>
        ${none ? `<div class="card" style="max-width:520px">${shopForm()}</div>` : `
        <div class="shop-grid">
          ${state.shops.map((s) => `
            <div class="card shop-card" data-id="${s.id}">
              <div class="avatar">${esc(s.name.slice(0, 1).toUpperCase())}</div>
              <h2>${esc(s.name)}</h2>
              <div class="muted small">${esc(s.description || 'No description')}</div>
              <div class="small muted" style="margin-top:8px">Currency: ${esc(s.currency)}</div>
            </div>`).join('')}
        </div>`}
      </div>`;
    $('#logout').addEventListener('click', logout);
    $$('.shop-card').forEach((c) => c.addEventListener('click', () => go(`/shop/${c.dataset.id}/dashboard`)));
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
      toast('Shop created 🎉');
      go(`/shop/${s.id}/dashboard`);
    });
  }

  // ---------- shop layout ----------
  const base = () => `/api/shops/${state.shop.id}`;

  function renderShopLayout(page) {
    $('#app').innerHTML = `
      <div class="layout">
        <aside class="sidebar">
          <div class="brand"><div class="logo">🛍️</div> ShiShop</div>
          <button class="shop-switch" id="switch">${esc(state.shop.name)} <span>⇅</span></button>
          <nav>
            ${Object.entries(SHOP_PAGES).map(([k, [ico, label]]) =>
              `<a href="#/shop/${state.shop.id}/${k}" class="${k === page ? 'active' : ''}"><span class="ico">${ico}</span>${label}</a>`).join('')}
          </nav>
          <div class="user">
            <div style="color:#fff;font-weight:600">${esc(state.user.name)}</div>
            <div>${esc(state.user.email)}</div>
            <button class="sm" id="logout">Log out</button>
          </div>
        </aside>
        <div>
          <div class="mobile-bar"><button class="sm" id="menu">☰</button><strong>${esc(state.shop.name)}</strong></div>
          <main class="main" id="main"></main>
        </div>
      </div>`;
    const layout = $('.layout');
    $('#menu').addEventListener('click', (e) => { e.stopPropagation(); layout.classList.toggle('nav-open'); });
    layout.addEventListener('click', (e) => {
      if (layout.classList.contains('nav-open') && !e.target.closest('.sidebar')) layout.classList.remove('nav-open');
    });
    $('#switch').addEventListener('click', () => go('/shops'));
    $('#logout').addEventListener('click', logout);
    const main = $('#main');
    SHOP_PAGES[page][2](main).catch((err) => {
      main.innerHTML = `<div class="error">${esc(err.message)}</div>`;
    });
  }

  function pageHead(title, actionsHtml = '') {
    return `<div class="page-head"><h1>${esc(title)}</h1><span class="spacer"></span>${actionsHtml}</div>`;
  }

  // ---------- dashboard ----------
  async function renderDashboard(main) {
    main.innerHTML = pageHead('Dashboard', `
      <button id="q-expense">+ Expense</button>
      <button id="q-item">+ Item</button>
      <button class="primary" id="q-sale">🧾 New sale</button>`) + '<div id="pp"></div><div id="dash" style="margin-top:14px"><div class="muted">Loading…</div></div>';
    $('#q-sale').addEventListener('click', () => go(`/shop/${state.shop.id}/sell`));
    $('#q-item').addEventListener('click', () => itemModal(null, () => renderDashboard(main)));
    $('#q-expense').addEventListener('click', () => expenseModal(null, () => renderDashboard(main)));
    $('#pp').appendChild(periodPicker(() => renderDashboard(main)));

    const s = await api('GET', `${base()}/summary?${rangeQuery()}`);
    const loss = s.net_profit < 0;
    const empty = s.product_count + s.service_count === 0;
    $('#dash').innerHTML = `
      ${empty ? `<div class="card" style="margin-bottom:14px;background:var(--primary-soft);border-color:#d8dbff">
        <h2>👋 Let's set up your shop</h2>
        <p style="margin:6px 0 12px">1. Add the products or services you sell &nbsp;→&nbsp; 2. Record sales &nbsp;→&nbsp; 3. Track expenses. Your profit is calculated automatically.</p>
        <button class="primary" id="start-item">Add your first item</button></div>` : ''}
      <div class="kpis">
        <div class="kpi highlight ${loss ? 'loss' : ''}"><div class="label">Net profit</div><div class="value">${money(s.net_profit)}</div>
          <div class="sub">${pct(s.net_margin)} net margin · ${esc(periodLabel())}</div></div>
        <div class="kpi"><div class="label">Sales revenue</div><div class="value">${money(s.revenue)}</div><div class="sub">${s.sales_count} sale${s.sales_count === 1 ? '' : 's'}</div></div>
        <div class="kpi"><div class="label">Cost of goods sold</div><div class="value">${money(s.cogs)}</div><div class="sub">Purchase price of what you sold</div></div>
        <div class="kpi"><div class="label">Gross profit</div><div class="value ${signCls(s.gross_profit)}">${money(s.gross_profit)}</div><div class="sub">${pct(s.gross_margin)} margin</div></div>
        <div class="kpi"><div class="label">Expenses</div><div class="value">${money(s.expenses)}</div><div class="sub">Rent, salaries, bills…</div></div>
      </div>
      <div class="kpis">
        <div class="kpi"><div class="label">Stock value (cost)</div><div class="value">${money(s.inventory_value_cost)}</div><div class="sub">What your stock cost you</div></div>
        <div class="kpi"><div class="label">Stock value (retail)</div><div class="value">${money(s.inventory_value_retail)}</div><div class="sub">If you sell it all · ${money(s.inventory_value_retail - s.inventory_value_cost)} potential profit</div></div>
        <div class="kpi"><div class="label">Spent on stock</div><div class="value">${money(s.purchases)}</div><div class="sub">Purchases in this period</div></div>
        <div class="kpi"><div class="label">Catalog</div><div class="value">${s.product_count + s.service_count}</div><div class="sub">${s.product_count} products · ${s.service_count} services</div></div>
      </div>
      <div class="two-col">
        <div class="card"><div class="card-head"><h2>Revenue & profit</h2><span class="spacer"></span><span class="muted small">by ${s.granularity}</span></div>
          <div class="chart">${chartSvg(s.series, s.granularity)}</div>
          <div class="legend"><span><i style="background:#c7cbff"></i>Revenue</span><span><i style="background:#14855a"></i>Net profit</span><span><i style="background:#e0787d"></i>Expenses</span></div>
        </div>
        <div class="card"><div class="card-head"><h2>⚠️ Low stock</h2></div>
          ${s.low_stock.length ? `<table><tbody>${s.low_stock.map((i) => `
            <tr><td>${esc(i.name)}</td><td class="right"><span class="badge ${i.stock_qty <= 0 ? 'out' : 'low'}">${qtyFmt(i.stock_qty)} ${esc(i.unit)}</span></td></tr>`).join('')}
            </tbody></table>` : '<div class="empty">All stocked up 👍</div>'}
        </div>
      </div>
      <div class="two-col">
        <div class="card"><div class="card-head"><h2>Most profitable items</h2></div>
          ${s.top_items.length ? `<div class="table-wrap"><table><thead><tr><th>Item</th><th class="right">Sold</th><th class="right">Revenue</th><th class="right">Profit</th></tr></thead>
          <tbody>${s.top_items.map((t) => `<tr><td>${esc(t.name)} <span class="badge ${t.type}">${t.type}</span></td>
            <td class="right">${qtyFmt(t.qty)}</td><td class="right">${money(t.revenue)}</td><td class="right ${signCls(t.profit)}">${money(t.profit)}</td></tr>`).join('')}
          </tbody></table></div>` : '<div class="empty">No sales in this period yet.</div>'}
        </div>
        <div class="card"><div class="card-head"><h2>Expenses by category</h2></div>
          ${barList(s.expense_categories.map((c) => [c.category, c.amount]))}
        </div>
      </div>`;
    const startBtn = $('#start-item');
    if (startBtn) startBtn.addEventListener('click', () => itemModal(null, () => renderDashboard(main)));
  }

  function barList(rows) {
    if (!rows.length) return '<div class="empty">Nothing recorded in this period.</div>';
    const max = Math.max(...rows.map((r) => r[1]), 1);
    return `<div class="bar-list">${rows.map(([label, v]) => `
      <div class="bar-row"><div class="bar-top"><span>${esc(label)}</span><strong>${money(v)}</strong></div>
      <div class="bar"><span style="width:${(v / max) * 100}%"></span></div></div>`).join('')}</div>`;
  }

  function chartSvg(series, gran) {
    if (!series.length) return '<div class="empty" style="height:240px;display:grid;place-items:center">No data for this period yet.</div>';
    const W = 640, H = 240, L = 56, R = 10, T = 12, B = 28;
    const vals = series.flatMap((r) => [r.revenue, r.net, r.expenses]);
    let max = Math.max(...vals, 0), min = Math.min(...vals, 0);
    if (max === min) max = min + 1;
    const y = (v) => T + ((max - v) / (max - min)) * (H - T - B);
    const n = series.length, slot = (W - L - R) / n, bw = Math.max(Math.min(slot * 0.36, 26), 2);
    const x = (i) => L + slot * i + slot / 2;
    const ticks = 4;
    let grid = '';
    for (let i = 0; i <= ticks; i++) {
      const v = min + ((max - min) * i) / ticks;
      grid += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="#eef0f5"/>
        <text x="${L - 6}" y="${y(v) + 4}" font-size="10" text-anchor="end" fill="#8a90a2">${esc(shortMoney(v))}</text>`;
    }
    const labelEvery = Math.ceil(n / 10);
    const label = (p) => {
      if (gran === 'month') { const [yy, mm] = p.split('-'); return new Date(yy, mm - 1, 1).toLocaleDateString(undefined, { month: 'short', year: '2-digit' }); }
      const d = new Date(p + 'T00:00:00'); return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    };
    const bars = series.map((r, i) => `
      <rect x="${x(i) - bw}" y="${Math.min(y(r.revenue), y(0))}" width="${bw}" height="${Math.abs(y(0) - y(r.revenue))}" rx="2" fill="#c7cbff"><title>${esc(label(r.period))} revenue: ${esc(money(r.revenue))}</title></rect>
      <rect x="${x(i)}" y="${Math.min(y(r.expenses), y(0))}" width="${bw}" height="${Math.abs(y(0) - y(r.expenses))}" rx="2" fill="#f2b8bb"><title>${esc(label(r.period))} expenses: ${esc(money(r.expenses))}</title></rect>
      ${i % labelEvery === 0 ? `<text x="${x(i)}" y="${H - 8}" font-size="10" text-anchor="middle" fill="#8a90a2">${esc(label(r.period))}</text>` : ''}`).join('');
    const line = series.map((r, i) => `${i ? 'L' : 'M'}${x(i)},${y(r.net)}`).join(' ');
    const dots = series.map((r, i) => `<circle cx="${x(i)}" cy="${y(r.net)}" r="3" fill="#14855a"><title>${esc(label(r.period))} net profit: ${esc(money(r.net))}</title></circle>`).join('');
    return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Revenue and profit chart">
      ${grid}<line x1="${L}" x2="${W - R}" y1="${y(0)}" y2="${y(0)}" stroke="#c9ccd8"/>
      ${bars}<path d="${line}" fill="none" stroke="#14855a" stroke-width="2"/>${dots}</svg>`;
  }
  function shortMoney(v) {
    const a = Math.abs(v);
    const s = a >= 1e6 ? (a / 1e6).toFixed(1) + 'M' : a >= 1e3 ? (a / 1e3).toFixed(1) + 'k' : a.toFixed(0);
    return (v < 0 ? '-' : '') + s;
  }

  // ---------- inventory ----------
  let invFilter = { type: '', q: '', archived: false };

  async function renderInventory(main) {
    main.innerHTML = pageHead('Inventory', `<button id="restock">🚚 Record purchase</button><button class="primary" id="add">+ Add item</button>`) + `
      <div class="card">
        <div class="row" style="margin-bottom:10px">
          <div class="seg">
            <button data-t="" class="${invFilter.type === '' ? 'on' : ''}">All</button>
            <button data-t="product" class="${invFilter.type === 'product' ? 'on' : ''}">Products</button>
            <button data-t="service" class="${invFilter.type === 'service' ? 'on' : ''}">Services</button>
          </div>
          <span class="spacer"></span>
          <label class="check small"><input type="checkbox" id="arch" ${invFilter.archived ? 'checked' : ''}/> Show archived</label>
          <input class="search" id="q" placeholder="Search name, SKU, category…" value="${esc(invFilter.q)}" />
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
        el.innerHTML = `<div class="empty">${invFilter.q ? 'No items match your search.' : 'No items yet. Add a product or service to get started.'}</div>`;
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
            <td><strong>${esc(i.name)}</strong>${i.active ? '' : ' <span class="badge">archived</span>'}
              <div class="small muted">${[i.category, i.sku && 'SKU ' + i.sku].filter(Boolean).map(esc).join(' · ')}</div></td>
            <td><span class="badge ${i.type}">${i.type}</span></td>
            <td class="right">${money(i.cost_price)}</td>
            <td class="right">${money(i.sell_price)}<div class="small muted">per ${esc(i.unit)}</div></td>
            <td class="right ${signCls(unitProfit)}">${money(unitProfit)}<div class="small muted">${pct(margin)}</div></td>
            <td class="right">${stock}</td>
            <td class="actions">
              ${i.track_stock ? `<button class="sm" data-act="restock" title="Record purchase">+ Stock</button>
                <button class="sm" data-act="adjust" title="Adjust stock">±</button>` : ''}
              <button class="sm" data-act="history" title="History">🕘</button>
              <button class="sm" data-act="edit">Edit</button>
              ${i.active ? '<button class="sm danger" data-act="delete" title="Delete">🗑</button>' : '<button class="sm" data-act="restore">Restore</button>'}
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
            <button type="button" data-type="product" class="${it.type === 'product' ? 'on' : ''}">📦 Product<small>Physical goods you keep in stock</small></button>
            <button type="button" data-type="service" class="${it.type === 'service' ? 'on' : ''}">🛠️ Service<small>Work you do: repairs, haircuts, delivery…</small></button>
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
    const kindLabel = { purchase: '🚚 Purchase', sale: '💰 Sale', adjustment: '± Adjustment' };
    openModal({
      title: `History — ${item.name}`,
      wide: true,
      body: history.length ? `<div class="table-wrap"><table><thead><tr><th>Date</th><th>Type</th><th class="right">Qty</th><th class="right">Price</th><th>Details</th></tr></thead>
        <tbody>${history.map((h) => `<tr><td class="nowrap">${fmtDate(h.date)}</td><td>${kindLabel[h.kind]}</td>
          <td class="right ${signCls(h.change)}">${h.change > 0 ? '+' : ''}${qtyFmt(h.change)}</td>
          <td class="right">${h.price == null ? '' : money(h.price)}</td><td>${esc(h.detail || '')}</td></tr>`).join('')}</tbody></table></div>`
        : '<div class="empty">No history yet.</div>',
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
    main.innerHTML = pageHead('Purchases', '<button class="primary" id="add">+ Record purchase</button>') +
      '<div id="pp"></div><div class="card" style="margin-top:14px"><div class="table-wrap" id="tbl">Loading…</div></div>';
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
        <td class="actions"><button class="sm danger" data-del="${r.id}">🗑</button></td></tr>`).join('')}</tbody>
      <tfoot><tr><td colspan="5">Total spent on stock</td><td class="right">${money(total)}</td><td></td></tr></tfoot></table>`
      : '<div class="empty">No purchases in this period.</div>';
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
    main.innerHTML = pageHead('New sale') + `
      <div class="pos-layout">
        <div class="card">
          <div class="row"><input id="pos-q" class="search" placeholder="🔍 Search items…" style="max-width:none;flex:1" />
            <div class="seg"><button data-t="" class="on">All</button><button data-t="product">Products</button><button data-t="service">Services</button></div></div>
          <div class="pos-items" id="pos-items"></div>
        </div>
        <div class="card cart">
          <div class="card-head"><h2>Cart</h2><span class="spacer"></span><button class="sm ghost" id="clear">Clear</button></div>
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
            <button class="primary" type="submit" style="width:100%;justify-content:center;padding:12px">Complete sale</button>
          </form>
        </div>
      </div>`;
    let type = '', q = '';
    const grid = $('#pos-items');
    const drawItems = () => {
      const list = items.filter((i) => (!type || i.type === type) && (!q || (i.name + ' ' + i.sku + ' ' + i.category).toLowerCase().includes(q)));
      grid.innerHTML = list.length ? list.map((i) => `
        <button class="pos-item" data-id="${i.id}" ${i.track_stock && i.stock_qty <= 0 ? 'disabled' : ''}>
          <span class="badge ${i.type}">${i.type}</span>
          <div class="name" title="${esc(i.name)}">${esc(i.name)}</div>
          <div class="price">${money(i.sell_price)}</div>
          <div class="small muted">${i.track_stock ? `${qtyFmt(i.stock_qty)} ${esc(i.unit)} left` : `per ${esc(i.unit)}`}</div>
        </button>`).join('')
        : `<div class="empty" style="grid-column:1/-1">${items.length ? 'No matches.' : 'No items yet — add products or services in Inventory first.'}</div>`;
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
          <button class="sm ghost" data-rm title="Remove">✕</button></div>`).join('')}`
        : '<div class="empty">Tap an item to add it.</div>';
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
    main.innerHTML = pageHead('Sales', `<button id="csv">⬇ Export CSV</button><button class="primary" id="new">🧾 New sale</button>`) +
      '<div id="pp"></div><div id="sales-kpis" style="margin-top:14px"></div><div class="card"><div class="table-wrap" id="tbl">Loading…</div></div>';
    const reload = () => renderSales(main);
    $('#pp').appendChild(periodPicker(reload));
    $('#new').addEventListener('click', () => go(`/shop/${state.shop.id}/sell`));
    const sales = await api('GET', `${base()}/sales?${rangeQuery()}`);
    $('#csv').addEventListener('click', () => downloadCsv(`sales-${todayStr()}.csv`,
      [['Sale #', 'Date', 'Customer', 'Payment', 'Item', 'Type', 'Qty', 'Unit price', 'Unit cost', 'Line total', 'Line profit']].concat(
        sales.flatMap((s) => s.lines.map((l) => [s.id, s.date, s.customer, PAY[s.payment_method] || s.payment_method, l.item_name, l.item_type,
          l.qty, l.unit_price, l.unit_cost, (l.qty * l.unit_price).toFixed(2), (l.qty * (l.unit_price - l.unit_cost)).toFixed(2)])))));
    const rev = sales.reduce((s, x) => s + x.total, 0), cost = sales.reduce((s, x) => s + x.cost_total, 0);
    $('#sales-kpis').innerHTML = `<div class="kpis">
      <div class="kpi"><div class="label">Sales</div><div class="value">${sales.length}</div></div>
      <div class="kpi"><div class="label">Revenue</div><div class="value">${money(rev)}</div></div>
      <div class="kpi"><div class="label">Cost</div><div class="value">${money(cost)}</div></div>
      <div class="kpi"><div class="label">Gross profit</div><div class="value ${signCls(rev - cost)}">${money(rev - cost)}</div></div>
      <div class="kpi"><div class="label">Avg. sale</div><div class="value">${money(sales.length ? rev / sales.length : 0)}</div></div></div>`;
    $('#tbl').innerHTML = sales.length ? `<table>
      <thead><tr><th>#</th><th>Date</th><th>Items</th><th>Customer</th><th>Payment</th><th class="right">Total</th><th class="right">Profit</th><th></th></tr></thead>
      <tbody>${sales.map((s) => `<tr class="clickable" data-id="${s.id}"><td class="muted">${s.id}</td><td class="nowrap">${fmtDate(s.date)}</td>
        <td>${esc(s.lines.map((l) => `${qtyFmt(l.qty)}× ${l.item_name}`).join(', ')).slice(0, 80)}</td>
        <td>${esc(s.customer)}</td><td>${esc(PAY[s.payment_method] || s.payment_method)}</td>
        <td class="right">${money(s.total)}</td><td class="right ${signCls(s.profit)}">${money(s.profit)}</td>
        <td class="actions"><button class="sm danger" data-del title="Delete sale">🗑</button></td></tr>`).join('')}</tbody></table>`
      : '<div class="empty">No sales in this period.</div>';
    $$('#tbl tr[data-id]').forEach((tr) => tr.addEventListener('click', async (e) => {
      const sale = sales.find((s) => s.id === Number(tr.dataset.id));
      if (e.target.closest('[data-del]')) {
        if (!(await confirmBox(`Delete sale #${sale.id}? Stock will be returned to inventory.`))) return;
        await api('DELETE', `${base()}/sales/${sale.id}`); toast('Sale deleted'); reload(); return;
      }
      saleModal(sale);
    }));
  }

  function saleModal(s) {
    openModal({
      title: `Sale #${s.id}`,
      wide: true,
      body: `<div class="row small muted" style="margin-bottom:12px"><span>📅 ${fmtDate(s.date)}</span><span>💳 ${esc(PAY[s.payment_method] || s.payment_method)}</span>
          ${s.customer ? `<span>👤 ${esc(s.customer)}</span>` : ''}</div>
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
    main.innerHTML = pageHead('Expenses', `<button id="csv">⬇ Export CSV</button><button class="primary" id="add">+ Add expense</button>`) +
      '<div id="pp"></div><div class="two-col" style="margin-top:14px"><div class="card"><div class="table-wrap" id="tbl">Loading…</div></div><div class="card" id="cats"></div></div>';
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
        <td class="actions"><button class="sm" data-edit>Edit</button><button class="sm danger" data-del>🗑</button></td></tr>`).join('')}</tbody>
      <tfoot><tr><td colspan="3">Total</td><td class="right">${money(total)}</td><td></td></tr></tfoot></table>`
      : '<div class="empty">No expenses in this period.</div>';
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
    main.innerHTML = pageHead('Reports', '<button id="csv">⬇ Export item report</button>') +
      '<div id="pp"></div><div class="grid" style="margin-top:14px" id="rep">Loading…</div>';
    const reload = () => renderReports(main);
    $('#pp').appendChild(periodPicker(reload));
    const qs = rangeQuery();
    const [s, items] = await Promise.all([api('GET', `${base()}/summary?${qs}`), api('GET', `${base()}/reports/items?${qs}`)]);
    $('#csv').addEventListener('click', () => downloadCsv(`item-report-${todayStr()}.csv`,
      [['Item', 'Type', 'Category', 'Purchase price', 'Selling price', 'In stock', 'Qty sold', 'Revenue', 'Cost', 'Profit']].concat(
        items.map((i) => [i.name, i.type, i.category, i.cost_price, i.sell_price, i.track_stock ? i.stock_qty : '', i.qty_sold, i.revenue, i.cost, i.profit]))));
    const sold = items.filter((i) => i.qty_sold > 0);
    $('#rep').innerHTML = `
      <div class="card"><div class="card-head"><h2>Profit & loss</h2><span class="spacer"></span><span class="muted small">${esc(periodLabel())}</span></div>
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
          <tbody>${items.map((i) => `<tr><td>${esc(i.name)} <span class="badge ${i.type}">${i.type}</span></td>
            <td class="right">${money(i.cost_price)}</td><td class="right">${money(i.sell_price)}</td>
            <td class="right">${i.track_stock ? qtyFmt(i.stock_qty) : '—'}</td><td class="right">${qtyFmt(i.qty_sold)}</td>
            <td class="right">${money(i.revenue)}</td><td class="right">${money(i.cost)}</td><td class="right ${signCls(i.profit)}">${money(i.profit)}</td></tr>`).join('')}</tbody>
          <tfoot><tr><td colspan="5">Total (${sold.length} item${sold.length === 1 ? '' : 's'} sold)</td>
            <td class="right">${money(items.reduce((a, i) => a + i.revenue, 0))}</td><td class="right">${money(items.reduce((a, i) => a + i.cost, 0))}</td>
            <td class="right">${money(items.reduce((a, i) => a + i.profit, 0))}</td></tr></tfoot></table>` : '<div class="empty">No items yet.</div>'}</div>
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
    main.innerHTML = pageHead('Shop settings') + `
      <div class="grid" style="max-width:560px">
        <div class="card"><form id="set-form"><div class="error form-error hidden"></div>
          <div class="field"><label>Shop name</label><input name="name" required value="${esc(s.name)}" /></div>
          <div class="field"><label>Description</label><input name="description" value="${esc(s.description)}" /></div>
          <div class="field"><label>Currency</label><select name="currency">${currencyOptions(s.currency)}</select></div>
          <button class="primary" type="submit">Save</button></form></div>
        <div class="card" style="border-color:#f3c3c5"><h2 class="neg">Danger zone</h2>
          <p class="muted">Deleting the shop removes all its items, sales, purchases and expenses forever.</p>
          <button class="danger" id="del">Delete this shop</button></div>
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
