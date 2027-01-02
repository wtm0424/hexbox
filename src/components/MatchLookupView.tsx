import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Award,
  ChevronDown,
  ChevronUp,
  Copy,
  CreditCard,
  Download,
  RefreshCw,
  Search,
  Send,
  SlidersHorizontal,
  Swords,
  Users,
  X,
} from 'lucide-react';
import type { GameDatabase } from '../data/database';
import {
  buildHorseChatLines,
  evaluateHorseMatchup,
} from '../engine/horseEngine';
import {
  computeComprehensivePlayerReport,
  type MatchDerivedMetrics,
} from '../engine/matchAnalytics';
import { analyzePostMatch } from '../engine/postMatchEngine';
import { renderScoreCardDataUrl } from '../engine/scoreCardCanvas';
import type {
  DetailedMatch,
  HexPilotAPI,
  HorseChatPreferences,
  HorseTierRuleConfig,
  LiveTenPlayerScoutResult,
  PlayerMatchLookupResult,
  PostMatchRecord,
} from '../types/game';
import { RarityBadge, SafeIcon, TierBadge } from './Badges';

export interface LookupNavigationTarget {
  mode: 'player' | 'scout';
  query?: string;
  displayLabel?: string;
  nonce: number;
}

interface PlayerTabItem {
  key: string; // '' for self, or query string
  label: string;
  profileIconId?: number;
  isSelf?: boolean;
}

interface Props {
  db: GameDatabase;
  bridge: HexPilotAPI;
  initialTarget?: LookupNavigationTarget;
  theme: 'light' | 'dark';
  horseChatPrefs?: HorseChatPreferences;
  horseRules?: HorseTierRuleConfig;
  strictReadOnlyMode?: boolean;
  onShowToast: (msg: string) => void;
}

const EXTRA_SPELL_NAMES: Record<number, { file: string; name: string }> = {
  11: { file: 'SummonerSmite', name: '惩戒' },
  12: { file: 'SummonerTeleport', name: '传送' },
  39: { file: 'SummonerSnowURFSnowball_Mark', name: '标记' },
};

function formatWan(n: number): string {
  if (n <= 0) return '0';
  if (n >= 10000) return `${(n / 10000).toFixed(1)}万`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(Math.round(n));
}

function formatDateTimeShort(ms: number): string {
  const d = new Date(ms);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${mi}`;
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function getSpellInfo(
  spellId: number,
  db: GameDatabase
): { name: string; iconUrl: string } | null {
  if (!spellId) return null;
  const known = db.summonerByKey.get(spellId);
  if (known) return { name: known.name, iconUrl: known.iconUrl };
  const extra = EXTRA_SPELL_NAMES[spellId];
  if (extra) {
    return {
      name: extra.name,
      iconUrl: `https://ddragon.leagueoflegends.com/cdn/${db.meta.patch}/img/spell/${extra.file}.png`,
    };
  }
  return null;
}

export const MatchLookupView: React.FC<Props> = ({
  db,
  bridge,
  initialTarget,
  theme,
  horseChatPrefs,
  horseRules,
  strictReadOnlyMode = false,
  onShowToast,
}) => {
  const [subMode, setSubMode] = useState<'player' | 'scout'>(initialTarget?.mode || 'player');
  const [innerTab, setInnerTab] = useState<'matches' | 'career'>('matches');

  const [queryInput, setQueryInput] = useState(
    initialTarget?.displayLabel ||
      (initialTarget?.query?.startsWith('puuid:') ? '' : initialTarget?.query || '')
  );
  const [activeQuery, setActiveQuery] = useState(initialTarget?.query || '');
  const [openTabs, setOpenTabs] = useState<PlayerTabItem[]>([
    { key: '', label: '我的战绩', isSelf: true },
  ]);

  // Filters
  const [selectedChampId, setSelectedChampId] = useState<number | 'all'>('all');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [mayhemOnly, setMayhemOnly] = useState(false);
  const [hideRemakes, setHideRemakes] = useState(false);
  const [resultFilter, setResultFilter] = useState<'all' | 'win' | 'loss'>('all');

  const [nextOffset, setNextOffset] = useState(30);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [result, setResult] = useState<PlayerMatchLookupResult | null>(null);
  const [expandedGameId, setExpandedGameId] = useState<string | null>(null);

  // Live 10-player scout
  const [scoutLoading, setScoutLoading] = useState(false);
  const [scoutResult, setScoutResult] = useState<LiveTenPlayerScoutResult | null>(null);
  const [sendingScoutChat, setSendingScoutChat] = useState(false);

  // Monotonic request IDs prevent slower earlier responses from clobbering newer tab/search results
  const lookupReqIdRef = useRef(0);
  const scoutReqIdRef = useRef(0);

  // PNG Score Card modal
  const [scoreCardLoading, setScoreCardLoading] = useState(false);
  const [scoreCardUrl, setScoreCardUrl] = useState<string | null>(null);

  const upsertTab = (item: PlayerTabItem) => {
    setOpenTabs((prev) => {
      const exists = prev.find((t) => t.key === item.key);
      if (exists) {
        return prev.map((t) => (t.key === item.key ? { ...t, ...item } : t));
      }
      const next = [...prev, item];
      if (next.length > 6) {
        // Always keep self tab at index 0
        return [next[0], ...next.slice(-5)];
      }
      return next;
    });
  };

  const runLookup = async (
    targetQuery: string,
    opts?: { mayhemOnly?: boolean; appendStart?: number }
  ) => {
    const reqId = ++lookupReqIdRef.current;
    const onlyMayhem = opts?.mayhemOnly ?? mayhemOnly;
    const isAppend = typeof opts?.appendStart === 'number' && opts.appendStart > 0;
    const startIdx = opts?.appendStart ?? 0;
    const pageStep = onlyMayhem ? 45 : 30;
    if (isAppend) setLoadingMore(true);
    else setLoading(true);

    try {
      const res = await bridge.lookupPlayerHistory({
        query: targetQuery,
        start: startIdx,
        count: 30,
        mayhemOnly: onlyMayhem,
      });

      if (lookupReqIdRef.current !== reqId) return;

      setNextOffset(startIdx + pageStep);

      if (isAppend && res.ok) {
        setResult((prev) => {
          if (!prev?.ok) return res;
          const seen = new Set(prev.matches.map((m) => m.gameId));
          const merged = [...prev.matches, ...res.matches.filter((m) => !seen.has(m.gameId))];
          return {
            ...res,
            matches: merged,
          };
        });
      } else {
        setResult(res);
        setExpandedGameId(null);
        setSelectedChampId('all');
      }

      if (res.ok && res.summoner) {
        upsertTab({
          key: targetQuery,
          label: res.summoner.displayName,
          profileIconId: res.summoner.profileIconId,
          isSelf: targetQuery === '',
        });
        if (targetQuery.startsWith('puuid:')) {
          setQueryInput(res.summoner.displayName);
        }
      } else if (!res.ok && res.error) {
        onShowToast(res.error);
      }
    } finally {
      if (lookupReqIdRef.current === reqId) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
  };

  const runLiveScout = async (force = false) => {
    const reqId = ++scoutReqIdRef.current;
    setScoutLoading(true);
    try {
      const res = await bridge.fetchLiveTenPlayerScout({ force });
      if (scoutReqIdRef.current !== reqId) return;
      setScoutResult(res);
      if (!res.ok && res.error) {
        onShowToast(res.error);
      }
    } finally {
      if (scoutReqIdRef.current === reqId) {
        setScoutLoading(false);
      }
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

  const report = useMemo(() => {
    return computeComprehensivePlayerReport(result?.matches || []);
  }, [result?.matches]);

  const filteredMatches = useMemo(() => {
    const list = result?.matches || [];
    return list.filter((m) => {
      const metrics = report.perMatch[m.gameId];
      if (hideRemakes && (m.isRemake || metrics?.isRemake)) return false;
      if (mayhemOnly && !m.isMayhem) return false;
      if (selectedChampId !== 'all' && m.me.championId !== selectedChampId) return false;
      if (resultFilter === 'win' && (!m.me.win || m.isRemake || metrics?.isRemake)) return false;
      if (resultFilter === 'loss' && (m.me.win || m.isRemake || metrics?.isRemake)) return false;
      return true;
    });
  }, [result?.matches, report.perMatch, hideRemakes, mayhemOnly, selectedChampId, resultFilter]);

  const playedChampionsForSelect = useMemo(() => {
    const ids = new Set<number>();
    for (const m of result?.matches || []) {
      if (m.me.championId > 0) ids.add(m.me.championId);
    }
    return Array.from(ids)
      .map((id) => db.championByKey.get(id))
      .filter((c): c is NonNullable<typeof c> => Boolean(c));
  }, [result?.matches, db.championByKey]);

  const heroChamp = report.heroChampionId ? db.championByKey.get(report.heroChampionId) : null;
  const heroSplashUrl = heroChamp
    ? `https://ddragon.leagueoflegends.com/cdn/img/champion/splash/${heroChamp.id}_0.jpg`
    : undefined;

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = queryInput.trim();
    setSubMode('player');
    setInnerTab('matches');
    setActiveQuery(cleaned);
    void runLookup(cleaned);
  };

  const handleJumpToPlayer = (puuid: string, riotId: string) => {
    setSubMode('player');
    setInnerTab('matches');
    setQueryInput(riotId);
    const q =
      puuid && !puuid.startsWith('demo-') && !puuid.startsWith('sim-')
        ? `puuid:${puuid}`
        : riotId;
    setActiveQuery(q);
    void runLookup(q);
  };

  const handleSwitchPlayerTab = (tabKey: string, label: string) => {
    setSubMode('player');
    setActiveQuery(tabKey);
    setQueryInput(tabKey === '' ? '' : label);
    void runLookup(tabKey);
  };

  const handleClosePlayerTab = (tabKey: string) => {
    setOpenTabs((prev) => prev.filter((t) => t.key !== tabKey));
    if (activeQuery === tabKey) {
      setActiveQuery('');
      setQueryInput('');
      void runLookup('');
    }
  };

  const handleGenerateScoreCard = async () => {
    if (!result?.ok || !result.summoner) {
      onShowToast('请先加载玩家战绩后再生成查分卡');
      return;
    }
    setScoreCardLoading(true);
    try {
      const url = await renderScoreCardDataUrl({
        summoner: result.summoner,
        report,
        db,
        theme,
      });
      setScoreCardUrl(url);
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : '生成查分卡失败');
    } finally {
      setScoreCardLoading(false);
    }
  };

  const handleDownloadScoreCard = () => {
    if (!scoreCardUrl || !result?.summoner) return;
    const a = document.createElement('a');
    a.href = scoreCardUrl;
    a.download = `HexPilot-查分卡-${result.summoner.gameName}.png`;
    a.click();
    onShowToast('查分卡 PNG 图片已保存');
  };

  const handleCopyScoreCard = async () => {
    if (!scoreCardUrl) return;
    try {
      const res = await fetch(scoreCardUrl);
      const blob = await res.blob();
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      onShowToast('查分卡图片已复制到剪贴板，可直接 Ctrl+V 发给开黑队友');
    } catch {
      onShowToast('当前环境不支持直接复制图片，请点击「保存 PNG 图片」');
    }
  };

  const channelLabel = (ch?: 'sgp' | 'lcu' | 'demo') => {
    if (ch === 'sgp') return '国服 SGP 直连';
    if (ch === 'lcu') return 'LCU 本机通道';
    return '模拟演示数据';
  };

  const renderDenseMatchRow = (match: DetailedMatch) => {
    const me = match.me;
    const metrics: MatchDerivedMetrics | undefined = report.perMatch[match.gameId];
    const isRemake = Boolean(match.isRemake || metrics?.isRemake);
    const champ = db.championByKey.get(me.championId);
    const expanded = expandedGameId === match.gameId;

    const spell1 = getSpellInfo(me.spell1Id, db);
    const spell2 = getSpellInfo(me.spell2Id, db);

    const allyTeam = match.participants.filter((p) => p.teamId === me.teamId);
    const enemyTeam = match.participants.filter((p) => p.teamId !== me.teamId);
    const maxDmg = Math.max(1, ...match.participants.map((p) => p.damageDealt));

    const rowStateClass = isRemake ? 'remake' : me.win ? 'win' : 'loss';

    return (
      <div key={match.gameId} className={`mh-match-row ${rowStateClass}`}>
        <div
          className="mh-match-grid"
          onClick={() => setExpandedGameId(expanded ? null : match.gameId)}
        >
          {/* Col 1: Champion + Result + Badges + Mode/Time */}
          <div className="row" style={{ gap: 10, minWidth: 0 }}>
            <div className="mh-champ-wrap">
              <SafeIcon
                src={champ?.iconUrl}
                alt={champ?.name || '英雄'}
                className="champ-avatar"
              />
              {me.champLevel > 0 && <span className="mh-level-badge">{me.champLevel}</span>}
            </div>
            <div style={{ minWidth: 0 }}>
              <div className="row" style={{ gap: 5, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 13.5, fontWeight: 700, whiteSpace: 'nowrap' }}>
                  {champ?.name || `#${me.championId}`}
                </span>
                <span
                  style={{
                    fontSize: 11.5,
                    fontWeight: 700,
                    color: isRemake
                      ? 'var(--text-muted)'
                      : me.win
                        ? 'var(--emerald)'
                        : 'var(--coral)',
                  }}
                >
                  {isRemake ? '重开' : me.win ? '胜' : '负'}
                </span>
                {(metrics?.badges || []).map((b) => (
                  <span key={b.label} className={`mh-badge-chip ${b.tone}`}>
                    {b.label}
                  </span>
                ))}
              </div>
              <div
                style={{
                  fontSize: 11,
                  color: 'var(--text-muted)',
                  marginTop: 3,
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {match.queueName} · {formatDateTimeShort(match.gameCreation)} · 时长{' '}
                {formatDuration(match.gameDurationSec)}
              </div>
            </div>
          </div>

          {/* Col 2: Top row (2 Spells + Augments), Bottom row (6 Item slots) */}
          <div className="mh-build-stack">
            <div className="mh-build-line">
              {[spell1, spell2].map((sp, i) =>
                sp ? (
                  <SafeIcon
                    key={`sp-${i}`}
                    src={sp.iconUrl}
                    alt={sp.name}
                    className="mh-mini-spell"
                    title={`召唤师技能：${sp.name}`}
                  />
                ) : (
                  <span key={`sp-e-${i}`} className="mh-mini-spell" style={{ display: 'inline-block' }} />
                )
              )}
              {me.augmentIds.slice(0, 5).map((augId) => {
                const aug = db.augmentById.get(augId);
                return (
                  <SafeIcon
                    key={augId}
                    src={aug?.iconUrl}
                    alt={aug?.name || `#${augId}`}
                    className="mh-mini-aug"
                    title={aug ? `海克斯：${aug.name} — ${aug.description}` : `海克斯 #${augId}`}
                  />
                );
              })}
            </div>
            <div className="mh-build-line">
              {Array.from({ length: 6 }, (_, slotIdx) => {
                const itemId = me.itemIds[slotIdx];
                if (!itemId) return <span key={`empty-${slotIdx}`} className="mh-empty-slot" />;
                const item = db.itemById.get(itemId);
                const fallbackUrl = `https://ddragon.leagueoflegends.com/cdn/${db.meta.patch}/img/item/${itemId}.png`;
                return (
                  <SafeIcon
                    key={`${itemId}-${slotIdx}`}
                    src={item?.iconUrl || fallbackUrl}
                    alt={item?.name || itemId}
                    className="mh-mini-item"
                    title={item ? `${item.name} (${item.gold}G)` : `装备 #${itemId}`}
                  />
                );
              })}
            </div>
          </div>

          {/* Col 3: KDA & Kill Participation */}
          <div className="mh-cell-num">
            <div className="mh-metric-primary">
              {me.kills} / {me.deaths} / {me.assists}
            </div>
            <div className="mh-metric-sub">
              参团 {isRemake ? '—' : `${metrics?.killParticipation ?? 0}%`}
            </div>
          </div>

          {/* Col 4: Single-Match Score */}
          <div className="mh-cell-num">
            <span
              className={`mh-score-num ${
                metrics?.matchScore && metrics.matchScore >= 75 ? 'high' : ''
              }`}
            >
              {metrics?.matchScore !== null && metrics?.matchScore !== undefined
                ? metrics.matchScore.toFixed(1)
                : '—'}
            </span>
          </div>

          {/* Col 5: Output Share + Value */}
          <div className="mh-cell-num mh-hide-md">
            <div className="mh-metric-primary">
              {isRemake ? '—' : `${metrics?.damageShare ?? 0}%`}
            </div>
            <div className="mh-metric-sub">{formatWan(me.damageDealt)}</div>
          </div>

          {/* Col 6: Effective Tanked Damage Share + Value */}
          <div className="mh-cell-num mh-hide-md">
            <div className="mh-metric-primary">
              {isRemake ? '—' : `${metrics?.tankShare ?? 0}%`}
            </div>
            <div className="mh-metric-sub">{formatWan(metrics?.effectiveTaken ?? me.damageTaken)}</div>
          </div>

          {/* Col 7: Gold Share + Value */}
          <div className="mh-cell-num mh-hide-md">
            <div className="mh-metric-primary">
              {isRemake ? '—' : `${metrics?.goldShare ?? 0}%`}
            </div>
            <div className="mh-metric-sub">{formatWan(me.goldEarned)}</div>
          </div>

          {/* Col 8: Ally 5 Compact Roster */}
          <div className="mh-roster-col mh-hide-md">
            {isRemake && allyTeam.length <= 1 ? (
              <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>—</span>
            ) : (
              allyTeam.slice(0, 5).map((p, idx) => {
                const pc = db.championByKey.get(p.championId);
                const isSelf = p.puuid === me.puuid || p.riotId === me.riotId;
                const shortName = p.riotId.split('#')[0] || p.riotId;
                return (
                  <button
                    key={`a-${p.puuid}-${idx}`}
                    className={`mh-roster-player ${isSelf ? 'self' : ''}`}
                    title={`${p.riotId} · ${pc?.name || '英雄'}（点击查战绩）`}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleJumpToPlayer(p.puuid, p.riotId);
                    }}
                  >
                    <SafeIcon src={pc?.iconUrl} alt={pc?.name || ''} className="mh-roster-icon" />
                    <span className="mh-roster-name">{shortName}</span>
                  </button>
                );
              })
            )}
          </div>

          {/* Col 9: Enemy 5 Compact Roster */}
          <div className="mh-roster-col mh-hide-md">
            {enemyTeam.length === 0 ? (
              <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>—</span>
            ) : (
              enemyTeam.slice(0, 5).map((p, idx) => {
                const pc = db.championByKey.get(p.championId);
                const shortName = p.riotId.split('#')[0] || p.riotId;
                return (
                  <button
                    key={`e-${p.puuid}-${idx}`}
                    className="mh-roster-player"
                    title={`${p.riotId} · ${pc?.name || '英雄'}（点击查战绩）`}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleJumpToPlayer(p.puuid, p.riotId);
                    }}
                  >
                    <SafeIcon src={pc?.iconUrl} alt={pc?.name || ''} className="mh-roster-icon" />
                    <span className="mh-roster-name">{shortName}</span>
                  </button>
                );
              })
            )}
          </div>

          {/* Col 10: Expand Chevron */}
          <div style={{ color: 'var(--text-muted)', display: 'flex', justifyContent: 'center' }}>
            {expanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
          </div>
        </div>

        {/* Expanded Full 10-Player Detail Drawer */}
        {expanded && (() => {
          const postRecord: PostMatchRecord = {
            id: match.gameId,
            timestamp: new Date(match.gameCreation).toISOString(),
            patch: db.meta.patch,
            championId: me.championId,
            win: me.win,
            kills: me.kills,
            deaths: me.deaths,
            assists: me.assists,
            damageDealt: me.damageDealt,
            damageTaken: me.damageTaken,
            healingDone: me.healingDone,
            goldEarned: me.goldEarned,
            durationSec: match.gameDurationSec,
            pickedAugmentIds: me.augmentIds,
            itemIds: me.itemIds,
            allyChampionIds: allyTeam.map((p) => p.championId),
            enemyChampionIds: enemyTeam.map((p) => p.championId),
          };
          const review = !isRemake ? analyzePostMatch(postRecord, db) : null;

          return (
          <div className="mh-expanded-detail">
            {/* Merged Post-Match Review Highlights & Suggestions */}
            {review && (
              <div
                style={{
                  padding: '10px 12px',
                  borderRadius: 8,
                  background: 'var(--bg-surface)',
                  border: '1px solid var(--border-subtle)',
                  marginBottom: 12,
                }}
              >
                <div className="row-wrap" style={{ justifyContent: 'space-between', gap: 8, marginBottom: 8 }}>
                  <div className="row" style={{ gap: 7 }}>
                    <Award size={15} color="var(--gold)" />
                    <span style={{ fontSize: 12.5, fontWeight: 700 }}>本局复盘点评</span>
                    <TierBadge tier={review.grade} />
                  </div>
                  <div className="row-wrap mono" style={{ gap: 8, fontSize: 11.5, color: 'var(--text-secondary)' }}>
                    <span>DPM {review.dpm}</span>
                    <span>伤害经济比 {review.goldEfficiency}</span>
                    <span>评分 {review.score}</span>
                  </div>
                </div>
                <div className="grid-2" style={{ gap: 8 }}>
                  <div className="stack" style={{ gap: 5 }}>
                    {review.highlights.map((h, i) => (
                      <div key={i} className="augment-reason" style={{ padding: '6px 9px', fontSize: 12 }}>
                        {h}
                      </div>
                    ))}
                  </div>
                  <div className="stack" style={{ gap: 5 }}>
                    {review.suggestions.map((s, i) => (
                      <div
                        key={i}
                        style={{
                          fontSize: 12,
                          color: 'var(--amber)',
                          background: 'var(--amber-soft)',
                          padding: '6px 9px',
                          borderRadius: 6,
                          lineHeight: 1.45,
                        }}
                      >
                        建议：{s}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* Full Augment Pills for Target Player */}
            {me.augmentIds.length > 0 && (
              <div className="row-wrap" style={{ gap: 6, marginBottom: 12 }}>
                <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>本局海克斯符文：</span>
                {me.augmentIds.map((augId) => {
                  const aug = db.augmentById.get(augId);
                  return (
                    <span
                      key={augId}
                      className="row"
                      style={{
                        gap: 5,
                        padding: '2px 8px',
                        borderRadius: 5,
                        background: 'var(--bg-surface)',
                        border: '1px solid var(--border-subtle)',
                        fontSize: 11.5,
                      }}
                    >
                      <SafeIcon src={aug?.iconUrl} alt={aug?.name || ''} className="mh-mini-aug" />
                      <span>{aug?.name || `#${augId}`}</span>
                      {aug && <RarityBadge rarity={aug.rarity} />}
                    </span>
                  );
                })}
              </div>
            )}

            {match.participants.length > 1 ? (
              <div className="grid-2" style={{ gap: 12 }}>
                {[
                  { title: '我方阵营', list: allyTeam, color: 'var(--teal)' },
                  { title: '敌方阵营', list: enemyTeam, color: 'var(--coral)' },
                ].map((side) => (
                  <div key={side.title} className="stack" style={{ gap: 6 }}>
                    <div style={{ fontSize: 12, fontWeight: 700, color: side.color }}>
                      {side.title}（{side.list[0]?.win ? '胜方' : '败方'}）
                    </div>
                    {side.list.map((p, idx) => {
                      const pc = db.championByKey.get(p.championId);
                      const dmgPct = Math.round((p.damageDealt / maxDmg) * 100);
                      const isTarget = p.puuid === me.puuid || p.riotId === me.riotId;
                      return (
                        <div
                          key={`${p.puuid}-${idx}`}
                          style={{
                            padding: '7px 9px',
                            borderRadius: 7,
                            background: 'var(--bg-surface)',
                            border: isTarget
                              ? '1px solid var(--border-gold)'
                              : '1px solid var(--border-subtle)',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 5,
                          }}
                        >
                          <div className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
                            <div className="row" style={{ gap: 7, minWidth: 0 }}>
                              <SafeIcon
                                src={pc?.iconUrl}
                                alt={pc?.name || ''}
                                className="champ-avatar xs"
                              />
                              <button
                                style={{
                                  fontSize: 12.5,
                                  fontWeight: isTarget ? 700 : 600,
                                  color: isTarget ? 'var(--gold-bright)' : 'var(--text-primary)',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                }}
                                title="点击直查该玩家战绩"
                                onClick={() => handleJumpToPlayer(p.puuid, p.riotId)}
                              >
                                {p.riotId}
                              </button>
                            </div>
                            <span className="mono" style={{ fontSize: 12, flexShrink: 0 }}>
                              {p.kills}/{p.deaths}/{p.assists}
                            </span>
                          </div>

                          <div className="row" style={{ gap: 8 }}>
                            <div style={{ flex: 1 }}>
                              <div
                                style={{
                                  height: 4,
                                  borderRadius: 2,
                                  background: 'var(--bg-elevated)',
                                }}
                              >
                                <div
                                  style={{
                                    width: `${dmgPct}%`,
                                    height: '100%',
                                    borderRadius: 2,
                                    background: isTarget ? 'var(--gold)' : side.color,
                                  }}
                                />
                              </div>
                            </div>
                            <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                              {formatWan(p.damageDealt)}
                            </span>
                            <div className="row" style={{ gap: 3 }}>
                              {p.itemIds.slice(0, 6).map((id, j) => {
                                const item = db.itemById.get(id);
                                return (
                                  <SafeIcon
                                    key={`${id}-${j}`}
                                    src={
                                      item?.iconUrl ||
                                      `https://ddragon.leagueoflegends.com/cdn/${db.meta.patch}/img/item/${id}.png`
                                    }
                                    alt={item?.name || id}
                                    className="mh-mini-item"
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
                                  <span
                                    key={aid}
                                    className="tag-chip"
                                    style={{ fontSize: 10.5, padding: '1px 5px' }}
                                  >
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
            ) : (
              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                本局为快速重开或简略场次，无完整 10 人结算面板。
              </div>
            )}
          </div>
          );
        })()}
      </div>
    );
  };

  return (
    <div className="mh-page">
      {/* ===== Top Editorial Summary Banner ===== */}
      <section className="mh-banner">
        {heroSplashUrl && (
          <div
            className="mh-banner-splash"
            style={{ backgroundImage: `url("${heroSplashUrl}")` }}
          />
        )}

        <div className="mh-banner-top">
          <div className="mh-banner-heading">
            <span className="mh-banner-title">
              {subMode === 'scout' ? '本局敌我 10 人实时战绩' : '本期战绩'}
            </span>
            {subMode === 'player' && result?.summoner && (
              <span className="mh-banner-meta mono">
                {result.summoner.displayName} · {result.summoner.serverName || result.serverName || '国服'} · 近{' '}
                {report.totalSampled} 场 · Patch {db.meta.patch}
              </span>
            )}
            <span className={`tag-chip ${result?.channel === 'sgp' ? 'good' : ''}`}>
              {channelLabel(subMode === 'scout' ? scoutResult?.channel : result?.channel)}
            </span>
          </div>

          {subMode === 'player' && result?.ok && (
            <div className="mh-kpi-strip">
              <div className="mh-kpi-item">
                <span className="mh-kpi-label">对局评分</span>
                <span className="mh-kpi-val lg">{report.avgScore.toFixed(1)}</span>
              </div>
              <div className="mh-kpi-item">
                <span className="mh-kpi-label">胜负</span>
                <span className="mh-kpi-val">
                  {report.wins} / {report.losses}
                </span>
              </div>
              <div className="mh-kpi-item">
                <span className="mh-kpi-label">胜率</span>
                <span
                  className="mh-kpi-val"
                  style={{ color: report.winRate >= 50 ? 'var(--emerald)' : 'var(--coral)' }}
                >
                  {report.winRate}%
                </span>
              </div>
              <div className="mh-kpi-item">
                <span className="mh-kpi-label">均 KDA</span>
                <span className="mh-kpi-val">{report.avgKda}</span>
              </div>
            </div>
          )}
        </div>

        {/* Sub-Bar: Open Player Tabs + ScoreCard + Search + 10-Player Scout Switch */}
        <div className="mh-banner-bar">
          <div className="mh-player-tabs">
            {openTabs.map((t) => {
              const isActive = subMode === 'player' && activeQuery === t.key;
              return (
                <div
                  key={t.key || '__self__'}
                  className={`mh-player-tab ${isActive ? 'active' : ''}`}
                  style={{ cursor: 'pointer' }}
                  onClick={() => handleSwitchPlayerTab(t.key, t.label)}
                >
                  {t.profileIconId && (
                    <SafeIcon
                      src={`https://ddragon.leagueoflegends.com/cdn/${db.meta.patch}/img/profileicon/${t.profileIconId}.png`}
                      alt={t.label}
                      className="mh-roster-icon"
                    />
                  )}
                  <span>{t.label}</span>
                  {t.isSelf && (
                    <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>我的战绩</span>
                  )}
                  {!t.isSelf && (
                    <button
                      title="关闭该玩家标签"
                      style={{ color: 'var(--text-muted)', display: 'flex', marginLeft: 2 }}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleClosePlayerTab(t.key);
                      }}
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          <div className="mh-search-group">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={scoreCardLoading || !result?.ok}
              onClick={() => void handleGenerateScoreCard()}
            >
              <CreditCard size={13} />
              {scoreCardLoading ? '生成中...' : '生成查分卡'}
            </button>

            <form onSubmit={handleSearchSubmit} className="mh-search-form">
              <input
                className="input-field"
                style={{ width: 188, padding: '5px 9px', fontSize: 12.5 }}
                placeholder="游戏名#标签（留空查自己）"
                value={queryInput}
                onChange={(e) => setQueryInput(e.target.value)}
              />
              <button
                type="submit"
                className="btn-icon"
                disabled={loading}
                title="查询玩家战绩"
                aria-label="查询玩家战绩"
              >
                {loading ? <RefreshCw size={14} className="spin" /> : <Search size={14} />}
              </button>
            </form>

            <button
              type="button"
              className={`btn btn-sm ${subMode === 'scout' ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => {
                if (subMode === 'scout') {
                  setSubMode('player');
                } else {
                  setSubMode('scout');
                  void runLiveScout();
                }
              }}
              title="查看当前对局敌我 10 人实时战绩"
            >
              <Users size={13} />
              {subMode === 'scout' ? '返回个人战绩' : '本局 10 人'}
            </button>
          </div>
        </div>
      </section>

      {/* ===== Mode A: Editorial Player History + Left Rail ===== */}
      {subMode === 'player' && (
        <>
          {loading && !result && (
            <div className="panel" style={{ textAlign: 'center', padding: '32px 16px', color: 'var(--text-secondary)' }}>
              正在通过国服 SGP / LCU 拉取最近 30 场详细对局数据...
            </div>
          )}

          {result && !result.ok && (
            <div className="panel" style={{ borderColor: 'rgba(179, 106, 20, 0.35)' }}>
              <div style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--amber)', marginBottom: 4 }}>
                查询提示
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>{result.error}</div>
            </div>
          )}

          {result?.ok && result.summoner && (
            <div className="mh-body-grid">
              {/* ===== Left Summary Rail ===== */}
              <aside className="mh-rail">
                {/* Local Estimated Power Rating */}
                <div>
                  <div className="mh-rating-header">
                    <div className="mh-rating-label">
                      当前预
                      <br />
                      估分
                    </div>
                    <div className="mh-rating-value">{report.estimatedRating}</div>
                  </div>
                  <button
                    className="btn btn-secondary btn-sm"
                    style={{ width: '100%', marginTop: 9 }}
                    disabled={loading}
                    onClick={() => void runLookup(activeQuery)}
                  >
                    <RefreshCw size={13} className={loading ? 'spin' : undefined} />
                    刷新查分
                  </button>
                  <div
                    style={{
                      fontSize: 10.5,
                      color: 'var(--text-muted)',
                      textAlign: 'center',
                      marginTop: 5,
                    }}
                  >
                    本机战力模型估算 · 永久免费不限次
                  </div>
                  {(result.summoner.soloRank || result.summoner.flexRank) && (
                    <div className="row-wrap" style={{ gap: 5, marginTop: 8, justifyContent: 'center' }}>
                      {result.summoner.soloRank && (
                        <span className="tag-chip accent" style={{ fontSize: 11 }}>
                          单双 {result.summoner.soloRank}
                        </span>
                      )}
                      {result.summoner.flexRank && (
                        <span className="tag-chip" style={{ fontSize: 11 }}>
                          灵活 {result.summoner.flexRank}
                        </span>
                      )}
                    </div>
                  )}
                </div>

                <div className="mh-rail-divider" />

                {/* 30-Game Core Metrics */}
                <div>
                  <div className="mh-rail-section-head">
                    <span>当前统计</span>
                    <span className="mono">最近 {report.totalSampled} 场</span>
                  </div>
                  <div className="mh-stat-pair-grid">
                    <div className="mh-stat-line">
                      <span className="k">均 KDA</span>
                      <span className="v">{report.avgKda}</span>
                    </div>
                    <div className="mh-stat-line">
                      <span className="k">参团率</span>
                      <span className="v">{report.avgKillParticipation}%</span>
                    </div>
                    <div className="mh-stat-line">
                      <span className="k">伤害比</span>
                      <span className="v">{report.avgDamageShare}%</span>
                    </div>
                    <div className="mh-stat-line">
                      <span className="k">承伤比</span>
                      <span className="v">{report.avgTankShare}%</span>
                    </div>
                    <div className="mh-stat-line">
                      <span className="k">经济比</span>
                      <span className="v">{report.avgGoldShare}%</span>
                    </div>
                    <div className="mh-stat-line">
                      <span className="k">伤转</span>
                      <span className="v">{report.damageConversion}</span>
                    </div>
                  </div>
                  <div className="mh-stat-line" style={{ marginTop: 7 }}>
                    <span className="k">每分钟补刀</span>
                    <span className="v">{report.avgCsPerMin}</span>
                  </div>
                </div>

                <div className="mh-rail-divider" />

                {/* Win/Loss, Session Record, Side Distribution */}
                <div className="stack" style={{ gap: 8 }}>
                  <div className="mh-stat-line">
                    <span className="k">胜负</span>
                    <span className="v">
                      {report.wins}胜 {report.losses}负 · {report.winRate}%
                    </span>
                  </div>
                  <div className="mh-stat-line">
                    <span className="k">本次游玩战绩</span>
                    <span className="v">
                      {report.sessionRecord.wins}胜 {report.sessionRecord.losses}负
                    </span>
                  </div>
                  <div>
                    <div className="mh-rail-section-head" style={{ marginBottom: 4 }}>
                      <span>阵营分布</span>
                      {report.remakeGames > 0 && (
                        <span>已剔除 {report.remakeGames} 局重开</span>
                      )}
                    </div>
                    <div className="mh-side-dots mono">
                      <span>
                        <span className="mh-dot-blue" />
                        蓝方 {report.sideDistribution.blueGames}
                      </span>
                      <span>
                        <span className="mh-dot-red" />
                        红方 {report.sideDistribution.redGames}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="mh-rail-divider" />

                {/* Recent Duo Teammates */}
                <div>
                  <div className="mh-rail-section-head">
                    <span>近期同队</span>
                    <span>点击查搭子</span>
                  </div>
                  {report.recentTeammates.length === 0 ? (
                    <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                      近期暂无同队 ≥ 2 场的开黑队友
                    </div>
                  ) : (
                    <div className="mh-rail-list">
                      {report.recentTeammates.slice(0, 5).map((tm) => {
                        const lastChamp = db.championByKey.get(tm.lastChampionId);
                        const iconSrc = tm.profileIconId
                          ? `https://ddragon.leagueoflegends.com/cdn/${db.meta.patch}/img/profileicon/${tm.profileIconId}.png`
                          : lastChamp?.iconUrl;
                        return (
                          <button
                            key={tm.puuid}
                            className="mh-rail-item"
                            title={`点击查询 ${tm.riotId} 的战绩`}
                            onClick={() => handleJumpToPlayer(tm.puuid, tm.riotId)}
                          >
                            <SafeIcon src={iconSrc} alt={tm.displayShort} className="champ-avatar sm" />
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div
                                style={{
                                  fontSize: 12.5,
                                  fontWeight: 700,
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {tm.displayShort}
                              </div>
                              <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                                同队{tm.games}场 · {tm.wins}胜{tm.losses}负
                              </div>
                            </div>
                            <span
                              className="mono"
                              style={{
                                fontSize: 12.5,
                                fontWeight: 700,
                                color: tm.winRate >= 50 ? 'var(--emerald)' : 'var(--text-secondary)',
                              }}
                            >
                              {tm.winRate}%
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="mh-rail-divider" />

                {/* Champion Usage */}
                <div>
                  <div className="mh-rail-section-head">
                    <span>英雄使用</span>
                    <span>点击筛选</span>
                  </div>
                  <div className="mh-rail-list">
                    {report.championStats.slice(0, 6).map((cs) => {
                      const c = db.championByKey.get(cs.championId);
                      const isFiltered = selectedChampId === cs.championId;
                      return (
                        <button
                          key={cs.championId}
                          className={`mh-rail-item ${isFiltered ? 'active-filter' : ''}`}
                          onClick={() => {
                            setInnerTab('matches');
                            setSelectedChampId(isFiltered ? 'all' : cs.championId);
                          }}
                        >
                          <SafeIcon src={c?.iconUrl} alt={c?.name || ''} className="champ-avatar sm" />
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div className="row" style={{ justifyContent: 'space-between', gap: 4 }}>
                              <span style={{ fontSize: 12.5, fontWeight: 700 }}>
                                {c?.name || `#${cs.championId}`}
                              </span>
                              <span
                                className="mono"
                                style={{
                                  fontSize: 12,
                                  fontWeight: 700,
                                  color: cs.winRate >= 50 ? 'var(--emerald)' : 'var(--text-secondary)',
                                }}
                              >
                                {cs.winRate}%
                              </span>
                            </div>
                            <div
                              className="row mono"
                              style={{
                                justifyContent: 'space-between',
                                fontSize: 10.5,
                                color: 'var(--text-muted)',
                                marginTop: 2,
                              }}
                            >
                              <span>
                                {cs.games}场 · {cs.wins}胜 {cs.losses}负
                              </span>
                              <span>KDA {cs.avgKda}</span>
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </aside>

              {/* ===== Right Main Card: Matches Table or Career Analytics ===== */}
              <div className="mh-main-card">
                <div className="mh-controls-bar">
                  <div className="row-wrap" style={{ gap: 8 }}>
                    <div className="segmented">
                      <button
                        className={innerTab === 'matches' ? 'active' : ''}
                        onClick={() => setInnerTab('matches')}
                      >
                        对局
                      </button>
                      <button
                        className={innerTab === 'career' ? 'active' : ''}
                        onClick={() => setInnerTab('career')}
                      >
                        生涯
                      </button>
                    </div>

                    <div className="row" style={{ gap: 5 }}>
                      <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>英雄</span>
                      <select
                        aria-label="按英雄筛选对局"
                        className="select-field"
                        style={{ padding: '4px 8px', fontSize: 12.5 }}
                        value={selectedChampId === 'all' ? 'all' : String(selectedChampId)}
                        onChange={(e) => {
                          setInnerTab('matches');
                          setSelectedChampId(e.target.value === 'all' ? 'all' : Number(e.target.value));
                        }}
                      >
                        <option value="all">全部</option>
                        {playedChampionsForSelect.map((c) => (
                          <option key={c.key} value={String(c.key)}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <button
                      className={`btn btn-sm ${
                        showAdvanced || mayhemOnly || hideRemakes || resultFilter !== 'all'
                          ? 'btn-primary'
                          : 'btn-secondary'
                      }`}
                      onClick={() => setShowAdvanced((v) => !v)}
                    >
                      <SlidersHorizontal size={13} />
                      高级
                    </button>

                    <button
                      className="btn btn-secondary btn-sm"
                      disabled={loading}
                      onClick={() => void runLookup(activeQuery)}
                    >
                      <RefreshCw size={13} className={loading ? 'spin' : undefined} />
                      刷新
                    </button>
                  </div>

                  <span className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                    显示 {filteredMatches.length} / {result.matches.length} 场
                  </span>
                </div>

                {/* Collapsible Advanced Filters Strip */}
                {showAdvanced && (
                  <div className="mh-advanced-drawer">
                    <div className="segmented">
                      <button
                        className={!mayhemOnly ? 'active' : ''}
                        onClick={() => {
                          setMayhemOnly(false);
                          void runLookup(activeQuery, { mayhemOnly: false });
                        }}
                      >
                        全部模式
                      </button>
                      <button
                        className={mayhemOnly ? 'active' : ''}
                        onClick={() => {
                          setMayhemOnly(true);
                          void runLookup(activeQuery, { mayhemOnly: true });
                        }}
                      >
                        仅海克斯大乱斗
                      </button>
                    </div>

                    <div className="segmented">
                      <button
                        className={resultFilter === 'all' ? 'active' : ''}
                        onClick={() => setResultFilter('all')}
                      >
                        全部胜负
                      </button>
                      <button
                        className={resultFilter === 'win' ? 'active' : ''}
                        onClick={() => setResultFilter('win')}
                      >
                        只看胜局
                      </button>
                      <button
                        className={resultFilter === 'loss' ? 'active' : ''}
                        onClick={() => setResultFilter('loss')}
                      >
                        只看负局
                      </button>
                    </div>

                    <label className="row" style={{ gap: 6, cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={hideRemakes}
                        onChange={(e) => setHideRemakes(e.target.checked)}
                      />
                      <span>隐藏重开局</span>
                    </label>

                    {(selectedChampId !== 'all' || hideRemakes || mayhemOnly || resultFilter !== 'all') && (
                      <button
                        className="btn btn-subtle btn-sm"
                        onClick={() => {
                          setSelectedChampId('all');
                          setHideRemakes(false);
                          setResultFilter('all');
                          if (mayhemOnly) {
                            setMayhemOnly(false);
                            void runLookup(activeQuery, { mayhemOnly: false });
                          }
                        }}
                      >
                        重置筛选
                      </button>
                    )}
                  </div>
                )}

                {/* Sub-Tab 1: High-Density Match Table */}
                {innerTab === 'matches' && (
                  <>
                    <div className="mh-table-head">
                      <div>英雄 / 对局</div>
                      <div>装备</div>
                      <div className="num">KDA</div>
                      <div className="num">评分</div>
                      <div className="num mh-hide-md">输出</div>
                      <div className="num mh-hide-md">真实承伤</div>
                      <div className="num mh-hide-md">经济</div>
                      <div className="mh-hide-md">我方</div>
                      <div className="mh-hide-md">敌方</div>
                      <div />
                    </div>

                    {filteredMatches.length === 0 ? (
                      <div
                        style={{
                          textAlign: 'center',
                          padding: '36px 16px',
                          color: 'var(--text-muted)',
                          fontSize: 13,
                        }}
                      >
                        当前筛选条件下暂无对局记录，可调整英雄或高级筛选条件。
                      </div>
                    ) : (
                      <div>{filteredMatches.map(renderDenseMatchRow)}</div>
                    )}

                    {result.hasMore && (
                      <div style={{ padding: 12, textAlign: 'center', borderTop: '1px solid var(--border-subtle)' }}>
                        <button
                          className="btn btn-secondary btn-sm"
                          disabled={loadingMore}
                          onClick={() =>
                            void runLookup(activeQuery, {
                              appendStart: nextOffset,
                            })
                          }
                        >
                          {loadingMore ? '正在翻页加载...' : '加载更多历史对局'}
                        </button>
                      </div>
                    )}
                  </>
                )}

                {/* Sub-Tab 2: Career Analytics */}
                {innerTab === 'career' && (
                  <div className="mh-career-body">
                    {/* Queue Breakdown */}
                    <div>
                      <div style={{ fontSize: 13.5, fontWeight: 700, marginBottom: 8 }}>
                        模式表现分布
                      </div>
                      <div className="grid-3">
                        {report.queueStats.map((qs) => (
                          <div
                            key={qs.queueName}
                            style={{
                              padding: '11px 13px',
                              borderRadius: 9,
                              background: 'var(--bg-inset)',
                              border: '1px solid var(--border-subtle)',
                            }}
                          >
                            <div style={{ fontSize: 13, fontWeight: 700 }}>{qs.queueName}</div>
                            <div
                              className="row mono"
                              style={{ justifyContent: 'space-between', marginTop: 6, fontSize: 12.5 }}
                            >
                              <span>
                                {qs.wins}胜 {qs.losses}负（{qs.games}场）
                              </span>
                              <strong
                                style={{
                                  color: qs.winRate >= 50 ? 'var(--emerald)' : 'var(--coral)',
                                }}
                              >
                                {qs.winRate}%
                              </strong>
                            </div>
                            <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 3 }}>
                              平均对局评分 {qs.avgScore.toFixed(1)}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Full Champion Career Table */}
                    <div>
                      <div style={{ fontSize: 13.5, fontWeight: 700, marginBottom: 8 }}>
                        英雄深度生涯数据（点击任意英雄直达对应对局）
                      </div>
                      <div
                        style={{
                          border: '1px solid var(--border-subtle)',
                          borderRadius: 9,
                          overflow: 'hidden',
                        }}
                      >
                        <table className="mh-career-table">
                          <thead>
                            <tr>
                              <th>英雄</th>
                              <th>场次</th>
                              <th>胜率</th>
                              <th>均 KDA</th>
                              <th>均评分</th>
                              <th>伤害比</th>
                              <th>均 DPM</th>
                            </tr>
                          </thead>
                          <tbody>
                            {report.championStats.map((cs) => {
                              const c = db.championByKey.get(cs.championId);
                              return (
                                <tr
                                  key={cs.championId}
                                  style={{ cursor: 'pointer' }}
                                  onClick={() => {
                                    setSelectedChampId(cs.championId);
                                    setInnerTab('matches');
                                  }}
                                >
                                  <td>
                                    <div className="row" style={{ gap: 8 }}>
                                      <SafeIcon src={c?.iconUrl} alt={c?.name || ''} className="champ-avatar xs" />
                                      <span style={{ fontWeight: 700 }}>{c?.name || `#${cs.championId}`}</span>
                                    </div>
                                  </td>
                                  <td className="mono">
                                    {cs.games}（{cs.wins}胜{cs.losses}负）
                                  </td>
                                  <td
                                    className="mono"
                                    style={{
                                      fontWeight: 700,
                                      color: cs.winRate >= 50 ? 'var(--emerald)' : 'var(--coral)',
                                    }}
                                  >
                                    {cs.winRate}%
                                  </td>
                                  <td className="mono">{cs.avgKda}</td>
                                  <td className="mono" style={{ fontWeight: 700 }}>
                                    {cs.avgScore.toFixed(1)}
                                  </td>
                                  <td className="mono">{cs.avgDamageShare}%</td>
                                  <td className="mono">{cs.avgDpm}</td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    {/* Augment Career Winrates */}
                    <div>
                      <div style={{ fontSize: 13.5, fontWeight: 700, marginBottom: 8 }}>
                        海克斯强化符文胜率统计
                      </div>
                      {report.augmentStats.length === 0 ? (
                        <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                          当前对局样本不含海克斯强化符文记录
                        </div>
                      ) : (
                        <div className="grid-3" style={{ gap: 9 }}>
                          {report.augmentStats.slice(0, 12).map((as) => {
                            const aug = db.augmentById.get(as.augmentId);
                            if (!aug) return null;
                            return (
                              <div
                                key={as.augmentId}
                                className="list-row"
                                style={{ padding: '8px 10px' }}
                              >
                                <SafeIcon src={aug.iconUrl} alt={aug.name} className="mh-mini-aug" />
                                <div style={{ flex: 1, minWidth: 0 }}>
                                  <div className="row" style={{ gap: 5 }}>
                                    <span
                                      style={{
                                        fontSize: 12.5,
                                        fontWeight: 700,
                                        overflow: 'hidden',
                                        textOverflow: 'ellipsis',
                                        whiteSpace: 'nowrap',
                                      }}
                                    >
                                      {aug.name}
                                    </span>
                                    <RarityBadge rarity={aug.rarity} />
                                  </div>
                                  <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                                    {as.games}场 · {as.wins}胜{as.losses}负
                                  </div>
                                </div>
                                <span
                                  className="mono"
                                  style={{
                                    fontSize: 13,
                                    fontWeight: 800,
                                    color: as.winRate >= 50 ? 'var(--emerald)' : 'var(--coral)',
                                  }}
                                >
                                  {as.winRate}%
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      )}

      {/* ===== Mode B: Live 10-Player Scout ===== */}
      {subMode === 'scout' && (() => {
        const scoutHorseReport = scoutResult?.ok
          ? evaluateHorseMatchup({
              allies: scoutResult.allies,
              enemies: scoutResult.enemies,
              db,
              rules: horseRules,
            })
          : null;

        const handleSendScoutHorses = async () => {
          if (!scoutHorseReport || sendingScoutChat) return;
          const lines = buildHorseChatLines(scoutHorseReport, {
            scope: horseChatPrefs?.scope ?? 'both',
            detail: horseChatPrefs?.detail ?? 'summary',
            anonymous: horseChatPrefs?.anonymous ?? true,
            polite: horseChatPrefs?.polite ?? true,
            rules: horseRules,
          });
          if (lines.length === 0) {
            onShowToast('当前暂无可发送的战力播报文案');
            return;
          }
          setSendingScoutChat(true);
          try {
            const res = await bridge.sendChatMessages({
              lines,
              mode: 'auto',
              allChat: false,
              focusGame: true,
            });
            onShowToast(res.message || res.error || (res.ok ? '已发送' : '操作失败'));
          } finally {
            setSendingScoutChat(false);
          }
        };

        return (
          <div className="stack">
            <div className="panel" style={{ padding: '12px 16px' }}>
              <div className="row-wrap" style={{ justifyContent: 'space-between', gap: 10 }}>
                <div className="row-wrap" style={{ gap: 8 }}>
                  <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                    进入选人或对局载入后，通过国服 SGP / LCU 自动并发拉取敌我 10 人上等马 / 下等马 / 牛马战力；点击任意玩家直查完整个人战绩。
                  </div>
                  {scoutHorseReport && (
                    <span
                      className={`tag-chip ${
                        scoutHorseReport.scoreDiff >= 4
                          ? 'good'
                          : scoutHorseReport.scoreDiff <= -4
                            ? 'warn'
                            : 'accent'
                      }`}
                    >
                      {scoutHorseReport.advantageLabel}
                    </span>
                  )}
                </div>
                <div className="row-wrap" style={{ gap: 8 }}>
                  {scoutHorseReport && (
                    <button
                      className="btn btn-secondary btn-sm"
                      disabled={strictReadOnlyMode || sendingScoutChat}
                      onClick={() => void handleSendScoutHorses()}
                      title={
                        strictReadOnlyMode
                          ? '已开启纯只读安全模式，请在设置中心关闭后再一键发送'
                          : '选人阶段直发 LCU 聊天室；对局内自动切回游戏并通过 Unicode 一键发队内'
                      }
                    >
                      <Send size={13} />
                      {sendingScoutChat ? '发送中...' : '一键发到游戏内'}
                    </button>
                  )}
                  <button
                    className="btn btn-primary btn-sm"
                    onClick={() => void runLiveScout(true)}
                    disabled={scoutLoading}
                  >
                    <RefreshCw size={13} className={scoutLoading ? 'spin' : undefined} />
                    {scoutLoading ? '正在扫描 10 人...' : '重新扫描本局 10 人'}
                  </button>
                </div>
              </div>
            </div>

            {scoutLoading && !scoutResult && (
              <div className="panel" style={{ textAlign: 'center', padding: '28px 16px', color: 'var(--text-secondary)' }}>
                正在并发拉取本局敌我 10 名玩家的近期战绩...
              </div>
            )}

            {scoutResult && !scoutResult.ok && (
              <div className="panel" style={{ borderColor: 'rgba(179, 106, 20, 0.35)' }}>
                <div style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--amber)', marginBottom: 4 }}>
                  暂未获取到当前对局 10 人名单
                </div>
                <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>{scoutResult.error}</div>
              </div>
            )}

            {scoutHorseReport && (
              <div className="grid-2">
                {[
                  { title: '己方阵容（5 人）', side: scoutHorseReport.allies, color: 'var(--teal)' },
                  { title: '敌方阵容（5 人）', side: scoutHorseReport.enemies, color: 'var(--coral)' },
                ].map(({ title, side, color }) => (
                  <div key={title} className="panel">
                    <div className="panel-header">
                      <div className="panel-title" style={{ color }}>
                        <Swords size={16} />
                        {title}
                        {side.knownCount > 0 && (
                          <span className="mono" style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 600 }}>
                            · 均分 {side.avgScore}
                          </span>
                        )}
                      </div>
                      <span className="panel-subtitle">点击名字直查完整战绩</span>
                    </div>
                    <div className="stack" style={{ gap: 9 }}>
                      {side.players.length === 0 ? (
                        <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                          选人阶段仅可见己方队伍，进入载入画面后自动拉取敌方 5 人。
                        </div>
                      ) : (
                        side.players.map((p) => {
                          const c = db.championByKey.get(p.championId);
                          return (
                            <div key={p.puuid} className="list-row" style={{ alignItems: 'flex-start' }}>
                              <SafeIcon src={c?.iconUrl} alt={c?.name || ''} className="champ-avatar" />
                              <div style={{ flex: 1, minWidth: 0 }}>
                                <div className="row-wrap" style={{ justifyContent: 'space-between', gap: 6 }}>
                                  <div className="row-wrap" style={{ gap: 6 }}>
                                    <button
                                      style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--text-primary)' }}
                                      onClick={() => handleJumpToPlayer(p.puuid, p.riotId)}
                                    >
                                      {p.riotId}
                                    </button>
                                    <span className={`horse-badge ${p.horseTier}`}>
                                      {p.isTeamTopHorse ? '★ ' : p.isTeamBottomHorse ? '▼ ' : ''}
                                      {p.horseLabel} {p.recentGames > 0 ? p.horseScore : ''}
                                    </span>
                                  </div>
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
                                  style={{
                                    fontSize: 11.5,
                                    color: 'var(--text-secondary)',
                                    marginTop: 4,
                                    gap: 10,
                                  }}
                                >
                                  <span>
                                    近 {p.recentGames} 场{' '}
                                    <strong
                                      style={{
                                        color: p.recentWinRate >= 55 ? 'var(--emerald)' : 'var(--text-primary)',
                                      }}
                                    >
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
                                          className="champ-avatar xs"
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
          </div>
        );
      })()}

      {/* ===== Shareable PNG Score Card Modal ===== */}
      {scoreCardUrl && (
        <div className="modal-backdrop" onClick={() => setScoreCardUrl(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <div className="panel-title">
                <CreditCard size={16} color="var(--gold)" />
                海克斯大乱斗查分卡（高清 PNG）
              </div>
              <button
                className="btn-icon"
                onClick={() => setScoreCardUrl(null)}
                aria-label="关闭弹窗"
              >
                <X size={15} />
              </button>
            </div>
            <img
              src={scoreCardUrl}
              alt="HexPilot 查分卡预览"
              className="scorecard-preview-img"
            />
            <div className="row-wrap" style={{ justifyContent: 'flex-end', gap: 8 }}>
              <button className="btn btn-secondary btn-sm" onClick={() => void handleCopyScoreCard()}>
                <Copy size={13} />
                复制到剪贴板
              </button>
              <button className="btn btn-primary btn-sm" onClick={handleDownloadScoreCard}>
                <Download size={13} />
                保存 PNG 图片
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
