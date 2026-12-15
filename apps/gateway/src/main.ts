import { DEV_HOST, parseEnv } from '@ddotmail/config';
import { buildApp } from './app.js';

const env = parseEnv();
const app = buildApp();
const host = env.NODE_ENV === 'production' ? '0.0.0.0' : DEV_HOST;
app.listen({ port: env.GATEWAY_PORT, host }).catch((err) => {
  console.error(err);
  process.exit(1);
});
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => void app.close());
