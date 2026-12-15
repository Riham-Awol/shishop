const test = require('node:test');
const assert = require('node:assert/strict');
const { openDatabase } = require('../src/db');
const { createApp } = require('../src/app');

let server, baseUrl, db;

test.before(async () => {
  db = await openDatabase(process.env.TEST_DATABASE_URL ? { url: process.env.TEST_DATABASE_URL } : { url: '', memory: true });
  const app = createApp(db);
  await new Promise((r) => { server = app.listen(0, r); });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => { server.close(); await db.close(); });

function client() {
  let cookie = '';
  return async (method, path, body) => {
    const res = await fetch(baseUrl + path, {
      method,
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return { status: res.status, body: await res.json() };
  };
}

test('full shop flow: items, purchases, sales, expenses, profit', async () => {
  const c = client();
  assert.equal((await c('GET', '/api/auth/me')).body.user, null);
  assert.equal((await c('POST', '/api/auth/signup', { name: 'A', email: 'a@x.com', password: 'short' })).status, 400);
  const su = await c('POST', '/api/auth/signup', { name: 'Amy', email: 'amy@example.com', password: 'password123' });
  assert.equal(su.status, 201);
  assert.equal((await c('POST', '/api/auth/signup', { name: 'Amy', email: 'AMY@example.com', password: 'password123' })).status, 400);

  const shop = (await c('POST', '/api/shops', { name: 'Corner Shop', currency: 'usd' })).body;
  assert.equal(shop.currency, 'USD');
  const S = `/api/shops/${shop.id}`;

  const soda = (await c('POST', `${S}/items`, { type: 'product', name: 'Soda', cost_price: 1, sell_price: 2, stock_qty: 10, low_stock: 3 })).body;
  assert.equal(soda.stock_qty, 10);
  const repair = (await c('POST', `${S}/items`, { type: 'service', name: 'Phone repair', cost_price: 5, sell_price: 30 })).body;
  assert.equal(repair.track_stock, 0);

  // Buy 10 more sodas at 2.00 -> weighted average cost 1.50
  assert.equal((await c('POST', `${S}/purchases`, { item_id: soda.id, qty: 10, unit_cost: 2, date: '2026-01-05' })).status, 201);
  let item = (await c('GET', `${S}/items/${soda.id}`)).body;
  assert.equal(item.stock_qty, 20);
  assert.equal(item.cost_price, 1.5);

  // Overselling is rejected
  const over = await c('POST', `${S}/sales`, { date: '2026-01-10', lines: [{ item_id: soda.id, qty: 25 }] });
  assert.equal(over.status, 400);

  const sale = (await c('POST', `${S}/sales`, {
    date: '2026-01-10', discount: 4,
    lines: [{ item_id: soda.id, qty: 4 }, { item_id: repair.id, qty: 1, unit_price: 40 }],
  })).body;
  assert.equal(sale.subtotal, 48); // 4*2 + 40
  assert.equal(sale.total, 44);
  assert.equal(sale.cost_total, 11); // 4*1.5 + 5
  assert.equal(sale.profit, 33);

  await c('POST', `${S}/expenses`, { category: 'Rent', amount: 20, date: '2026-01-15' });
  await c('POST', `${S}/expenses`, { category: 'Rent', amount: 99, date: '2025-12-01' }); // outside range

  const sum = (await c('GET', `${S}/summary?from=2026-01-01&to=2026-01-31`)).body;
  assert.equal(sum.revenue, 44);
  assert.equal(sum.cogs, 11);
  assert.equal(sum.gross_profit, 33);
  assert.equal(sum.expenses, 20);
  assert.equal(sum.net_profit, 13);
  assert.equal(sum.purchases, 20);
  assert.equal(sum.inventory_value_cost, 24); // 16 * 1.5

  // Adjust stock & history
  await c('POST', `${S}/items/${soda.id}/adjust`, { change: -2, reason: 'Damaged' });
  const hist = (await c('GET', `${S}/items/${soda.id}/history`)).body;
  assert.equal(hist.item.stock_qty, 14);
  assert.deepEqual(hist.history.map((h) => h.kind).sort(), ['adjustment', 'adjustment', 'purchase', 'sale']);

  // Deleting the sale restores stock
  await c('DELETE', `${S}/sales/${sale.id}`);
  item = (await c('GET', `${S}/items/${soda.id}`)).body;
  assert.equal(item.stock_qty, 18);

  // Item with history is archived, not deleted
  const del = (await c('DELETE', `${S}/items/${soda.id}`)).body;
  assert.equal(del.archived, true);

  // Another user cannot see this shop
  const other = client();
  await other('POST', '/api/auth/signup', { name: 'Bob', email: 'bob@example.com', password: 'password123' });
  assert.equal((await other('GET', `${S}/items`)).status, 404);
  assert.deepEqual((await other('GET', '/api/shops')).body, []);

  // Logout and log back in
  await c('POST', '/api/auth/logout');
  assert.equal((await c('GET', '/api/shops')).status, 401);
  assert.equal((await c('POST', '/api/auth/login', { email: 'amy@example.com', password: 'wrong-pass' })).status, 401);
  assert.equal((await c('POST', '/api/auth/login', { email: 'amy@example.com', password: 'password123' })).status, 200);
  assert.equal((await c('GET', '/api/shops')).body.length, 1);
});

test('login is rate limited after repeated failures', async () => {
  const c = client();
  await c('POST', '/api/auth/signup', { name: 'Rate', email: 'rate@example.com', password: 'password123' });
  for (let i = 0; i < 10; i++) {
    assert.equal((await c('POST', '/api/auth/login', { email: 'rate@example.com', password: 'nope-nope' })).status, 401);
  }
  assert.equal((await c('POST', '/api/auth/login', { email: 'rate@example.com', password: 'password123' })).status, 429);
});

test('health check and security headers', async () => {
  const res = await fetch(baseUrl + '/healthz');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.match(res.headers.get('content-security-policy'), /script-src 'self'/);
});

test('concurrent sales cannot oversell stock', async () => {
  const c = client();
  await c('POST', '/api/auth/signup', { name: 'Con', email: 'con@example.com', password: 'password123' });
  const shop = (await c('POST', '/api/shops', { name: 'Race' })).body;
  const S = `/api/shops/${shop.id}`;
  const item = (await c('POST', `${S}/items`, { name: 'Last one', sell_price: 5, cost_price: 2, stock_qty: 3 })).body;
  const results = await Promise.all(
    Array.from({ length: 6 }, () => c('POST', `${S}/sales`, { lines: [{ item_id: item.id, qty: 1 }] }))
  );
  assert.equal(results.filter((r) => r.status === 201).length, 3);
  assert.equal((await c('GET', `${S}/items/${item.id}`)).body.stock_qty, 0);
  // Bad ids are a clean 404, not a server error
  assert.equal((await c('GET', `${S}/items/abc`)).status, 404);
  assert.equal((await c('GET', `/api/shops/99999999999/items`)).status, 404);
  // Search with special characters works
  assert.equal((await c('GET', `${S}/items?q=${encodeURIComponent("50%_o'k")}`)).status, 200);
});
