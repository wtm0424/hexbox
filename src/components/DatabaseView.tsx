import React, { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import type { GameDatabase } from '../data/database';
import { rankAllAugmentsForChampion } from '../engine/augmentEngine';
import { recommendBuild } from '../engine/buildEngine';
import type { AugmentRarity } from '../types/game';
import { RarityBadge, SafeIcon, TierBadge } from './Badges';

interface Props {
  db: GameDatabase;
}

export const DatabaseView: React.FC<Props> = ({ db }) => {
  const [selectedChampKey, setSelectedChampKey] = useState<number>(
    db.championById.get('Jinx')?.key ?? db.champions[0].key
  );
  const [champSearch, setChampSearch] = useState('');
  const [augSearch, setAugSearch] = useState('');
  const [rarityFilter, setRarityFilter] = useState<AugmentRarity | 'all'>('all');

  const selectedChampion = useMemo(
    () => db.championByKey.get(selectedChampKey) || db.champions[0],
    [db, selectedChampKey]
  );

  const filteredChamps = useMemo(() => {
    const q = champSearch.trim().toLowerCase();
    if (!q) return db.champions;
    return db.champions.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.epithet.toLowerCase().includes(q) ||
        c.id.toLowerCase().includes(q)
    );
  }, [db.champions, champSearch]);

  const rankedAugments = useMemo(() => {
    const all = rankAllAugmentsForChampion(selectedChampion, db, { rarity: rarityFilter });
    const q = augSearch.trim().toLowerCase();
    if (!q) return all;
    return all.filter(
      (entry) =>
        entry.augment.name.toLowerCase().includes(q) ||
        entry.augment.description.toLowerCase().includes(q) ||
        entry.synergyTags.some((t) => t.toLowerCase().includes(q))
    );
  }, [selectedChampion, db, rarityFilter, augSearch]);

  const build = useMemo(
    () => recommendBuild({ champion: selectedChampion, pickedAugments: [], db }),
    [selectedChampion, db]
  );

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '280px 1fr', gap: 16, alignItems: 'start' }}>
      {/* Champion Selector List */}
      <div className="panel" style={{ padding: 12 }}>
        <div style={{ position: 'relative', marginBottom: 10 }}>
          <Search
            size={14}
            style={{ position: 'absolute', left: 10, top: 10, color: 'var(--text-muted)' }}
          />
          <input
            className="input-field"
            style={{ width: '100%', paddingLeft: 30 }}
            placeholder={`搜索 ${db.champions.length} 位英雄...`}
            value={champSearch}
            onChange={(e) => setChampSearch(e.target.value)}
          />
        </div>

        <div className="stack" style={{ gap: 4, maxHeight: 'calc(100vh - 200px)', overflowY: 'auto' }}>
          {filteredChamps.map((champ) => (
            <button
              key={champ.key}
              className={`list-row ${champ.key === selectedChampion.key ? 'selected' : ''}`}
              style={{ width: '100%', textAlign: 'left', padding: '7px 9px' }}
              onClick={() => setSelectedChampKey(champ.key)}
            >
              <SafeIcon src={champ.iconUrl} alt={champ.name} className="champ-avatar sm" />
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontSize: 13, fontWeight: 600 }}>{champ.name}</div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{champ.epithet}</div>
              </div>
              <span className="tag-chip">{champ.damageType.toUpperCase()}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Selected Champion Offline Augment Tier List */}
      <div className="stack">
        <div className="panel">
          <div className="row-wrap" style={{ justifyContent: 'space-between', gap: 14 }}>
            <div className="row" style={{ gap: 13 }}>
              <SafeIcon
                src={selectedChampion.iconUrl}
                alt={selectedChampion.name}
                className="champ-avatar lg"
              />
              <div>
                <div className="row" style={{ gap: 8 }}>
                  <h2 style={{ fontSize: 18, fontWeight: 800 }}>
                    {selectedChampion.name} · 海克斯符文适配榜
                  </h2>
                  <span className="tag-chip accent">Patch {db.meta.patch}</span>
                </div>
                <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 4 }}>
                  {selectedChampion.epithet} · 攻击距离 {selectedChampion.attackRange} ·{' '}
                  {selectedChampion.spellReason}
                </div>
              </div>
            </div>

            <div className="row" style={{ gap: 6 }}>
              {build.coreItems.map(({ item }) => (
                <SafeIcon key={item.id} src={item.iconUrl} alt={item.name} className="item-icon" />
              ))}
            </div>
          </div>
        </div>

        <div className="panel">
          <div className="row-wrap" style={{ justifyContent: 'space-between', marginBottom: 14 }}>
            <div className="segmented">
              {(['all', 'prismatic', 'gold', 'silver'] as const).map((r) => (
                <button
                  key={r}
                  className={rarityFilter === r ? 'active' : ''}
                  onClick={() => setRarityFilter(r)}
                >
                  {r === 'all' ? `全部 (${db.augments.length})` : r === 'prismatic' ? '棱彩' : r === 'gold' ? '黄金' : '白银'}
                </button>
              ))}
            </div>

            <input
              className="input-field"
              style={{ width: 250 }}
              placeholder="筛选海克斯名称 / 效果关键词..."
              value={augSearch}
              onChange={(e) => setAugSearch(e.target.value)}
            />
          </div>

          <div className="stack" style={{ gap: 8, maxHeight: 'calc(100vh - 330px)', overflowY: 'auto' }}>
            {rankedAugments.slice(0, 60).map((entry, idx) => (
              <div key={entry.augment.id} className="list-row">
                <span className="mono" style={{ width: 26, fontSize: 12, color: 'var(--text-muted)' }}>
                  #{idx + 1}
                </span>
                <SafeIcon
                  src={entry.augment.iconUrl}
                  alt={entry.augment.name}
                  className="augment-icon"
                />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="row-wrap" style={{ gap: 6 }}>
                    <span style={{ fontSize: 13.5, fontWeight: 700 }}>{entry.augment.name}</span>
                    <RarityBadge rarity={entry.augment.rarity} />
                    {entry.synergyTags.map((t) => (
                      <span key={t} className="tag-chip accent">
                        {t}
                      </span>
                    ))}
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 3 }}>
                    {entry.reasons[0]}
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 2 }}>
                    {entry.augment.description}
                  </div>
                </div>
                <div style={{ textAlign: 'right', flexShrink: 0 }}>
                  <div className="mono" style={{ fontSize: 16, fontWeight: 700, color: 'var(--gold-bright)' }}>
                    {entry.score}
                  </div>
                  <div style={{ marginTop: 2 }}>
                    <TierBadge tier={entry.tier} />
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
