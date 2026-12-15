# ShiShop

A web app for running a shop. Sign up, create one or more shops, and manage everything in one place: inventory (products **and** services), sales, purchases, expenses and profit.

## Features

- **Accounts**: sign up and log in. Passwords are hashed with scrypt, and sessions use HttpOnly cookies. Each user sees only their own shops.
- **Multiple shops**: each shop has its own currency and data.
- **Inventory**: add **products** (with stock tracking) or **services** (no stock). Each one has a purchase price (cost), a selling price, a unit, a category, a SKU and a low-stock alert. Profit per unit, margin and markup are shown as you type.
- **Purchases (stock in)**: record restocks from suppliers. Stock goes up, and the item's cost becomes a weighted average of the old and new stock, so profit stays accurate when supplier prices change.
- **Stock adjustments**: for damaged, lost or returned items, or a stock count. Every item has a full history.
- **Point of sale**: tap items into a cart, change quantities or prices, apply a discount, and pick a payment method (cash, card, mobile money and others). You see the sale's profit before you complete it. Overselling is blocked.
- **Sales history**: each sale records the price and cost at the time of sale, so later price changes never rewrite past profit. Deleting a sale returns its stock to inventory.
- **Expenses**: rent, salaries, utilities and any category you add.
- **Dashboard**: net profit, revenue, cost of goods sold, gross profit, expenses, margins, stock value at cost and at retail, a revenue and profit chart, the most profitable items, expenses by category, and low-stock alerts. You can filter by period (today, 7 or 30 days, this month, last month, this year, all time or a custom range).
- **Reports**: a profit and loss statement, profit by item, and CSV export of sales, expenses and the item report.
- Works on phones as well as desktops.

## How profit is calculated

```
Revenue        = sales total after discounts
Cost of goods  = purchase price of everything sold (captured at the moment of sale)
Gross profit   = Revenue - Cost of goods
Net profit     = Gross profit - Expenses
```

Money spent buying stock is not counted as an expense when you buy it. It is counted as cost of goods when the items are sold. The dashboard also shows "Spent on stock" for cash-flow purposes.

## Run it

Requires **Node.js 22+**. Data is stored in **PostgreSQL**.

```bash
npm install
npm start          # http://localhost:3000
npm test           # API tests
```

You don't need to install Postgres to run the app on your own computer. Without `DATABASE_URL`, the app uses
[PGlite](https://pglite.dev), an embedded Postgres that keeps its data in the `data/pglite` folder.

Environment variables:

| Variable       | Default        | Purpose                                                                 |
|----------------|----------------|-------------------------------------------------------------------------|
| `DATABASE_URL` | unset          | Postgres connection string. **Required in production.**                 |
| `PORT`         | `3000`         | HTTP port                                                               |
| `NODE_ENV`     | unset          | `production` turns on HTTPS-proxy trust and Secure cookies, and requires `DATABASE_URL` |
| `DB_DIR`       | `data/pglite`  | Folder for the embedded database when `DATABASE_URL` is not set         |
| `PG_POOL_MAX`  | `5`            | Maximum Postgres connections                                            |

To run the tests against a real Postgres server, set `TEST_DATABASE_URL`. Use an empty database, because the tests create their own data.

## Deploy online for free (Render + Neon)

The app runs on **Render's free plan**, and your data lives in a **free Neon Postgres database**.
The database is separate from the app, so restarts and redeploys never lose data.

### 1. Create the database on Neon

1. Sign up at **neon.com** (free, no card needed) and create a project. Pick the region closest to you.
2. On the project dashboard, click **Connect** and copy the **connection string**. It looks like
   `postgresql://user:password@ep-xxxx.region.aws.neon.tech/neondb?sslmode=require`.
   Keep it private: it is the password to your data.

### 2. Create the app on Render

1. Sign up at **render.com** and connect your GitHub account.
2. Click **New → Blueprint**, pick this repository and the `main` branch.
3. Render reads `render.yaml` and asks for **DATABASE_URL**. Paste the Neon connection string and click **Apply**.
4. When the deploy finishes, open the `https://shishop-xxxx.onrender.com` link. The app creates its tables on first start.

**Free plan limits:**
- Render puts free apps to sleep after about 15 minutes with no visitors, and the first visit afterwards takes up to a minute.
- Neon's free database also pauses when idle and wakes up in a moment.
- Neon's free plan includes 0.5 GB of storage, which is enough for a very large number of sales.

### Other hosts

Any host that runs Node.js or Docker works. Set `DATABASE_URL` and `NODE_ENV=production`:

```bash
docker build -t shishop .
docker run -d -p 80:3000 -e DATABASE_URL="postgresql://..." --restart unless-stopped shishop
```

Put it behind HTTPS, for example with Caddy or your host's proxy.

### Production notes

- The app refuses to start in production without `DATABASE_URL`, so it can never quietly use temporary storage.
- `GET /healthz` is the health-check URL.
- Login attempts are rate-limited, and the app sends security headers including a Content Security Policy.
- Stock changes lock the item row, so two sales at the same moment can never sell more than you have.
- Neon keeps a short restore history on the free plan. For extra safety, export a backup now and then with `pg_dump "$DATABASE_URL" > backup.sql`.

## Project layout

```
server.js          entry point
src/db.js          Postgres schema and connection (pg in production, PGlite locally)
src/app.js         Express API (auth, shops, items, purchases, sales, expenses, reports)
public/            frontend (vanilla JS single-page app, no build step)
test/              API tests (node:test)
```
