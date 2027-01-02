import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  Check,
  RefreshCw,
  Shield,
  Sparkles,
  Swords,
  X,
} from 'lucide-react';
import type { GameDatabase } from '../data/database';
import { evaluateAugmentChoices } from '../engine/augmentEngine';
import { recommendBuild } from '../engine/buildEngine';
import { evaluateChampSelect } from '../engine/champSelectEngine';
import { buildChampSelectRosterKey } from '../engine/horseEngine';
import { analyzePostMatch } from '../engine/postMatchEngine';
import type {
  Augment,
  Champion,
  GamePhase,
  HexPilotAPI,
  HexPilotStateSnapshot,
  LiveTenPlayerScoutResult,
} from '../types/game';
import { RarityBadge, SafeIcon, TierBadge } from './Badges';
import { HorseMatchupPanel } from './HorseMatchupPanel';

interface Props {
  state: HexPilotStateSnapshot;
  db: GameDatabase;
  bridge: HexPilotAPI;
  onShowToast: (msg: string) => void;
  onLookupPlayer?: (puuid: string, riotId: string) => void;
  onOpenLiveScout?: () => void;
}

function formatSampleCount(games?: number): string {
  if (!games || games <= 0) return '--';
  if (games >= 10000) return `${(games / 10000).toFixed(1)}万场`;
  return `${games.toLocaleString('zh-CN')}场`;
}

function winRateTone(winRate: number): string {
  if (winRate >= 51.8) return 'var(--emerald)';
  if (winRate <= 48.2) return 'var(--coral)';
  return 'var(--text-primary)';
}

function deltaTone(delta: number): string {
  if (delta >= 0.5) return 'var(--emerald)';
  if (delta <= -0.5) return 'var(--coral)';
  return 'var(--text-secondary)';
}

export const LiveCompanionView: React.FC<Props> = ({
  state,
  db,
  bridge,
  onShowToast,
  onLookupPlayer,
  onOpenLiveScout,
}) => {
  const [scanning, setScanning] = useState(false);
  const [slotPickerIndex, setSlotPickerIndex] = useState<number | null>(null);
  const [slotSearch, setSlotSearch] = useState('');
  const [selectedBuildIdx, setSelectedBuildIdx] = useState<number | undefined>(undefined);
  const [liveScout, setLiveScout] = useState<LiveTenPlayerScoutResult | null>(null);
  const [scoutLoading, setScoutLoading] = useState(false);
  const scoutReqIdRef = useRef(0);

  const { connection, champSelect, liveMatch, lastPostMatch, settings } = state;

  const champSelectRosterKey = useMemo(
    () => buildChampSelectRosterKey(champSelect?.teammates),
    [champSelect?.teammates]
  );

  const refreshLiveScout = useCallback(
    async (force = false) => {
      const reqId = ++scoutReqIdRef.current;
      setScoutLoading(true);
      try {
        const res = await bridge.fetchLiveTenPlayerScout({ force });
        if (scoutReqIdRef.current === reqId) {
          setLiveScout(res);
        }
      } catch {
        if (scoutReqIdRef.current === reqId) {
          setLiveScout(null);
        }
      } finally {
        if (scoutReqIdRef.current === reqId) {
          setScoutLoading(false);
        }
      }
    },
    [bridge]
  );

  useEffect(() => {
    // Immediately drop previous-match / previous-lobby scout whenever phase or ChampSelect roster changes
    scoutReqIdRef.current++;
    setLiveScout(null);
    setScoutLoading(false);

    if (connection.phase === 'ChampSelect' || connection.phase === 'InProgress') {
      void refreshLiveScout(false);
    }
  }, [
    connection.phase,
    connection.simulatorActive,
    connection.lcuConnected,
    connection.liveClientConnected,
    champSelectRosterKey,
    refreshLiveScout,
  ]);

  const myChampion: Champion | null = useMemo(() => {
    const id =
      connection.phase === 'ChampSelect'
        ? champSelect?.myChampionId
        : liveMatch?.myChampionId ?? lastPostMatch?.championId;
    return id ? db.championByKey.get(id) ?? null : null;
  }, [connection.phase, champSelect, liveMatch, lastPostMatch, db]);

  useEffect(() => {
    setSelectedBuildIdx(undefined);
  }, [myChampion?.key]);

  const myChampionGlobalStat = useMemo(
    () => (myChampion ? db.getChampionGlobalStat(myChampion.key) : null),
    [myChampion, db]
  );

  const champSelectAdvice = useMemo(() => {
    if (!champSelect) return null;
    return evaluateChampSelect(champSelect, db);
  }, [champSelect, db]);

  const pickedAugments = useMemo(() => {
    return (liveMatch?.pickedAugmentIds || [])
      .map((id) => db.augmentById.get(id))
      .filter((a): a is Augment => Boolean(a));
  }, [liveMatch?.pickedAugmentIds, db]);

  const offeredAugments = useMemo(() => {
    return (liveMatch?.offeredAugmentIds || [])
      .map((id) => db.augmentById.get(id))
      .filter((a): a is Augment => Boolean(a));
  }, [liveMatch?.offeredAugmentIds, db]);

  const allyChampions = useMemo(() => {
    return (liveMatch?.allyChampionIds || [])
      .map((id) => db.championByKey.get(id))
      .filter((c): c is Champion => Boolean(c));
  }, [liveMatch?.allyChampionIds, db]);

  const enemyChampions = useMemo(() => {
    return (liveMatch?.enemyChampionIds || [])
      .map((id) => db.championByKey.get(id))
      .filter((c): c is Champion => Boolean(c));
  }, [liveMatch?.enemyChampionIds, db]);

  const augmentDecision = useMemo(() => {
    if (!myChampion) return null;
    return evaluateAugmentChoices({
      champion: myChampion,
      offeredAugments,
      pickedAugments,
      allyChampions,
      enemyChampions,
      confidences: liveMatch?.lastOcrConfidences,
      db,
    });
  }, [myChampion, offeredAugments, pickedAugments, allyChampions, enemyChampions, liveMatch?.lastOcrConfidences, db]);

  const buildRec = useMemo(() => {
    if (!myChampion) return null;
    return recommendBuild({
      champion: myChampion,
      pickedAugments,
      enemyChampions,
      selectedBuildIndex: selectedBuildIdx,
      db,
    });
  }, [myChampion, pickedAugments, enemyChampions, selectedBuildIdx, db]);

  const postAnalysis = useMemo(() => {
    if (!lastPostMatch) return null;
    return analyzePostMatch(lastPostMatch, db);
  }, [lastPostMatch, db]);

  const handleScan = async () => {
    setScanning(true);
    try {
      const res = await bridge.triggerOcrScan();
      if (res.ok) {
        const count = res.slots.filter((s) => s.matchedAugmentId !== null).length;
        const total = res.detectedLayout || (res.slots.length === 4 ? 4 : 3);
        const layoutTag = total === 4 ? '（四选一）' : '';
        onShowToast(
          connection.simulatorActive
            ? `已模拟抽取 ${total} 张海克斯${layoutTag}并完成离线评分（${res.elapsedMs}ms）`
            : `截屏识别完成：匹配 ${count}/${total} 张海克斯符文${layoutTag}（${res.elapsedMs}ms）`
        );
      } else {
        onShowToast(res.error || '识别未命中，请先到「设置中心 → 屏幕框选校准」微调 3卡/4卡 区域');
      }
    } finally {
      setScanning(false);
    }
  };

  const handleToggleFourCardMode = async () => {
    const current = liveMatch?.offeredAugmentIds || [];
    if (current.length >= 4) {
      await bridge.setOfferedAugments(current.slice(0, 3));
      onShowToast('已切回常规 3 卡（三选一）展示');
      return;
    }
    const existingRarity = db.augmentById.get(current[0])?.rarity;
    const pickedSet = new Set([...(liveMatch?.pickedAugmentIds || []), ...current]);
    const extraCandidate =
      db.augments.find((a) => (!existingRarity || a.rarity === existingRarity) && !pickedSet.has(a.id)) ||
      db.augments.find((a) => !pickedSet.has(a.id));
    if (!extraCandidate) return;
    const next = [...current];
    while (next.length < 3) {
      const fill = db.augments.find((a) => !pickedSet.has(a.id) && a.id !== extraCandidate.id);
      if (!fill) break;
      next.push(fill.id);
      pickedSet.add(fill.id);
    }
    next.push(extraCandidate.id);
    await bridge.setOfferedAugments(next.slice(0, 4));
    onShowToast(`已切换至「音乐大师」四选一（已补入第 4 张：${extraCandidate.name}，可点手动纠偏替换）`);
  };

  const handleReplaceSlot = async (slotIndex: number, augmentId: number) => {
    const next = [...(liveMatch?.offeredAugmentIds || [])];
    const minLen = Math.max(3, slotIndex + 1, next.length);
    while (next.length < minLen) next.push(db.augments[0].id);
    next[slotIndex] = augmentId;
    await bridge.setOfferedAugments(next);
    setSlotPickerIndex(null);
    setSlotSearch('');
  };

  const handlePhaseSwitch = async (phase: GamePhase) => {
    await bridge.setSimulatorMode(true, phase);
  };

  const filteredAugments = useMemo(() => {
    const q = slotSearch.trim().toLowerCase();
    if (!q) return db.augments.slice(0, 40);
    return db.augments
      .filter(
        (a) =>
          a.name.toLowerCase().includes(q) ||
          a.description.toLowerCase().includes(q) ||
          a.apiName.toLowerCase().includes(q)
      )
      .slice(0, 40);
  }, [db.augments, slotSearch]);

  const isFourCardView = (liveMatch?.offeredAugmentIds?.length || 0) >= 4;

  return (
    <div className="stack">
      {/* Phase & Simulator Control Strip */}
      <div className="panel" style={{ padding: '12px 16px' }}>
        <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
          <div className="row-wrap">
            <span className="tag-chip accent">
              {connection.simulatorActive
                ? '模拟演示模式（离线实时演算）'
                : connection.liveClientConnected
                  ? '已接入对局（2999 端口）'
                  : connection.lcuConnected
                    ? '已连接国服客户端（LCU）'
                    : '等待游戏客户端启动'}
            </span>

            <div className="segmented" role="tablist" aria-label="对局阶段切换">
              <button
                className={connection.phase === 'ChampSelect' ? 'active' : ''}
                onClick={() => handlePhaseSwitch('ChampSelect')}
              >
                选人阶段
              </button>
              <button
                className={connection.phase === 'InProgress' ? 'active' : ''}
                onClick={() => handlePhaseSwitch('InProgress')}
              >
                对局中 · 三/四选一
              </button>
              <button
                className={connection.phase === 'EndOfGame' ? 'active' : ''}
                onClick={() => handlePhaseSwitch('EndOfGame')}
              >
                赛后复盘
              </button>
            </div>
          </div>

          <div className="row-wrap">
            {connection.simulatorActive && myChampion && (
              <select
                aria-label="切换当前英雄"
                className="select-field"
                value={myChampion.key}
                onChange={(e) =>
                  bridge.updateSimulatorState({ myChampionId: Number(e.target.value) })
                }
              >
                {db.champions.map((c) => (
                  <option key={c.key} value={c.key}>
                    当前英雄：{c.name}（{c.epithet}）
                  </option>
                ))}
              </select>
            )}

            {connection.phase === 'InProgress' && (
              <button
                className={`btn btn-sm ${isFourCardView ? 'btn-emerald' : 'btn-secondary'}`}
                onClick={() => void handleToggleFourCardMode()}
                title="海克斯大乱斗 4.0「音乐大师（烬）」对局每次弹出 4 张符文；实机按快捷键会自动判别，也可在此手动切换 3卡/4卡 对比"
              >
                {isFourCardView ? '四选一：开 (点切3卡)' : '切换四选一 (音乐大师)'}
              </button>
            )}

            <button
              className="btn btn-primary btn-sm"
              onClick={handleScan}
              disabled={scanning}
            >
              {scanning ? <RefreshCw size={14} className="spin" /> : <Camera size={14} />}
              {connection.simulatorActive
                ? isFourCardView
                  ? '模拟抽取四选一'
                  : '模拟抽取三选一'
                : `截屏自动识别 (${settings.scanHotkey})`}
            </button>
          </div>
        </div>
      </div>

      {/* ===== Phase 1: Champ Select ===== */}
      {connection.phase === 'ChampSelect' && champSelect && champSelectAdvice && (
        <div className="stack">
          <div className="grid-main-aside">
            {/* My Champion & Summoner Spells */}
            <div className="panel">
              <div className="panel-header">
                <div className="panel-title">
                  <Sparkles size={16} color="var(--gold-bright)" />
                  选人阶段决策 · 召唤师技能推荐
                </div>
                <span className="mono panel-subtitle">
                  海克斯大乱斗队列 #{champSelect.queueId}
                </span>
              </div>

              {champSelectAdvice.myChampion && (
                <div className="row-wrap" style={{ justifyContent: 'space-between', gap: 16 }}>
                  <div className="row" style={{ gap: 13 }}>
                    <SafeIcon
                      src={champSelectAdvice.myChampion.iconUrl}
                      alt={champSelectAdvice.myChampion.name}
                      className="champ-avatar lg"
                    />
                    <div>
                      <div className="row-wrap" style={{ gap: 8 }}>
                        <span style={{ fontSize: 18, fontWeight: 800 }}>
                          {champSelectAdvice.myChampion.name}
                        </span>
                        <TierBadge tier={champSelectAdvice.tier} />
                        <span className="mono" style={{ fontSize: 13, color: 'var(--gold-bright)' }}>
                          {champSelectAdvice.rating} 分
                        </span>
                        {champSelectAdvice.globalStat && (
                          <span
                            className="tag-chip"
                            style={{
                              fontFamily: 'var(--font-mono)',
                              fontWeight: 700,
                              color: winRateTone(champSelectAdvice.globalStat.winRate),
                            }}
                          >
                            国服 {champSelectAdvice.globalStat.winRate.toFixed(1)}% · #
                            {champSelectAdvice.globalStat.rank}
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 4 }}>
                        {champSelectAdvice.myChampion.epithet} · 射程{' '}
                        <span className="mono">{champSelectAdvice.myChampion.attackRange}</span> ·{' '}
                        {champSelectAdvice.myChampion.isRanged ? '远程' : '近战'}
                        {champSelectAdvice.globalStat && (
                          <>
                            {' '}
                            · 登场率{' '}
                            <span className="mono">
                              {champSelectAdvice.globalStat.pickRate.toFixed(2)}%
                            </span>
                            {champSelectAdvice.globalStat.highWinRate !== null && (
                              <>
                                {' '}
                                · 前5%胜率{' '}
                                <span
                                  className="mono"
                                  style={{
                                    color: winRateTone(champSelectAdvice.globalStat.highWinRate),
                                    fontWeight: 700,
                                  }}
                                >
                                  {champSelectAdvice.globalStat.highWinRate.toFixed(1)}%
                                </span>
                              </>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="stack" style={{ gap: 5, alignItems: 'flex-end' }}>
                    <div className="row" style={{ gap: 10 }}>
                      {champSelectAdvice.recommendedSpells.map((spell) => (
                        <div
                          key={spell.id}
                          className="row"
                          style={{
                            background: 'var(--bg-inset)',
                            padding: '6px 10px',
                            borderRadius: 8,
                            border: '1px solid var(--border-subtle)',
                          }}
                        >
                          <SafeIcon src={spell.iconUrl} alt={spell.name} className="spell-icon" />
                          <div>
                            <div style={{ fontSize: 12.5, fontWeight: 700 }}>{spell.name}</div>
                            <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                              CD {spell.cooldown}s
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                    {champSelectAdvice.spellPairWinRate !== undefined && (
                      <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                        国服该技能组合胜率{' '}
                        <span
                          style={{
                            color: winRateTone(champSelectAdvice.spellPairWinRate),
                            fontWeight: 700,
                          }}
                        >
                          {champSelectAdvice.spellPairWinRate.toFixed(1)}%
                        </span>
                        {champSelectAdvice.spellPairPickRate !== undefined
                          ? ` · 选取 ${champSelectAdvice.spellPairPickRate.toFixed(1)}%`
                          : ''}
                      </div>
                    )}
                  </div>
                </div>
              )}

              <div className="augment-reason" style={{ marginTop: 12 }}>
                {champSelectAdvice.spellReason}
              </div>

              {/* Team Damage Balance */}
              <div className="row-wrap" style={{ marginTop: 12 }}>
                <span className="tag-chip">物理输出：{champSelectAdvice.compSummary.adCount}</span>
                <span className="tag-chip">魔法输出：{champSelectAdvice.compSummary.apCount}</span>
                <span className="tag-chip">前排坦克：{champSelectAdvice.compSummary.tankCount}</span>
                <span className="tag-chip">功能辅助：{champSelectAdvice.compSummary.supportCount}</span>
              </div>

              {champSelectAdvice.compSummary.warnings.length > 0 && (
                <div className="stack" style={{ marginTop: 10, gap: 6 }}>
                  {champSelectAdvice.compSummary.warnings.map((w, idx) => (
                    <div
                      key={idx}
                      className="row"
                      style={{
                        fontSize: 12.5,
                        color: 'var(--amber)',
                        background: 'var(--amber-soft)',
                        padding: '8px 11px',
                        borderRadius: 7,
                      }}
                    >
                      <AlertTriangle size={14} />
                      <span>{w}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Bench Swap Suggestions */}
            <div className="panel">
              <div className="panel-header">
                <div className="panel-title">备战席换人推荐</div>
                <span className="panel-subtitle">国服海斗胜率 + 阵容短板</span>
              </div>

              <div className="stack" style={{ gap: 8 }}>
                {champSelectAdvice.benchSuggestions.map((b) => (
                  <div key={b.champion.key} className="list-row">
                    <SafeIcon
                      src={b.champion.iconUrl}
                      alt={b.champion.name}
                      className="champ-avatar"
                    />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="row-wrap" style={{ gap: 8 }}>
                        <span style={{ fontWeight: 700, fontSize: 13.5 }}>{b.champion.name}</span>
                        <TierBadge tier={b.tier} />
                        {b.globalWinRate !== undefined && (
                          <span
                            className="tag-chip"
                            style={{
                              fontFamily: 'var(--font-mono)',
                              fontWeight: 700,
                              color: winRateTone(b.globalWinRate),
                            }}
                          >
                            国服 {b.globalWinRate.toFixed(1)}%
                            {b.globalRank ? ` · #${b.globalRank}` : ''}
                          </span>
                        )}
                        {b.fillsGap && <span className="tag-chip good">补齐阵容短板</span>}
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 3 }}>
                        {b.reason}
                      </div>
                    </div>
                    <div className="mono" style={{ fontSize: 15, fontWeight: 700, color: 'var(--gold-bright)' }}>
                      {b.score}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Full-width Ally vs Enemy Top/Bottom Horse Board + Chat Broadcast */}
          <HorseMatchupPanel
            phase={connection.phase}
            chatSendHotkey={settings.chatSendHotkey || 'PageDown'}
            horseChatPrefs={
              settings.horseChat || { scope: 'both', detail: 'summary', polite: true, anonymous: true }
            }
            horseRules={settings.horseRules}
            strictReadOnlyMode={Boolean(settings.strictReadOnlyMode)}
            simulatorActive={connection.simulatorActive}
            lcuConnected={connection.lcuConnected}
            champSelectTeammates={champSelect.teammates}
            liveScout={liveScout}
            scoutLoading={scoutLoading}
            onRefreshScout={() => void refreshLiveScout(true)}
            db={db}
            bridge={bridge}
            onShowToast={onShowToast}
            onLookupPlayer={onLookupPlayer}
            onOpenLiveScout={onOpenLiveScout}
          />
        </div>
      )}

      {/* ===== Phase 2: In-Progress (3-Pick-1 + Adaptive Build) ===== */}
      {connection.phase === 'InProgress' && liveMatch && myChampion && augmentDecision && (
        <div className="stack">
          {/* Champion Header & Picked Augments Bar */}
          <div className="panel">
            <div className="row-wrap" style={{ justifyContent: 'space-between', gap: 14 }}>
              <div className="row" style={{ gap: 12 }}>
                <SafeIcon src={myChampion.iconUrl} alt={myChampion.name} className="champ-avatar lg" />
                <div>
                  <div className="row-wrap" style={{ gap: 8 }}>
                    <span style={{ fontSize: 18, fontWeight: 800 }}>{myChampion.name}</span>
                    <span className="tag-chip accent">Lv.{liveMatch.level}</span>
                    <span className="mono" style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                      {liveMatch.kills}/{liveMatch.deaths}/{liveMatch.assists}
                    </span>
                    <span className="mono" style={{ fontSize: 12.5, color: 'var(--gold)' }}>
                      {liveMatch.gold}G
                    </span>
                    {myChampionGlobalStat && (
                      <span
                        className="tag-chip"
                        style={{
                          fontFamily: 'var(--font-mono)',
                          fontWeight: 700,
                          color: winRateTone(myChampionGlobalStat.winRate),
                        }}
                      >
                        国服 {myChampionGlobalStat.winRate.toFixed(1)}% · #{myChampionGlobalStat.rank}
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 4 }}>
                    {augmentDecision.archetypeSummary}
                  </div>
                </div>
              </div>

              {/* Picked Augments Chips */}
              <div className="row-wrap">
                <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>本局已选海克斯：</span>
                {pickedAugments.length === 0 ? (
                  <span className="tag-chip">尚未确认已选符文</span>
                ) : (
                  pickedAugments.map((aug) => (
                    <span
                      key={aug.id}
                      className="row"
                      style={{
                        gap: 6,
                        padding: '4px 9px',
                        borderRadius: 6,
                        background: 'var(--bg-elevated)',
                        border: '1px solid var(--border-gold)',
                        fontSize: 12.5,
                      }}
                    >
                      <RarityBadge rarity={aug.rarity} />
                      <span>{aug.name}</span>
                      <button
                        title="移除已选符文"
                        onClick={() => bridge.removePickedAugment(aug.id)}
                        style={{ color: 'var(--text-muted)', display: 'flex' }}
                      >
                        <X size={13} />
                      </button>
                    </span>
                  ))
                )}
              </div>
            </div>
          </div>

          {/* Decision & Reroll Banner */}
          <div
            className={`decision-banner ${augmentDecision.rerollAdvice.shouldReroll ? 'reroll' : 'lock'}`}
          >
            <div>
              <div className="row-wrap" style={{ gap: 8 }}>
                <div className="decision-headline">{augmentDecision.rerollAdvice.headline}</div>
                {augmentDecision.recommendations.length >= 4 && (
                  <span className="tag-chip accent">音乐大师 · 四选一</span>
                )}
              </div>
              <div className="decision-detail">{augmentDecision.rerollAdvice.detail}</div>
            </div>
            <span className="mono panel-subtitle" style={{ flexShrink: 0 }}>
              {liveMatch.lastOcrAt
                ? `识别于 ${new Date(liveMatch.lastOcrAt).toLocaleTimeString('zh-CN', { hour12: false })}`
                : '国服全服胜率 + 离线规则即时演算'}
            </span>
          </div>

          {/* 3-Pick-1 / 4-Pick-1 Cards Grid */}
          <div className={augmentDecision.recommendations.length >= 4 ? 'grid-4' : 'grid-3'}>
            {augmentDecision.recommendations.map((rec) => {
              const isPicked = liveMatch.pickedAugmentIds.includes(rec.augment.id);
              return (
                <div
                  key={`${rec.slotIndex}-${rec.augment.id}`}
                  className={`augment-card ${rec.rank === 1 ? 'top-pick' : ''}`}
                >
                  <div className="row" style={{ justifyContent: 'space-between' }}>
                    <div className="row" style={{ gap: 6 }}>
                      <span
                        className="mono"
                        style={{
                          fontSize: 12,
                          fontWeight: 700,
                          color: rec.rank === 1 ? 'var(--gold-bright)' : 'var(--text-muted)',
                        }}
                      >
                        #{rec.rank} · 卡槽 {rec.slotIndex + 1}
                      </span>
                      <RarityBadge rarity={rec.augment.rarity} />
                    </div>
                    <span
                      className={`tag-chip ${
                        rec.actionLabel === '必拿核心' || rec.actionLabel === '优先选择'
                          ? 'good'
                          : rec.actionLabel === '建议刷新'
                            ? 'warn'
                            : ''
                      }`}
                    >
                      {rec.actionLabel}
                    </span>
                  </div>

                  <div className="augment-head">
                    <SafeIcon
                      src={rec.augment.iconUrl}
                      alt={rec.augment.name}
                      className="augment-icon"
                    />
                    <div style={{ minWidth: 0 }}>
                      <div className="augment-name">{rec.augment.name}</div>
                      {rec.confidence !== undefined && (
                        <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
                          识别置信度 {Math.round(rec.confidence * 100)}%
                        </div>
                      )}
                    </div>
                    <div className="augment-score-box">
                      <div
                        className="augment-score"
                        style={{
                          color: rec.rank === 1 ? 'var(--gold-bright)' : 'var(--text-primary)',
                        }}
                      >
                        {rec.score}
                      </div>
                      <div style={{ marginTop: 3 }}>
                        <TierBadge tier={rec.tier} />
                      </div>
                    </div>
                  </div>

                  {rec.globalWinRate !== undefined && (
                    <div className="stat-strip">
                      <span className="stat-kv">
                        <span className="stat-k">国服胜率</span>
                        <span className="stat-v" style={{ color: winRateTone(rec.globalWinRate) }}>
                          {rec.globalWinRate.toFixed(1)}%
                        </span>
                      </span>
                      {rec.winRateDelta !== undefined && (
                        <span className="stat-kv">
                          <span className="stat-k">相对均线</span>
                          <span className="stat-v" style={{ color: deltaTone(rec.winRateDelta) }}>
                            {rec.winRateDelta >= 0 ? '+' : ''}
                            {rec.winRateDelta.toFixed(1)}%
                          </span>
                        </span>
                      )}
                      {rec.highWinRate != null && (
                        <span className="stat-kv">
                          <span className="stat-k">前5%</span>
                          <span className="stat-v" style={{ color: winRateTone(rec.highWinRate) }}>
                            {rec.highWinRate.toFixed(1)}%
                          </span>
                        </span>
                      )}
                      <span className="stat-kv">
                        <span className="stat-k">样本</span>
                        <span className="stat-v" style={{ fontWeight: 600 }}>
                          {formatSampleCount(rec.globalGames)}
                          {rec.lowSample ? '·平滑' : ''}
                        </span>
                      </span>
                    </div>
                  )}

                  <div className="row-wrap" style={{ gap: 5 }}>
                    {rec.synergyTags.map((t) => (
                      <span key={t} className="tag-chip accent">
                        {t}
                      </span>
                    ))}
                  </div>

                  <div className="augment-reason">{rec.reasons.join(' ')}</div>

                  <p className="augment-desc" title={rec.augment.description}>
                    {rec.augment.description}
                  </p>

                  {rec.linkedItem && (
                    <div
                      className="row"
                      style={{
                        background: 'var(--bg-inset)',
                        padding: '6px 8px',
                        borderRadius: 6,
                        gap: 8,
                      }}
                    >
                      <SafeIcon
                        src={rec.linkedItem.iconUrl}
                        alt={rec.linkedItem.name}
                        className="item-icon sm"
                      />
                      <span style={{ fontSize: 12, color: 'var(--gold-bright)' }}>
                        绑定升级装备：{rec.linkedItem.name}
                      </span>
                    </div>
                  )}

                  <div className="row" style={{ marginTop: 'auto', paddingTop: 4 }}>
                    <button
                      className={`btn btn-sm ${isPicked ? 'btn-emerald' : rec.rank === 1 ? 'btn-primary' : 'btn-secondary'}`}
                      style={{ flex: 1 }}
                      onClick={async () => {
                        if (!isPicked) {
                          await bridge.confirmPickedAugment(rec.augment.id);
                          onShowToast(`已确认选择「${rec.augment.name}」，已刷新后续联动与出装建议`);
                        }
                      }}
                    >
                      <Check size={14} />
                      {isPicked ? '已锁定此符文' : '确认已选'}
                    </button>
                    <button
                      className="btn btn-subtle btn-sm"
                      onClick={() => {
                        setSlotPickerIndex(rec.slotIndex);
                        setSlotSearch('');
                      }}
                    >
                      手动纠偏
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Manual Slot Correction Drawer */}
          {slotPickerIndex !== null && (
            <div className="panel" style={{ borderColor: 'var(--border-gold)' }}>
              <div className="panel-header">
                <div className="panel-title">
                  手动指定卡槽 {slotPickerIndex + 1} 强化符文（共 {db.augments.length} 张官方卡）
                </div>
                <button className="btn btn-subtle btn-sm" onClick={() => setSlotPickerIndex(null)}>
                  关闭
                </button>
              </div>
              <input
                className="input-field"
                style={{ width: '100%', marginBottom: 10 }}
                placeholder="输入中文符文名称或效果关键词，例如：珠光护手、瞄准镜、暴击、收集者..."
                value={slotSearch}
                onChange={(e) => setSlotSearch(e.target.value)}
                autoFocus
              />
              <div className="row-wrap" style={{ maxHeight: 190, overflowY: 'auto' }}>
                {filteredAugments.map((aug) => (
                  <button
                    key={aug.id}
                    className="btn btn-secondary btn-sm"
                    onClick={() => handleReplaceSlot(slotPickerIndex, aug.id)}
                  >
                    <RarityBadge rarity={aug.rarity} />
                    <span>{aug.name}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Dynamic Build + Enemy Matchup */}
          {buildRec && (
            <div className="grid-main-aside">
              <div className="panel">
                <div className="panel-header">
                  <div className="panel-title">
                    <Swords size={16} color="var(--gold-bright)" />
                    随海克斯动态出装路线
                  </div>
                  <span className="panel-subtitle">{buildRec.buildSummary}</span>
                </div>

                {buildRec.globalCoreBuilds && buildRec.globalCoreBuilds.length > 0 && (
                  <div style={{ marginBottom: 12 }}>
                    <div
                      className="row"
                      style={{ justifyContent: 'space-between', marginBottom: 6 }}
                    >
                      <span style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--text-muted)' }}>
                        国服全服流派三件套（点击切换流派，鞋履与备选装自动联动）
                      </span>
                    </div>
                    <div className="core-build-grid">
                      {buildRec.globalCoreBuilds.map((cb, idx) => {
                        const isActive = idx === (buildRec.activeBuildIndex ?? 0);
                        const tagClass =
                          cb.tag === '主流稳健'
                            ? 'mainstream'
                            : cb.tag === '高胜率'
                              ? 'highwr'
                              : 'alt';
                        return (
                          <button
                            key={idx}
                            type="button"
                            className={`core-build-card ${isActive ? 'active' : ''}`}
                            onClick={() => setSelectedBuildIdx(idx)}
                          >
                            <div className="stack" style={{ gap: 5, minWidth: 0 }}>
                              <div className="row" style={{ gap: 5 }}>
                                <span
                                  className="mono"
                                  style={{ fontSize: 11, color: 'var(--text-muted)' }}
                                >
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
                                style={{
                                  fontSize: 12.5,
                                  fontWeight: 700,
                                  color: winRateTone(cb.winRate),
                                }}
                              >
                                {cb.winRate.toFixed(1)}%
                              </div>
                              <div className="mono" style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                                选取 {cb.pickRate.toFixed(1)}%
                              </div>
                              <div className="mono" style={{ fontSize: 9.5, color: 'var(--text-muted)' }}>
                                {formatSampleCount(cb.games)}
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {buildRec.augmentItemSynergies && buildRec.augmentItemSynergies.length > 0 && (
                  <div className="aug-synergy-banner">
                    <div className="row" style={{ gap: 6 }}>
                      <Sparkles size={14} color="var(--emerald)" />
                      <span style={{ fontWeight: 700, color: 'var(--emerald)' }}>
                        国服海克斯×装备质变实测
                      </span>
                    </div>
                    <div className="row-wrap" style={{ gap: 8 }}>
                      {buildRec.augmentItemSynergies.slice(0, 2).map((syn, sIdx) => (
                        <span key={`${syn.augmentName}-${syn.item.id}-${sIdx}`} className="row" style={{ gap: 5 }}>
                          <SafeIcon
                            src={syn.item.iconUrl}
                            alt={syn.item.name}
                            className="item-icon sm"
                          />
                          <span>
                            「{syn.augmentName}」→ <strong>{syn.item.name}</strong>
                          </span>
                          <span className="mono" style={{ fontWeight: 700, color: 'var(--emerald)' }}>
                            {syn.winRate.toFixed(1)}% (+{syn.delta.toFixed(1)}%)
                          </span>
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                <div className="row-wrap" style={{ marginBottom: 12, gap: 10 }}>
                  {buildRec.starter && (
                    <div
                      className="row"
                      style={{
                        background: 'var(--bg-inset)',
                        padding: '7px 10px',
                        borderRadius: 8,
                        border: '1px solid var(--border-subtle)',
                      }}
                    >
                      <SafeIcon
                        src={buildRec.starter.iconUrl}
                        alt={buildRec.starter.name}
                        className="item-icon sm"
                      />
                      <div>
                        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>出门装</div>
                        <div style={{ fontSize: 12.5, fontWeight: 600 }}>
                          {buildRec.starter.name}
                        </div>
                        {buildRec.starterMeta?.reason && (
                          <div
                            className="mono"
                            style={{ fontSize: 10, color: 'var(--text-muted)' }}
                          >
                            {buildRec.starterMeta.reason}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                  <div
                    className="row"
                    style={{
                      background: 'var(--bg-inset)',
                      padding: '7px 10px',
                      borderRadius: 8,
                      border: '1px solid var(--border-subtle)',
                      flex: 1,
                      minWidth: 230,
                      justifyContent: 'space-between',
                      gap: 10,
                    }}
                  >
                    <div className="row" style={{ gap: 8 }}>
                      <SafeIcon
                        src={buildRec.boots.iconUrl}
                        alt={buildRec.boots.name}
                        className="item-icon sm"
                      />
                      <div>
                        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                          国服实测推荐鞋履
                        </div>
                        <div style={{ fontSize: 12.5, fontWeight: 600 }}>
                          {buildRec.boots.name}
                        </div>
                        {buildRec.bootsMeta?.reason && (
                          <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                            {buildRec.bootsMeta.reason}
                          </div>
                        )}
                      </div>
                    </div>
                    {buildRec.bootsMeta?.alternates && buildRec.bootsMeta.alternates.length > 0 && (
                      <div className="row" style={{ gap: 6, flexShrink: 0 }}>
                        <span style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>备选</span>
                        {buildRec.bootsMeta.alternates.map((alt) => (
                          <div
                            key={alt.item.id}
                            className="row"
                            style={{ gap: 3 }}
                            title={`${alt.item.name} · 选鞋占比 ${alt.pickRate?.toFixed(1) ?? '--'}% · 胜率 ${alt.winRate?.toFixed(1) ?? '--'}%`}
                          >
                            <SafeIcon
                              src={alt.item.iconUrl}
                              alt={alt.item.name}
                              className="item-icon sm"
                            />
                            {alt.pickRate !== undefined && (
                              <span
                                className="mono"
                                style={{ fontSize: 10, color: 'var(--text-muted)' }}
                              >
                                {alt.pickRate.toFixed(0)}%
                              </span>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                <div className="grid-2">
                  <div className="stack" style={{ gap: 8 }}>
                    <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--gold-bright)' }}>
                      核心三件套
                    </div>
                    {buildRec.coreItems.map(
                      ({ item, reason, forcedByAugment, winRate, pickRate, delta }) => (
                        <div key={item.id} className="build-item-row">
                          <SafeIcon src={item.iconUrl} alt={item.name} className="item-icon" />
                          <div style={{ minWidth: 0 }}>
                            <div className="row-wrap" style={{ gap: 6 }}>
                              <span className="build-item-name">{item.name}</span>
                              <span
                                className="mono"
                                style={{ fontSize: 11, color: 'var(--text-muted)' }}
                              >
                                {item.gold}G
                              </span>
                              {winRate !== undefined && (
                                <span
                                  className="mono"
                                  style={{
                                    fontSize: 11,
                                    fontWeight: 700,
                                    color: winRateTone(winRate),
                                  }}
                                >
                                  胜率 {winRate.toFixed(1)}%
                                </span>
                              )}
                              {pickRate !== undefined && (
                                <span
                                  className="mono"
                                  style={{ fontSize: 10.5, color: 'var(--text-muted)' }}
                                >
                                  持有 {pickRate.toFixed(0)}%
                                </span>
                              )}
                              {delta !== undefined && (
                                <span
                                  className="mono"
                                  style={{
                                    fontSize: 10.5,
                                    fontWeight: 700,
                                    color: 'var(--emerald)',
                                  }}
                                >
                                  +{delta.toFixed(1)}%
                                </span>
                              )}
                              {forcedByAugment && (
                                <span className="tag-chip accent">海克斯联动</span>
                              )}
                            </div>
                            <div className="build-item-reason">{reason}</div>
                          </div>
                        </div>
                      )
                    )}
                  </div>

                  <div className="stack" style={{ gap: 8 }}>
                    <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--teal)' }}>
                      后期备选与针对变阵（国服本英雄实测）
                    </div>
                    {buildRec.situationalItems.map(({ item, reason, winRate, pickRate }) => (
                      <div key={item.id} className="build-item-row">
                        <SafeIcon src={item.iconUrl} alt={item.name} className="item-icon" />
                        <div style={{ minWidth: 0 }}>
                          <div className="row-wrap" style={{ gap: 6 }}>
                            <span className="build-item-name">{item.name}</span>
                            <span
                              className="mono"
                              style={{ fontSize: 11, color: 'var(--text-muted)' }}
                            >
                              {item.gold}G
                            </span>
                            {winRate !== undefined && (
                              <span
                                className="mono"
                                style={{
                                  fontSize: 11,
                                  fontWeight: 700,
                                  color: winRateTone(winRate),
                                }}
                              >
                                胜率 {winRate.toFixed(1)}%
                              </span>
                            )}
                            {pickRate !== undefined && (
                              <span
                                className="mono"
                                style={{ fontSize: 10.5, color: 'var(--text-muted)' }}
                              >
                                持有 {pickRate.toFixed(0)}%
                              </span>
                            )}
                          </div>
                          <div className="build-item-reason">{reason}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Enemy Matchup Summary */}
              <div className="panel">
                <div className="panel-header">
                  <div className="panel-title">
                    <Shield size={16} color="var(--coral)" />
                    本局敌方阵容特征
                  </div>
                  {onOpenLiveScout && (
                    <button
                      className="btn btn-subtle btn-sm"
                      style={{ padding: '3px 8px', fontSize: 11.5 }}
                      onClick={onOpenLiveScout}
                    >
                      查 10 人战绩
                    </button>
                  )}
                </div>
                <div className="stack" style={{ gap: 8 }}>
                  {enemyChampions.map((ec) => (
                    <div key={ec.key} className="list-row" style={{ padding: '7px 10px' }}>
                      <SafeIcon src={ec.iconUrl} alt={ec.name} className="champ-avatar sm" />
                      <div style={{ flex: 1 }}>
                        <div style={{ fontSize: 13, fontWeight: 600 }}>{ec.name}</div>
                        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                          {ec.damageType.toUpperCase()} · {ec.roles.join(' / ')}
                        </div>
                      </div>
                      {ec.traits.includes('healShield') && (
                        <span className="tag-chip warn">高回复</span>
                      )}
                      {ec.damageType === 'tank' && <span className="tag-chip">前排</span>}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* In-Game Ally vs Enemy Top/Bottom Horse Board + Game Chat Sender */}
          <HorseMatchupPanel
            phase={connection.phase}
            chatSendHotkey={settings.chatSendHotkey || 'PageDown'}
            horseChatPrefs={
              settings.horseChat || { scope: 'both', detail: 'summary', polite: true, anonymous: true }
            }
            horseRules={settings.horseRules}
            strictReadOnlyMode={Boolean(settings.strictReadOnlyMode)}
            simulatorActive={connection.simulatorActive}
            lcuConnected={connection.lcuConnected}
            liveScout={liveScout}
            scoutLoading={scoutLoading}
            onRefreshScout={() => void refreshLiveScout(true)}
            db={db}
            bridge={bridge}
            onShowToast={onShowToast}
            onLookupPlayer={onLookupPlayer}
            onOpenLiveScout={onOpenLiveScout}
          />
        </div>
      )}

      {/* ===== Phase 3: End Of Game Post-Match Review ===== */}
      {connection.phase === 'EndOfGame' && postAnalysis && (
        <div className="panel">
          <div className="panel-header">
            <div className="panel-title">
              赛后即时复盘 · {postAnalysis.record.win ? '胜利' : '惜败'}
            </div>
            <div className="row">
              <TierBadge tier={postAnalysis.grade} />
              <span className="mono" style={{ fontSize: 18, fontWeight: 700, color: 'var(--gold-bright)' }}>
                {postAnalysis.score} 分
              </span>
            </div>
          </div>

          <div className="grid-3" style={{ marginBottom: 14 }}>
            <div className="build-item-row" style={{ flexDirection: 'column', alignItems: 'flex-start' }}>
              <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>本局 KDA</span>
              <span className="mono" style={{ fontSize: 18, fontWeight: 700 }}>
                {postAnalysis.record.kills} / {postAnalysis.record.deaths} / {postAnalysis.record.assists}（{postAnalysis.kdaRatio}）
              </span>
            </div>
            <div className="build-item-row" style={{ flexDirection: 'column', alignItems: 'flex-start' }}>
              <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>分均伤害 (DPM)</span>
              <span className="mono" style={{ fontSize: 18, fontWeight: 700, color: 'var(--gold-bright)' }}>
                {postAnalysis.dpm}
              </span>
            </div>
            <div className="build-item-row" style={{ flexDirection: 'column', alignItems: 'flex-start' }}>
              <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>伤害 / 经济转化率</span>
              <span className="mono" style={{ fontSize: 18, fontWeight: 700, color: 'var(--emerald)' }}>
                {postAnalysis.goldEfficiency}
              </span>
            </div>
          </div>

          <div className="grid-2">
            <div className="stack" style={{ gap: 8 }}>
              <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--emerald)' }}>对局亮点</div>
              {postAnalysis.highlights.map((h, i) => (
                <div key={i} className="augment-reason">{h}</div>
              ))}
            </div>
            <div className="stack" style={{ gap: 8 }}>
              <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--amber)' }}>下局优化建议</div>
              {postAnalysis.suggestions.map((s, i) => (
                <div key={i} className="augment-reason">{s}</div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Disconnected Idle Empty State */}
      {!connection.simulatorActive &&
        connection.phase !== 'ChampSelect' &&
        connection.phase !== 'InProgress' &&
        connection.phase !== 'EndOfGame' && (
          <div className="panel" style={{ padding: '36px 24px', textAlign: 'center' }}>
            <h2 style={{ fontSize: 17, marginBottom: 8 }}>等待检测《英雄联盟》国服客户端</h2>
            <p style={{ fontSize: 13, color: 'var(--text-secondary)', maxWidth: 520, margin: '0 auto 18px', lineHeight: 1.65 }}>
              请直接通过 WeGame 启动英雄联盟并开启<strong>无边框窗口化</strong>模式；进入海克斯大乱斗选人界面或对局后，本助手与桌面悬浮窗会自动联动。你也可以先开启模拟演示模式体验全流程。
            </p>
            <button
              className="btn btn-primary"
              onClick={() => bridge.setSimulatorMode(true, 'InProgress')}
            >
              开启离线模拟模式预览
            </button>
          </div>
        )}
    </div>
  );
};
