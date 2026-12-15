const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');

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
  if (Math.abs(n) > 1e12) throw bad(`${field} is too large`);
  return n;
}

// Database ids are 32-bit integers; anything else simply doesn't exist.
function idOf(v, what = 'Item') {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > 2147483647) throw new HttpError(404, `${what} not found`);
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
    if (i <= 0) continue;
    try {
      out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      /* ignore malformed cookie */
    }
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

  // Async route wrapper: returned values are sent as JSON, errors go to the error handler.
  const wrap = (fn) => (req, res, next) => {
    Promise.resolve()
      .then(() => fn(req, res))
      .then((out) => {
        if (out !== undefined && !res.headersSent) res.json(out);
      })
      .catch(next);
  };

  app.get(
    '/healthz',
    wrap(async () => {
      await db.one('SELECT 1 AS ok');
      return { ok: true };
    })
  );

  app.use(express.json({ limit: '200kb' }));

  // Slow down password guessing: at most 10 failed tries per IP+email, and 30 per IP, every 15 minutes.
  const attempts = new Map();
  const WINDOW = 15 * 60 * 1000;
  function tooMany(key, max) {
    const a = attempts.get(key);
    if (!a || a.reset < Date.now()) return false;
    return a.count >= max;
  }
  function recordFail(key) {
    const now = Date.now();
    const a = attempts.get(key);
    if (!a || a.reset < now) attempts.set(key, { count: 1, reset: now + WINDOW });
    else a.count++;
    if (attempts.size > 10000) for (const [k, v] of attempts) if (v.reset < now) attempts.delete(k);
  }

  // ----- sessions -----
  async function createSession(res, userId, secure) {
    const token = crypto.randomBytes(32).toString('hex');
    const expires = Date.now() + SESSION_DAYS * 86400e3;
    await db.run('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)', token, userId, expires);
    await db.run('DELETE FROM sessions WHERE expires_at < ?', Date.now());
    res.setHeader(
      'Set-Cookie',
      `${COOKIE}=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${secure ? '; Secure' : ''}`
    );
  }

  // Look up the logged-in user from the session cookie.
  app.use((req, res, next) => {
    const token = parseCookies(req.headers.cookie)[COOKIE];
    if (!token || !/^[a-f0-9]{64}$/.test(token)) return next();
    db.one(
      `SELECT u.id, u.name, u.email FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token = ? AND s.expires_at > ?`,
      token,
      Date.now()
    )
      .then((row) => {
        if (row) {
          req.user = { ...row };
          req.sessionToken = token;
        }
        next();
      })
      .catch(next);
  });

  const requireUser = (req, _res, next) => (req.user ? next() : next(new HttpError(401, 'Please log in')));

  // ----- auth -----
  app.post(
    '/api/auth/signup',
    wrap(async (req, res) => {
      const name = str(req.body.name, { field: 'Name', max: 100, required: true });
      const email = str(req.body.email, { field: 'Email', max: 200, required: true }).toLowerCase();
      const password = String(req.body.password || '');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw bad('Please enter a valid email');
      if (password.length < 8) throw bad('Password must be at least 8 characters');
      if (password.length > 200) throw bad('Password is too long');
      const signupKey = `signup:${req.ip}`;
      if (tooMany(signupKey, 20)) throw new HttpError(429, 'Too many sign-ups from this network. Please try again later.');
      if (await db.one('SELECT 1 AS x FROM users WHERE email = ?', email)) throw bad('An account with this email already exists');
      recordFail(signupKey);
      let user;
      try {
        user = await db.one('INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?) RETURNING id', name, email, hashPassword(password));
      } catch (err) {
        if (err.code === '23505') throw bad('An account with this email already exists');
        throw err;
      }
      await createSession(res, user.id, req.secure);
      res.status(201);
      return { user: { id: user.id, name, email } };
    })
  );

  app.post(
    '/api/auth/login',
    wrap(async (req, res) => {
      const email = str(req.body.email, { field: 'Email' }).toLowerCase();
      const password = String(req.body.password || '').slice(0, 300);
      const ipKey = `ip:${req.ip}`;
      const userKey = `u:${req.ip}:${email}`;
      if (tooMany(ipKey, 30) || tooMany(userKey, 10)) throw new HttpError(429, 'Too many login attempts. Please wait 15 minutes and try again.');
      const user = await db.one('SELECT * FROM users WHERE email = ?', email);
      if (!user || !verifyPassword(password, user.password_hash)) {
        recordFail(ipKey);
        recordFail(userKey);
        throw new HttpError(401, 'Wrong email or password');
      }
      await createSession(res, user.id, req.secure);
      return { user: { id: user.id, name: user.name, email: user.email } };
    })
  );

  app.post(
    '/api/auth/logout',
    wrap(async (req, res) => {
      if (req.sessionToken) await db.run('DELETE FROM sessions WHERE token = ?', req.sessionToken);
      res.setHeader('Set-Cookie', `${COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`);
      return { ok: true };
    })
  );

  app.get('/api/auth/me', wrap(async (req) => ({ user: req.user || null })));

  // ----- shops -----
  app.get(
    '/api/shops',
    requireUser,
    wrap((req) => db.all('SELECT * FROM shops WHERE user_id = ? ORDER BY created_at, id', req.user.id))
  );

  app.post(
    '/api/shops',
    requireUser,
    wrap(async (req, res) => {
      const name = str(req.body.name, { field: 'Shop name', max: 100, required: true });
      const description = str(req.body.description, { field: 'Description', max: 500 });
      const currency = str(req.body.currency || 'USD', { field: 'Currency', max: 5 }).toUpperCase();
      const shop = await db.one(
        'INSERT INTO shops (user_id, name, description, currency) VALUES (?, ?, ?, ?) RETURNING *',
        req.user.id, name, description, currency
      );
      res.status(201);
      return shop;
    })
  );

  // Everything below /api/shops/:shopId is scoped to a shop the user owns.
  const shop = express.Router({ mergeParams: true });
  app.use('/api/shops/:shopId', requireUser, (req, res, next) => {
    let id;
    try {
      id = idOf(req.params.shopId, 'Shop');
    } catch (err) {
      return next(err);
    }
    db.one('SELECT * FROM shops WHERE id = ? AND user_id = ?', id, req.user.id)
      .then((s) => {
        if (!s) return next(new HttpError(404, 'Shop not found'));
        req.shop = s;
        next();
      })
      .catch(next);
  }, shop);

  shop.get('/', wrap((req) => req.shop));

  shop.put(
    '/',
    wrap(async (req) => {
      const name = str(req.body.name ?? req.shop.name, { field: 'Shop name', max: 100, required: true });
      const description = str(req.body.description ?? req.shop.description, { field: 'Description', max: 500 });
      const currency = str(req.body.currency ?? req.shop.currency, { field: 'Currency', max: 5, required: true }).toUpperCase();
      return db.one('UPDATE shops SET name = ?, description = ?, currency = ? WHERE id = ? RETURNING *', name, description, currency, req.shop.id);
    })
  );

  shop.delete(
    '/',
    wrap(async (req) => {
      await db.run('DELETE FROM shops WHERE id = ?', req.shop.id);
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

  // `q` is either the db or a transaction; `lock` takes a row lock so concurrent sales can't oversell.
  async function getItem(q, shopId, id, lock = false) {
    const item = await q.one(`SELECT * FROM items WHERE id = ? AND shop_id = ?${lock ? ' FOR UPDATE' : ''}`, idOf(id), shopId);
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
        where.push('(name ILIKE ? OR sku ILIKE ? OR category ILIKE ?)');
        const like = `%${String(req.query.q).slice(0, 100).replace(/[\\%_]/g, (c) => '\\' + c)}%`;
        args.push(like, like, like);
      }
      return db.all(`SELECT * FROM items WHERE ${where.join(' AND ')} ORDER BY lower(name), id`, ...args);
    })
  );

  shop.post(
    '/items',
    wrap(async (req, res) => {
      const it = readItem(req.body);
      const opening = it.track_stock ? num(req.body.stock_qty, { field: 'Opening stock', min: 0 }) : 0;
      const item = await db.tx(async (t) => {
        const row = await t.one(
          `INSERT INTO items (shop_id, type, name, sku, category, unit, cost_price, sell_price, track_stock, stock_qty, low_stock, description, active)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
          req.shop.id, it.type, it.name, it.sku, it.category, it.unit, it.cost_price, it.sell_price, it.track_stock, opening, it.low_stock, it.description, it.active
        );
        if (opening > 0) {
          await t.run('INSERT INTO adjustments (shop_id, item_id, change, reason, date) VALUES (?, ?, ?, ?, ?)', req.shop.id, row.id, opening, 'Opening stock', today());
        }
        return row;
      });
      res.status(201);
      return item;
    })
  );

  shop.get('/items/:id', wrap((req) => getItem(db, req.shop.id, req.params.id)));

  shop.put(
    '/items/:id',
    wrap(async (req) => {
      const existing = await getItem(db, req.shop.id, req.params.id);
      const it = readItem(req.body, existing);
      return db.one(
        `UPDATE items SET type=?, name=?, sku=?, category=?, unit=?, cost_price=?, sell_price=?, track_stock=?, low_stock=?, description=?, active=?
         WHERE id = ? RETURNING *`,
        it.type, it.name, it.sku, it.category, it.unit, it.cost_price, it.sell_price, it.track_stock, it.low_stock, it.description, it.active, existing.id
      );
    })
  );

  shop.delete(
    '/items/:id',
    wrap(async (req) => {
      const item = await getItem(db, req.shop.id, req.params.id);
      const used =
        (await db.one('SELECT 1 AS x FROM sale_items WHERE item_id = ? LIMIT 1', item.id)) ||
        (await db.one('SELECT 1 AS x FROM purchases WHERE item_id = ? LIMIT 1', item.id));
      if (used) {
        // Keep history intact: archive instead of deleting.
        await db.run('UPDATE items SET active = 0 WHERE id = ?', item.id);
        return { ok: true, archived: true };
      }
      await db.run('DELETE FROM items WHERE id = ?', item.id);
      return { ok: true, archived: false };
    })
  );

  shop.post(
    '/items/:id/adjust',
    wrap(async (req) => {
      const change = num(req.body.change, { field: 'Change', required: true });
      if (change === 0) throw bad('Change cannot be zero');
      const reason = str(req.body.reason, { field: 'Reason', max: 200 }) || 'Manual adjustment';
      const date = dateStr(req.body.date);
      return db.tx(async (t) => {
        const item = await getItem(t, req.shop.id, req.params.id, true);
        if (!item.track_stock) throw bad('Stock is not tracked for this item');
        if (item.stock_qty + change < 0) throw bad(`Not enough stock (have ${item.stock_qty})`);
        await t.run('INSERT INTO adjustments (shop_id, item_id, change, reason, date) VALUES (?, ?, ?, ?, ?)', req.shop.id, item.id, change, reason, date);
        return t.one('UPDATE items SET stock_qty = stock_qty + ? WHERE id = ? RETURNING *', change, item.id);
      });
    })
  );

  shop.get(
    '/items/:id/history',
    wrap(async (req) => {
      const item = await getItem(db, req.shop.id, req.params.id);
      const history = await db.all(
        `SELECT 'purchase' AS kind, p.id, p.date, p.qty AS change, p.unit_cost AS price, p.supplier AS detail, p.created_at
           FROM purchases p WHERE p.item_id = ?
         UNION ALL
         SELECT 'sale', s.id, s.date, -si.qty, si.unit_price, s.customer, s.created_at
           FROM sale_items si JOIN sales s ON s.id = si.sale_id WHERE si.item_id = ?
         UNION ALL
         SELECT 'adjustment', a.id, a.date, a.change, NULL, a.reason, a.created_at
           FROM adjustments a WHERE a.item_id = ?
         ORDER BY date DESC, created_at DESC LIMIT 200`,
        item.id, item.id, item.id
      );
      return { item, history };
    })
  );

  // ----- purchases (restocking) -----
  shop.get(
    '/purchases',
    wrap((req) => {
      const { from, to } = range(req.query);
      return db.all(
        `SELECT p.*, i.name AS item_name, i.unit FROM purchases p JOIN items i ON i.id = p.item_id
         WHERE p.shop_id = ? AND p.date BETWEEN ? AND ? ORDER BY p.date DESC, p.id DESC`,
        req.shop.id, from, to
      );
    })
  );

  shop.post(
    '/purchases',
    wrap(async (req, res) => {
      const qty = num(req.body.qty, { field: 'Quantity', min: 0, required: true });
      if (qty <= 0) throw bad('Quantity must be more than 0');
      const unitCost = num(req.body.unit_cost, { field: 'Unit cost', min: 0, required: true });
      const supplier = str(req.body.supplier, { field: 'Supplier', max: 120 });
      const note = str(req.body.note, { field: 'Note', max: 500 });
      const date = dateStr(req.body.date);
      const newSell = req.body.sell_price === '' || req.body.sell_price == null ? null : num(req.body.sell_price, { field: 'Selling price', min: 0 });
      const purchase = await db.tx(async (t) => {
        const item = await getItem(t, req.shop.id, req.body.item_id, true);
        const row = await t.one(
          'INSERT INTO purchases (shop_id, item_id, qty, unit_cost, supplier, date, note) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING *',
          req.shop.id, item.id, qty, unitCost, supplier, date, note
        );
        // Weighted-average cost keeps profit accurate when buying at different prices.
        const oldQty = item.track_stock ? Math.max(item.stock_qty, 0) : 0;
        const newCost = oldQty + qty > 0 ? (oldQty * item.cost_price + qty * unitCost) / (oldQty + qty) : unitCost;
        await t.run(
          'UPDATE items SET stock_qty = stock_qty + ?, cost_price = ?, sell_price = COALESCE(?, sell_price) WHERE id = ?',
          item.track_stock ? qty : 0, Math.round(newCost * 10000) / 10000, newSell, item.id
        );
        return row;
      });
      res.status(201);
      return purchase;
    })
  );

  shop.delete(
    '/purchases/:id',
    wrap(async (req) => {
      await db.tx(async (t) => {
        const p = await t.one('SELECT * FROM purchases WHERE id = ? AND shop_id = ?', idOf(req.params.id, 'Purchase'), req.shop.id);
        if (!p) throw new HttpError(404, 'Purchase not found');
        const item = await getItem(t, req.shop.id, p.item_id, true);
        if (item.track_stock && item.stock_qty - p.qty < 0) throw bad('Cannot delete: that stock has already been sold');
        await t.run('DELETE FROM purchases WHERE id = ?', p.id);
        if (item.track_stock) await t.run('UPDATE items SET stock_qty = stock_qty - ? WHERE id = ?', p.qty, item.id);
      });
      return { ok: true };
    })
  );

  // ----- sales -----
  // Attach lines to many sales with one query.
  async function withLines(q, sales) {
    if (!sales.length) return [];
    const ids = sales.map((s) => s.id);
    const lines = await q.all(`SELECT * FROM sale_items WHERE sale_id = ANY(?::int[]) ORDER BY id`, ids);
    const bySale = new Map(ids.map((id) => [id, []]));
    for (const l of lines) bySale.get(l.sale_id).push(l);
    return sales.map((s) => ({ ...s, profit: round2(s.total - s.cost_total), lines: bySale.get(s.id) }));
  }

  shop.get(
    '/sales',
    wrap(async (req) => {
      const { from, to } = range(req.query);
      const sales = await db.all(
        'SELECT * FROM sales WHERE shop_id = ? AND date BETWEEN ? AND ? ORDER BY date DESC, id DESC LIMIT 1000',
        req.shop.id, from, to
      );
      return withLines(db, sales);
    })
  );

  shop.get(
    '/sales/:id',
    wrap(async (req) => {
      const s = await db.one('SELECT * FROM sales WHERE id = ? AND shop_id = ?', idOf(req.params.id, 'Sale'), req.shop.id);
      if (!s) throw new HttpError(404, 'Sale not found');
      return (await withLines(db, [s]))[0];
    })
  );

  shop.post(
    '/sales',
    wrap(async (req, res) => {
      const lines = Array.isArray(req.body.lines) ? req.body.lines : [];
      if (!lines.length) throw bad('Add at least one item to the sale');
      if (lines.length > 200) throw bad('Too many lines in one sale');
      const customer = str(req.body.customer, { field: 'Customer', max: 120 });
      const payment = str(req.body.payment_method || 'cash', { field: 'Payment method', max: 40 });
      const note = str(req.body.note, { field: 'Note', max: 500 });
      const date = dateStr(req.body.date);
      const discount = num(req.body.discount, { field: 'Discount', min: 0 });
      const input = lines.map((l, i) => {
        const qty = num(l.qty, { field: `Quantity (line ${i + 1})`, min: 0, required: true });
        if (qty <= 0) throw bad(`Quantity on line ${i + 1} must be more than 0`);
        return { itemId: idOf(l.item_id), qty, price: l.unit_price, i };
      });

      const sale = await db.tx(async (t) => {
        // Lock each item once (in id order, to avoid deadlocks) and check stock for all lines together.
        const items = new Map();
        for (const id of [...new Set(input.map((l) => l.itemId))].sort((a, b) => a - b)) {
          items.set(id, await getItem(t, req.shop.id, id, true));
        }
        const parsed = input.map((l) => {
          const item = items.get(l.itemId);
          const unitPrice = num(l.price ?? item.sell_price, { field: `Price (line ${l.i + 1})`, min: 0 });
          return { item, qty: l.qty, unitPrice };
        });
        const needed = new Map();
        for (const p of parsed) if (p.item.track_stock) needed.set(p.item.id, (needed.get(p.item.id) || 0) + p.qty);
        for (const [id, qty] of needed) {
          const item = items.get(id);
          if (item.stock_qty < qty) throw bad(`Not enough stock for "${item.name}" (have ${item.stock_qty}, need ${qty})`);
        }

        const subtotal = round2(parsed.reduce((s, p) => s + p.qty * p.unitPrice, 0));
        if (discount > subtotal) throw bad('Discount cannot be more than the subtotal');
        const total = round2(subtotal - discount);
        const costTotal = round2(parsed.reduce((s, p) => s + p.qty * p.item.cost_price, 0));

        const row = await t.one(
          `INSERT INTO sales (shop_id, customer, date, payment_method, note, subtotal, discount, total, cost_total)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
          req.shop.id, customer, date, payment, note, subtotal, discount, total, costTotal
        );
        for (const p of parsed) {
          await t.run(
            'INSERT INTO sale_items (sale_id, item_id, item_name, item_type, qty, unit_price, unit_cost) VALUES (?, ?, ?, ?, ?, ?, ?)',
            row.id, p.item.id, p.item.name, p.item.type, p.qty, p.unitPrice, p.item.cost_price
          );
        }
        for (const [id, qty] of needed) await t.run('UPDATE items SET stock_qty = stock_qty - ? WHERE id = ?', qty, id);
        return (await withLines(t, [row]))[0];
      });
      res.status(201);
      return sale;
    })
  );

  shop.delete(
    '/sales/:id',
    wrap(async (req) => {
      await db.tx(async (t) => {
        const s = await t.one('SELECT * FROM sales WHERE id = ? AND shop_id = ?', idOf(req.params.id, 'Sale'), req.shop.id);
        if (!s) throw new HttpError(404, 'Sale not found');
        // Put stock back for tracked items that still exist.
        for (const l of await t.all('SELECT * FROM sale_items WHERE sale_id = ?', s.id)) {
          if (l.item_id) await t.run('UPDATE items SET stock_qty = stock_qty + ? WHERE id = ? AND track_stock = 1', l.qty, l.item_id);
        }
        await t.run('DELETE FROM sales WHERE id = ?', s.id);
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
      return db.all('SELECT * FROM expenses WHERE shop_id = ? AND date BETWEEN ? AND ? ORDER BY date DESC, id DESC', req.shop.id, from, to);
    })
  );

  shop.post(
    '/expenses',
    wrap(async (req, res) => {
      const e = readExpense(req.body);
      const row = await db.one(
        'INSERT INTO expenses (shop_id, category, amount, date, description) VALUES (?, ?, ?, ?, ?) RETURNING *',
        req.shop.id, e.category, e.amount, e.date, e.description
      );
      res.status(201);
      return row;
    })
  );

  shop.put(
    '/expenses/:id',
    wrap(async (req) => {
      const ex = await db.one('SELECT * FROM expenses WHERE id = ? AND shop_id = ?', idOf(req.params.id, 'Expense'), req.shop.id);
      if (!ex) throw new HttpError(404, 'Expense not found');
      const e = readExpense({ ...ex, ...req.body });
      return db.one('UPDATE expenses SET category=?, amount=?, date=?, description=? WHERE id = ? RETURNING *', e.category, e.amount, e.date, e.description, ex.id);
    })
  );

  shop.delete(
    '/expenses/:id',
    wrap(async (req) => {
      const r = await db.run('DELETE FROM expenses WHERE id = ? AND shop_id = ?', idOf(req.params.id, 'Expense'), req.shop.id);
      if (!r.changes) throw new HttpError(404, 'Expense not found');
      return { ok: true };
    })
  );

  // ----- dashboard summary & reports -----
  shop.get(
    '/summary',
    wrap(async (req) => {
      const { from, to } = range(req.query);
      const id = req.shop.id;
      // Group by day for short ranges, by month for long ones.
      const spanDays = from === '0000-01-01' || to === '9999-12-31' ? Infinity : (Date.parse(to) - Date.parse(from)) / 86400e3;
      const len = spanDays <= 62 ? 10 : 7;

      const [s, exp, pur, inv, counts, lowStock, salesSeries, expSeries, topItems, expenseCategories] = await Promise.all([
        db.one(
          `SELECT COUNT(*)::int AS sales_count, COALESCE(SUM(total),0) AS revenue, COALESCE(SUM(cost_total),0) AS cogs,
                  COALESCE(SUM(discount),0) AS discounts
           FROM sales WHERE shop_id = ? AND date BETWEEN ? AND ?`, id, from, to),
        db.one('SELECT COALESCE(SUM(amount),0) AS v FROM expenses WHERE shop_id = ? AND date BETWEEN ? AND ?', id, from, to),
        db.one('SELECT COALESCE(SUM(qty*unit_cost),0) AS v FROM purchases WHERE shop_id = ? AND date BETWEEN ? AND ?', id, from, to),
        db.one(
          `SELECT COALESCE(SUM(stock_qty*cost_price),0) AS at_cost, COALESCE(SUM(stock_qty*sell_price),0) AS at_retail
           FROM items WHERE shop_id = ? AND track_stock = 1 AND active = 1`, id),
        db.one(
          `SELECT COUNT(*) FILTER (WHERE type='product')::int AS products, COUNT(*) FILTER (WHERE type='service')::int AS services
           FROM items WHERE shop_id = ? AND active = 1`, id),
        db.all(
          `SELECT id, name, stock_qty, low_stock, unit FROM items
           WHERE shop_id = ? AND active = 1 AND track_stock = 1 AND stock_qty <= low_stock
           ORDER BY stock_qty ASC, id LIMIT 20`, id),
        db.all(
          `SELECT substr(date,1,${len}) AS period, SUM(total) AS revenue, SUM(total - cost_total) AS gross
           FROM sales WHERE shop_id = ? AND date BETWEEN ? AND ? GROUP BY 1`, id, from, to),
        db.all(
          `SELECT substr(date,1,${len}) AS period, SUM(amount) AS expenses
           FROM expenses WHERE shop_id = ? AND date BETWEEN ? AND ? GROUP BY 1`, id, from, to),
        db.all(
          `SELECT MAX(si.item_name) AS name, MAX(si.item_type) AS type, SUM(si.qty) AS qty, SUM(si.qty*si.unit_price) AS revenue,
                  SUM(si.qty*(si.unit_price - si.unit_cost)) AS profit
           FROM sale_items si JOIN sales s ON s.id = si.sale_id
           WHERE s.shop_id = ? AND s.date BETWEEN ? AND ?
           GROUP BY COALESCE(si.item_id::text, si.item_name) ORDER BY profit DESC LIMIT 5`, id, from, to),
        db.all(
          `SELECT category, SUM(amount) AS amount FROM expenses WHERE shop_id = ? AND date BETWEEN ? AND ?
           GROUP BY category ORDER BY amount DESC`, id, from, to),
      ]);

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

      const gross = s.revenue - s.cogs;
      const net = gross - exp.v;
      return {
        from, to,
        granularity: len === 10 ? 'day' : 'month',
        sales_count: s.sales_count,
        revenue: round2(s.revenue),
        cogs: round2(s.cogs),
        discounts: round2(s.discounts),
        gross_profit: round2(gross),
        expenses: round2(exp.v),
        net_profit: round2(net),
        gross_margin: s.revenue > 0 ? round2((gross / s.revenue) * 100) : 0,
        net_margin: s.revenue > 0 ? round2((net / s.revenue) * 100) : 0,
        purchases: round2(pur.v),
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
    wrap(async (req) => {
      const { from, to } = range(req.query);
      const rows = await db.all(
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
         ORDER BY profit DESC, lower(i.name)`,
        req.shop.id, from, to, req.shop.id
      );
      return rows.map((r) => ({ ...r, revenue: round2(r.revenue), cost: round2(r.cost), profit: round2(r.profit) }));
    })
  );

  shop.get(
    '/categories',
    wrap(async (req) => ({
      items: (await db.all(`SELECT DISTINCT category FROM items WHERE shop_id = ? AND category <> '' ORDER BY category`, req.shop.id)).map((r) => r.category),
      expenses: (await db.all('SELECT DISTINCT category FROM expenses WHERE shop_id = ? ORDER BY category', req.shop.id)).map((r) => r.category),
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
