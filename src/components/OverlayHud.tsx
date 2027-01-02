import React, { useEffect, useMemo, useState } from 'react';
import { Camera, Check, EyeOff, Lock, RefreshCw, Search, Send, Unlock } from 'lucide-react';
import type { GameDatabase } from '../data/database';
import { evaluateAugmentChoices, rankAllAugmentsForChampion } from '../engine/augmentEngine';
import { recommendBuild } from '../engine/buildEngine';
import { evaluateChampSelect } from '../engine/champSelectEngine';
import {
  buildChampSelectRosterKey,
  buildHorseChatLines,
  evaluateHorseMatchup,
  normalizeHorseRules,
  selectFreshHorseInputs,
} from '../engine/horseEngine';
import type {
  Augment,
  Champion,
  HexPilotAPI,
  HexPilotStateSnapshot,
  LiveTenPlayerScoutResult,
} from '../types/game';
import { RarityBadge, SafeIcon, TierBadge } from './Badges';

interface Props {
  state: HexPilotStateSnapshot;
  db: GameDatabase;
  bridge: HexPilotAPI;
  embeddedPreview?: boolean;
}

export const OverlayHud: React.FC<Props> = ({
  state,
  db,
  bridge,
  embeddedPreview = false,
}) => {
  const { connection, champSelect, liveMatch, settings } = state;
  const [scanning, setScanning] = useState(false);
  const [localMsg, setLocalMsg] = useState<string | null>(null);
  const [manualOpen, setManualOpen] = useState(false);
  const [manualQuery, setManualQuery] = useState('');
  const [selectedBuildIdx, setSelectedBuildIdx] = useState<number | undefined>(undefined);
  const [liveScout, setLiveScout] = useState<LiveTenPlayerScoutResult | null>(null);
  const [sendingChat, setSendingChat] = useState(false);

  const champSelectRosterKey = useMemo(
    () => buildChampSelectRosterKey(champSelect?.teammates),
    [champSelect?.teammates]
  );

  const normRules = useMemo(
    () => normalizeHorseRules(settings.horseRules),
    [settings.horseRules]
  );

  useEffect(() => {
    setLiveScout(null);
    if (connection.phase !== 'ChampSelect' && connection.phase !== 'InProgress') return;
    let active = true;
    void bridge
      .fetchLiveTenPlayerScout({ force: false })
      .then((res) => {
        if (active) setLiveScout(res);
      })
      .catch(() => {
        if (active) setLiveScout(null);
      });
    return () => {
      active = false;
    };
  }, [
    bridge,
    connection.phase,
    connection.simulatorActive,
    connection.lcuConnected,
    connection.liveClientConnected,
    champSelectRosterKey,
  ]);

  const myChampion = useMemo(() => {
    const id =
      connection.phase === 'ChampSelect'
        ? champSelect?.myChampionId
        : liveMatch?.myChampionId;
    return id ? db.championByKey.get(id) ?? null : null;
  }, [connection.phase, champSelect, liveMatch, db]);

  useEffect(() => {
    setSelectedBuildIdx(undefined);
  }, [myChampion?.key]);

  const pickedAugments = useMemo(
    () =>
      (liveMatch?.pickedAugmentIds || [])
        .map((id) => db.augmentById.get(id))
        .filter((a): a is Augment => Boolean(a)),
    [liveMatch?.pickedAugmentIds, db]
  );

  const offeredAugments = useMemo(
    () =>
      (liveMatch?.offeredAugmentIds || [])
        .map((id) => db.augmentById.get(id))
        .filter((a): a is Augment => Boolean(a)),
    [liveMatch?.offeredAugmentIds, db]
  );

  const enemyChampions = useMemo(
    () =>
      (liveMatch?.enemyChampionIds || [])
        .map((id) => db.championByKey.get(id))
        .filter((c): c is Champion => Boolean(c)),
    [liveMatch?.enemyChampionIds, db]
  );

  const decision = useMemo(() => {
    if (!myChampion || offeredAugments.length === 0) return null;
    return evaluateAugmentChoices({
      champion: myChampion,
      offeredAugments,
      pickedAugments,
      enemyChampions,
      db,
    });
  }, [myChampion, offeredAugments, pickedAugments, enemyChampions, db]);

  const build = useMemo(() => {
    if (!myChampion) return null;
    return recommendBuild({
      champion: myChampion,
      pickedAugments,
      enemyChampions,
      selectedBuildIndex: selectedBuildIdx,
      db,
    });
  }, [myChampion, pickedAugments, enemyChampions, selectedBuildIdx, db]);

  const csAdvice = useMemo(() => {
    if (!champSelect) return null;
    return evaluateChampSelect(champSelect, db);
  }, [champSelect, db]);

  const topChampAugments = useMemo(() => {
    if (!myChampion) return [];
    return rankAllAugmentsForChampion(myChampion, db).slice(0, 4);
  }, [myChampion, db]);

  const horseReport = useMemo(() => {
    const { allies, enemies } = selectFreshHorseInputs({
      phase: connection.phase,
      liveScout,
      champSelectTeammates: champSelect?.teammates,
    });
    return evaluateHorseMatchup({ allies, enemies, db, rules: normRules });
  }, [connection.phase, liveScout, champSelect?.teammates, db, normRules]);

  useEffect(() => {
    const unsub = bridge.onToast?.((msg) => {
      if (msg) setLocalMsg(msg);
    });
    return () => unsub?.();
  }, [bridge]);

  const handleQuickSendHorseChat = async (
    mode: 'auto' | 'champ-select' | 'in-game' = 'auto',
    allChat = false
  ) => {
    const prefs = settings.horseChat || {
      scope: 'both' as const,
      detail: 'summary' as const,
      polite: true,
      anonymous: true,
    };
    const lines = buildHorseChatLines(horseReport, {
      scope: prefs.scope,
      detail: prefs.detail,
      anonymous: prefs.anonymous,
      polite: prefs.polite,
      rules: settings.horseRules,
    });
    if (lines.length === 0) {
      setLocalMsg('暂无可播报的马匹战力数据');
      return;
    }
    setSendingChat(true);
    try {
      const res = await bridge.sendChatMessages({
        lines,
        mode,
        allChat,
        focusGame: true,
      });
      setLocalMsg(res.message || res.error || (res.ok ? '已发送' : '发送失败'));
    } finally {
      setSendingChat(false);
    }
  };

  const manualCandidates = useMemo(() => {
    const q = manualQuery.trim().toLowerCase();
    if (!q) return [];
    return db.augments
      .filter((a) => a.name.toLowerCase().includes(q) || a.description.toLowerCase().includes(q))
      .slice(0, 8);
  }, [db.augments, manualQuery]);

  const handleScanNow = async () => {
    setScanning(true);
    setLocalMsg('正在截屏自动识别三选一 / 四选一海克斯卡片...');
    try {
      const res = await bridge.triggerOcrScan();
      if (!res.ok) {
        setLocalMsg(res.error || '识别失败，请检查无边框模式与屏幕校准');
      } else {
        const matched = res.slots.filter((s) => s.matchedAugmentId !== null);
        const total = res.detectedLayout || (res.slots.length === 4 ? 4 : 3);
        const layoutTag = total === 4 ? '（四选一）' : '';
        if (matched.length > 0) {
          setLocalMsg(`识别成功：匹配 ${matched.length}/${total} 张${layoutTag} (${res.elapsedMs}ms)`);
        } else {
          const raw = res.slots.map((s) => s.rawText).filter(Boolean).join(' / ');
          setLocalMsg(
            raw
              ? `未命中海克斯名（识别到：「${raw}」），请微调 3卡/4卡 校准框`
              : '未检测到卡片文字，请确认游戏内正弹出三选一或四选一界面'
          );
        }
      }
    } finally {
      setScanning(false);
    }
  };

  const handleManualAdd = async (augId: number) => {
    const current = liveMatch?.offeredAugmentIds || [];
    const next = [...current.filter((id) => id !== augId), augId].slice(-4);
    await bridge.setOfferedAugments(next);
    setManualQuery('');
  };

  return (
    <div
      className="overlay-hud"
      style={
        embeddedPreview
          ? { height: 610, width: '100%', maxWidth: 352, opacity: settings.overlayOpacity }
          : undefined
      }
    >
      <div className="overlay-dragbar">
        <div className="row" style={{ gap: 7 }}>
          <span
            className={`status-dot ${
              connection.liveClientConnected || connection.simulatorActive ? 'ok' : 'warn'
            }`}
            style={{ marginRight: 0 }}
          />
          <span style={{ fontSize: 12.5, fontWeight: 800, color: 'var(--gold-bright)' }}>
            HexPilot 悬浮窗
          </span>
          {myChampion && (
            <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>· {myChampion.name}</span>
          )}
        </div>
        <div className="row" style={{ gap: 4 }}>
          <button
            className="btn btn-subtle btn-sm"
            style={{ padding: '3px 6px' }}
            title={`截屏识别三/四选一 (${settings.scanHotkey})`}
            onClick={handleScanNow}
            disabled={scanning}
          >
            {scanning ? <RefreshCw size={13} /> : <Camera size={13} />}
          </button>
          <button
            className="btn btn-subtle btn-sm"
            style={{ padding: '3px 6px' }}
            title="切换鼠标穿透"
            onClick={() => bridge.setOverlayClickThrough(!settings.overlayClickThrough)}
          >
            {settings.overlayClickThrough ? <Lock size={13} /> : <Unlock size={13} />}
          </button>
          {!embeddedPreview && (
            <button
              className="btn btn-subtle btn-sm"
              style={{ padding: '3px 6px' }}
              title="隐藏悬浮窗"
              onClick={() => bridge.toggleOverlay(false)}
            >
              <EyeOff size={13} />
            </button>
          )}
        </div>
      </div>

      <div className="overlay-body">
        {/* Champ Select Compact View */}
        {connection.phase === 'ChampSelect' && csAdvice && (
          <>
            <div className="overlay-card rank-1">
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <div className="row" style={{ gap: 6 }}>
                  <span style={{ fontSize: 12.5, fontWeight: 700 }}>推荐召唤师技能</span>
                  {csAdvice.globalStat && (
                    <span
                      className="mono"
                      style={{
                        fontSize: 11,
                        fontWeight: 700,
                        color:
                          csAdvice.globalStat.winRate >= 51.8
                            ? 'var(--emerald)'
                            : csAdvice.globalStat.winRate <= 48.2
                              ? 'var(--coral)'
                              : 'var(--gold-bright)',
                      }}
                    >
                      国服 {csAdvice.globalStat.winRate.toFixed(1)}% · #{csAdvice.globalStat.rank}
                    </span>
                  )}
                </div>
                <TierBadge tier={csAdvice.tier} />
              </div>
              <div className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
                <div className="row" style={{ gap: 8 }}>
                  {csAdvice.recommendedSpells.map((sp) => (
                    <div key={sp.id} className="row" style={{ gap: 5 }}>
                      <SafeIcon src={sp.iconUrl} alt={sp.name} className="item-icon sm" />
                      <span style={{ fontSize: 12 }}>{sp.name}</span>
                    </div>
                  ))}
                </div>
                {csAdvice.spellPairWinRate !== undefined && (
                  <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                    组合 {csAdvice.spellPairWinRate.toFixed(1)}%
                  </span>
                )}
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                {csAdvice.spellReason}
              </div>
            </div>

            {csAdvice.benchSuggestions.length > 0 && (
              <div className="overlay-card">
                <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--gold-bright)' }}>
                  备战席推荐换人
                </div>
                {csAdvice.benchSuggestions.slice(0, 3).map((b) => (
                  <div key={b.champion.key} className="row" style={{ justifyContent: 'space-between' }}>
                    <div className="row" style={{ gap: 6 }}>
                      <SafeIcon src={b.champion.iconUrl} alt={b.champion.name} className="champ-avatar sm" />
                      <div>
                        <div className="row" style={{ gap: 5 }}>
                          <span style={{ fontSize: 12, fontWeight: 600 }}>{b.champion.name}</span>
                          {b.globalWinRate !== undefined && (
                            <span
                              className="mono"
                              style={{
                                fontSize: 10.5,
                                fontWeight: 700,
                                color:
                                  b.globalWinRate >= 51.8
                                    ? 'var(--emerald)'
                                    : b.globalWinRate <= 48.2
                                      ? 'var(--coral)'
                                      : 'var(--text-secondary)',
                              }}
                            >
                              {b.globalWinRate.toFixed(1)}%
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>{b.reason}</div>
                      </div>
                    </div>
                    <TierBadge tier={b.tier} />
                  </div>
                ))}
              </div>
            )}

            {topChampAugments.length > 0 && (
              <div className="overlay-card">
                <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--gold-bright)' }}>
                  {myChampion?.name} · 顶级适配海克斯速览
                </div>
                {topChampAugments.map((entry) => (
                  <div key={entry.augment.id} className="row" style={{ justifyContent: 'space-between', gap: 6 }}>
                    <div className="row" style={{ gap: 6, minWidth: 0 }}>
                      <SafeIcon src={entry.augment.iconUrl} alt={entry.augment.name} className="item-icon sm" />
                      <span style={{ fontSize: 12, fontWeight: 600 }}>{entry.augment.name}</span>
                      <RarityBadge rarity={entry.augment.rarity} />
                    </div>
                    <div className="row" style={{ gap: 5, flexShrink: 0 }}>
                      {entry.globalWinRate !== undefined && (
                        <span
                          className="mono"
                          style={{
                            fontSize: 10.5,
                            fontWeight: 700,
                            color: entry.globalWinRate >= 52 ? 'var(--emerald)' : 'var(--text-secondary)',
                          }}
                        >
                          {entry.globalWinRate.toFixed(1)}%
                        </span>
                      )}
                      <TierBadge tier={entry.tier} />
                    </div>
                  </div>
                ))}
              </div>
            )}

            {build && (
              <div className="overlay-card">
                <div className="row" style={{ justifyContent: 'space-between', gap: 6 }}>
                  <span style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--teal)' }}>
                    国服核心出装预览
                  </span>
                  {build.globalCoreBuilds?.[build.activeBuildIndex ?? 0] && (
                    <span className="mono" style={{ fontSize: 10.5, color: 'var(--emerald)' }}>
                      胜率 {build.globalCoreBuilds[build.activeBuildIndex ?? 0].winRate.toFixed(1)}% · 选{' '}
                      {build.globalCoreBuilds[build.activeBuildIndex ?? 0].pickRate.toFixed(1)}%
                    </span>
                  )}
                </div>
                {build.globalCoreBuilds && build.globalCoreBuilds.length > 1 && (
                  <div className="hud-build-tabs">
                    {build.globalCoreBuilds.map((cb, idx) => (
                      <button
                        key={idx}
                        type="button"
                        className={`hud-build-tab ${idx === (build.activeBuildIndex ?? 0) ? 'active' : ''}`}
                        onClick={() => setSelectedBuildIdx(idx)}
                      >
                        #{idx + 1} {cb.tag || '流派'}
                      </button>
                    ))}
                  </div>
                )}
                <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                  {build.starter && (
                    <SafeIcon
                      src={build.starter.iconUrl}
                      alt={build.starter.name}
                      title={`出门：${build.starter.name}`}
                      className="item-icon sm"
                    />
                  )}
                  <SafeIcon
                    src={build.boots.iconUrl}
                    alt={build.boots.name}
                    title={`鞋履：${build.boots.name}${build.bootsMeta?.pickRate !== undefined ? ` (${build.bootsMeta.pickRate.toFixed(0)}%)` : ''}`}
                    className="item-icon sm"
                  />
                  {build.coreItems.map(({ item, winRate }) => (
                    <SafeIcon
                      key={item.id}
                      src={item.iconUrl}
                      alt={item.name}
                      title={`核心：${item.name}${winRate !== undefined ? ` · 胜率 ${winRate.toFixed(1)}%` : ''}`}
                      className="item-icon sm"
                    />
                  ))}
                  {build.situationalItems.slice(0, 2).map(({ item, winRate }) => (
                    <SafeIcon
                      key={item.id}
                      src={item.iconUrl}
                      alt={item.name}
                      title={`备选：${item.name}${winRate !== undefined ? ` · 胜率 ${winRate.toFixed(1)}%` : ''}`}
                      className="item-icon sm"
                    />
                  ))}
                </div>
              </div>
            )}

            {(horseReport.allies.knownCount > 0 || horseReport.enemies.knownCount > 0) && (
              <div className="overlay-card">
                <div className="row" style={{ justifyContent: 'space-between', gap: 6 }}>
                  <span style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--gold-bright)' }}>
                    选人{normRules.labels.top}/{normRules.labels.bottom}速览
                  </span>
                  <button
                    className="btn btn-secondary btn-sm"
                    style={{ padding: '2px 7px', fontSize: 10.5 }}
                    disabled={sendingChat || settings.strictReadOnlyMode}
                    title={
                      settings.strictReadOnlyMode
                        ? '已开启纯只读安全模式，请在设置中心关闭'
                        : '通过官方 LCU 接口直发到选人聊天室'
                    }
                    onClick={() => void handleQuickSendHorseChat('champ-select', false)}
                  >
                    <Send size={11} />
                    {sendingChat ? '发送中' : `发选人 (${settings.chatSendHotkey || 'PageDown'})`}
                  </button>
                </div>
                {localMsg && (
                  <div style={{ fontSize: 10.5, color: 'var(--amber)', lineHeight: 1.4 }}>
                    {localMsg}
                  </div>
                )}
                {horseReport.allies.topHorse && (
                  <div className="row" style={{ justifyContent: 'space-between', fontSize: 11 }}>
                    <span style={{ color: 'var(--emerald)', fontWeight: 700 }}>
                      ★ 我方{normRules.labels.top}：{horseReport.allies.topHorse.championName}({horseReport.allies.topHorse.shortName})
                    </span>
                    <span className="mono" style={{ color: 'var(--text-secondary)' }}>
                      {horseReport.allies.topHorse.recentWinRate}%
                    </span>
                  </div>
                )}
                {horseReport.allies.bottomHorse && (
                  <div className="row" style={{ justifyContent: 'space-between', fontSize: 11 }}>
                    <span style={{ color: 'var(--coral)', fontWeight: 700 }}>
                      ▼ 我方{horseReport.allies.bottomHorse.horseTier === 'bottom' ? normRules.labels.bottom : normRules.labels.lower}：{horseReport.allies.bottomHorse.championName}({horseReport.allies.bottomHorse.shortName})
                    </span>
                    <span className="mono" style={{ color: 'var(--text-secondary)' }}>
                      {horseReport.allies.bottomHorse.recentWinRate}%
                    </span>
                  </div>
                )}
                {horseReport.enemies.topHorse && (
                  <div className="row" style={{ justifyContent: 'space-between', fontSize: 11 }}>
                    <span style={{ color: 'var(--amber)', fontWeight: 700 }}>
                      ★ 敌方{normRules.labels.top}：{horseReport.enemies.topHorse.championName}({horseReport.enemies.topHorse.shortName})
                    </span>
                    <span className="mono" style={{ color: 'var(--text-secondary)' }}>
                      {horseReport.enemies.topHorse.recentWinRate}%
                    </span>
                  </div>
                )}
                {horseReport.enemies.bottomHorse && (
                  <div className="row" style={{ justifyContent: 'space-between', fontSize: 11 }}>
                    <span style={{ color: 'var(--teal)', fontWeight: 700 }}>
                      ▼ 敌方{horseReport.enemies.bottomHorse.horseTier === 'bottom' ? normRules.labels.bottom : normRules.labels.lower}：{horseReport.enemies.bottomHorse.championName}({horseReport.enemies.bottomHorse.shortName})
                    </span>
                    <span className="mono" style={{ color: 'var(--text-secondary)' }}>
                      {horseReport.enemies.bottomHorse.recentWinRate}%
                    </span>
                  </div>
                )}
              </div>
            )}
          </>
        )}

        {/* In-Progress View — NEVER blank, always shows scan action + status + build */}
        {connection.phase === 'InProgress' && (
          <>
            {/* Quick Scan Action & Auto-Scan Control */}
            <div className="overlay-card">
              <div className="row" style={{ gap: 6 }}>
                <button
                  className="btn btn-primary btn-sm"
                  style={{ flex: 1, fontSize: 12 }}
                  onClick={handleScanNow}
                  disabled={scanning}
                >
                  {scanning ? <RefreshCw size={13} /> : <Camera size={13} />}
                  {scanning ? '识别中...' : `识别三/四选一 (${settings.scanHotkey})`}
                </button>
                <button
                  className={`btn btn-sm ${settings.autoScanEnabled ? 'btn-emerald' : 'btn-secondary'}`}
                  style={{ fontSize: 11, padding: '5px 8px' }}
                  disabled={settings.strictReadOnlyMode}
                  title={
                    settings.strictReadOnlyMode
                      ? '已开启纯只读安全模式，后台自动识别已锁定（仍可按快捷键手动识别）'
                      : '默认关闭以零后台占用（按 Alt+F 随时手动识别）；开启后每 4.5 秒仅在画面变化时自动检测'
                  }
                  onClick={() => bridge.updateSettings({ autoScanEnabled: !settings.autoScanEnabled })}
                >
                  自动:{settings.autoScanEnabled ? '开' : '关'}
                </button>
                <button
                  className="btn btn-subtle btn-sm"
                  style={{ padding: '5px 7px' }}
                  title="手动输入符文名查分"
                  onClick={() => setManualOpen((v) => !v)}
                >
                  <Search size={13} />
                </button>
              </div>

              {(localMsg || liveMatch?.lastOcrError || liveMatch?.lastOcrStatus) && (
                <div
                  style={{
                    fontSize: 11,
                    lineHeight: 1.4,
                    color: localMsg
                      ? 'var(--gold-bright)'
                      : liveMatch?.lastOcrError
                        ? 'var(--amber)'
                        : 'var(--text-secondary)',
                  }}
                >
                  {localMsg || liveMatch?.lastOcrError || liveMatch?.lastOcrStatus}
                </div>
              )}

              {!decision && !liveMatch?.lastOcrError && !localMsg && (
                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                  游戏弹出海克斯三/四选一时，点上方按钮或按 <span className="mono">{settings.scanHotkey}</span> 立即识别打分
                  {settings.autoScanEnabled ? '（已开启自动识别）' : ''}。
                </div>
              )}

              {manualOpen && (
                <div className="stack" style={{ gap: 6, marginTop: 4 }}>
                  <input
                    className="input-field"
                    style={{ width: '100%', padding: '5px 8px', fontSize: 12 }}
                    placeholder="输入海克斯名字添加对比，如：易损、循环往复..."
                    value={manualQuery}
                    onChange={(e) => setManualQuery(e.target.value)}
                  />
                  {manualCandidates.length > 0 && (
                    <div className="row-wrap" style={{ gap: 4 }}>
                      {manualCandidates.map((aug) => (
                        <button
                          key={aug.id}
                          className="btn btn-secondary btn-sm"
                          style={{ padding: '3px 7px', fontSize: 11 }}
                          onClick={() => handleManualAdd(aug.id)}
                        >
                          <RarityBadge rarity={aug.rarity} />
                          <span>{aug.name}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Ranked 3-Pick-1 Augment Recommendations */}
            {decision && (
              <>
                <div
                  className="overlay-card"
                  style={{
                    borderColor: decision.rerollAdvice.shouldReroll
                      ? 'rgba(245, 158, 11, 0.45)'
                      : 'rgba(52, 211, 153, 0.4)',
                    background: decision.rerollAdvice.shouldReroll
                      ? 'rgba(245, 158, 11, 0.1)'
                      : 'rgba(52, 211, 153, 0.09)',
                  }}
                >
                  <div className="row" style={{ justifyContent: 'space-between', gap: 6 }}>
                    <div style={{ fontSize: 12.5, fontWeight: 700 }}>
                      {decision.rerollAdvice.headline}
                    </div>
                    {decision.recommendations.length >= 4 && (
                      <span className="tag-chip accent" style={{ fontSize: 10, flexShrink: 0 }}>
                        四选一
                      </span>
                    )}
                  </div>
                </div>

                {decision.recommendations.map((rec) => {
                  const isPicked = liveMatch?.pickedAugmentIds.includes(rec.augment.id);
                  return (
                    <div
                      key={`${rec.slotIndex}-${rec.augment.id}`}
                      className={`overlay-card ${rec.rank === 1 ? 'rank-1' : ''}`}
                    >
                      <div className="row" style={{ justifyContent: 'space-between' }}>
                        <div className="row" style={{ gap: 6, minWidth: 0 }}>
                          <span
                            className="mono"
                            style={{
                              fontSize: 11.5,
                              fontWeight: 700,
                              color: rec.rank === 1 ? 'var(--gold-bright)' : 'var(--text-muted)',
                            }}
                          >
                            #{rec.rank}
                          </span>
                          <SafeIcon
                            src={rec.augment.iconUrl}
                            alt={rec.augment.name}
                            className="item-icon sm"
                          />
                          <span style={{ fontSize: 13, fontWeight: 700 }}>{rec.augment.name}</span>
                          <RarityBadge rarity={rec.augment.rarity} />
                        </div>
                        <div className="row" style={{ gap: 5 }}>
                          <span className="mono" style={{ fontSize: 14, fontWeight: 700 }}>
                            {rec.score}
                          </span>
                          <TierBadge tier={rec.tier} />
                        </div>
                      </div>
                      {rec.globalWinRate !== undefined && (
                        <div
                          className="row-wrap mono"
                          style={{
                            gap: 8,
                            fontSize: 11,
                            color: 'var(--text-secondary)',
                            background: 'rgba(255, 255, 255, 0.04)',
                            padding: '3px 7px',
                            borderRadius: 5,
                          }}
                        >
                          <span
                            style={{
                              fontWeight: 700,
                              color:
                                rec.globalWinRate >= 52
                                  ? 'var(--emerald)'
                                  : rec.globalWinRate <= 48
                                    ? 'var(--coral)'
                                    : 'var(--text-primary)',
                            }}
                          >
                            国服 {rec.globalWinRate.toFixed(1)}%
                            {rec.winRateDelta !== undefined && (
                              <span
                                style={{
                                  marginLeft: 3,
                                  color:
                                    rec.winRateDelta >= 0.5
                                      ? 'var(--emerald)'
                                      : rec.winRateDelta <= -0.5
                                        ? 'var(--coral)'
                                        : 'var(--text-secondary)',
                                }}
                              >
                                ({rec.winRateDelta >= 0 ? '+' : ''}
                                {rec.winRateDelta.toFixed(1)}%)
                              </span>
                            )}
                          </span>
                          {rec.highWinRate != null && (
                            <span>前5% {rec.highWinRate.toFixed(1)}%</span>
                          )}
                          {rec.globalGames !== undefined && (
                            <span style={{ color: 'var(--text-muted)' }}>
                              {rec.globalGames >= 10000
                                ? `${(rec.globalGames / 10000).toFixed(1)}万场`
                                : `${rec.globalGames}场`}
                            </span>
                          )}
                        </div>
                      )}
                      <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                        {rec.reasons[0]}
                      </div>
                      <div className="row" style={{ justifyContent: 'space-between', marginTop: 2 }}>
                        <div className="row" style={{ gap: 4 }}>
                          {rec.synergyTags.slice(0, 2).map((t) => (
                            <span key={t} className="tag-chip accent" style={{ fontSize: 10.5 }}>
                              {t}
                            </span>
                          ))}
                        </div>
                        <button
                          className={`btn btn-sm ${isPicked ? 'btn-emerald' : 'btn-secondary'}`}
                          style={{ padding: '2px 8px', fontSize: 11 }}
                          title={isPicked ? '再次点击取消已选' : '标记为本局已选并刷新出装推荐'}
                          onClick={() =>
                            isPicked
                              ? bridge.removePickedAugment(rec.augment.id)
                              : bridge.confirmPickedAugment(rec.augment.id)
                          }
                        >
                          <Check size={12} />
                          {isPicked ? '已选' : '选这张'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </>
            )}

            {/* Dynamic Recommended Build — ALWAYS visible during InProgress */}
            {build && (
              <div className="overlay-card">
                <div className="row" style={{ justifyContent: 'space-between', gap: 6 }}>
                  <span style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--gold-bright)' }}>
                    {myChampion?.name} · 动态推荐出装
                  </span>
                  <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                    {pickedAugments.length > 0
                      ? `已联动 ${pickedAugments.length} 符文`
                      : build.globalCoreBuilds?.[build.activeBuildIndex ?? 0]
                        ? `胜率 ${build.globalCoreBuilds[build.activeBuildIndex ?? 0].winRate.toFixed(1)}% · 选 ${build.globalCoreBuilds[build.activeBuildIndex ?? 0].pickRate.toFixed(1)}%`
                        : '已结合敌方阵容'}
                  </span>
                </div>
                {build.globalCoreBuilds && build.globalCoreBuilds.length > 1 && (
                  <div className="hud-build-tabs">
                    {build.globalCoreBuilds.map((cb, idx) => (
                      <button
                        key={idx}
                        type="button"
                        className={`hud-build-tab ${idx === (build.activeBuildIndex ?? 0) ? 'active' : ''}`}
                        onClick={() => setSelectedBuildIdx(idx)}
                      >
                        #{idx + 1} {cb.tag || '流派'}
                      </button>
                    ))}
                  </div>
                )}
                <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                  {build.starter && (
                    <SafeIcon
                      src={build.starter.iconUrl}
                      alt={build.starter.name}
                      title={`出门：${build.starter.name}`}
                      className="item-icon sm"
                    />
                  )}
                  <SafeIcon
                    src={build.boots.iconUrl}
                    alt={build.boots.name}
                    title={`鞋履：${build.boots.name}${build.bootsMeta?.reason ? ` · ${build.bootsMeta.reason}` : ''}`}
                    className="item-icon sm"
                  />
                  {build.coreItems.map(({ item, winRate, pickRate }) => (
                    <SafeIcon
                      key={item.id}
                      src={item.iconUrl}
                      alt={item.name}
                      title={`核心：${item.name}${winRate !== undefined ? ` · 胜率 ${winRate.toFixed(1)}%` : ''}${pickRate !== undefined ? ` · 持有 ${pickRate.toFixed(0)}%` : ''}`}
                      className="item-icon sm"
                    />
                  ))}
                  {build.situationalItems.slice(0, 2).map(({ item, winRate, pickRate }) => (
                    <SafeIcon
                      key={item.id}
                      src={item.iconUrl}
                      alt={item.name}
                      title={`备选：${item.name}${winRate !== undefined ? ` · 胜率 ${winRate.toFixed(1)}%` : ''}${pickRate !== undefined ? ` · 持有 ${pickRate.toFixed(0)}%` : ''}`}
                      className="item-icon sm"
                    />
                  ))}
                </div>
                <div style={{ fontSize: 11, color: 'var(--text-secondary)', lineHeight: 1.4 }}>
                  {build.buildSummary}
                </div>
              </div>
            )}

            {(horseReport.allies.knownCount > 0 || horseReport.enemies.knownCount > 0) && (
              <div className="overlay-card">
                <div className="row" style={{ justifyContent: 'space-between', gap: 6 }}>
                  <span style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--gold-bright)' }}>
                    本局{normRules.labels.top}/{normRules.labels.bottom}速览
                  </span>
                  <div className="row" style={{ gap: 4 }}>
                    <button
                      className={`btn btn-sm ${settings.strictReadOnlyMode ? 'btn-secondary' : 'btn-primary'}`}
                      style={{ padding: '2px 7px', fontSize: 10.5 }}
                      disabled={sendingChat || settings.strictReadOnlyMode}
                      title={
                        settings.strictReadOnlyMode
                          ? '已开启纯只读安全模式，请在设置中心关闭后再一键发送'
                          : '点击自动切回游戏并通过 Unicode 一键发到队内聊天'
                      }
                      onClick={() => void handleQuickSendHorseChat('in-game', false)}
                    >
                      <Send size={10} />
                      {sendingChat ? '发送中' : '一键发队内'}
                    </button>
                    <button
                      className="btn btn-secondary btn-sm"
                      style={{ padding: '2px 6px', fontSize: 10.5 }}
                      disabled={sendingChat || settings.strictReadOnlyMode}
                      title="点击自动切回游戏并通过 Unicode 一键发到全体聊天 (/all)"
                      onClick={() => void handleQuickSendHorseChat('in-game', true)}
                    >
                      发全体
                    </button>
                  </div>
                </div>
                <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                  {horseReport.advantageLabel}
                </div>
                {localMsg && (
                  <div style={{ fontSize: 10.5, color: 'var(--gold-bright)', lineHeight: 1.35 }}>
                    {localMsg}
                  </div>
                )}
                {horseReport.allies.topHorse && (
                  <div className="row" style={{ justifyContent: 'space-between', fontSize: 11 }}>
                    <span style={{ color: 'var(--emerald)', fontWeight: 700 }}>
                      ★ 我方{normRules.labels.top}：{horseReport.allies.topHorse.championName}({horseReport.allies.topHorse.shortName})
                    </span>
                    <span className="mono" style={{ color: 'var(--text-secondary)' }}>
                      {horseReport.allies.topHorse.recentWinRate}%
                    </span>
                  </div>
                )}
                {horseReport.allies.bottomHorse && (
                  <div className="row" style={{ justifyContent: 'space-between', fontSize: 11 }}>
                    <span style={{ color: 'var(--coral)', fontWeight: 700 }}>
                      ▼ 我方{horseReport.allies.bottomHorse.horseTier === 'bottom' ? normRules.labels.bottom : normRules.labels.lower}：{horseReport.allies.bottomHorse.championName}({horseReport.allies.bottomHorse.shortName})
                    </span>
                    <span className="mono" style={{ color: 'var(--text-secondary)' }}>
                      {horseReport.allies.bottomHorse.recentWinRate}%
                    </span>
                  </div>
                )}
                {horseReport.enemies.topHorse && (
                  <div className="row" style={{ justifyContent: 'space-between', fontSize: 11 }}>
                    <span style={{ color: 'var(--amber)', fontWeight: 700 }}>
                      ★ 敌方{normRules.labels.top}：{horseReport.enemies.topHorse.championName}({horseReport.enemies.topHorse.shortName})
                    </span>
                    <span className="mono" style={{ color: 'var(--text-secondary)' }}>
                      {horseReport.enemies.topHorse.recentWinRate}%
                    </span>
                  </div>
                )}
                {horseReport.enemies.bottomHorse && (
                  <div className="row" style={{ justifyContent: 'space-between', fontSize: 11 }}>
                    <span style={{ color: 'var(--teal)', fontWeight: 700 }}>
                      ▼ 敌方{horseReport.enemies.bottomHorse.horseTier === 'bottom' ? normRules.labels.bottom : normRules.labels.lower}：{horseReport.enemies.bottomHorse.championName}({horseReport.enemies.bottomHorse.shortName})
                    </span>
                    <span className="mono" style={{ color: 'var(--text-secondary)' }}>
                      {horseReport.enemies.bottomHorse.recentWinRate}%
                    </span>
                  </div>
                )}
              </div>
            )}
          </>
        )}

        {connection.phase !== 'ChampSelect' && connection.phase !== 'InProgress' && (
          <div className="overlay-card" style={{ textAlign: 'center', padding: '22px 12px' }}>
            <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 6 }}>悬浮窗待命中</div>
            <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
              进入海克斯大乱斗选人或对局后自动切换面板，按{' '}
              <span className="mono">{settings.scanHotkey}</span> 随时识别三/四选一。
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
