import { llmsTxt } from '../../lib/text-files';

export const revalidate = 3600;

export function GET() {
  return new Response(llmsTxt(), { headers: { 'content-type': 'text/plain; charset=utf-8' } });
}
