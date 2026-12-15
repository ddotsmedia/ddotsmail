import { createServer, type Server } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SMTPServer } from 'smtp-server';
import { runAdapterContract, SAMPLE_REQUEST } from './contract.js';
import { SmtpRelayAdapter } from './smtp.js';

type Mode = 'success' | 'validation' | 'auth' | 'rate_limited' | 'server_error' | 'timeout';
let mode: Mode = 'success';
let raw = '';
let server: SMTPServer;
let garbage: Server;
let silent: Server;
let port = 0;
let garbagePort = 0;
let silentPort = 0;

const listen = (s: SMTPServer | Server) =>
  new Promise<number>((res) => {
    const net = s instanceof SMTPServer ? s.server : s;
    s.listen(0, '127.0.0.1', () => res((net.address() as { port: number }).port));
  });

beforeAll(async () => {
  server = new SMTPServer({
    authOptional: true,
    allowInsecureAuth: true,
    disabledCommands: ['STARTTLS'],
    onAuth(auth, _s, cb) {
      if (mode === 'auth' || auth.password !== 'pw') return cb(new Error('Invalid login'));
      cb(null, { user: 1 });
    },
    onMailFrom(_a, _s, cb) {
      if (mode === 'validation')
        return cb(Object.assign(new Error('Sender rejected'), { responseCode: 550 }));
      if (mode === 'rate_limited')
        return cb(Object.assign(new Error('Try later'), { responseCode: 451 }));
      if (mode === 'server_error')
        return cb(Object.assign(new Error('Busy'), { responseCode: 421 }));
      cb();
    },
    onData(stream, _s, cb) {
      raw = '';
      stream.on('data', (c: Buffer) => (raw += c.toString('utf8')));
      stream.on('end', () => cb());
    },
  });
  port = await listen(server);
  // A server that speaks nonsense, and one that accepts the connection and says nothing.
  garbage = createServer((s) => s.end('this is not smtp\r\n'));
  silent = createServer(() => undefined);
  garbagePort = await listen(garbage);
  silentPort = await listen(silent);
});
afterAll(() => {
  server.close();
  garbage.close();
  silent.close();
});

const make = (p: number, timeoutMs?: number, pass = 'pw') =>
  new SmtpRelayAdapter({
    host: '127.0.0.1',
    port: p,
    allowPlaintext: true,
    auth: { user: 'u', pass },
    timeoutMs,
  });

runAdapterContract('smtp', {
  make(sc) {
    switch (sc) {
      case 'success':
        mode = 'success';
        return make(port);
      case 'validation':
        mode = 'validation';
        return make(port);
      case 'auth':
        mode = 'auth';
        return make(port);
      case 'rate_limited':
        mode = 'rate_limited';
        return make(port);
      case 'server_error':
        mode = 'server_error';
        return make(port);
      case 'garbage':
        return make(garbagePort);
      case 'network':
        return make(1); // nothing listens on port 1
      case 'timeout':
        return make(silentPort, 150);
    }
  },
  lastRequest: () => ({ headers: { raw }, body: raw }),
});

describe('smtp adapter specifics', () => {
  it('uses a deterministic Message-ID and carries the idempotency key header', async () => {
    mode = 'success';
    const r = await make(port).send({ ...SAMPLE_REQUEST, cc: ['c@example.com'], text: 'hi' });
    expect(r).toEqual({ outcome: 'ok', providerMessageId: '<msg_1-group_1@acme.dev>' });
    expect(raw).toContain('Message-ID: <msg_1-group_1@acme.dev>');
    expect(raw).toContain('X-Ddotmail-Idempotency-Key: msg_1:group_1');
  });
  it('refuses plaintext unless explicitly allowed', async () => {
    mode = 'success';
    const strict = new SmtpRelayAdapter({ host: '127.0.0.1', port, timeoutMs: 2000 });
    const r = await strict.send(SAMPLE_REQUEST);
    expect(r.outcome).not.toBe('ok');
  });
});
