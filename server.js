process.removeAllListeners('warning'); // silence node:sqlite experimental warning
const { openDatabase } = require('./src/db');
const { createApp } = require('./src/app');

const PORT = Number(process.env.PORT) || 3000;
const db = openDatabase();
const app = createApp(db);

// Behind a hosting provider's HTTPS proxy (Render, Railway, Fly…) trust it so
// cookies are marked Secure and req.ip is the real visitor address.
if (process.env.TRUST_PROXY || process.env.NODE_ENV === 'production') app.set('trust proxy', 1);

const server = app.listen(PORT, () => {
  console.log(`ShiShop running on port ${PORT}`);
});

// Shut down cleanly when the host restarts or redeploys the app.
function shutdown(signal) {
  console.log(`${signal} received, shutting down`);
  server.close(() => {
    try { db.close(); } catch { /* already closed */ }
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 8000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
