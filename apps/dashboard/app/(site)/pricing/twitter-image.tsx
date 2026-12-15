import { ogImage, ogSize } from '../../../lib/og';

export const alt = 'DdotsMail: Pricing';
export const size = ogSize;
export const contentType = 'image/png';

export default function TwitterImage() {
  return ogImage({
    eyebrow: 'Pricing',
    title: 'Simple plans that start free.',
    sub: 'Every feature on every plan. 3,000 emails a month free.',
  });
}
