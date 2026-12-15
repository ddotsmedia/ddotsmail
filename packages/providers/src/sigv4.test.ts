import { describe, expect, it } from 'vitest';
import { signV4 } from './sigv4.js';

describe('sigv4', () => {
  it('matches the AWS "get-vanilla" test vector', () => {
    const h = signV4({
      method: 'GET',
      url: new URL('https://example.amazonaws.com/'),
      headers: {},
      body: '',
      region: 'us-east-1',
      service: 'service',
      accessKeyId: 'AKIDEXAMPLE',
      secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY',
      amzDate: '20150830T123600Z',
    });
    expect(h.authorization).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31',
    );
  });
  it('signs the session token header when present', () => {
    const h = signV4({
      method: 'POST',
      url: new URL('https://email.eu-west-1.amazonaws.com/v2/email/outbound-emails'),
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
      region: 'eu-west-1',
      service: 'ses',
      accessKeyId: 'AK',
      secretAccessKey: 'SK',
      sessionToken: 'TOK',
      amzDate: '20260101T000000Z',
    });
    expect(h.authorization).toContain(
      'SignedHeaders=content-type;host;x-amz-date;x-amz-security-token',
    );
  });
});
