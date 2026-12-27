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
}: {
  src?: string;
  alt: string;
  className: string;
}) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div
        className={className}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: 12,
          fontWeight: 700,
          color: 'var(--gold-bright)',
          background: 'var(--bg-inset)',
        }}
        title={alt}
      >
        {alt.slice(0, 2)}
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      className={className}
      loading="lazy"
      onError={() => setFailed(true)}
    />
  );
}
