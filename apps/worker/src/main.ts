import { DEV_HOST, parseEnv } from '@ddotmail/config';
import { createHealthServer } from './server.js';

const env = parseEnv();
const server = createHealthServer();
const host = env.NODE_ENV === 'production' ? '0.0.0.0' : DEV_HOST;
server.listen(env.WORKER_PORT, host);
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => server.close());
