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

Requires **Node.js 22.5+**. The app uses the built-in `node:sqlite` module, so there are no native dependencies to compile.

```bash
npm install
npm start          # http://localhost:3000
npm test           # API tests
```

Environment variables:

| Variable      | Default            | Purpose                                     |
|---------------|--------------------|---------------------------------------------|
| `PORT`        | `3000`             | HTTP port                                   |
| `DB_FILE`     | `data/shishop.db`  | SQLite database file                        |
| `TRUST_PROXY` | unset              | Set when running behind HTTPS reverse proxy |

## Deploy online

The app ships with a `Dockerfile`, which works on most hosts, and a `render.yaml` blueprint for Render.

All data is stored in one SQLite file, so the host must give the app a **persistent disk** mounted at `/data`.
Without one, every restart or redeploy wipes all accounts and shops. That is why free plans with no disk are not suitable.

### Option A — Render (easiest)

1. Create an account at render.com and connect your GitHub.
2. Click **New → Blueprint**, pick this repository, and choose the branch to deploy.
3. Render reads `render.yaml` and creates a web service on the Starter plan with a 1 GB disk at `/data`. Click **Apply**.
4. When the deploy finishes, open the `https://shishop-xxxx.onrender.com` link Render shows you.

### Option B — Railway

1. At railway.com click **New Project → Deploy from GitHub repo** and pick this repository. Railway builds it from the `Dockerfile`.
2. In the service, open **Settings → Volumes** (or right-click the service and choose *Attach volume*) and mount a volume at `/data`.
3. Under **Settings → Networking**, click **Generate Domain** to get a public `https://…up.railway.app` link.

### Any other host with Docker (Fly.io, a VPS…)

```bash
docker build -t shishop .
docker run -d -p 80:3000 -v shishop-data:/data --restart unless-stopped shishop
```

Put it behind HTTPS, for example with Caddy or your host's proxy.

### Production notes

- `NODE_ENV=production` is set in the image. The app then trusts the host's HTTPS proxy and marks login cookies as `Secure`.
- `GET /healthz` is the health-check URL.
- Login attempts are rate-limited, and the app sends security headers including a Content Security Policy.
- **Back up** the `/data/shishop.db` file regularly. Render and Railway both offer disk/volume snapshots.

## Project layout

```
server.js          entry point
src/db.js          SQLite schema
src/app.js         Express API (auth, shops, items, purchases, sales, expenses, reports)
public/            frontend (vanilla JS single-page app, no build step)
test/              API tests (node:test)
```
