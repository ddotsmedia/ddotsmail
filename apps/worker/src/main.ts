import { DEV_HOST, parseEnv } from '@ddotmail/config';
import { createHealthServer } from './server.js';
import { startWorker } from './runtime.js';

const env = parseEnv();
const production = env.NODE_ENV === 'production';
const running = await startWorker({
  databaseAdminUrl: env.DATABASE_ADMIN_URL,
  redisUrl: env.REDIS_URL,
  production,
  resendApiKey: env.RESEND_API_KEY,
});
const server = createHealthServer(() => running.ready());
server.listen(env.WORKER_PORT, production ? '0.0.0.0' : DEV_HOST);

let stopping = false;
for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    if (stopping) return;
    stopping = true;
    server.close();
    void running.stop().finally(() => process.exit(0));
  });
}
