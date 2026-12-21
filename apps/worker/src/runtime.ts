import type { Server } from 'node:http';
import { createBounceMx } from './bounce-mx.js';
import { writeHeartbeat } from './heartbeat.js';
import { createDb, createPool, sql, type Db } from '@ddotmail/db';
import {
  CircuitBreaker,
  createRedis,
  createSendQueue,
  createSafePoster,
  createSendWorker,
  ProviderRouter,
  deliverDueWebhooks,
  dispatchDue,
  enqueueSend,
  processMessage,
  recheckDueDomains,
  relayOutbox,
  rollupRecent,
  systemDnsResolver,
  sweepStuck,
  evaluateAbuse,
  createDirectDeps,
} from '@ddotmail/engine';
import {
  BIG_RECEIVER_LIMITS,
  DirectMxAdapter,
  DomainLimiter,
  type DirectResolver,
  type DkimKey,
  ResendAdapter,
  SendGridAdapter,
  SesAdapter,
  SmtpRelayAdapter,
  type ProviderAdapter,
} from '@ddotmail/providers';

export type WorkerConfig = {
  databaseAdminUrl: string;
  redisUrl: string;
  production: boolean;
  resendApiKey?: string;
  sendgridApiKey?: string;
  ses?: {
    region: string;
    accessKeyId: string;
    secretAccessKey: string;
    sessionToken?: string;
    configurationSet?: string;
  };
  smtpRelay?: { host: string; port: number; secure: boolean; user?: string; pass?: string };
  /** Own delivery straight to recipient MX hosts; the default provider. */
  direct?: {
    ehloName: string;
    bounceDomain: string;
    requireTls?: boolean;
    perDomainPerMinute?: number;
    platformDkim?: DkimKey;
    /** Test hooks. */
    resolver?: DirectResolver;
    port?: number;
    allowPrivateTargets?: boolean;
  };
  /** Receive-only SMTP listener for DSN bounces and complaints at the bounce domain. */
  bounceMx?: { port: number; host: string; tls?: { key: Buffer | string; cert: Buffer | string } };
  /** Priority order of the configured providers. */
  providerOrder?: string[];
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
    abuseMs?: number;
    heartbeatMs?: number;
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

export type ProviderConfig = Pick<
  WorkerConfig,
  | 'production'
  | 'resendApiKey'
  | 'sendgridApiKey'
  | 'ses'
  | 'smtpRelay'
  | 'providerOrder'
  | 'provider'
> & { directAdapter?: ProviderAdapter };

/** Builds the sending provider: one adapter, or a router when several are configured. */
export function chooseProvider(c: ProviderConfig): ProviderAdapter {
  if (c.provider) return c.provider;
  const built: Record<string, ProviderAdapter | undefined> = {
    direct: c.directAdapter,
    resend: c.resendApiKey ? new ResendAdapter({ apiKey: c.resendApiKey }) : undefined,
    ses: c.ses ? new SesAdapter(c.ses) : undefined,
    sendgrid: c.sendgridApiKey ? new SendGridAdapter({ apiKey: c.sendgridApiKey }) : undefined,
    smtp: c.smtpRelay
      ? new SmtpRelayAdapter({
          host: c.smtpRelay.host,
          port: c.smtpRelay.port,
          secure: c.smtpRelay.secure,
          ...(c.smtpRelay.user && c.smtpRelay.pass
            ? { auth: { user: c.smtpRelay.user, pass: c.smtpRelay.pass } }
            : {}),
        })
      : undefined,
  };
  let order = c.providerOrder ?? ['direct', 'resend', 'ses', 'sendgrid', 'smtp'];
  // Own delivery goes first unless PROVIDER_ORDER places it explicitly (older .env files omit it).
  if (built.direct && !order.includes('direct')) order = ['direct', ...order];
  const unknown = order.filter((n) => !(n in built));
  if (unknown.length) throw new Error(`Unknown provider in PROVIDER_ORDER: ${unknown.join(', ')}`);
  const chosen = order.map((n) => built[n]).filter((p): p is ProviderAdapter => !!p);
  if (chosen.length === 1) return chosen[0]!;
  if (chosen.length > 1)
    // The router opens a provider's circuit before the sender-level breaker (default 5) does.
    return new ProviderRouter(chosen, { breaker: { failureThreshold: 3, windowMs: 10 * 60_000 } });
  if (c.production)
    throw new Error(
      'No sending provider: enable DIRECT_DELIVERY (and keep "direct" in PROVIDER_ORDER) or configure a fallback provider',
    );
  return devSimulator;
}

export type RunningWorker = {
  db: Db;
  ready(): Promise<{ db: boolean; redis: boolean }>;
  /** Port the bounce listener is bound to, when it runs. */
  bouncePort(): number | undefined;
  stop(): Promise<void>;
};

export async function startWorker(c: WorkerConfig): Promise<RunningWorker> {
  const pool = createPool(c.databaseAdminUrl, 10);
  const db = createDb(pool);
  const direct = c.direct
    ? new DirectMxAdapter({
        ehloName: c.direct.ehloName,
        ...createDirectDeps({
          db,
          authSecret: c.authSecret,
          bounceDomain: c.direct.bounceDomain,
          platformDkim: c.direct.platformDkim,
        }),
        requireTls: c.direct.requireTls,
        limiter: new DomainLimiter({
          perMinute: c.direct.perDomainPerMinute,
          overrides: BIG_RECEIVER_LIMITS,
        }),
        resolver: c.direct.resolver,
        port: c.direct.port,
        allowPrivateTargets: c.direct.allowPrivateTargets,
      })
    : undefined;
  const provider = chooseProvider({ ...c, directAdapter: direct });
  let bounceServer: ReturnType<typeof createBounceMx> | undefined;
  if (c.bounceMx && c.direct) {
    bounceServer = createBounceMx({
      db,
      secret: c.authSecret,
      bounceDomain: c.direct.bounceDomain,
      hostname: c.direct.ehloName,
      tls: c.bounceMx.tls,
    });
    bounceServer.on('error', (e: Error) =>
      console.error('[worker] bounce listener error:', e.message),
    );
    const srv = bounceServer;
    await new Promise<void>((res) => srv.listen(c.bounceMx!.port, c.bounceMx!.host, () => res()));
  }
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
  const deliveryNames = [
    ...(direct ? ['direct'] : []),
    ...(c.provider ? [c.provider.name] : []),
    ...(!c.provider && c.resendApiKey ? ['resend'] : []),
    ...(!c.provider && c.ses ? ['ses'] : []),
    ...(!c.provider && c.sendgridApiKey ? ['sendgrid'] : []),
    ...(!c.provider && c.smtpRelay ? ['smtp'] : []),
  ];
  const beat = () => writeHeartbeat(db, { direct: !!direct, providers: deliveryNames });
  void beat().catch((e) => console.error('[worker] heartbeat error:', (e as Error).message));
  const post = c.webhookPoster ?? createSafePoster({ allowHttp: !c.production });
  const timers = [
    every(c.intervals?.heartbeatMs ?? 10_000, beat),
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
    every(c.intervals?.abuseMs ?? 5 * 60_000, () => evaluateAbuse(db)),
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
    bouncePort() {
      const a = bounceServer?.server.address();
      return a && typeof a === 'object' ? a.port : undefined;
    },
    async stop() {
      timers.forEach(clearInterval);
      if (bounceServer) await new Promise<void>((res) => bounceServer!.close(() => res()));
      await worker.close();
      await queue.close();
      conn.disconnect();
      queueConn.disconnect();
      await pool.end();
    },
  };
}

export type { Server };
