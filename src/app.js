const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const { tx } = require('./db');

const SESSION_DAYS = 30;
const COOKIE = 'shishop_session';

// ---------- helpers ----------

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const bad = (msg) => new HttpError(400, msg);

function str(v, { field = 'value', max = 200, required = false } = {}) {
  const s = v == null ? '' : String(v).trim();
  if (required && !s) throw bad(`${field} is required`);
  if (s.length > max) throw bad(`${field} is too long (max ${max} characters)`);
  return s;
}

function num(v, { field = 'value', min = -Infinity, def, required = false } = {}) {
  if (v === '' || v == null) {
    if (required) throw bad(`${field} is required`);
    return def ?? 0;
  }
  const n = Number(v);
  if (!Number.isFinite(n)) throw bad(`${field} must be a number`);
  if (n < min) throw bad(`${field} must be at least ${min}`);
  return n;
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

function dateStr(v, field = 'date') {
  if (v == null || v === '') return today();
  const s = String(v).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s))) throw bad(`${field} must be a date (YYYY-MM-DD)`);
  return s;
}

const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

function verifyPassword(password, stored) {
  const [algo, saltHex, hashHex] = String(stored).split('$');
  if (algo !== 'scrypt' || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length);
  return crypto.timingSafeEqual(expected, actual);
}

function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

// Date range from query (?from=YYYY-MM-DD&to=YYYY-MM-DD); both optional.
function range(q) {
  const from = q.from ? dateStr(q.from, 'from') : '0000-01-01';
  const to = q.to ? dateStr(q.to, 'to') : '9999-12-31';
  return { from, to };
}

// ---------- app ----------

function createApp(db) {
  const app = express();
  app.disable('x-powered-by');

  // Basic security headers for running on the public internet.
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; " +
        "font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
    );
    next();
  });

  app.get('/healthz', (_req, res) => {
    db.prepare('SELECT 1').get();
    res.json({ ok: true });
  });

  app.use(express.json({ limit: '200kb' }));

  // Slow down password guessing: at most 10 failed tries per IP+email, and 30 per IP, every 15 minutes.
  const attempts = new Map();
  const WINDOW = 15 * 60 * 1000;
  function tooMany(key, max) {
    const now = Date.now();
    const a = attempts.get(key);
    if (!a || a.reset < now) return false;
    return a.count >= max;
  }
  function recordFail(key) {
    const now = Date.now();
    const a = attempts.get(key);
    if (!a || a.reset < now) attempts.set(key, { count: 1, reset: now + WINDOW });
    else a.count++;
    if (attempts.size > 10000) for (const [k, v] of attempts) if (v.reset < now) attempts.delete(k);
  }

  const wrap = (fn) => (req, res, next) => {
    try {
      const out = fn(req, res);
      if (out !== undefined) res.json(out);
    } catch (err) {
      next(err);
    }
  };

  // ----- sessions -----
  function createSession(res, userId, secure) {
    const token = crypto.randomBytes(32).toString('hex');
    const expires = Date.now() + SESSION_DAYS * 86400e3;
    db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(token, userId, expires);
    db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
    res.setHeader(
      'Set-Cookie',
      `${COOKIE}=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${secure ? '; Secure' : ''}`
    );
  }

  app.use((req, _res, next) => {
    const token = parseCookies(req.headers.cookie)[COOKIE];
    if (token) {
      const row = db
        .prepare(
          `SELECT u.id, u.name, u.email FROM sessions s JOIN users u ON u.id = s.user_id
           WHERE s.token = ? AND s.expires_at > ?`
        )
        .get(token, Date.now());
      if (row) {
        req.user = { ...row };
        req.sessionToken = token;
      }
    }
    next();
  });

  const requireUser = (req, _res, next) => (req.user ? next() : next(new HttpError(401, 'Please log in')));

  // ----- auth -----
  app.post(
    '/api/auth/signup',
    wrap((req, res) => {
      const name = str(req.body.name, { field: 'Name', max: 100, required: true });
      const email = str(req.body.email, { field: 'Email', max: 200, required: true }).toLowerCase();
      const password = String(req.body.password || '');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw bad('Please enter a valid email');
      if (password.length < 8) throw bad('Password must be at least 8 characters');
      if (password.length > 200) throw bad('Password is too long');
      const signupKey = `signup:${req.ip}`;
      if (tooMany(signupKey, 20)) throw new HttpError(429, 'Too many sign-ups from this network. Please try again later.');
      recordFail(signupKey);
      if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) throw bad('An account with this email already exists');
      const r = db
        .prepare('INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)')
        .run(name, email, hashPassword(password));
      createSession(res, Number(r.lastInsertRowid), req.secure);
      res.status(201);
      return { user: { id: Number(r.lastInsertRowid), name, email } };
    })
  );

  app.post(
    '/api/auth/login',
    wrap((req, res) => {
      const email = str(req.body.email, { field: 'Email' }).toLowerCase();
      const password = String(req.body.password || '');
      const ipKey = `ip:${req.ip}`, userKey = `u:${req.ip}:${email}`;
      if (tooMany(ipKey, 30) || tooMany(userKey, 10)) throw new HttpError(429, 'Too many login attempts. Please wait 15 minutes and try again.');
      const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
      if (!user || !verifyPassword(password, user.password_hash)) {
        recordFail(ipKey);
        recordFail(userKey);
        throw new HttpError(401, 'Wrong email or password');
      }
      createSession(res, user.id, req.secure);
      return { user: { id: user.id, name: user.name, email: user.email } };
    })
  );

  app.post(
    '/api/auth/logout',
    wrap((req, res) => {
      if (req.sessionToken) db.prepare('DELETE FROM sessions WHERE token = ?').run(req.sessionToken);
      res.setHeader('Set-Cookie', `${COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`);
      return { ok: true };
    })
  );

  app.get('/api/auth/me', wrap((req) => ({ user: req.user || null })));

  // ----- shops -----
  app.get(
    '/api/shops',
    requireUser,
    wrap((req) => db.prepare('SELECT * FROM shops WHERE user_id = ? ORDER BY created_at, id').all(req.user.id))
  );

  app.post(
    '/api/shops',
    requireUser,
    wrap((req, res) => {
      const name = str(req.body.name, { field: 'Shop name', max: 100, required: true });
      const description = str(req.body.description, { field: 'Description', max: 500 });
      const currency = str(req.body.currency || 'USD', { field: 'Currency', max: 5 }).toUpperCase();
      const r = db
        .prepare('INSERT INTO shops (user_id, name, description, currency) VALUES (?, ?, ?, ?)')
        .run(req.user.id, name, description, currency);
      res.status(201);
      return db.prepare('SELECT * FROM shops WHERE id = ?').get(r.lastInsertRowid);
    })
  );

  // Everything below /api/shops/:shopId is scoped to a shop the user owns.
  const shop = express.Router({ mergeParams: true });
  app.use(
    '/api/shops/:shopId',
    requireUser,
    (req, _res, next) => {
      const s = db.prepare('SELECT * FROM shops WHERE id = ? AND user_id = ?').get(Number(req.params.shopId), req.user.id);
      if (!s) return next(new HttpError(404, 'Shop not found'));
      req.shop = s;
      next();
    },
    shop
  );

  shop.get('/', wrap((req) => req.shop));

  shop.put(
    '/',
    wrap((req) => {
      const name = str(req.body.name ?? req.shop.name, { field: 'Shop name', max: 100, required: true });
      const description = str(req.body.description ?? req.shop.description, { field: 'Description', max: 500 });
      const currency = str(req.body.currency ?? req.shop.currency, { field: 'Currency', max: 5, required: true }).toUpperCase();
      db.prepare('UPDATE shops SET name = ?, description = ?, currency = ? WHERE id = ?').run(name, description, currency, req.shop.id);
      return db.prepare('SELECT * FROM shops WHERE id = ?').get(req.shop.id);
    })
  );

  shop.delete(
    '/',
    wrap((req) => {
      db.prepare('DELETE FROM shops WHERE id = ?').run(req.shop.id);
      return { ok: true };
    })
  );

  // ----- items (products & services) -----
  function readItem(body, existing = {}) {
    const type = body.type ?? existing.type ?? 'product';
    if (!['product', 'service'].includes(type)) throw bad('Type must be product or service');
    const trackDefault = existing.track_stock ?? (type === 'product' ? 1 : 0);
    return {
      type,
      name: str(body.name ?? existing.name, { field: 'Name', max: 150, required: true }),
      sku: str(body.sku ?? existing.sku, { field: 'SKU', max: 60 }),
      category: str(body.category ?? existing.category, { field: 'Category', max: 60 }),
      unit: str(body.unit ?? existing.unit ?? (type === 'service' ? 'job' : 'pcs'), { field: 'Unit', max: 20 }) || 'pcs',
      cost_price: num(body.cost_price ?? existing.cost_price, { field: 'Purchase price', min: 0 }),
      sell_price: num(body.sell_price ?? existing.sell_price, { field: 'Selling price', min: 0 }),
      track_stock: (body.track_stock ?? trackDefault) ? 1 : 0,
      low_stock: num(body.low_stock ?? existing.low_stock, { field: 'Low stock alert', min: 0 }),
      description: str(body.description ?? existing.description, { field: 'Description', max: 1000 }),
      active: (body.active ?? existing.active ?? 1) ? 1 : 0,
    };
  }

  function getItem(shopId, id) {
    const item = db.prepare('SELECT * FROM items WHERE id = ? AND shop_id = ?').get(Number(id), shopId);
    if (!item) throw new HttpError(404, 'Item not found');
    return item;
  }

  shop.get(
    '/items',
    wrap((req) => {
      const where = ['shop_id = ?'];
      const args = [req.shop.id];
      if (req.query.type === 'product' || req.query.type === 'service') {
        where.push('type = ?');
        args.push(req.query.type);
      }
      if (req.query.archived !== '1') where.push('active = 1');
      if (req.query.q) {
        where.push('(name LIKE ? OR sku LIKE ? OR category LIKE ?)');
        const like = `%${String(req.query.q)}%`;
        args.push(like, like, like);
      }
      return db.prepare(`SELECT * FROM items WHERE ${where.join(' AND ')} ORDER BY name COLLATE NOCASE`).all(...args);
    })
  );

  shop.post(
    '/items',
    wrap((req, res) => {
      const it = readItem(req.body);
      const opening = it.track_stock ? num(req.body.stock_qty, { field: 'Opening stock', min: 0 }) : 0;
      const id = tx(db, () => {
        const r = db
          .prepare(
            `INSERT INTO items (shop_id, type, name, sku, category, unit, cost_price, sell_price, track_stock, stock_qty, low_stock, description, active)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(req.shop.id, it.type, it.name, it.sku, it.category, it.unit, it.cost_price, it.sell_price, it.track_stock, opening, it.low_stock, it.description, it.active);
        const itemId = Number(r.lastInsertRowid);
        if (opening > 0) {
          db.prepare('INSERT INTO adjustments (shop_id, item_id, change, reason, date) VALUES (?, ?, ?, ?, ?)').run(
            req.shop.id, itemId, opening, 'Opening stock', today()
          );
        }
        return itemId;
      });
      res.status(201);
      return getItem(req.shop.id, id);
    })
  );

  shop.get('/items/:id', wrap((req) => getItem(req.shop.id, req.params.id)));

  shop.put(
    '/items/:id',
    wrap((req) => {
      const existing = getItem(req.shop.id, req.params.id);
      const it = readItem(req.body, existing);
      db.prepare(
        `UPDATE items SET type=?, name=?, sku=?, category=?, unit=?, cost_price=?, sell_price=?, track_stock=?, low_stock=?, description=?, active=?
         WHERE id = ?`
      ).run(it.type, it.name, it.sku, it.category, it.unit, it.cost_price, it.sell_price, it.track_stock, it.low_stock, it.description, it.active, existing.id);
      return getItem(req.shop.id, existing.id);
    })
  );

  shop.delete(
    '/items/:id',
    wrap((req) => {
      const item = getItem(req.shop.id, req.params.id);
      const used =
        db.prepare('SELECT 1 FROM sale_items WHERE item_id = ? LIMIT 1').get(item.id) ||
        db.prepare('SELECT 1 FROM purchases WHERE item_id = ? LIMIT 1').get(item.id);
      if (used) {
        // Keep history intact: archive instead of deleting.
        db.prepare('UPDATE items SET active = 0 WHERE id = ?').run(item.id);
        return { ok: true, archived: true };
      }
      db.prepare('DELETE FROM items WHERE id = ?').run(item.id);
      return { ok: true, archived: false };
    })
  );

  shop.post(
    '/items/:id/adjust',
    wrap((req) => {
      const item = getItem(req.shop.id, req.params.id);
      if (!item.track_stock) throw bad('Stock is not tracked for this item');
      const change = num(req.body.change, { field: 'Change', required: true });
      if (change === 0) throw bad('Change cannot be zero');
      if (item.stock_qty + change < 0) throw bad(`Not enough stock (have ${item.stock_qty})`);
      const reason = str(req.body.reason, { field: 'Reason', max: 200 }) || 'Manual adjustment';
      tx(db, () => {
        db.prepare('INSERT INTO adjustments (shop_id, item_id, change, reason, date) VALUES (?, ?, ?, ?, ?)').run(
          req.shop.id, item.id, change, reason, dateStr(req.body.date)
        );
        db.prepare('UPDATE items SET stock_qty = stock_qty + ? WHERE id = ?').run(change, item.id);
      });
      return getItem(req.shop.id, item.id);
    })
  );

  shop.get(
    '/items/:id/history',
    wrap((req) => {
      const item = getItem(req.shop.id, req.params.id);
      const rows = db
        .prepare(
          `SELECT 'purchase' AS kind, p.id, p.date, p.qty AS change, p.unit_cost AS price, p.supplier AS detail, p.created_at
             FROM purchases p WHERE p.item_id = ?
           UNION ALL
           SELECT 'sale', s.id, s.date, -si.qty, si.unit_price, s.customer, s.created_at
             FROM sale_items si JOIN sales s ON s.id = si.sale_id WHERE si.item_id = ?
           UNION ALL
           SELECT 'adjustment', a.id, a.date, a.change, NULL, a.reason, a.created_at
             FROM adjustments a WHERE a.item_id = ?
           ORDER BY date DESC, created_at DESC LIMIT 200`
        )
        .all(item.id, item.id, item.id);
      return { item, history: rows };
    })
  );

  // ----- purchases (restocking) -----
  shop.get(
    '/purchases',
    wrap((req) => {
      const { from, to } = range(req.query);
      return db
        .prepare(
          `SELECT p.*, i.name AS item_name, i.unit FROM purchases p JOIN items i ON i.id = p.item_id
           WHERE p.shop_id = ? AND p.date BETWEEN ? AND ? ORDER BY p.date DESC, p.id DESC`
        )
        .all(req.shop.id, from, to);
    })
  );

  shop.post(
    '/purchases',
    wrap((req, res) => {
      const item = getItem(req.shop.id, req.body.item_id);
      const qty = num(req.body.qty, { field: 'Quantity', min: 0, required: true });
      if (qty <= 0) throw bad('Quantity must be more than 0');
      const unitCost = num(req.body.unit_cost, { field: 'Unit cost', min: 0, required: true });
      const supplier = str(req.body.supplier, { field: 'Supplier', max: 120 });
      const note = str(req.body.note, { field: 'Note', max: 500 });
      const date = dateStr(req.body.date);
      const newSell = req.body.sell_price === '' || req.body.sell_price == null ? null : num(req.body.sell_price, { field: 'Selling price', min: 0 });
      const id = tx(db, () => {
        const r = db
          .prepare('INSERT INTO purchases (shop_id, item_id, qty, unit_cost, supplier, date, note) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(req.shop.id, item.id, qty, unitCost, supplier, date, note);
        // Weighted-average cost keeps profit accurate when buying at different prices.
        const oldQty = item.track_stock ? Math.max(item.stock_qty, 0) : 0;
        const newCost = oldQty + qty > 0 ? (oldQty * item.cost_price + qty * unitCost) / (oldQty + qty) : unitCost;
        db.prepare('UPDATE items SET stock_qty = stock_qty + ?, cost_price = ?, sell_price = COALESCE(?, sell_price) WHERE id = ?').run(
          item.track_stock ? qty : 0, Math.round(newCost * 10000) / 10000, newSell, item.id
        );
        return Number(r.lastInsertRowid);
      });
      res.status(201);
      return db.prepare('SELECT * FROM purchases WHERE id = ?').get(id);
    })
  );

  shop.delete(
    '/purchases/:id',
    wrap((req) => {
      const p = db.prepare('SELECT * FROM purchases WHERE id = ? AND shop_id = ?').get(Number(req.params.id), req.shop.id);
      if (!p) throw new HttpError(404, 'Purchase not found');
      const item = getItem(req.shop.id, p.item_id);
      if (item.track_stock && item.stock_qty - p.qty < 0) throw bad('Cannot delete: that stock has already been sold');
      tx(db, () => {
        db.prepare('DELETE FROM purchases WHERE id = ?').run(p.id);
        if (item.track_stock) db.prepare('UPDATE items SET stock_qty = stock_qty - ? WHERE id = ?').run(p.qty, item.id);
      });
      return { ok: true };
    })
  );

  // ----- sales -----
  function saleWithLines(id) {
    const sale = db.prepare('SELECT * FROM sales WHERE id = ?').get(id);
    sale.lines = db.prepare('SELECT * FROM sale_items WHERE sale_id = ? ORDER BY id').all(id);
    sale.profit = round2(sale.total - sale.cost_total);
    return sale;
  }

  shop.get(
    '/sales',
    wrap((req) => {
      const { from, to } = range(req.query);
      const sales = db
        .prepare('SELECT * FROM sales WHERE shop_id = ? AND date BETWEEN ? AND ? ORDER BY date DESC, id DESC LIMIT 1000')
        .all(req.shop.id, from, to);
      const lines = db.prepare('SELECT * FROM sale_items WHERE sale_id = ? ORDER BY id');
      return sales.map((s) => ({ ...s, profit: round2(s.total - s.cost_total), lines: lines.all(s.id) }));
    })
  );

  shop.get(
    '/sales/:id',
    wrap((req) => {
      const s = db.prepare('SELECT id FROM sales WHERE id = ? AND shop_id = ?').get(Number(req.params.id), req.shop.id);
      if (!s) throw new HttpError(404, 'Sale not found');
      return saleWithLines(s.id);
    })
  );

  shop.post(
    '/sales',
    wrap((req, res) => {
      const lines = Array.isArray(req.body.lines) ? req.body.lines : [];
      if (!lines.length) throw bad('Add at least one item to the sale');
      if (lines.length > 200) throw bad('Too many lines in one sale');
      const customer = str(req.body.customer, { field: 'Customer', max: 120 });
      const payment = str(req.body.payment_method || 'cash', { field: 'Payment method', max: 40 });
      const note = str(req.body.note, { field: 'Note', max: 500 });
      const date = dateStr(req.body.date);
      const discount = num(req.body.discount, { field: 'Discount', min: 0 });

      // Validate every line and check stock (combining repeated items).
      const needed = new Map();
      const parsed = lines.map((l, i) => {
        const item = getItem(req.shop.id, l.item_id);
        const qty = num(l.qty, { field: `Quantity (line ${i + 1})`, min: 0, required: true });
        if (qty <= 0) throw bad(`Quantity on line ${i + 1} must be more than 0`);
        const unitPrice = num(l.unit_price ?? item.sell_price, { field: `Price (line ${i + 1})`, min: 0 });
        if (item.track_stock) needed.set(item.id, (needed.get(item.id) || 0) + qty);
        return { item, qty, unitPrice };
      });
      for (const [itemId, qty] of needed) {
        const item = parsed.find((p) => p.item.id === itemId).item;
        if (item.stock_qty < qty) throw bad(`Not enough stock for "${item.name}" (have ${item.stock_qty}, need ${qty})`);
      }

      const subtotal = round2(parsed.reduce((s, p) => s + p.qty * p.unitPrice, 0));
      if (discount > subtotal) throw bad('Discount cannot be more than the subtotal');
      const total = round2(subtotal - discount);
      const costTotal = round2(parsed.reduce((s, p) => s + p.qty * p.item.cost_price, 0));

      const id = tx(db, () => {
        const r = db
          .prepare(
            `INSERT INTO sales (shop_id, customer, date, payment_method, note, subtotal, discount, total, cost_total)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(req.shop.id, customer, date, payment, note, subtotal, discount, total, costTotal);
        const saleId = Number(r.lastInsertRowid);
        const ins = db.prepare(
          'INSERT INTO sale_items (sale_id, item_id, item_name, item_type, qty, unit_price, unit_cost) VALUES (?, ?, ?, ?, ?, ?, ?)'
        );
        const dec = db.prepare('UPDATE items SET stock_qty = stock_qty - ? WHERE id = ?');
        for (const p of parsed) {
          ins.run(saleId, p.item.id, p.item.name, p.item.type, p.qty, p.unitPrice, p.item.cost_price);
          if (p.item.track_stock) dec.run(p.qty, p.item.id);
        }
        return saleId;
      });
      res.status(201);
      return saleWithLines(id);
    })
  );

  shop.delete(
    '/sales/:id',
    wrap((req) => {
      const s = db.prepare('SELECT * FROM sales WHERE id = ? AND shop_id = ?').get(Number(req.params.id), req.shop.id);
      if (!s) throw new HttpError(404, 'Sale not found');
      tx(db, () => {
        // Put stock back for tracked items that still exist.
        for (const l of db.prepare('SELECT * FROM sale_items WHERE sale_id = ?').all(s.id)) {
          if (l.item_id) db.prepare('UPDATE items SET stock_qty = stock_qty + ? WHERE id = ? AND track_stock = 1').run(l.qty, l.item_id);
        }
        db.prepare('DELETE FROM sales WHERE id = ?').run(s.id);
      });
      return { ok: true };
    })
  );

  // ----- expenses -----
  function readExpense(body) {
    return {
      category: str(body.category, { field: 'Category', max: 60 }) || 'Other',
      amount: num(body.amount, { field: 'Amount', min: 0, required: true }),
      date: dateStr(body.date),
      description: str(body.description, { field: 'Description', max: 500 }),
    };
  }

  shop.get(
    '/expenses',
    wrap((req) => {
      const { from, to } = range(req.query);
      return db
        .prepare('SELECT * FROM expenses WHERE shop_id = ? AND date BETWEEN ? AND ? ORDER BY date DESC, id DESC')
        .all(req.shop.id, from, to);
    })
  );

  shop.post(
    '/expenses',
    wrap((req, res) => {
      const e = readExpense(req.body);
      const r = db
        .prepare('INSERT INTO expenses (shop_id, category, amount, date, description) VALUES (?, ?, ?, ?, ?)')
        .run(req.shop.id, e.category, e.amount, e.date, e.description);
      res.status(201);
      return db.prepare('SELECT * FROM expenses WHERE id = ?').get(r.lastInsertRowid);
    })
  );

  shop.put(
    '/expenses/:id',
    wrap((req) => {
      const ex = db.prepare('SELECT * FROM expenses WHERE id = ? AND shop_id = ?').get(Number(req.params.id), req.shop.id);
      if (!ex) throw new HttpError(404, 'Expense not found');
      const e = readExpense({ ...ex, ...req.body });
      db.prepare('UPDATE expenses SET category=?, amount=?, date=?, description=? WHERE id = ?').run(e.category, e.amount, e.date, e.description, ex.id);
      return db.prepare('SELECT * FROM expenses WHERE id = ?').get(ex.id);
    })
  );

  shop.delete(
    '/expenses/:id',
    wrap((req) => {
      const r = db.prepare('DELETE FROM expenses WHERE id = ? AND shop_id = ?').run(Number(req.params.id), req.shop.id);
      if (!r.changes) throw new HttpError(404, 'Expense not found');
      return { ok: true };
    })
  );

  // ----- dashboard summary & reports -----
  shop.get(
    '/summary',
    wrap((req) => {
      const { from, to } = range(req.query);
      const id = req.shop.id;
      const s = db
        .prepare(
          `SELECT COUNT(*) AS sales_count, COALESCE(SUM(total),0) AS revenue, COALESCE(SUM(cost_total),0) AS cogs,
                  COALESCE(SUM(discount),0) AS discounts
           FROM sales WHERE shop_id = ? AND date BETWEEN ? AND ?`
        )
        .get(id, from, to);
      const expenses = db.prepare('SELECT COALESCE(SUM(amount),0) AS v FROM expenses WHERE shop_id = ? AND date BETWEEN ? AND ?').get(id, from, to).v;
      const purchases = db
        .prepare('SELECT COALESCE(SUM(qty*unit_cost),0) AS v FROM purchases WHERE shop_id = ? AND date BETWEEN ? AND ?')
        .get(id, from, to).v;
      const inv = db
        .prepare(
          `SELECT COALESCE(SUM(stock_qty*cost_price),0) AS at_cost, COALESCE(SUM(stock_qty*sell_price),0) AS at_retail,
                  COUNT(*) AS products
           FROM items WHERE shop_id = ? AND track_stock = 1 AND active = 1`
        )
        .get(id);
      const counts = db
        .prepare(`SELECT SUM(type='product') AS products, SUM(type='service') AS services FROM items WHERE shop_id = ? AND active = 1`)
        .get(id);
      const lowStock = db
        .prepare(
          `SELECT id, name, stock_qty, low_stock, unit FROM items
           WHERE shop_id = ? AND active = 1 AND track_stock = 1 AND stock_qty <= low_stock
           ORDER BY stock_qty ASC LIMIT 20`
        )
        .all(id);

      // Group by day for short ranges, by month for long ones.
      const spanDays =
        from === '0000-01-01' || to === '9999-12-31' ? Infinity : (Date.parse(to) - Date.parse(from)) / 86400e3;
      const len = spanDays <= 62 ? 10 : 7;
      const salesSeries = db
        .prepare(
          `SELECT substr(date,1,${len}) AS period, SUM(total) AS revenue, SUM(total - cost_total) AS gross
           FROM sales WHERE shop_id = ? AND date BETWEEN ? AND ? GROUP BY period`
        )
        .all(id, from, to);
      const expSeries = db
        .prepare(
          `SELECT substr(date,1,${len}) AS period, SUM(amount) AS expenses
           FROM expenses WHERE shop_id = ? AND date BETWEEN ? AND ? GROUP BY period`
        )
        .all(id, from, to);
      const byPeriod = new Map();
      for (const r of salesSeries) byPeriod.set(r.period, { period: r.period, revenue: r.revenue, gross: r.gross, expenses: 0 });
      for (const r of expSeries) {
        const row = byPeriod.get(r.period) || { period: r.period, revenue: 0, gross: 0, expenses: 0 };
        row.expenses = r.expenses;
        byPeriod.set(r.period, row);
      }
      // Fill gaps with zero rows so the chart shows a continuous timeline.
      const known = [...byPeriod.keys()].sort();
      if (known.length) {
        const start = from === '0000-01-01' ? known[0] : from.slice(0, len);
        const end = to === '9999-12-31' ? known[known.length - 1] : to.slice(0, len);
        const d = new Date(`${len === 10 ? start : start + '-01'}T00:00:00Z`);
        for (let guard = 0; guard < 400; guard++) {
          const key = d.toISOString().slice(0, len);
          if (key > end) break;
          if (!byPeriod.has(key)) byPeriod.set(key, { period: key, revenue: 0, gross: 0, expenses: 0 });
          if (len === 10) d.setUTCDate(d.getUTCDate() + 1);
          else d.setUTCMonth(d.getUTCMonth() + 1);
        }
      }
      const series = [...byPeriod.values()]
        .sort((a, b) => a.period.localeCompare(b.period))
        .map((r) => ({ ...r, net: round2(r.gross - r.expenses), revenue: round2(r.revenue), gross: round2(r.gross), expenses: round2(r.expenses) }));

      const topItems = db
        .prepare(
          `SELECT si.item_name AS name, si.item_type AS type, SUM(si.qty) AS qty, SUM(si.qty*si.unit_price) AS revenue,
                  SUM(si.qty*(si.unit_price - si.unit_cost)) AS profit
           FROM sale_items si JOIN sales s ON s.id = si.sale_id
           WHERE s.shop_id = ? AND s.date BETWEEN ? AND ?
           GROUP BY COALESCE(si.item_id, si.item_name) ORDER BY profit DESC LIMIT 5`
        )
        .all(id, from, to);
      const expenseCategories = db
        .prepare(
          `SELECT category, SUM(amount) AS amount FROM expenses WHERE shop_id = ? AND date BETWEEN ? AND ?
           GROUP BY category ORDER BY amount DESC`
        )
        .all(id, from, to);

      const gross = s.revenue - s.cogs;
      const net = gross - expenses;
      return {
        from, to,
        granularity: len === 10 ? 'day' : 'month',
        sales_count: s.sales_count,
        revenue: round2(s.revenue),
        cogs: round2(s.cogs),
        discounts: round2(s.discounts),
        gross_profit: round2(gross),
        expenses: round2(expenses),
        net_profit: round2(net),
        gross_margin: s.revenue > 0 ? round2((gross / s.revenue) * 100) : 0,
        net_margin: s.revenue > 0 ? round2((net / s.revenue) * 100) : 0,
        purchases: round2(purchases),
        inventory_value_cost: round2(inv.at_cost),
        inventory_value_retail: round2(inv.at_retail),
        product_count: counts.products || 0,
        service_count: counts.services || 0,
        low_stock: lowStock,
        series,
        top_items: topItems.map((t) => ({ ...t, revenue: round2(t.revenue), profit: round2(t.profit) })),
        expense_categories: expenseCategories.map((c) => ({ ...c, amount: round2(c.amount) })),
      };
    })
  );

  shop.get(
    '/reports/items',
    wrap((req) => {
      const { from, to } = range(req.query);
      return db
        .prepare(
          `SELECT i.id, i.name, i.type, i.category, i.unit, i.cost_price, i.sell_price, i.stock_qty, i.track_stock, i.active,
                  COALESCE(x.qty,0) AS qty_sold, COALESCE(x.revenue,0) AS revenue, COALESCE(x.cost,0) AS cost,
                  COALESCE(x.revenue,0) - COALESCE(x.cost,0) AS profit
           FROM items i
           LEFT JOIN (
             SELECT si.item_id, SUM(si.qty) AS qty, SUM(si.qty*si.unit_price) AS revenue, SUM(si.qty*si.unit_cost) AS cost
             FROM sale_items si JOIN sales s ON s.id = si.sale_id
             WHERE s.shop_id = ? AND s.date BETWEEN ? AND ? GROUP BY si.item_id
           ) x ON x.item_id = i.id
           WHERE i.shop_id = ? AND (i.active = 1 OR x.qty > 0)
           ORDER BY profit DESC, i.name COLLATE NOCASE`
        )
        .all(req.shop.id, from, to, req.shop.id)
        .map((r) => ({ ...r, revenue: round2(r.revenue), cost: round2(r.cost), profit: round2(r.profit) }));
    })
  );

  shop.get(
    '/categories',
    wrap((req) => ({
      items: db.prepare(`SELECT DISTINCT category FROM items WHERE shop_id = ? AND category <> '' ORDER BY category`).all(req.shop.id).map((r) => r.category),
      expenses: db.prepare(`SELECT DISTINCT category FROM expenses WHERE shop_id = ? ORDER BY category`).all(req.shop.id).map((r) => r.category),
    }))
  );

  // ----- static frontend -----
  app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Not found')));
  app.use(express.static(path.join(__dirname, '..', 'public')));
  app.get('*', (_req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'index.html')));

  // ----- errors -----
  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON' });
    const status = err.status || 500;
    if (status >= 500) console.error(err);
    res.status(status).json({ error: status >= 500 ? 'Something went wrong' : err.message });
  });

  return app;
}

module.exports = { createApp };
