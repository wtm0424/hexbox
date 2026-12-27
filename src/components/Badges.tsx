import { useState } from 'react';
import type { AugmentRarity, PowerTier } from '../types/game';

export const RARITY_LABEL: Record<AugmentRarity, string> = {
  silver: '白银',
  gold: '黄金',
  prismatic: '棱彩',
};

export function TierBadge({ tier }: { tier: PowerTier }) {
  const cls =
    tier === 'S+'
      ? 'tier-Splus'
      : tier === 'S'
        ? 'tier-S'
        : tier === 'A'
          ? 'tier-A'
          : tier === 'B'
            ? 'tier-B'
            : 'tier-C';
  return <span className={`tier-badge ${cls}`}>{tier}</span>;
}

export function RarityBadge({ rarity }: { rarity: AugmentRarity }) {
  return <span className={`rarity-pill rarity-${rarity}`}>{RARITY_LABEL[rarity]}</span>;
}

export function SafeIcon({
  src,
  alt,
  className,
  title,
}: {
  src?: string;
  alt: string;
  className: string;
  title?: string;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const failed = Boolean(src && failedSrc === src);

  if (!src || failed) {
    return (
      <div
        className={className}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: 10,
          fontWeight: 700,
          color: 'var(--gold-bright)',
          background: 'var(--bg-inset)',
        }}
        title={title || alt}
      >
        {alt.slice(0, 2)}
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      title={title || alt}
      className={className}
      loading="lazy"
      onError={() => setFailedSrc(src)}
    />
  );
}
