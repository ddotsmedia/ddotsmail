import { ogImage, ogSize } from '../lib/og';

export const alt = 'DdotsMail: Transactional email API';
export const size = ogSize;
export const contentType = 'image/png';

export default function TwitterImage() {
  return ogImage({
    eyebrow: 'Transactional email API',
    title: 'Email that just arrives.',
    sub: 'REST API and SMTP relay. Free for 3,000 emails a month.',
  });
}
