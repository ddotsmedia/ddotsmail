import { ImageResponse } from 'next/og';

/** 1200x630 share card in the site's paper-and-ink style. Rendered once at build time. */
export const ogSize = { width: 1200, height: 630 };

export function ogImage({ eyebrow, title, sub }: { eyebrow: string; title: string; sub: string }) {
  return new ImageResponse(
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        background: '#f7f5ef',
        color: '#0f1115',
        padding: '72px 80px',
        borderBottom: '16px solid #2d5bff',
      }}
    >
      <div
        style={{ display: 'flex', alignItems: 'center', gap: 20, fontSize: 40, fontWeight: 700 }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: 64,
            height: 64,
            borderRadius: 14,
            background: '#0f1115',
            color: '#f7f5ef',
            fontSize: 40,
          }}
        >
          @
        </div>
        DdotsMail
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
        <div
          style={{ fontSize: 28, color: '#2d5bff', letterSpacing: 2, textTransform: 'uppercase' }}
        >
          {eyebrow}
        </div>
        <div style={{ fontSize: 76, lineHeight: 1.05, letterSpacing: -2 }}>{title}</div>
        <div style={{ fontSize: 32, color: '#3a3f4b' }}>{sub}</div>
      </div>
    </div>,
    ogSize,
  );
}

/** Square brand mark for favicons and touch icons. */
export function markImage(size: number) {
  return new ImageResponse(
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: '#0f1115',
        color: '#f7f5ef',
        borderRadius: Math.round(size * 0.22),
        fontSize: Math.round(size * 0.68),
        fontWeight: 700,
      }}
    >
      @
    </div>,
    { width: size, height: size },
  );
}
