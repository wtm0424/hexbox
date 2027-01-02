import React, { useEffect, useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import type { GameDatabase } from '../data/database';
import { rankAllAugmentsForChampion } from '../engine/augmentEngine';
import { recommendBuild } from '../engine/buildEngine';
import type { AugmentRarity } from '../types/game';
import { RarityBadge, SafeIcon, TierBadge } from './Badges';

interface Props {
  db: GameDatabase;
}

function formatGames(games?: number): string {
  if (!games || games <= 0) return '--';
  if (games >= 10000) return `${(games / 10000).toFixed(1)}万场`;
  return `${games.toLocaleString('zh-CN')}场`;
}

function winRateColor(wr: number): string {
  if (wr >= 51.8) return 'var(--emerald)';
  if (wr <= 48.2) return 'var(--coral)';
  return 'var(--text-primary)';
}

function deltaColor(delta: number): string {
  if (delta >= 0.5) return 'var(--emerald)';
  if (delta <= -0.5) return 'var(--coral)';
  return 'var(--text-secondary)';
}

export const DatabaseView: React.FC<Props> = ({ db }) => {
  const [selectedChampKey, setSelectedChampKey] = useState<number>(
    db.championById.get('Jinx')?.key ?? db.champions[0].key
  );
  const [selectedBuildIdx, setSelectedBuildIdx] = useState<number | undefined>(undefined);
  const [champSearch, setChampSearch] = useState('');
  const [champSort, setChampSort] = useState<'winRate' | 'default'>('winRate');
  const [augSearch, setAugSearch] = useState('');
  const [rarityFilter, setRarityFilter] = useState<AugmentRarity | 'all'>('all');
  const [augSort, setAugSort] = useState<'score' | 'winRate' | 'highWinRate'>('score');

  const selectedChampion = useMemo(
    () => db.championByKey.get(selectedChampKey) || db.champions[0],
    [db, selectedChampKey]
  );

  useEffect(() => {
    setSelectedBuildIdx(undefined);
  }, [selectedChampion.key]);

  const selectedChampStat = useMemo(
    () => db.getChampionGlobalStat(selectedChampion.key),
    [db, selectedChampion.key]
  );

  const filteredChamps = useMemo(() => {
    const q = champSearch.trim().toLowerCase();
    const list = !q
      ? [...db.champions]
      : db.champions.filter(
          (c) =>
            c.name.toLowerCase().includes(q) ||
            c.epithet.toLowerCase().includes(q) ||
            c.id.toLowerCase().includes(q)
        );
    if (champSort === 'winRate') {
      list.sort((a, b) => {
        const sa = db.getChampionGlobalStat(a.key)?.winRate ?? 0;
        const sb = db.getChampionGlobalStat(b.key)?.winRate ?? 0;
        return sb - sa;
      });
    }
    return list;
  }, [db, champSearch, champSort]);

  const rankedAugments = useMemo(() => {
    const all = rankAllAugmentsForChampion(selectedChampion, db, { rarity: rarityFilter });
    const q = augSearch.trim().toLowerCase();
    const filtered = !q
      ? all
      : all.filter(
          (entry) =>
            entry.augment.name.toLowerCase().includes(q) ||
            entry.augment.description.toLowerCase().includes(q) ||
            entry.synergyTags.some((t) => t.toLowerCase().includes(q))
        );
    if (augSort === 'winRate') {
      return [...filtered].sort((a, b) => {
        const wa = a.globalWinRate ?? -1;
        const wb = b.globalWinRate ?? -1;
        if (wb !== wa) return wb - wa;
        return b.score - a.score;
      });
    }
    if (augSort === 'highWinRate') {
      return [...filtered].sort((a, b) => {
        const ha = a.highWinRate ?? -1;
        const hb = b.highWinRate ?? -1;
        if (hb !== ha) return hb - ha;
        return (b.globalWinRate ?? -1) - (a.globalWinRate ?? -1);
      });
    }
    return filtered;
  }, [selectedChampion, db, rarityFilter, augSearch, augSort]);

  const build = useMemo(
    () =>
      recommendBuild({
        champion: selectedChampion,
        pickedAugments: [],
        selectedBuildIndex: selectedBuildIdx,
        db,
      }),
    [selectedChampion, selectedBuildIdx, db]
  );

  const globalMeta = db.globalStatsMeta;

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '296px 1fr', gap: 16, alignItems: 'start' }}>
      {/* Champion Selector List */}
      <div className="panel" style={{ padding: 12 }}>
        <div className="row" style={{ gap: 6, marginBottom: 8 }}>
          <div style={{ position: 'relative', flex: 1 }}>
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
        </div>

        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
          <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>英雄排序</span>
          <div className="segmented">
            <button
              className={champSort === 'winRate' ? 'active' : ''}
              style={{ padding: '3px 8px', fontSize: 11 }}
              onClick={() => setChampSort('winRate')}
            >
              国服胜率
            </button>
            <button
              className={champSort === 'default' ? 'active' : ''}
              style={{ padding: '3px 8px', fontSize: 11 }}
              onClick={() => setChampSort('default')}
            >
              默认
            </button>
          </div>
        </div>

        <div className="stack" style={{ gap: 4, maxHeight: 'calc(100vh - 236px)', overflowY: 'auto' }}>
          {filteredChamps.map((champ) => {
            const stat = db.getChampionGlobalStat(champ.key);
            return (
              <button
                key={champ.key}
                className={`list-row ${champ.key === selectedChampion.key ? 'selected' : ''}`}
                style={{ width: '100%', textAlign: 'left', padding: '7px 9px', gap: 8 }}
                onClick={() => setSelectedChampKey(champ.key)}
              >
                <SafeIcon src={champ.iconUrl} alt={champ.name} className="champ-avatar sm" />
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="row" style={{ gap: 5 }}>
                    <span style={{ fontSize: 13, fontWeight: 600 }}>{champ.name}</span>
                    {stat && (
                      <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                        #{stat.rank}
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{champ.epithet}</div>
                </div>
                <div style={{ textAlign: 'right', flexShrink: 0 }}>
                  {stat ? (
                    <>
                      <div
                        className="mono"
                        style={{ fontSize: 12.5, fontWeight: 700, color: winRateColor(stat.winRate) }}
                      >
                        {stat.winRate.toFixed(1)}%
                      </div>
                      <div className="mono" style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                        登场 {stat.pickRate.toFixed(2)}%
                      </div>
                    </>
                  ) : (
                    <span className="tag-chip">{champ.damageType.toUpperCase()}</span>
                  )}
                </div>
              </button>
            );
          })}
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
                <div className="row-wrap" style={{ gap: 8 }}>
                  <h2 style={{ fontSize: 18, fontWeight: 800 }}>
                    {selectedChampion.name} · 海克斯符文适配榜
                  </h2>
                  <span className="tag-chip accent">Patch {db.meta.patch}</span>
                  {selectedChampStat && (
                    <span className="tag-chip good">国服海斗 #{selectedChampStat.rank}</span>
                  )}
                </div>
                <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 4 }}>
                  {selectedChampion.epithet} · 攻击距离 {selectedChampion.attackRange} ·{' '}
                  {selectedChampion.spellReason}
                </div>
              </div>
            </div>

            {selectedChampStat && (
              <div className="stat-strip">
                <span className="stat-kv">
                  <span className="stat-k">国服胜率</span>
                  <span className="stat-v" style={{ color: winRateColor(selectedChampStat.winRate) }}>
                    {selectedChampStat.winRate.toFixed(2)}%
                  </span>
                </span>
                {selectedChampStat.highWinRate !== null && (
                  <span className="stat-kv">
                    <span className="stat-k">前5%高分</span>
                    <span
                      className="stat-v"
                      style={{ color: winRateColor(selectedChampStat.highWinRate) }}
                    >
                      {selectedChampStat.highWinRate.toFixed(2)}%
                    </span>
                  </span>
                )}
                <span className="stat-kv">
                  <span className="stat-k">登场率</span>
                  <span className="stat-v">{selectedChampStat.pickRate.toFixed(2)}%</span>
                </span>
                <span className="stat-kv">
                  <span className="stat-k">样本</span>
                  <span className="stat-v">{formatGames(selectedChampStat.games)}</span>
                </span>
              </div>
            )}
          </div>

          {/* Top 3 Real China Global Core Builds (interactive variant switcher) */}
          {build.globalCoreBuilds && build.globalCoreBuilds.length > 0 ? (
            <div style={{ marginTop: 12 }}>
              <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--text-muted)', marginBottom: 6 }}>
                国服主流三件套方案（点击切换流派，同步更新出门装、鞋履与后期备选）
              </div>
              <div className="core-build-grid">
                {build.globalCoreBuilds.map((cb, idx) => {
                  const isActive = idx === (build.activeBuildIndex ?? 0);
                  const tagClass =
                    cb.tag === '主流稳健' ? 'mainstream' : cb.tag === '高胜率' ? 'highwr' : 'alt';
                  return (
                    <button
                      key={idx}
                      type="button"
                      className={`core-build-card ${isActive ? 'active' : ''}`}
                      onClick={() => setSelectedBuildIdx(idx)}
                    >
                      <div className="stack" style={{ gap: 5, minWidth: 0 }}>
                        <div className="row" style={{ gap: 5 }}>
                          <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                            #{idx + 1}
                          </span>
                          {cb.tag && (
                            <span className={`build-variant-tag ${tagClass}`}>{cb.tag}</span>
                          )}
                        </div>
                        <div className="row" style={{ gap: 5 }}>
                          {cb.items.map((item) => (
                            <SafeIcon
                              key={item.id}
                              src={item.iconUrl}
                              alt={item.name}
                              title={`${item.name} (${item.gold}G)`}
                              className="item-icon sm"
                            />
                          ))}
                        </div>
                      </div>
                      <div style={{ textAlign: 'right', flexShrink: 0 }}>
                        <div
                          className="mono"
                          style={{ fontSize: 12.5, fontWeight: 700, color: winRateColor(cb.winRate) }}
                        >
                          {cb.winRate.toFixed(1)}%
                        </div>
                        <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                          选取 {cb.pickRate.toFixed(1)}%
                        </div>
                        <div className="mono" style={{ fontSize: 9.5, color: 'var(--text-muted)' }}>
                          {formatGames(cb.games)}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="row" style={{ gap: 6, marginTop: 10 }}>
              {build.coreItems.map(({ item }) => (
                <SafeIcon
                  key={item.id}
                  src={item.iconUrl}
                  alt={item.name}
                  title={item.name}
                  className="item-icon"
                />
              ))}
            </div>
          )}

          {/* Compact Real Starter + Boots + Situational Strip */}
          <div className="db-build-strip">
            {build.starter && (
              <div className="row" style={{ gap: 6 }}>
                <span style={{ fontSize: 11, color: 'var(--text-muted)', fontWeight: 600 }}>出门</span>
                <SafeIcon
                  src={build.starter.iconUrl}
                  alt={build.starter.name}
                  title={`${build.starter.name}${build.starterMeta?.reason ? ` · ${build.starterMeta.reason}` : ''}`}
                  className="item-icon sm"
                />
                <span style={{ fontSize: 12, fontWeight: 600 }}>{build.starter.name}</span>
              </div>
            )}

            <div className="row" style={{ gap: 6 }}>
              <span style={{ fontSize: 11, color: 'var(--text-muted)', fontWeight: 600 }}>鞋履</span>
              <SafeIcon
                src={build.boots.iconUrl}
                alt={build.boots.name}
                title={`${build.boots.name}${build.bootsMeta?.reason ? ` · ${build.bootsMeta.reason}` : ''}`}
                className="item-icon sm"
              />
              <span style={{ fontSize: 12, fontWeight: 600 }}>{build.boots.name}</span>
              {build.bootsMeta?.pickRate !== undefined && (
                <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                  {build.bootsMeta.pickRate.toFixed(0)}%
                </span>
              )}
              {build.bootsMeta?.alternates && build.bootsMeta.alternates.length > 0 && (
                <span className="row" style={{ gap: 4, marginLeft: 2 }}>
                  <span style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>/</span>
                  {build.bootsMeta.alternates.slice(0, 1).map((alt) => (
                    <SafeIcon
                      key={alt.item.id}
                      src={alt.item.iconUrl}
                      alt={alt.item.name}
                      title={`备选鞋：${alt.item.name} (占比 ${alt.pickRate?.toFixed(0) ?? '--'}% · 胜率 ${alt.winRate?.toFixed(1) ?? '--'}%)`}
                      className="item-icon sm"
                    />
                  ))}
                </span>
              )}
            </div>

            <div className="row" style={{ gap: 6 }}>
              <span style={{ fontSize: 11, color: 'var(--teal)', fontWeight: 600 }}>后期备选</span>
              {build.situationalItems.map(({ item, winRate, pickRate }) => (
                <SafeIcon
                  key={item.id}
                  src={item.iconUrl}
                  alt={item.name}
                  title={`${item.name} (${item.gold}G)${winRate !== undefined ? ` · 胜率 ${winRate.toFixed(1)}%` : ''}${pickRate !== undefined ? ` · 持有 ${pickRate.toFixed(1)}%` : ''}`}
                  className="item-icon sm"
                />
              ))}
            </div>
          </div>
        </div>

        <div className="panel">
          <div className="row-wrap" style={{ justifyContent: 'space-between', marginBottom: 12, gap: 10 }}>
            <div className="row-wrap" style={{ gap: 8 }}>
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

              <div className="segmented" aria-label="符文排序方式">
                <button
                  className={augSort === 'score' ? 'active' : ''}
                  onClick={() => setAugSort('score')}
                >
                  综合推荐
                </button>
                <button
                  className={augSort === 'winRate' ? 'active' : ''}
                  onClick={() => setAugSort('winRate')}
                >
                  国服胜率
                </button>
                <button
                  className={augSort === 'highWinRate' ? 'active' : ''}
                  onClick={() => setAugSort('highWinRate')}
                >
                  前5%胜率
                </button>
              </div>
            </div>

            <input
              className="input-field"
              style={{ width: 220 }}
              placeholder="筛选海克斯名称 / 效果..."
              value={augSearch}
              onChange={(e) => setAugSearch(e.target.value)}
            />
          </div>

          <div className="stack" style={{ gap: 8, maxHeight: 'calc(100vh - 420px)', overflowY: 'auto' }}>
            {rankedAugments.slice(0, 80).map((entry, idx) => (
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
                    {entry.lowSample && (
                      <span className="tag-chip" title="该英雄选择此符文的国服样本量小于 300 场，已自动贝叶斯平滑">
                        小样本平滑
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 3 }}>
                    {entry.reasons[0]}
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 2 }}>
                    {entry.augment.description}
                  </div>
                </div>

                {entry.globalWinRate !== undefined && (
                  <div
                    style={{
                      textAlign: 'right',
                      flexShrink: 0,
                      paddingRight: 10,
                      borderRight: '1px solid var(--border-subtle)',
                      minWidth: 104,
                    }}
                  >
                    <div
                      className="mono"
                      style={{
                        fontSize: 13.5,
                        fontWeight: 700,
                        color: winRateColor(entry.globalWinRate),
                      }}
                    >
                      {entry.globalWinRate.toFixed(1)}%
                      {entry.winRateDelta !== undefined && (
                        <span
                          style={{
                            fontSize: 11,
                            marginLeft: 4,
                            color: deltaColor(entry.winRateDelta),
                          }}
                        >
                          {entry.winRateDelta >= 0 ? '+' : ''}
                          {entry.winRateDelta.toFixed(1)}
                        </span>
                      )}
                    </div>
                    <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)', marginTop: 2 }}>
                      {entry.highWinRate != null ? `前5% ${entry.highWinRate.toFixed(1)}% · ` : ''}
                      {formatGames(entry.globalGames)}
                    </div>
                  </div>
                )}

                <div style={{ textAlign: 'right', flexShrink: 0, minWidth: 46 }}>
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

        {/* Open-Source Data Attribution Footer (CC BY-NC 4.0) */}
        {globalMeta && (
          <div className="attribution-footer">
            <div>
              国服全服胜率快照：Patch <span className="mono">{globalMeta.patch}</span>（截至{' '}
              <span className="mono">{globalMeta.snapshotAt.slice(0, 10)}</span>），有效样本{' '}
              <span className="mono" style={{ color: 'var(--text-primary)', fontWeight: 700 }}>
                {globalMeta.validMatches.toLocaleString('zh-CN')}
              </span>{' '}
              场（覆盖 {globalMeta.regions.join(' / ')}）
            </div>
            <div>
              统计数据来源：海克斯大乱斗统计数据（github.com/czgreat/aramhex-data），遵循{' '}
              <span className="mono">{globalMeta.license}</span> 非商用开源协议
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
