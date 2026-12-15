const { openDatabase } = require('./src/db');
const { createApp } = require('./src/app');

const PORT = Number(process.env.PORT) || 3000;
const production = process.env.NODE_ENV === 'production';

async function main() {
  if (production && !process.env.DATABASE_URL && !process.env.ALLOW_LOCAL_DB) {
    // Without an external database, hosts like Render's free plan wipe all data on every restart.
    console.error('DATABASE_URL is not set. Add your Postgres connection string (e.g. from Neon) as DATABASE_URL.');
    process.exit(1);
  }

  const db = await openDatabase();
  console.log(`Database: ${db.kind === 'postgres' ? 'PostgreSQL (DATABASE_URL)' : 'embedded PGlite (local data/ folder)'}`);
  const app = createApp(db);

  // Behind a hosting provider's HTTPS proxy, trust it so cookies are marked
  // Secure and req.ip is the real visitor address.
  if (process.env.TRUST_PROXY || production) app.set('trust proxy', 1);

  const server = app.listen(PORT, () => console.log(`ShiShop running on port ${PORT}`));

  // Shut down cleanly when the host restarts or redeploys the app.
  const shutdown = (signal) => {
    console.log(`${signal} received, shutting down`);
    server.close(async () => {
      try { await db.close(); } catch { /* already closed */ }
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 8000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  console.error('Failed to start:', err.message);
  process.exit(1);
});
