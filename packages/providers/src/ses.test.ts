import { describe, expect, it } from 'vitest';
import { runAdapterContract, SAMPLE_REQUEST } from './contract.js';
import { hangingFetch, replayFetch, throwingFetch, type Fx, type Seen } from './replay.js';
import { SesAdapter } from './ses.js';
import type { FetchLike } from './types.js';

// Synthetic fixtures shaped like SES v2 responses (live check is a manual item).
const fx: Record<string, Fx> = {
  success: { status: 200, body: { MessageId: '0100018f-example-000000' } },
  validation: {
    status: 400,
    headers: { 'x-amzn-errortype': 'BadRequestException' },
    body: { message: 'Missing final @domain' },
  },
  auth: {
    status: 403,
    headers: { 'x-amzn-errortype': 'UnrecognizedClientException:http://internal.amazon.com/' },
    body: { message: 'The security token included in the request is invalid.' },
  },
  rate_limited: {
    status: 429,
    headers: { 'x-amzn-errortype': 'TooManyRequestsException' },
    body: { message: 'Maximum sending rate exceeded.' },
  },
  server_error: { status: 500, headers: { 'x-amzn-errortype': 'InternalFailure' } },
  garbage: { status: 200, body: 'not json' },
};
const seen: { last?: Seen } = {};
const adapter = (f: FetchLike, timeoutMs?: number) =>
  new SesAdapter({
    region: 'eu-west-1',
    accessKeyId: 'AKIATEST',
    secretAccessKey: 'secretsecret',
    fetch: f,
    timeoutMs,
    now: () => new Date('2026-01-02T03:04:05.678Z'),
  });

runAdapterContract('ses', {
  make(sc) {
    if (sc === 'network') return adapter(throwingFetch);
    if (sc === 'timeout') return adapter(hangingFetch, 20);
    return adapter(replayFetch(fx[sc]!, seen));
  },
  lastRequest: () => (seen.last ? { headers: seen.last.headers, body: seen.last.body } : undefined),
});

describe('ses adapter specifics', () => {
  it('signs the request and maps fields to the SES v2 shape', async () => {
    await adapter(replayFetch(fx.success!, seen)).send({
      ...SAMPLE_REQUEST,
      text: 'hi',
      cc: ['c@example.com'],
      tags: [{ name: 'k', value: 'v' }],
      headers: { 'X-Entity-Ref': '1' },
    });
    expect(seen.last?.url).toBe('https://email.eu-west-1.amazonaws.com/v2/email/outbound-emails');
    expect(seen.last?.headers.authorization).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIATEST\/20260102\/eu-west-1\/ses\/aws4_request, SignedHeaders=.*host.*x-amz-date/,
    );
    expect(seen.last?.headers['x-amz-date']).toBe('20260102T030405Z');
    expect(seen.last?.headers.authorization).not.toContain('secretsecret');
    const b = JSON.parse(seen.last!.body);
    expect(b.FromEmailAddress).toBe(SAMPLE_REQUEST.from);
    expect(b.Destination).toEqual({
      ToAddresses: ['a@example.com'],
      CcAddresses: ['c@example.com'],
    });
    expect(b.Content.Simple.Body.Html.Data).toBe('<p>Hi</p>');
    expect(b.Content.Simple.Headers).toEqual([{ Name: 'X-Entity-Ref', Value: '1' }]);
    expect(b.EmailTags).toEqual([{ Name: 'k', Value: 'v' }]);
  });
  it('reports the error type without the descriptive suffix', async () => {
    const r = await adapter(replayFetch(fx.auth!, seen)).send(SAMPLE_REQUEST);
    expect(r).toMatchObject({ outcome: 'permanent', code: 'UnrecognizedClientException' });
  });
  it('treats an account-level pause as permanent and throttling as transient', async () => {
    const paused = { status: 400, headers: { 'x-amzn-errortype': 'SendingPausedException' } };
    expect((await adapter(replayFetch(paused, seen)).send(SAMPLE_REQUEST)).outcome).toBe(
      'permanent',
    );
    const thr = { status: 400, headers: { 'x-amzn-errortype': 'ThrottlingException' } };
    expect((await adapter(replayFetch(thr, seen)).send(SAMPLE_REQUEST)).outcome).toBe('transient');
  });
});
