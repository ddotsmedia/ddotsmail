import { describe, expect, it } from 'vitest';
import { submitEmailSchema } from './index.js';

const ok = {
  from: 'Acme <hello@acme.dev>',
  to: ['a@example.com'],
  subject: 'Hi',
  html: '<p>x</p>',
};

describe('submitEmailSchema', () => {
  it('accepts a minimal message and applies defaults', () => {
    const r = submitEmailSchema.parse(ok);
    expect(r.cc).toEqual([]);
    expect(r.stream).toBe('transactional');
  });
  it('requires html or text', () => {
    expect(submitEmailSchema.safeParse({ ...ok, html: undefined }).success).toBe(false);
    expect(submitEmailSchema.safeParse({ ...ok, html: undefined, text: 'plain' }).success).toBe(
      true,
    );
  });
  it('rejects header injection in every user-controlled field', () => {
    for (const bad of [
      { from: 'a@b.com\r\nBcc: x@y.com' },
      { subject: 'Hi\r\nBcc: x@y.com' },
      { to: ['a@example.com\nBcc: x@y.com'] },
      { headers: { 'X-Test': 'v\r\nBcc: x@y.com' } },
      { headers: { 'X-Te\r\nst': 'v' } },
    ]) {
      expect(submitEmailSchema.safeParse({ ...ok, ...bad }).success, JSON.stringify(bad)).toBe(
        false,
      );
    }
  });
  it('blocks headers the engine owns', () => {
    for (const h of [
      'From',
      'bcc',
      'Return-Path',
      'DKIM-Signature',
      'message-id',
      'Content-Type',
    ]) {
      expect(submitEmailSchema.safeParse({ ...ok, headers: { [h]: 'x' } }).success, h).toBe(false);
    }
    expect(
      submitEmailSchema.safeParse({
        ...ok,
        headers: { 'X-Entity-Ref': 'abc', 'List-Unsubscribe': '<mailto:u@x.com>' },
      }).success,
    ).toBe(true);
  });
  it('limits recipients, duplicates and size', () => {
    const many = Array.from({ length: 51 }, (_, i) => `u${i}@example.com`);
    expect(submitEmailSchema.safeParse({ ...ok, to: many }).success).toBe(false);
    expect(
      submitEmailSchema.safeParse({ ...ok, to: ['a@example.com'], cc: ['A@example.com'] }).success,
    ).toBe(false);
    expect(submitEmailSchema.safeParse({ ...ok, html: 'x'.repeat(1_000_001) }).success).toBe(false);
  });
  it('rejects malformed addresses', () => {
    for (const to of ['nope', 'a@', '@b.com', 'a b@c.com']) {
      expect(submitEmailSchema.safeParse({ ...ok, to: [to] }).success, to).toBe(false);
    }
  });
});
