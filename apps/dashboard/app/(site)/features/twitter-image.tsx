import { ogImage, ogSize } from '../../../lib/og';

export const alt = 'DdotsMail: Features';
export const size = ogSize;
export const contentType = 'image/png';

export default function TwitterImage() {
  return ogImage({
    eyebrow: 'Features',
    title: 'Everything a sending pipeline needs.',
    sub: 'API, SMTP, domains, templates, logs, webhooks, roles, audit log.',
  });
}
