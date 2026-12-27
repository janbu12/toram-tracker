import { buildApp } from '../apps/server/src/app.js';
import { loadConfig } from '../apps/server/src/config.js';

const config = loadConfig();
const { app } = buildApp(config, { logger: true });

await app.listen({ port: config.port, host: '0.0.0.0' });
