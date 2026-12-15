import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, schema, uuidv7 } from '@ddotmail/db';
import { createFixture, type Fixture } from '../engine.support.js';
import {
  buildRecords,
  checkDomain,
  fromDomain,
  generateDkim,
  InvalidDomainError,
  normalizeDomain,
  recheckDueDomains,
  recordMatches,
  RECHECK,
  type DnsResolver,
} from './index.js';

describe('normalizeDomain', () => {
  it.each([
    ['Example.COM', 'example.com'],
    [' mail.example.com. ', 'mail.example.com'],
    ['bücher.de', 'xn--bcher-kva.de'],
  ])('%s -> %s', (i, o) => expect(normalizeDomain(i)).toBe(o));
  it.each([
    '',
    'localhost',
    '127.0.0.1',
    '1.2.3.4',
    'http://example.com',
    'a@b.com',
    'exa mple.com',
    '-bad.com',
    'bad-.com',
    'a..com',
    'example.123',
    'x'.repeat(64) + '.com',
    'example.com/path',
    '[::1]',
  ])('rejects %j', (i) => expect(() => normalizeDomain(i)).toThrow(InvalidDomainError));
});

describe('fromDomain', () => {
  it.each([
    ['a@Acme.dev', 'acme.dev'],
    ['Acme <hello@acme.dev>', 'acme.dev'],
    ['"A <x@evil.com>" <a@good.dev>', 'good.dev'],
  ])('%s', (i, o) => expect(fromDomain(i)).toBe(o));
  it('returns null for garbage', () => {
    expect(fromDomain('nobody')).toBeNull();
    expect(fromDomain('@x.com')).toBeNull();
  });
});

describe('recordMatches', () => {
  const dkim = generateDkim();
  const spec = (purpose: 'spf' | 'dkim' | 'ownership' | 'dmarc') =>
    buildRecords({
      name: 'acme.dev',
      token: 'tok123',
      selector: 'ddotmail',
      publicKey: dkim.publicKey,
      baseDomain: 'ddotsmail.com',
    }).find((r) => r.purpose === purpose)!;
  it('spf accepts our include among others, rejects look-alikes and non-spf', () => {
    const s = spec('spf');
    expect(recordMatches(s, 'v=spf1 include:_spf.google.com include:spf.ddotsmail.com ~all')).toBe(
      true,
    );
    expect(recordMatches(s, 'v=spf1 +include:spf.ddotsmail.com -all')).toBe(true);
    expect(recordMatches(s, 'v=spf1 include:spf.ddotsmail.com.evil.com ~all')).toBe(false);
    expect(recordMatches(s, 'v=spf1 include:xspf.ddotsmail.com ~all')).toBe(false);
    expect(recordMatches(s, 'include:spf.ddotsmail.com')).toBe(false);
  });
  it('dkim compares the key ignoring whitespace and tag order, rejects another key', () => {
    const s = spec('dkim');
    expect(recordMatches(s, s.expectedValue)).toBe(true);
    expect(
      recordMatches(
        s,
        `v=DKIM1;p=${dkim.publicKey.slice(0, 50)} ${dkim.publicKey.slice(50)};k=rsa`,
      ),
    ).toBe(true);
    expect(recordMatches(s, `v=DKIM1; k=rsa; p=${generateDkim().publicKey}`)).toBe(false);
  });
  it('ownership must match exactly', () => {
    const s = spec('ownership');
    expect(recordMatches(s, 'ddotmail-verification=tok123')).toBe(true);
    expect(recordMatches(s, 'ddotmail-verification=tok1234')).toBe(false);
  });
});

describe('DNS checker', () => {
  let f: Fixture;
  let clock: number;
  const now = () => new Date(clock);
  beforeAll(async () => {
    f = await createFixture();
  });
  afterAll(async () => {
    await f?.t.close();
  });

  async function addDomain(name: string, orgId = f.orgId, projectId = f.projectId) {
    const dkim = generateDkim();
    const [d] = await f.t.admin
      .insert(schema.domains)
      .values({
        organizationId: orgId,
        projectId,
        name,
        verificationToken: 'tok-' + name,
        dkimPublicKey: dkim.publicKey,
        dkimPrivateKeyEnc: 'sealed',
        createdAt: now(),
        nextCheckAt: now(),
      })
      .returning();
    const specs = buildRecords({
      name,
      token: d!.verificationToken,
      selector: d!.dkimSelector,
      publicKey: dkim.publicKey,
      baseDomain: 'ddotsmail.com',
    });
    await f.t.admin.insert(schema.domainDnsRecords).values(
      specs.map((s) => ({
        organizationId: orgId,
        domainId: d!.id,
        purpose: s.purpose,
        type: s.type,
        host: s.host,
        expectedValue: s.expectedValue,
        required: s.required,
      })),
    );
    return { d: d!, specs };
  }
  const zone = (
    specs: { host: string; expectedValue: string; purpose: string }[],
    omit: string[] = [],
  ): DnsResolver => ({
    txt: async (host) =>
      specs.filter((s) => s.host === host && !omit.includes(s.purpose)).map((s) => s.expectedValue),
  });
  const get = async (id: string) =>
    (await f.t.admin.select().from(schema.domains).where(eq(schema.domains.id, id)))[0]!;

  it('verifies when all required records exist; DMARC is advisory', async () => {
    clock = Date.now();
    const { d, specs } = await addDomain('ok.example.com');
    const r = await checkDomain(f.t.admin, f.orgId, d.id, zone(specs, ['dmarc']), now());
    expect(r).toMatchObject({ status: 'verified', changed: true });
    const row = await get(d.id);
    expect(row.verifiedAt).toBeTruthy();
    expect(row.nextCheckAt.getTime()).toBe(clock + RECHECK.verified);
    const recs = await f.t.admin
      .select()
      .from(schema.domainDnsRecords)
      .where(eq(schema.domainDnsRecords.domainId, d.id));
    expect(Object.fromEntries(recs.map((x) => [x.purpose, x.status]))).toEqual({
      ownership: 'ok',
      spf: 'ok',
      dkim: 'ok',
      dmarc: 'missing',
    });
  });

  it('stays pending with a missing record and reports which', async () => {
    const { d, specs } = await addDomain('part.example.com');
    const r = await checkDomain(f.t.admin, f.orgId, d.id, zone(specs, ['dkim']), now());
    expect(r).toMatchObject({ status: 'pending', changed: false });
    expect((await get(d.id)).nextCheckAt.getTime()).toBe(clock + RECHECK.pending);
  });

  it('a wrong value is a mismatch, not ok', async () => {
    const { d, specs } = await addDomain('wrong.example.com');
    const resolver: DnsResolver = {
      txt: async (h) =>
        h.startsWith('_ddotmail-verify') ? ['ddotmail-verification=nope'] : zone(specs).txt(h),
    };
    await checkDomain(f.t.admin, f.orgId, d.id, resolver, now());
    const rec = (
      await f.t.admin
        .select()
        .from(schema.domainDnsRecords)
        .where(eq(schema.domainDnsRecords.domainId, d.id))
    ).find((x) => x.purpose === 'ownership')!;
    expect(rec.status).toBe('mismatch');
    expect((await get(d.id)).status).toBe('pending');
  });

  it('an inconclusive lookup (timeout) never changes a verified domain', async () => {
    const { d, specs } = await addDomain('flaky.example.com');
    await checkDomain(f.t.admin, f.orgId, d.id, zone(specs), now());
    const broken: DnsResolver = {
      txt: async () => {
        throw new Error('SERVFAIL');
      },
    };
    const r = await checkDomain(f.t.admin, f.orgId, d.id, broken, now());
    expect(r).toMatchObject({ inconclusive: true });
    const row = await get(d.id);
    expect(row.status).toBe('verified');
    expect(row.nextCheckAt.getTime()).toBe(clock + RECHECK.inconclusive);
  });

  it('a verified domain whose records disappear becomes failed (sending stops)', async () => {
    const { d, specs } = await addDomain('gone.example.com');
    await checkDomain(f.t.admin, f.orgId, d.id, zone(specs), now());
    const r = await checkDomain(f.t.admin, f.orgId, d.id, zone(specs, ['spf']), now());
    expect(r).toMatchObject({ status: 'failed', changed: true });
    expect((await get(d.id)).failureReason).toBe('records_not_found:spf');
    // and it recovers when the records come back
    expect(await checkDomain(f.t.admin, f.orgId, d.id, zone(specs), now())).toMatchObject({
      status: 'verified',
    });
  });

  it('gives up on a never-verified domain after 72 hours', async () => {
    const { d } = await addDomain('late.example.com');
    const later = new Date(clock + RECHECK.giveUpAfter + 1000);
    const r = await checkDomain(f.t.admin, f.orgId, d.id, { txt: async () => [] }, later);
    expect(r).toMatchObject({ status: 'failed' });
    expect((await get(d.id)).failureReason).toMatch(/^not_verified_in_72h/);
  });

  it('a name verified by one organization cannot be verified by another', async () => {
    const org2 = uuidv7();
    const proj2 = uuidv7();
    await f.t.admin.insert(schema.organizations).values({ id: org2, name: 'Two', slug: 'two-org' });
    await f.t.admin
      .insert(schema.projects)
      .values({ id: proj2, organizationId: org2, name: 'P', slug: 'p' });
    const a = await addDomain('shared.example.com');
    expect(await checkDomain(f.t.admin, f.orgId, a.d.id, zone(a.specs), now())).toMatchObject({
      status: 'verified',
    });
    const b = await addDomain('shared.example.com', org2, proj2);
    // org2 somehow published matching records (e.g. copied): still refused
    const r = await checkDomain(f.t.admin, org2, b.d.id, zone(b.specs), now());
    expect(r).toMatchObject({ status: 'failed' });
    expect((await get(b.d.id)).failureReason).toBe('claimed_by_another_organization');
    expect((await get(a.d.id)).status).toBe('verified');
  });

  it('background recheck picks only due domains, once', async () => {
    const { d, specs } = await addDomain('due.example.com');
    await f.t.admin
      .update(schema.domains)
      .set({ nextCheckAt: new Date(clock - 1) })
      .where(eq(schema.domains.id, d.id));
    const [n1, n2] = await Promise.all([
      recheckDueDomains(f.t.admin, zone(specs), now()),
      recheckDueDomains(f.t.admin, zone(specs), now()),
    ]);
    expect(n1 + n2).toBeGreaterThanOrEqual(1);
    expect((await get(d.id)).status).toBe('verified');
    expect(await recheckDueDomains(f.t.admin, zone(specs), now())).toBe(0);
  });
});
