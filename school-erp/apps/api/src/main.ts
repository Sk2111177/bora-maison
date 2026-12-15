import { createApp } from './bootstrap.js';
import { loadConfig } from './config.js';

const config = loadConfig();
const app = await createApp(config);
await app.listen(config.PORT);
console.log(`School ERP API listening on :${config.PORT} (${config.NODE_ENV})`);
