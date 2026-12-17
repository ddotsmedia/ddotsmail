import { NextResponse, type NextRequest } from 'next/server';
import { makeLimiter, parseDomain, parseSelector, runDnsCheck } from '../../../../lib/dns-check';

export const dynamic = 'force-dynamic';
const allow = makeLimiter(20, 60_000);

export async function GET(req: NextRequest) {
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  if (!allow(ip)) return NextResponse.json({ error: 'rate_limited' }, { status: 429 });
  const domain = parseDomain(req.nextUrl.searchParams.get('domain') ?? '');
  if (!domain) return NextResponse.json({ error: 'invalid_domain' }, { status: 400 });
  const raw = req.nextUrl.searchParams.get('selector');
  const selector = parseSelector(raw);
  if (raw && !selector) return NextResponse.json({ error: 'invalid_selector' }, { status: 400 });
  try {
    return NextResponse.json(await runDnsCheck(domain, selector), {
      headers: { 'cache-control': 'no-store' },
    });
  } catch {
    return NextResponse.json({ error: 'lookup_failed' }, { status: 502 });
  }
}
