process.removeAllListeners('warning'); // silence node:sqlite experimental warning
const { openDatabase } = require('./src/db');
const { createApp } = require('./src/app');

const PORT = Number(process.env.PORT) || 3000;
const app = createApp(openDatabase());
if (process.env.TRUST_PROXY) app.set('trust proxy', 1);

app.listen(PORT, () => {
  console.log(`ShiShop running at http://localhost:${PORT}`);
});
