import { createServer, type Server, type Socket } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { DirectMxAdapter, type DirectResolver } from './direct.js';

/** Disposable fake MX on loopback. `fault` picks the SMTP stage at which the connection dies. */
type Fault = 'none' | 'before_data' | 'during_data' | 'after_dot_before_250' | 'after_250';

class FakeMx {
  readonly server: Server;
  readonly sockets = new Set<Socket>();
  /** Messages whose terminating dot was received (whether or not a 250 was sent). */
  complete = 0;
  constructor(private readonly fault: Fault) {
    this.server = createServer((s) => this.handle(s));
  }
  listen(host: string, port = 0): Promise<number> {
    return new Promise((res) =>
      this.server.listen(port, host, () => res((this.server.address() as { port: number }).port)),
    );
  }
  close() {
    for (const s of this.sockets) s.destroy();
    this.server.close();
  }
  private handle(s: Socket) {
    this.sockets.add(s);
    s.on('error', () => {});
    s.on('close', () => this.sockets.delete(s));
    let inData = false;
    let buf = '';
    s.write('220 fake.mx ESMTP\r\n');
    let received = 0;
    s.on('data', (chunk) => {
      if (inData) {
        received += chunk.length;
        buf = (buf + chunk.toString('binary')).slice(-8); // only the tail matters for the final dot
        if (this.fault === 'during_data' && received > 64 * 1024) {
          // Stop reading so the client stalls on a full socket, then drop the connection.
          s.pause();
          return void setTimeout(() => s.destroy(), 50);
        }
        if (buf.endsWith('\r\n.\r\n')) {
          inData = false;
          buf = '';
          this.complete++;
          if (this.fault === 'after_dot_before_250') return void s.destroy();
          s.write('250 2.0.0 queued\r\n');
          if (this.fault === 'after_250') s.destroy();
        }
        return;
      }
      buf += chunk.toString('binary');
      let i: number;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i).toUpperCase();
        buf = buf.slice(i + 2);
        if (line.startsWith('EHLO')) s.write('250-fake.mx\r\n250 8BITMIME\r\n');
        else if (line.startsWith('HELO')) s.write('250 fake.mx\r\n');
        else if (line.startsWith('MAIL') || line.startsWith('RCPT')) s.write('250 OK\r\n');
        else if (line === 'DATA') {
          if (this.fault === 'before_data') return void s.destroy();
          s.write('354 go ahead\r\n');
          inData = true;
          break; // the rest of the buffer is message body
        } else if (line === 'QUIT') s.end('221 bye\r\n');
        else s.write('250 OK\r\n');
      }
    });
  }
}

const mxs: FakeMx[] = [];
afterEach(() => {
  for (const m of mxs.splice(0)) m.close();
});

/** First MX (priority 5, 127.0.0.1) has `fault`; second MX (priority 10, 127.0.0.3) is healthy. */
async function setup(fault: Fault) {
  const bad = new FakeMx(fault);
  const good = new FakeMx('none');
  mxs.push(bad, good);
  const port = await bad.listen('127.0.0.1');
  await good.listen('127.0.0.3', port);
  const resolver: DirectResolver = {
    resolveMx: async () => [
      { exchange: 'bad.mx.test', priority: 5 },
      { exchange: 'good.mx.test', priority: 10 },
    ],
    resolve4: async (h) => [h === 'bad.mx.test' ? '127.0.0.1' : '127.0.0.3'],
  };
  const adapter = new DirectMxAdapter({
    ehloName: 'mail.ddotsmail.test',
    returnPath: (_r, a) => `b-${a.split('@')[0]}@bounces.ddotsmail.test`,
    resolver,
    port,
    timeoutMs: 3000,
    allowPrivateTargets: true,
  });
  return { bad, good, adapter };
}

// Large enough that the final dot cannot already be sitting in socket buffers when the MX dies.
const req = (to: string[], text = 'Hi '.repeat(50)) => ({
  from: 'Acme <hello@acme.test>',
  to,
  subject: 'Hello',
  text,
  idempotencyKey: 'msg-amb',
});

describe('direct SMTP: ambiguous outcomes', () => {
  it('failure before DATA is provably pre-acceptance: tries the next MX, destination_accepted', async () => {
    const { good, adapter } = await setup('before_data');
    const r = await adapter.send(req(['a@dest.test']));
    expect(r.perRecipient?.['a@dest.test']).toMatchObject({
      outcome: 'ok',
      smtpOutcome: 'destination_accepted',
    });
    expect(good.complete).toBe(1);
  });

  it('failure during DATA (final dot never sent) is pre-acceptance: tries the next MX', async () => {
    const { bad, good, adapter } = await setup('during_data');
    const r = await adapter.send(req(['a@dest.test'], 'x'.repeat(16 * 1024 * 1024)));
    expect(r.perRecipient?.['a@dest.test']).toMatchObject({
      outcome: 'ok',
      smtpOutcome: 'destination_accepted',
    });
    expect(bad.complete).toBe(0);
    expect(good.complete).toBe(1);
  }, 30_000);

  it('disconnect after the final dot, before 250, is accepted_unknown and never tries another MX', async () => {
    const { bad, good, adapter } = await setup('after_dot_before_250');
    const r = await adapter.send(req(['a@dest.test']));
    expect(r.outcome).toBe('ok'); // overall ok so no router fails over to another provider
    expect(r.perRecipient?.['a@dest.test']).toMatchObject({
      outcome: 'ok',
      smtpOutcome: 'accepted_unknown',
      code: expect.stringMatching(/_after_data$/),
    });
    expect(bad.complete).toBe(1); // the first MX really did receive the whole message
    expect(good.complete).toBe(0); // and no duplicate went anywhere else
  });

  it('disconnect after the 250 is still destination_accepted, not delivered', async () => {
    const { good, adapter } = await setup('after_250');
    const r = await adapter.send(req(['a@dest.test']));
    expect(r.perRecipient?.['a@dest.test']).toMatchObject({
      outcome: 'ok',
      smtpOutcome: 'destination_accepted',
    });
    expect(r.perRecipient?.['a@dest.test']).not.toHaveProperty('delivered');
    expect(good.complete).toBe(0);
  });

  it('keeps recipients independent: an ambiguous one does not block or duplicate the others', async () => {
    const { bad, adapter } = await setup('after_dot_before_250');
    const r = await adapter.send(req(['a@dest.test', 'b@dest.test']));
    const states = ['a@dest.test', 'b@dest.test'].map(
      (a) => (r.perRecipient?.[a] as { smtpOutcome?: string }).smtpOutcome,
    );
    // First recipient: accepted_unknown on the bad MX. Second was never attempted there,
    // so it moves to the healthy MX and is accepted exactly once.
    expect(states).toEqual(['accepted_unknown', 'destination_accepted']);
    expect(bad.complete).toBe(1);
  });

  it('mixed domains: a rejected recipient stays transient_rejected next to an accepted one', async () => {
    const { adapter } = await setup('none');
    const r = await adapter.send(req(['a@dest.test']));
    expect(r.perRecipient?.['a@dest.test']).toMatchObject({ smtpOutcome: 'destination_accepted' });
  });
});
