import React, { useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  RefreshCw,
  Search,
  Swords,
  User,
  Users,
} from 'lucide-react';
import type { GameDatabase } from '../data/database';
import type {
  DetailedMatch,
  HexPilotAPI,
  LiveTenPlayerScoutResult,
  PlayerMatchLookupResult,
} from '../types/game';
import { RarityBadge, SafeIcon } from './Badges';

export interface LookupNavigationTarget {
  mode: 'player' | 'scout';
  query?: string;
  displayLabel?: string;
  nonce: number;
}

interface Props {
  db: GameDatabase;
  bridge: HexPilotAPI;
  initialTarget?: LookupNavigationTarget;
  onShowToast: (msg: string) => void;
}

const RECENT_SEARCH_KEY = 'hexpilot_recent_player_searches_v1';

function formatRelativeTime(ms: number): string {
  const diffMin = Math.max(1, Math.round((Date.now() - ms) / 60000));
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr} 小时前`;
  const diffDay = Math.round(diffHr / 24);
  if (diffDay < 30) return `${diffDay} 天前`;
  return new Date(ms).toLocaleDateString('zh-CN');
}

export const MatchLookupView: React.FC<Props> = ({
  db,
  bridge,
  initialTarget,
  onShowToast,
}) => {
  const [subMode, setSubMode] = useState<'player' | 'scout'>(initialTarget?.mode || 'player');
  const [queryInput, setQueryInput] = useState(
    initialTarget?.displayLabel || (initialTarget?.query?.startsWith('puuid:') ? '' : initialTarget?.query || '')
  );
  const [activeQuery, setActiveQuery] = useState(initialTarget?.query || '');
  const [mayhemOnly, setMayhemOnly] = useState(false);
  const [nextOffset, setNextOffset] = useState(20);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [result, setResult] = useState<PlayerMatchLookupResult | null>(null);
  const [expandedGameId, setExpandedGameId] = useState<string | null>(null);
  const [recentSearches, setRecentSearches] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem(RECENT_SEARCH_KEY);
      return saved ? (JSON.parse(saved) as string[]) : [];
    } catch {
      return [];
    }
  });

  const [scoutLoading, setScoutLoading] = useState(false);
  const [scoutResult, setScoutResult] = useState<LiveTenPlayerScoutResult | null>(null);

  const saveRecent = (label: string) => {
    if (!label || label.startsWith('puuid:')) return;
    setRecentSearches((prev) => {
      const next = [label, ...prev.filter((x) => x !== label)].slice(0, 6);
      try {
        localStorage.setItem(RECENT_SEARCH_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const runLookup = async (
    targetQuery: string,
    opts?: { mayhemOnly?: boolean; appendStart?: number }
  ) => {
    const onlyMayhem = opts?.mayhemOnly ?? mayhemOnly;
    const isAppend = typeof opts?.appendStart === 'number' && opts.appendStart > 0;
    const startIdx = opts?.appendStart ?? 0;
    const pageStep = onlyMayhem ? 40 : 20;
    if (isAppend) setLoadingMore(true);
    else setLoading(true);

    try {
      const res = await bridge.lookupPlayerHistory({
        query: targetQuery,
        start: startIdx,
        count: 20,
        mayhemOnly: onlyMayhem,
      });

      setNextOffset(startIdx + pageStep);

      if (isAppend && res.ok && result?.ok) {
        const seen = new Set(result.matches.map((m) => m.gameId));
        const merged = [...result.matches, ...res.matches.filter((m) => !seen.has(m.gameId))];
        setResult({
          ...res,
          matches: merged,
          stats: result.stats,
        });
      } else {
        setResult(res);
        setExpandedGameId(res.matches[0]?.gameId || null);
      }

      if (res.ok && res.summoner?.displayName && targetQuery.trim()) {
        saveRecent(res.summoner.displayName);
        if (targetQuery.startsWith('puuid:')) {
          setQueryInput(res.summoner.displayName);
        }
      } else if (!res.ok && res.error) {
        onShowToast(res.error);
      }
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  };

  const runLiveScout = async () => {
    setScoutLoading(true);
    try {
      const res = await bridge.fetchLiveTenPlayerScout();
      setScoutResult(res);
      if (!res.ok && res.error) {
        onShowToast(res.error);
      }
    } finally {
      setScoutLoading(false);
    }
  };

  useEffect(() => {
    if (initialTarget?.mode === 'scout') {
      setSubMode('scout');
      void runLiveScout();
      return;
    }
    const q = initialTarget?.query || '';
    setSubMode('player');
    setActiveQuery(q);
    setQueryInput(initialTarget?.displayLabel || (q.startsWith('puuid:') ? '' : q));
    void runLookup(q);
  }, [initialTarget?.nonce]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setSubMode('player');
    setActiveQuery(queryInput.trim());
    void runLookup(queryInput.trim());
  };

  const handleJumpToPlayer = (puuid: string, riotId: string) => {
    setSubMode('player');
    setQueryInput(riotId);
    const q = puuid && !puuid.startsWith('demo-') && !puuid.startsWith('sim-') ? `puuid:${puuid}` : riotId;
    setActiveQuery(q);
    void runLookup(q);
  };

  const handleToggleMayhem = (only: boolean) => {
    setMayhemOnly(only);
    void runLookup(activeQuery, { mayhemOnly: only });
  };

  const channelBadge = (ch?: 'sgp' | 'lcu' | 'demo', serverName?: string) => {
    if (ch === 'sgp') {
      return (
        <span className="tag-chip good">
          国服 SGP 增强通道{serverName ? ` · ${serverName}` : ''}
        </span>
      );
    }
    if (ch === 'lcu') {
      return <span className="tag-chip accent">LCU 本机通道{serverName ? ` · ${serverName}` : ''}</span>;
    }
    return <span className="tag-chip">模拟演示数据（连上国服客户端后自动查真战绩）</span>;
  };

  const renderMatchCard = (match: DetailedMatch) => {
    const me = match.me;
    const champ = db.championByKey.get(me.championId);
    const expanded = expandedGameId === match.gameId;
    const dpm = Math.round(me.damageDealt / Math.max(1, match.gameDurationSec / 60));
    const kdaNum = ((me.kills + me.assists) / Math.max(1, me.deaths)).toFixed(2);
    const maxDmg = Math.max(
      1,
      ...match.participants.map((p) => p.damageDealt)
    );
    const blueTeam = match.participants.filter((p) => p.teamId === 100);
    const redTeam = match.participants.filter((p) => p.teamId !== 100);

    return (
      <div
        key={match.gameId}
        className="panel"
        style={{
          padding: '12px 14px',
          borderLeft: `3px solid ${me.win ? 'var(--emerald)' : 'var(--coral)'}`,
        }}
      >
        <div
          style={{ cursor: 'pointer' }}
          onClick={() => setExpandedGameId(expanded ? null : match.gameId)}
        >
          <div className="row-wrap" style={{ justifyContent: 'space-between', gap: 12 }}>
            <div className="row" style={{ gap: 11 }}>
              <SafeIcon src={champ?.iconUrl} alt={champ?.name || '英雄'} className="champ-avatar" />
              <div>
                <div className="row-wrap" style={{ gap: 7 }}>
                  <span style={{ fontSize: 14.5, fontWeight: 700 }}>{champ?.name || `#${me.championId}`}</span>
                  <span className={`tag-chip ${me.win ? 'good' : 'warn'}`}>
                    {me.win ? '胜利' : '失利'}
                  </span>
                  <span className={`tag-chip ${match.isMayhem ? 'accent' : ''}`}>
                    {match.queueName}
                  </span>
                  <span className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                    {Math.round(match.gameDurationSec / 60)}分钟 · {formatRelativeTime(match.gameCreation)}
                  </span>
                </div>
                <div className="row-wrap mono" style={{ gap: 10, marginTop: 5, fontSize: 12.5 }}>
                  <span>
                    <strong style={{ color: 'var(--text-primary)' }}>
                      {me.kills}/{me.deaths}/{me.assists}
                    </strong>{' '}
                    <span style={{ color: 'var(--text-muted)' }}>({kdaNum})</span>
                  </span>
                  <span style={{ color: 'var(--gold-bright)' }}>
                    伤害 {Math.round(me.damageDealt / 1000)}k（DPM {dpm}）
                  </span>
                  <span style={{ color: 'var(--text-secondary)' }}>
                    承伤 {Math.round(me.damageTaken / 1000)}k
                  </span>
                </div>
              </div>
            </div>

            <div className="row" style={{ gap: 10 }}>
              <div className="row" style={{ gap: 4 }}>
                {me.itemIds.slice(0, 6).map((id, i) => {
                  const item = db.itemById.get(id);
                  return (
                    <SafeIcon
                      key={`${id}-${i}`}
                      src={item?.iconUrl}
                      alt={item?.name || id}
                      className="item-icon sm"
                    />
                  );
                })}
              </div>
              <span style={{ color: 'var(--text-muted)', display: 'flex' }}>
                {expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
              </span>
            </div>
          </div>

          {/* Picked Augments Row */}
          {me.augmentIds.length > 0 && (
            <div className="row-wrap" style={{ gap: 6, marginTop: 9 }}>
              <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>本局海克斯：</span>
              {me.augmentIds.map((augId) => {
                const aug = db.augmentById.get(augId);
                if (!aug) {
                  return (
                    <span key={augId} className="tag-chip mono">
                      符文 #{augId}
                    </span>
                  );
                }
                return (
                  <span
                    key={augId}
                    className="row"
                    style={{
                      gap: 5,
                      padding: '2px 7px',
                      borderRadius: 5,
                      background: 'var(--bg-inset)',
                      border: '1px solid var(--border-subtle)',
                      fontSize: 11.5,
                    }}
                  >
                    <SafeIcon src={aug.iconUrl} alt={aug.name} className="item-icon sm" />
                    <span>{aug.name}</span>
                    <RarityBadge rarity={aug.rarity} />
                  </span>
                );
              })}
            </div>
          )}
        </div>

        {/* Expanded Full 10-Player Scoreboard */}
        {expanded && match.participants.length > 1 && (
          <div
            style={{
              marginTop: 12,
              paddingTop: 12,
              borderTop: '1px solid var(--border-subtle)',
            }}
            className="grid-2"
          >
            {[
              { title: '蓝方阵营', list: blueTeam, color: 'var(--teal)' },
              { title: '红方阵营', list: redTeam, color: 'var(--coral)' },
            ].map((team) => (
              <div key={team.title} className="stack" style={{ gap: 6 }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: team.color }}>
                  {team.title}（{team.list[0]?.win ? '胜方' : '败方'}）
                </div>
                {team.list.map((p, idx) => {
                  const pc = db.championByKey.get(p.championId);
                  const dmgPct = Math.round((p.damageDealt / maxDmg) * 100);
                  const isTarget = p.puuid === me.puuid;
                  return (
                    <div
                      key={`${p.puuid}-${idx}`}
                      className="build-item-row"
                      style={{
                        flexDirection: 'column',
                        alignItems: 'stretch',
                        gap: 5,
                        border: isTarget ? '1px solid var(--border-gold)' : '1px solid transparent',
                      }}
                    >
                      <div className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
                        <div className="row" style={{ gap: 7, minWidth: 0 }}>
                          <SafeIcon src={pc?.iconUrl} alt={pc?.name || ''} className="champ-avatar sm" />
                          <button
                            style={{
                              fontSize: 12.5,
                              fontWeight: isTarget ? 700 : 600,
                              color: isTarget ? 'var(--gold-bright)' : 'var(--text-primary)',
                              textAlign: 'left',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                            title="点击直接查询该玩家历史战绩"
                            onClick={() => handleJumpToPlayer(p.puuid, p.riotId)}
                          >
                            {p.riotId}
                          </button>
                        </div>
                        <span className="mono" style={{ fontSize: 12, flexShrink: 0 }}>
                          {p.kills}/{p.deaths}/{p.assists}
                        </span>
                      </div>

                      <div className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
                        <div style={{ flex: 1 }}>
                          <div style={{ height: 4, borderRadius: 2, background: 'rgba(255,255,255,0.07)' }}>
                            <div
                              style={{
                                width: `${dmgPct}%`,
                                height: '100%',
                                borderRadius: 2,
                                background: isTarget ? 'var(--gold)' : team.color,
                              }}
                            />
                          </div>
                        </div>
                        <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                          {Math.round(p.damageDealt / 1000)}k
                        </span>
                        <div className="row" style={{ gap: 3 }}>
                          {p.itemIds.slice(0, 6).map((id, j) => {
                            const item = db.itemById.get(id);
                            return (
                              <SafeIcon
                                key={`${id}-${j}`}
                                src={item?.iconUrl}
                                alt={item?.name || id}
                                className="item-icon sm"
                              />
                            );
                          })}
                        </div>
                      </div>

                      {p.augmentIds.length > 0 && (
                        <div className="row-wrap" style={{ gap: 4 }}>
                          {p.augmentIds.map((aid) => {
                            const a = db.augmentById.get(aid);
                            return (
                              <span key={aid} className="tag-chip" style={{ fontSize: 10.5, padding: '1px 5px' }}>
                                {a?.name || `#${aid}`}
                              </span>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="stack">
      {/* Top Search & Mode Switcher */}
      <div className="panel" style={{ padding: '14px 16px' }}>
        <div className="row-wrap" style={{ justifyContent: 'space-between', gap: 12, marginBottom: 12 }}>
          <div className="segmented">
            <button
              className={subMode === 'player' ? 'active' : ''}
              onClick={() => setSubMode('player')}
            >
              <User size={13} style={{ marginRight: 5, verticalAlign: '-2px' }} />
              查自己 / 搜别人战绩
            </button>
            <button
              className={subMode === 'scout' ? 'active' : ''}
              onClick={() => {
                setSubMode('scout');
                if (!scoutResult) void runLiveScout();
              }}
            >
              <Users size={13} style={{ marginRight: 5, verticalAlign: '-2px' }} />
              本局敌我 10 人实时战绩
            </button>
          </div>

          {channelBadge(
            subMode === 'scout' ? scoutResult?.channel : result?.channel,
            result?.serverName
          )}
        </div>

        {subMode === 'player' && (
          <>
            <form onSubmit={handleSearchSubmit} className="row-wrap" style={{ gap: 8 }}>
              <div style={{ position: 'relative', flex: 1, minWidth: 260 }}>
                <Search
                  size={14}
                  style={{ position: 'absolute', left: 10, top: 10, color: 'var(--text-muted)' }}
                />
                <input
                  className="input-field"
                  style={{ width: '100%', paddingLeft: 30 }}
                  placeholder="输入同大区玩家「游戏名#标签」查别人战绩（例如：玩家名#12345），留空查自己..."
                  value={queryInput}
                  onChange={(e) => setQueryInput(e.target.value)}
                />
              </div>
              <button type="submit" className="btn btn-primary btn-sm" disabled={loading}>
                {loading ? <RefreshCw size={14} className="spin" /> : <Search size={14} />}
                查询战绩
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={loading}
                onClick={() => {
                  setQueryInput('');
                  setActiveQuery('');
                  void runLookup('');
                }}
              >
                <User size={14} />
                查我自己
              </button>
              <div className="segmented">
                <button
                  type="button"
                  className={!mayhemOnly ? 'active' : ''}
                  onClick={() => handleToggleMayhem(false)}
                >
                  全部模式
                </button>
                <button
                  type="button"
                  className={mayhemOnly ? 'active' : ''}
                  onClick={() => handleToggleMayhem(true)}
                >
                  仅看海克斯大乱斗
                </button>
              </div>
            </form>

            {recentSearches.length > 0 && (
              <div className="row-wrap" style={{ gap: 6, marginTop: 10 }}>
                <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>最近查询：</span>
                {recentSearches.map((name) => (
                  <button
                    key={name}
                    className="tag-chip"
                    style={{ cursor: 'pointer' }}
                    onClick={() => {
                      setQueryInput(name);
                      setActiveQuery(name);
                      void runLookup(name);
                    }}
                  >
                    {name}
                  </button>
                ))}
              </div>
            )}
          </>
        )}

        {subMode === 'scout' && (
          <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
            <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
              进入选人或对局载入后，通过国服 SGP / LCU 自动批量拉取当前对局双方 10 名玩家的近期海克斯大乱斗战绩与连胜状态；点击任意玩家可直达完整战绩。
            </div>
            <button
              className="btn btn-primary btn-sm"
              onClick={runLiveScout}
              disabled={scoutLoading}
            >
              <RefreshCw size={14} className={scoutLoading ? 'spin' : undefined} />
              {scoutLoading ? '正在扫描 10 人战绩...' : '立即扫描本局 10 人'}
            </button>
          </div>
        )}
      </div>

      {/* ===== Mode A: Player Match History ===== */}
      {subMode === 'player' && (
        <>
          {loading && !result && (
            <div className="panel" style={{ textAlign: 'center', padding: '28px 16px', color: 'var(--text-secondary)' }}>
              正在通过国服 SGP / LCU 通道拉取战绩...
            </div>
          )}

          {result && !result.ok && (
            <div className="panel" style={{ borderColor: 'rgba(245, 158, 11, 0.35)' }}>
              <div style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--amber)', marginBottom: 4 }}>
                查询提示
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>{result.error}</div>
            </div>
          )}

          {result?.ok && result.summoner && result.stats && (
            <div className="grid-main-aside">
              {/* Left: Summoner Banner + Expandable Match List */}
              <div className="stack">
                <div className="panel">
                  <div className="row-wrap" style={{ justifyContent: 'space-between', gap: 14 }}>
                    <div className="row" style={{ gap: 13 }}>
                      <SafeIcon
                        src={`https://ddragon.leagueoflegends.com/cdn/${db.meta.patch}/img/profileicon/${result.summoner.profileIconId}.png`}
                        alt={result.summoner.gameName}
                        className="champ-avatar lg"
                      />
                      <div>
                        <div className="row-wrap" style={{ gap: 8 }}>
                          <span style={{ fontSize: 18, fontWeight: 800 }}>
                            {result.summoner.gameName}
                          </span>
                          {result.summoner.tagLine && (
                            <span className="mono" style={{ fontSize: 13.5, color: 'var(--text-muted)' }}>
                              #{result.summoner.tagLine}
                            </span>
                          )}
                          {result.summoner.summonerLevel > 0 && (
                            <span className="tag-chip mono">Lv.{result.summoner.summonerLevel}</span>
                          )}
                          {result.summoner.soloRank && (
                            <span className="tag-chip accent">单双排 {result.summoner.soloRank}</span>
                          )}
                          {result.summoner.flexRank && (
                            <span className="tag-chip">灵活 {result.summoner.flexRank}</span>
                          )}
                        </div>
                        <div className="row-wrap mono" style={{ gap: 12, marginTop: 6, fontSize: 12.5 }}>
                          <span>
                            近 {result.stats.totalGames} 场{' '}
                            <strong
                              style={{
                                color: result.stats.winRate >= 50 ? 'var(--emerald)' : 'var(--amber)',
                              }}
                            >
                              {result.stats.winRate}% 胜率
                            </strong>
                          </span>
                          <span>均 KDA {result.stats.avgKda}</span>
                          <span>均 DPM {result.stats.avgDpm}</span>
                          {result.stats.streak >= 2 && (
                            <span className="tag-chip good">{result.stats.streak} 连胜中</span>
                          )}
                          {result.stats.streak <= -2 && (
                            <span className="tag-chip warn">{Math.abs(result.stats.streak)} 连败</span>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {result.matches.length === 0 ? (
                  <div className="panel" style={{ textAlign: 'center', padding: '28px 16px', color: 'var(--text-secondary)' }}>
                    {mayhemOnly
                      ? '最近拉取的对局中暂无海克斯大乱斗场次，可切换「全部模式」查看其他模式战绩。'
                      : '暂未查到公开对局记录（可能对方开启了战绩隐藏或近期未对局）。'}
                  </div>
                ) : (
                  <div className="stack" style={{ gap: 10 }}>
                    {result.matches.map(renderMatchCard)}
                    {result.hasMore && (
                      <button
                        className="btn btn-secondary"
                        disabled={loadingMore}
                        onClick={() =>
                          runLookup(activeQuery, {
                            appendStart: nextOffset,
                          })
                        }
                      >
                        {loadingMore ? '正在翻页加载...' : '加载更多历史对局'}
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Right: Favorite Champions & Top Picked Augments */}
              <div className="stack">
                <div className="panel">
                  <div className="panel-header">
                    <div className="panel-title">近期常用英雄</div>
                  </div>
                  <div className="stack" style={{ gap: 7 }}>
                    {result.stats.topChampions.map((tc) => {
                      const c = db.championByKey.get(tc.championId);
                      return (
                        <div key={tc.championId} className="list-row" style={{ padding: '7px 10px' }}>
                          <SafeIcon src={c?.iconUrl} alt={c?.name || ''} className="champ-avatar sm" />
                          <div style={{ flex: 1, fontSize: 13, fontWeight: 600 }}>
                            {c?.name || `#${tc.championId}`}
                          </div>
                          <span className="mono" style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                            {tc.games}场
                          </span>
                          <span
                            className="mono"
                            style={{
                              fontSize: 12.5,
                              fontWeight: 700,
                              color: tc.winRate >= 50 ? 'var(--emerald)' : 'var(--amber)',
                            }}
                          >
                            {tc.winRate}%
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="panel">
                  <div className="panel-header">
                    <div className="panel-title">常选海克斯符文胜率</div>
                  </div>
                  {result.stats.topAugments.length === 0 ? (
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                      当前所查场次不含海克斯强化符文记录
                    </div>
                  ) : (
                    <div className="stack" style={{ gap: 7 }}>
                      {result.stats.topAugments.map((ta) => {
                        const aug = db.augmentById.get(ta.augmentId);
                        if (!aug) return null;
                        return (
                          <div key={ta.augmentId} className="list-row" style={{ padding: '7px 10px' }}>
                            <SafeIcon src={aug.iconUrl} alt={aug.name} className="item-icon sm" />
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div className="row" style={{ gap: 5 }}>
                                <span style={{ fontSize: 12.5, fontWeight: 600 }}>{aug.name}</span>
                                <RarityBadge rarity={aug.rarity} />
                              </div>
                            </div>
                            <span className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                              {ta.games}场
                            </span>
                            <span
                              className="mono"
                              style={{
                                fontSize: 12.5,
                                fontWeight: 700,
                                color: ta.winRate >= 50 ? 'var(--emerald)' : 'var(--amber)',
                              }}
                            >
                              {ta.winRate}%
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {/* ===== Mode B: Live 10-Player Scout ===== */}
      {subMode === 'scout' && scoutLoading && !scoutResult && (
        <div className="panel" style={{ textAlign: 'center', padding: '28px 16px', color: 'var(--text-secondary)' }}>
          正在并发拉取本局敌我 10 名玩家的近期战绩...
        </div>
      )}

      {subMode === 'scout' && scoutResult && (
        <>
          {!scoutResult.ok ? (
            <div className="panel" style={{ borderColor: 'rgba(245, 158, 11, 0.35)' }}>
              <div style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--amber)', marginBottom: 4 }}>
                暂未获取到当前对局 10 人名单
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>{scoutResult.error}</div>
            </div>
          ) : (
            <div className="grid-2">
              {[
                { title: '己方阵容（5 人）', list: scoutResult.allies, color: 'var(--teal)' },
                { title: '敌方阵容（5 人）', list: scoutResult.enemies, color: 'var(--coral)' },
              ].map((side) => (
                <div key={side.title} className="panel">
                  <div className="panel-header">
                    <div className="panel-title" style={{ color: side.color }}>
                      <Swords size={16} />
                      {side.title}
                    </div>
                    <span className="panel-subtitle">点击名字直查完整战绩</span>
                  </div>
                  <div className="stack" style={{ gap: 9 }}>
                    {side.list.length === 0 ? (
                      <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                        选人阶段仅可见己方队伍，进入载入画面后自动拉取敌方 5 人。
                      </div>
                    ) : (
                      side.list.map((p) => {
                        const c = db.championByKey.get(p.championId);
                        return (
                          <div key={p.puuid} className="list-row" style={{ alignItems: 'flex-start' }}>
                            <SafeIcon src={c?.iconUrl} alt={c?.name || ''} className="champ-avatar" />
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div className="row-wrap" style={{ justifyContent: 'space-between', gap: 6 }}>
                                <button
                                  style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--text-primary)' }}
                                  onClick={() => handleJumpToPlayer(p.puuid, p.riotId)}
                                >
                                  {p.riotId}
                                </button>
                                <span
                                  className={`tag-chip ${
                                    p.streak >= 3 || p.recentWinRate >= 65
                                      ? 'good'
                                      : p.streak <= -3 || p.recentWinRate <= 35
                                        ? 'warn'
                                        : ''
                                  }`}
                                >
                                  {p.badge}
                                </span>
                              </div>
                              <div
                                className="row-wrap mono"
                                style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 4, gap: 10 }}
                              >
                                <span>
                                  近 {p.recentGames} 场{' '}
                                  <strong style={{ color: p.recentWinRate >= 55 ? 'var(--emerald)' : 'var(--text-primary)' }}>
                                    {p.recentWinRate}%
                                  </strong>
                                </span>
                                {p.mayhemGames > 0 && (
                                  <span style={{ color: 'var(--gold-bright)' }}>
                                    海斗 {p.mayhemGames}场 {p.mayhemWinRate}%
                                  </span>
                                )}
                                <span>KDA {p.avgKda}</span>
                              </div>
                              {p.topChampionIds.length > 0 && (
                                <div className="row" style={{ gap: 4, marginTop: 5 }}>
                                  <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>常用：</span>
                                  {p.topChampionIds.map((cid) => {
                                    const tc = db.championByKey.get(cid);
                                    return (
                                      <SafeIcon
                                        key={cid}
                                        src={tc?.iconUrl}
                                        alt={tc?.name || ''}
                                        className="champ-avatar sm"
                                      />
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
};
