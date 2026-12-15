import { securityTxt } from '../../../lib/text-files';

export const dynamic = 'force-dynamic';

export function GET() {
  return new Response(securityTxt(), { headers: { 'content-type': 'text/plain; charset=utf-8' } });
}
