// Database layer: PostgreSQL.
//  - With DATABASE_URL set (production, e.g. a free Neon database) it uses a real Postgres server via `pg`.
//  - Without it (local development, tests) it uses PGlite, an embedded Postgres that needs no install.
const path = require('node:path');
const fs = require('node:fs');

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at BIGINT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS shops (
    id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    currency TEXT NOT NULL DEFAULT 'USD',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );

  -- An item is anything you sell: a physical product or a service.
  CREATE TABLE IF NOT EXISTS items (
    id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    type TEXT NOT NULL CHECK (type IN ('product','service')),
    name TEXT NOT NULL,
    sku TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT '',
    unit TEXT NOT NULL DEFAULT 'pcs',
    cost_price DOUBLE PRECISION NOT NULL DEFAULT 0,
    sell_price DOUBLE PRECISION NOT NULL DEFAULT 0,
    track_stock INTEGER NOT NULL DEFAULT 1,
    stock_qty DOUBLE PRECISION NOT NULL DEFAULT 0,
    low_stock DOUBLE PRECISION NOT NULL DEFAULT 0,
    description TEXT NOT NULL DEFAULT '',
    active INTEGER NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );

  -- Restocking: buying inventory from a supplier.
  CREATE TABLE IF NOT EXISTS purchases (
    id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    qty DOUBLE PRECISION NOT NULL,
    unit_cost DOUBLE PRECISION NOT NULL,
    supplier TEXT NOT NULL DEFAULT '',
    date TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );

  -- Manual stock corrections (damaged, lost, counted, etc).
  CREATE TABLE IF NOT EXISTS adjustments (
    id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    change DOUBLE PRECISION NOT NULL,
    reason TEXT NOT NULL DEFAULT '',
    date TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );

  CREATE TABLE IF NOT EXISTS sales (
    id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    customer TEXT NOT NULL DEFAULT '',
    date TEXT NOT NULL,
    payment_method TEXT NOT NULL DEFAULT 'cash',
    note TEXT NOT NULL DEFAULT '',
    subtotal DOUBLE PRECISION NOT NULL DEFAULT 0,
    discount DOUBLE PRECISION NOT NULL DEFAULT 0,
    total DOUBLE PRECISION NOT NULL DEFAULT 0,
    cost_total DOUBLE PRECISION NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );

  -- Each line snapshots the price and cost at the moment of sale,
  -- so later price changes never rewrite historical profit.
  CREATE TABLE IF NOT EXISTS sale_items (
    id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    sale_id INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
    item_id INTEGER REFERENCES items(id) ON DELETE SET NULL,
    item_name TEXT NOT NULL,
    item_type TEXT NOT NULL,
    qty DOUBLE PRECISION NOT NULL,
    unit_price DOUBLE PRECISION NOT NULL,
    unit_cost DOUBLE PRECISION NOT NULL
  );

  CREATE TABLE IF NOT EXISTS expenses (
    id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
    category TEXT NOT NULL DEFAULT 'Other',
    amount DOUBLE PRECISION NOT NULL,
    date TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );

  CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
  CREATE INDEX IF NOT EXISTS idx_shops_user ON shops(user_id);
  CREATE INDEX IF NOT EXISTS idx_items_shop ON items(shop_id);
  CREATE INDEX IF NOT EXISTS idx_sales_shop_date ON sales(shop_id, date);
  CREATE INDEX IF NOT EXISTS idx_sale_items_sale ON sale_items(sale_id);
  CREATE INDEX IF NOT EXISTS idx_sale_items_item ON sale_items(item_id);
  CREATE INDEX IF NOT EXISTS idx_expenses_shop_date ON expenses(shop_id, date);
  CREATE INDEX IF NOT EXISTS idx_purchases_shop_date ON purchases(shop_id, date);
  CREATE INDEX IF NOT EXISTS idx_purchases_item ON purchases(item_id);
  CREATE INDEX IF NOT EXISTS idx_adjustments_item ON adjustments(item_id);
`;

// Queries are written with `?` placeholders; Postgres wants $1, $2, ...
function toPg(sql) {
  let i = 0;
  return sql.replace(/\?/g, () => `$${++i}`);
}

// Wrap a raw "run this SQL" function with handy helpers.
function helpers(raw) {
  return {
    all: async (sql, ...params) => (await raw(toPg(sql), params)).rows,
    one: async (sql, ...params) => (await raw(toPg(sql), params)).rows[0],
    run: async (sql, ...params) => {
      const r = await raw(toPg(sql), params);
      return { changes: r.rowCount, rows: r.rows };
    },
  };
}

async function openDatabase(opts = {}) {
  const url = opts.url !== undefined ? opts.url : process.env.DATABASE_URL;
  let db;

  if (url) {
    const { Pool, types } = require('pg');
    types.setTypeParser(20, (v) => Number(v)); // bigint -> number
    types.setTypeParser(1700, (v) => Number(v)); // numeric -> number
    const pool = new Pool({
      connectionString: url,
      max: Number(process.env.PG_POOL_MAX) || 5,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 20000, // free databases can take a few seconds to wake up
    });
    pool.on('error', (err) => console.error('Postgres pool error:', err.message));
    const raw = async (sql, params) => {
      const r = await pool.query(sql, params);
      return { rows: r.rows, rowCount: r.rowCount };
    };
    db = {
      kind: 'postgres',
      ...helpers(raw),
      exec: (sql) => pool.query(sql),
      async tx(fn) {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          const out = await fn(helpers(async (sql, params) => {
            const r = await client.query(sql, params);
            return { rows: r.rows, rowCount: r.rowCount };
          }));
          await client.query('COMMIT');
          return out;
        } catch (err) {
          await client.query('ROLLBACK').catch(() => {});
          throw err;
        } finally {
          client.release();
        }
      },
      close: () => pool.end(),
    };
  } else {
    const { PGlite } = await import('@electric-sql/pglite');
    const dir = opts.memory ? null : opts.dir || process.env.DB_DIR || path.join(__dirname, '..', 'data', 'pglite');
    if (dir) fs.mkdirSync(dir, { recursive: true });
    const pg = dir ? new PGlite(dir) : new PGlite();
    await pg.waitReady;
    const wrapRaw = (conn) => async (sql, params) => {
      const r = await conn.query(sql, params);
      return { rows: r.rows, rowCount: r.affectedRows ?? r.rows.length };
    };
    // PGlite runs one query at a time; serialize transactions so they never interleave.
    let chain = Promise.resolve();
    db = {
      kind: 'pglite',
      ...helpers(wrapRaw(pg)),
      exec: (sql) => pg.exec(sql),
      tx(fn) {
        const next = chain.then(() => pg.transaction((t) => fn(helpers(wrapRaw(t)))));
        chain = next.catch(() => {});
        return next;
      },
      close: () => pg.close(),
    };
  }

  await db.exec(SCHEMA);
  return db;
}

module.exports = { openDatabase };
