import type { Server } from 'node:http';
import { createDb, createPool, sql, type Db } from '@ddotmail/db';
import {
  CircuitBreaker,
  createRedis,
  createSendQueue,
  createSafePoster,
  createSendWorker,
  deliverDueWebhooks,
  dispatchDue,
  enqueueSend,
  processMessage,
  recheckDueDomains,
  relayOutbox,
  rollupRecent,
  systemDnsResolver,
  sweepStuck,
} from '@ddotmail/engine';
import { ResendAdapter, type ProviderAdapter } from '@ddotmail/providers';

export type WorkerConfig = {
  databaseAdminUrl: string;
  redisUrl: string;
  production: boolean;
  resendApiKey?: string;
  /** Used to open sealed webhook signing secrets; must equal the API's AUTH_SECRET. */
  authSecret: string;
  /** Test hook: use this adapter instead of building one from config. */
  provider?: ProviderAdapter;
  intervals?: {
    relayMs?: number;
    dueMs?: number;
    sweepMs?: number;
    webhookMs?: number;
    domainsMs?: number;
    usageMs?: number;
  };
  /** Test hook: replaces the system DNS resolver used for domain re-checks. */
  dnsResolver?: import('@ddotmail/engine').DnsResolver;
  /** Test hook: replaces the SSRF-safe HTTP poster. */
  webhookPoster?: import('@ddotmail/engine').Poster;
  sweepOlderThanMs?: number;
};

/** Simulated provider for local development only: it never leaves the machine. */
export const devSimulator: ProviderAdapter = {
  name: 'dev-simulator',
  async send(req) {
    return { outcome: 'ok', providerMessageId: `dev_${req.idempotencyKey}` };
  },
};

export function chooseProvider(
  c: Pick<WorkerConfig, 'production' | 'resendApiKey' | 'provider'>,
): ProviderAdapter {
  if (c.provider) return c.provider;
  if (c.resendApiKey) return new ResendAdapter({ apiKey: c.resendApiKey });
  if (c.production) throw new Error('RESEND_API_KEY is required in production');
  return devSimulator;
}

export type RunningWorker = {
  db: Db;
  ready(): Promise<{ db: boolean; redis: boolean }>;
  stop(): Promise<void>;
};

export async function startWorker(c: WorkerConfig): Promise<RunningWorker> {
  const provider = chooseProvider(c);
  const pool = createPool(c.databaseAdminUrl, 10);
  const db = createDb(pool);
  const conn = createRedis(c.redisUrl);
  const queueConn = createRedis(c.redisUrl);
  const queue = createSendQueue(queueConn);
  const breaker = new CircuitBreaker();
  const worker = createSendWorker(
    conn,
    async (job) => void (await processMessage({ db, provider, breaker }, job.data.messageId)),
  );
  const onError = (err: Error) => console.error('[worker] queue error:', err.message);
  worker.on('error', onError);
  queue.on('error', onError);

  const every = (ms: number, fn: () => Promise<unknown>) => {
    let running = false;
    return setInterval(() => {
      if (running) return;
      running = true;
      fn()
        .catch((e) => console.error('[worker] loop error:', (e as Error).message))
        .finally(() => (running = false));
    }, ms);
  };
  const post = c.webhookPoster ?? createSafePoster({ allowHttp: !c.production });
  const timers = [
    every(c.intervals?.usageMs ?? 10 * 60_000, () => rollupRecent(db)),
    every(c.intervals?.domainsMs ?? 60_000, () =>
      recheckDueDomains(db, c.dnsResolver ?? systemDnsResolver),
    ),
    every(c.intervals?.webhookMs ?? 2000, () =>
      deliverDueWebhooks({ db, post, authSecret: c.authSecret }),
    ),
    every(c.intervals?.relayMs ?? 1000, () =>
      relayOutbox(db, async (e) => enqueueSend(queue, e.aggregateId)),
    ),
    every(c.intervals?.dueMs ?? 5000, () => dispatchDue(db, (id) => enqueueSend(queue, id))),
    every(c.intervals?.sweepMs ?? 60_000, () =>
      sweepStuck(db, { olderThanMs: c.sweepOlderThanMs }),
    ),
  ];

  return {
    db,
    async ready() {
      const [d, r] = await Promise.all([
        db.execute(sql`select 1`).then(
          () => true,
          () => false,
        ),
        conn.ping().then(
          (x) => x === 'PONG',
          () => false,
        ),
      ]);
      return { db: d, redis: r };
    },
    async stop() {
      timers.forEach(clearInterval);
      await worker.close();
      await queue.close();
      conn.disconnect();
      queueConn.disconnect();
      await pool.end();
    },
  };
}

export type { Server };
