import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Copy,
  Crown,
  MessageSquare,
  RefreshCw,
  Send,
  ShieldCheck,
  Swords,
  Users,
} from 'lucide-react';
import type { GameDatabase } from '../data/database';
import {
  buildHorseChatLines,
  evaluateHorseMatchup,
  normalizeHorseRules,
  selectFreshHorseInputs,
  type HorseChatDetail,
  type HorseChatScope,
  type HorseEvaluatedPlayer,
  type HorseTeamSummary,
} from '../engine/horseEngine';
import type {
  ChatSendMode,
  GamePhase,
  HexPilotAPI,
  HorseTierRuleConfig,
  LiveTenPlayerScoutResult,
  TeammateProfile,
} from '../types/game';
import { SafeIcon } from './Badges';

interface Props {
  phase: GamePhase;
  chatSendHotkey: string;
  horseChatPrefs: {
    scope: HorseChatScope;
    detail: HorseChatDetail;
    polite: boolean;
    anonymous: boolean;
  };
  horseRules?: HorseTierRuleConfig;
  strictReadOnlyMode: boolean;
  simulatorActive: boolean;
  lcuConnected: boolean;
  champSelectTeammates?: TeammateProfile[];
  liveScout: LiveTenPlayerScoutResult | null;
  scoutLoading: boolean;
  onRefreshScout: () => void;
  db: GameDatabase;
  bridge: HexPilotAPI;
  onShowToast: (msg: string) => void;
  onLookupPlayer?: (puuid: string, riotId: string) => void;
  onOpenLiveScout?: () => void;
}

export const HorseMatchupPanel: React.FC<Props> = ({
  phase,
  chatSendHotkey,
  horseChatPrefs,
  horseRules,
  strictReadOnlyMode,
  simulatorActive,
  lcuConnected,
  champSelectTeammates,
  liveScout,
  scoutLoading,
  onRefreshScout,
  db,
  bridge,
  onShowToast,
  onLookupPlayer,
  onOpenLiveScout,
}) => {
  const { scope, detail, anonymous, polite } = horseChatPrefs;
  const normRules = useMemo(() => normalizeHorseRules(horseRules), [horseRules]);
  const [customText, setCustomText] = useState<string | null>(null);
  const [sendingMode, setSendingMode] = useState<ChatSendMode | null>(null);

  const patchHorsePrefs = (partial: Partial<Props['horseChatPrefs']>) => {
    setCustomText(null);
    void bridge.updateSettings({
      horseChat: {
        ...horseChatPrefs,
        ...partial,
      },
    });
  };

  // Strictly guard against previous-match scout data leaking into ChampSelect and sync live champion swaps
  const { allies: alliesInput, enemies: enemiesInput } = useMemo(
    () =>
      selectFreshHorseInputs({
        phase,
        liveScout,
        champSelectTeammates,
      }),
    [phase, liveScout, champSelectTeammates]
  );

  const rosterSignature = useMemo(() => {
    const a = alliesInput.map((p) => p.puuid).sort().join(',');
    const e = enemiesInput.map((p) => p.puuid).sort().join(',');
    return `${phase}|${a}|${e}`;
  }, [phase, alliesInput, enemiesInput]);

  useEffect(() => {
    setCustomText(null);
  }, [rosterSignature]);

  const report = useMemo(
    () =>
      evaluateHorseMatchup({
        allies: alliesInput,
        enemies: enemiesInput,
        db,
        rules: normRules,
      }),
    [alliesInput, enemiesInput, db, normRules]
  );

  const autoLines = useMemo(
    () => buildHorseChatLines(report, { scope, detail, anonymous, polite, rules: normRules }),
    [report, scope, detail, anonymous, polite, normRules]
  );

  const autoText = useMemo(() => autoLines.join('\n'), [autoLines]);
  const displayText = customText !== null ? customText : autoText;

  const activeLines = useMemo(
    () =>
      displayText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .slice(0, 4),
    [displayText]
  );

  // Sync prepared draft to Electron main process so pressing PageDown uses the exact drafted lines
  useEffect(() => {
    void bridge.setQuickChatDraft({ lines: activeLines });
  }, [bridge, activeLines]);

  const [sendingTag, setSendingTag] = useState<string | null>(null);

  const handleSend = async (mode: ChatSendMode, allChat = false) => {
    if (activeLines.length === 0) {
      onShowToast('当前暂无可发送的战力播报文案');
      return;
    }
    const tag = `${mode}:${allChat ? 'all' : 'team'}`;
    setSendingTag(tag);
    setSendingMode(mode);
    try {
      const res = await bridge.sendChatMessages({
        lines: activeLines,
        mode,
        allChat,
        focusGame: true,
      });
      onShowToast(res.message || res.error || (res.ok ? '已发送' : '操作失败'));
    } finally {
      setSendingMode(null);
      setSendingTag(null);
    }
  };

  const renderSideColumn = (sideLabel: string, side: HorseTeamSummary, accentColor: string, isEnemy: boolean) => (
    <div
      style={{
        background: 'var(--bg-surface)',
        border: '1px solid var(--border-subtle)',
        borderRadius: 10,
        padding: '11px 12px',
      }}
    >
      <div className="row-wrap" style={{ justifyContent: 'space-between', marginBottom: 10, gap: 8 }}>
        <div className="row" style={{ gap: 6 }}>
          <Swords size={15} color={accentColor} />
          <span style={{ fontSize: 13.5, fontWeight: 800, color: accentColor }}>{sideLabel}</span>
          {side.knownCount > 0 && (
            <span className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
              均分 {side.avgScore} · 均胜 {side.avgWinRate}%
            </span>
          )}
        </div>
        {side.knownCount > 0 && (
          <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
            按马匹战力从高到低
          </span>
        )}
      </div>

      {side.players.length === 0 ? (
        <div
          style={{
            padding: '18px 12px',
            borderRadius: 8,
            background: 'var(--bg-inset)',
            border: '1px dashed var(--border-strong)',
            fontSize: 12,
            color: 'var(--text-secondary)',
            lineHeight: 1.6,
          }}
        >
          {isEnemy ? (
            <>
              <div style={{ fontWeight: 700, color: 'var(--text-primary)', marginBottom: 4 }}>
                国服常规选人阶段拳头客户端隐藏敌方身份
              </div>
              进入读条/开局后点击右上角 <strong>「刷新战力」</strong>（或在游戏内直接按{' '}
              <span className="mono">{chatSendHotkey}</span>），将自动拉取敌方 5 人的上等马 / 下等马战力数据；自定义房间选人阶段可直接显示。
            </>
          ) : (
            '等待国服客户端同步当前队伍名单...'
          )}
        </div>
      ) : (
        <>
          {/* Top Horse & Bottom Horse Spotlight */}
          {(side.topHorse || side.bottomHorse) && (
            <div className="horse-spotlight-grid">
              {side.topHorse && (
                <div className="horse-spotlight top-spot">
                  <SafeIcon
                    src={db.championByKey.get(side.topHorse.championId)?.iconUrl}
                    alt={side.topHorse.championName}
                    className="champ-avatar sm"
                  />
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div className="row" style={{ gap: 4 }}>
                      <Crown size={12} color="var(--emerald)" />
                      <span style={{ fontSize: 11, fontWeight: 800, color: 'var(--emerald)' }}>
                        {isEnemy ? `敌方${normRules.labels.top}` : `我方${normRules.labels.top}`}
                      </span>
                      <span className="mono" style={{ fontSize: 11, fontWeight: 700, marginLeft: 'auto' }}>
                        {side.topHorse.horseScore}分
                      </span>
                    </div>
                    <div
                      style={{
                        fontSize: 12.5,
                        fontWeight: 700,
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                      title={`${side.topHorse.championName} · ${side.topHorse.riotId}`}
                    >
                      {side.topHorse.championName} · {side.topHorse.shortName}
                    </div>
                    <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-secondary)' }}>
                      胜率 {side.topHorse.recentWinRate}% · KDA {side.topHorse.avgKda}
                      {side.topHorse.streak >= 3 ? ` · ${side.topHorse.streak}连胜` : ''}
                    </div>
                  </div>
                </div>
              )}

              {side.bottomHorse && side.bottomHorse.puuid !== side.topHorse?.puuid && (
                <div className="horse-spotlight bottom-spot">
                  <SafeIcon
                    src={db.championByKey.get(side.bottomHorse.championId)?.iconUrl}
                    alt={side.bottomHorse.championName}
                    className="champ-avatar sm"
                  />
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div className="row" style={{ gap: 4 }}>
                      <AlertTriangle size={12} color="var(--coral)" />
                      <span style={{ fontSize: 11, fontWeight: 800, color: 'var(--coral)' }}>
                        {isEnemy
                          ? side.bottomHorse.horseTier === 'bottom'
                            ? `敌方${normRules.labels.bottom}`
                            : `敌方${normRules.labels.lower}`
                          : side.bottomHorse.horseTier === 'bottom'
                            ? `我方${normRules.labels.bottom}`
                            : `我方${normRules.labels.lower}`}
                      </span>
                      <span className="mono" style={{ fontSize: 11, fontWeight: 700, marginLeft: 'auto' }}>
                        {side.bottomHorse.horseScore}分
                      </span>
                    </div>
                    <div
                      style={{
                        fontSize: 12.5,
                        fontWeight: 700,
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                      title={`${side.bottomHorse.championName} · ${side.bottomHorse.riotId}`}
                    >
                      {side.bottomHorse.championName} · {side.bottomHorse.shortName}
                    </div>
                    <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-secondary)' }}>
                      胜率 {side.bottomHorse.recentWinRate}% · KDA {side.bottomHorse.avgKda}
                      {side.bottomHorse.streak <= -3 ? ` · ${Math.abs(side.bottomHorse.streak)}连败` : ''}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Full 5-Player Ranked Roster */}
          <div className="stack" style={{ gap: 6 }}>
            {side.players.map((p: HorseEvaluatedPlayer) => {
              const champ = db.championByKey.get(p.championId);
              return (
                <div key={p.puuid} className="list-row" style={{ padding: '7px 9px', gap: 9 }}>
                  <SafeIcon
                    src={champ?.iconUrl}
                    alt={p.championName}
                    className="champ-avatar sm"
                  />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="row-wrap" style={{ gap: 6, alignItems: 'center' }}>
                      {onLookupPlayer ? (
                        <button
                          style={{
                            fontSize: 12.5,
                            fontWeight: 700,
                            color: 'var(--text-primary)',
                            textAlign: 'left',
                          }}
                          title="点击查看完整历史战绩"
                          onClick={() => onLookupPlayer(p.puuid, p.riotId)}
                        >
                          {p.shortName}
                        </button>
                      ) : (
                        <span style={{ fontSize: 12.5, fontWeight: 700 }}>{p.shortName}</span>
                      )}
                      <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                        {p.championName}
                      </span>
                      <span className={`horse-badge ${p.horseTier}`}>
                        {p.isTeamTopHorse ? '★ ' : p.isTeamBottomHorse ? '▼ ' : ''}
                        {p.horseLabel}
                      </span>
                    </div>
                    <div
                      className="row-wrap mono"
                      style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 3, gap: 8 }}
                    >
                      {p.recentGames > 0 ? (
                        <>
                          <span>
                            近{p.recentGames}场{' '}
                            <strong
                              style={{
                                color:
                                  p.recentWinRate >= 60
                                    ? 'var(--emerald)'
                                    : p.recentWinRate <= 42
                                      ? 'var(--coral)'
                                      : 'var(--text-primary)',
                              }}
                            >
                              {p.recentWinRate}%
                            </strong>
                          </span>
                          {p.mayhemGames > 0 && (
                            <span style={{ color: 'var(--gold-bright)' }}>
                              海斗 {p.mayhemWinRate}%
                            </span>
                          )}
                          <span>KDA {p.avgKda}</span>
                          {p.streak >= 3 && (
                            <span style={{ color: 'var(--emerald)', fontWeight: 700 }}>
                              {p.streak}连胜
                            </span>
                          )}
                          {p.streak <= -3 && (
                            <span style={{ color: 'var(--coral)', fontWeight: 700 }}>
                              {Math.abs(p.streak)}连败
                            </span>
                          )}
                        </>
                      ) : (
                        <span style={{ color: 'var(--text-muted)' }}>战绩隐藏 / 读取中</span>
                      )}
                    </div>
                  </div>
                  <div
                    className="mono"
                    style={{
                      fontSize: 14,
                      fontWeight: 800,
                      color:
                        p.horseScore >= normRules.thresholds.topMin
                          ? 'var(--emerald)'
                          : p.horseScore < normRules.thresholds.midMin
                            ? 'var(--coral)'
                            : 'var(--gold-bright)',
                      flexShrink: 0,
                    }}
                  >
                    {p.recentGames > 0 ? p.horseScore : '--'}
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );

  return (
    <div className="panel">
      <div className="panel-header">
        <div className="row-wrap" style={{ gap: 8 }}>
          <div className="panel-title">
            <Users size={16} color="var(--gold-bright)" />
            敌我马匹战力榜 · {normRules.labels.top} / {normRules.labels.lower} / {normRules.labels.bottom}
          </div>
          <span
            className={`tag-chip ${
              report.scoreDiff >= 4 ? 'good' : report.scoreDiff <= -4 ? 'warn' : 'accent'
            }`}
          >
            {report.advantageLabel}
          </span>
          {simulatorActive && !lcuConnected && (
            <span className="tag-chip">模拟 10 人数据预览</span>
          )}
        </div>

        <div className="row-wrap" style={{ gap: 6 }}>
          <button
            className="btn btn-secondary btn-sm"
            onClick={onRefreshScout}
            disabled={scoutLoading}
          >
            <RefreshCw size={13} className={scoutLoading ? 'spin' : ''} />
            {scoutLoading ? '拉取中...' : '刷新敌我战力'}
          </button>
          {onOpenLiveScout && (
            <button className="btn btn-subtle btn-sm" onClick={onOpenLiveScout}>
              10人详单
            </button>
          )}
        </div>
      </div>

      {/* Ally vs Enemy 2-Column Horse Board */}
      <div className="grid-2">
        {renderSideColumn('我方阵容（5 人）', report.allies, 'var(--teal)', false)}
        {renderSideColumn('敌方阵容（5 人）', report.enemies, 'var(--coral)', true)}
      </div>

      {/* Chat Broadcast Composer & Send Actions */}
      <div className="horse-chat-box">
        <div className="row-wrap" style={{ justifyContent: 'space-between', marginBottom: 9, gap: 8 }}>
          <div className="row-wrap" style={{ gap: 8 }}>
            <span className="row" style={{ gap: 5, fontSize: 12.5, fontWeight: 700 }}>
              <MessageSquare size={14} color="var(--gold-bright)" />
              一键发送到游戏聊天框
            </span>
            <div className="segmented" aria-label="播报范围">
              {(
                [
                  ['both', '敌我双方'],
                  ['allies', '仅我方'],
                  ['enemies', '仅敌方'],
                ] as const
              ).map(([val, label]) => (
                <button
                  key={val}
                  className={scope === val ? 'active' : ''}
                  style={{ padding: '3px 8px', fontSize: 11.5 }}
                  onClick={() => patchHorsePrefs({ scope: val })}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="segmented" aria-label="播报格式">
              <button
                className={detail === 'summary' ? 'active' : ''}
                style={{ padding: '3px 8px', fontSize: 11.5 }}
                onClick={() => patchHorsePrefs({ detail: 'summary' })}
              >
                精简({normRules.labels.top}/{normRules.labels.bottom})
              </button>
              <button
                className={detail === 'full' ? 'active' : ''}
                style={{ padding: '3px 8px', fontSize: 11.5 }}
                onClick={() => patchHorsePrefs({ detail: 'full' })}
              >
                全队明细
              </button>
            </div>
          </div>

          <div className="row-wrap" style={{ gap: 10 }}>
            <label
              className="row"
              style={{ gap: 4, fontSize: 11.5, color: 'var(--emerald)', fontWeight: 600, cursor: 'pointer' }}
              title="开启后将聊天播报文案中的「牛马/下等马」替换为「状态低迷/核心大腿」，有效降低被队友举报禁言风险（界面自己看仍保留原版马匹评级）"
            >
              <input
                type="checkbox"
                checked={polite}
                onChange={(e) => patchHorsePrefs({ polite: e.target.checked })}
              />
              <ShieldCheck size={13} />
              文明防举报文案
            </label>
            <label
              className="row"
              style={{ gap: 4, fontSize: 11.5, color: 'var(--text-secondary)', cursor: 'pointer' }}
              title="隐藏玩家游戏名，只播报英雄名，避免点名引发举报"
            >
              <input
                type="checkbox"
                checked={anonymous}
                onChange={(e) => patchHorsePrefs({ anonymous: e.target.checked })}
              />
              仅报英雄名
            </label>
          </div>
        </div>

        <textarea
          className="horse-chat-textarea"
          value={displayText}
          onChange={(e) => setCustomText(e.target.value)}
          placeholder="等待获取玩家近期战绩后自动生成播报文案，也可手动编辑..."
          aria-label="聊天框播报文案预览"
        />

        <div className="row-wrap" style={{ justifyContent: 'space-between', marginTop: 9, gap: 8 }}>
          <div className="row-wrap" style={{ gap: 7 }}>
            {phase === 'ChampSelect' ? (
              <button
                className={`btn btn-sm ${!strictReadOnlyMode ? 'btn-primary' : 'btn-secondary'}`}
                disabled={strictReadOnlyMode || sendingMode !== null || activeLines.length === 0}
                onClick={() => void handleSend('champ-select', false)}
                title={
                  strictReadOnlyMode
                    ? '已在「设置中心 → 常规与安全」开启纯只读安全模式，关闭后可直发选人聊天室'
                    : '通过拳头官方本机 LCU 聊天接口直接发到选人阶段聊天室（650ms 防限流、冷却保护）'
                }
              >
                <Send size={13} />
                {strictReadOnlyMode
                  ? '直发已锁定 (纯只读模式)'
                  : sendingTag === 'champ-select:team'
                    ? '发送中...'
                    : '直发选人聊天室 (LCU)'}
              </button>
            ) : (
              <>
                <button
                  className={`btn btn-sm ${!strictReadOnlyMode ? 'btn-primary' : 'btn-secondary'}`}
                  disabled={strictReadOnlyMode || sendingMode !== null || activeLines.length === 0}
                  onClick={() => void handleSend('in-game', false)}
                  title={
                    strictReadOnlyMode
                      ? '已在「设置中心 → 常规与安全」开启纯只读安全模式，关闭后可一键发到游戏内'
                      : '自动切回《英雄联盟》对局窗口并通过 Windows Unicode 逐行直输队内聊天（无需 Ctrl+V，不依赖输入法）'
                  }
                >
                  <Send size={13} />
                  {strictReadOnlyMode
                    ? '局内直发已锁定 (纯只读)'
                    : sendingTag === 'in-game:team'
                      ? '正在发往游戏...'
                      : '一键发到游戏内 (队内)'}
                </button>

                <button
                  className="btn btn-secondary btn-sm"
                  disabled={strictReadOnlyMode || sendingMode !== null || activeLines.length === 0}
                  onClick={() => void handleSend('in-game', true)}
                  title={
                    strictReadOnlyMode
                      ? '已在「设置中心 → 常规与安全」开启纯只读安全模式'
                      : '自动切回《英雄联盟》对局窗口并在每行前自动加 /all 发到全体聊天'
                  }
                >
                  <Send size={13} />
                  {sendingTag === 'in-game:all' ? '正在发全体...' : '一键发全体 (/all)'}
                </button>
              </>
            )}

            <button
              className="btn btn-subtle btn-sm"
              disabled={activeLines.length === 0}
              onClick={() => void handleSend('clipboard', false)}
              title="复制到系统剪贴板（用于粘贴到 QQ/微信/KOOK 开黑群或选人框）"
            >
              <Copy size={13} />
              复制给开黑群
            </button>

            {customText !== null && (
              <button
                className="btn btn-subtle btn-sm"
                onClick={() => setCustomText(null)}
              >
                恢复默认文案
              </button>
            )}
          </div>

          <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
            按 <strong>{chatSendHotkey}</strong>{' '}
            {strictReadOnlyMode ? '纯只读已锁定' : '选人直发 / 游戏前台直发队内'}（共 {activeLines.length} 行）
          </span>
        </div>

        {phase === 'InProgress' && (
          <div
            style={{
              marginTop: 8,
              padding: '7px 10px',
              borderRadius: 7,
              background: 'var(--bg-inset)',
              border: '1px solid var(--border-subtle)',
              fontSize: 11.5,
              color: 'var(--text-secondary)',
              lineHeight: 1.5,
            }}
          >
            <strong>局内一键发送说明：</strong>点击「一键发到游戏内」将自动切回《英雄联盟》对局窗口，通过 Windows Unicode 逐行输入（绕过局内禁用 <span className="mono">Ctrl+V</span> 限制，且不依赖中文输入法）。若因国服 WeGame 管理员权限隔离导致游戏内无文字，请右键<strong>「以管理员身份运行」</strong>HexPilot 后重试。
          </div>
        )}
      </div>
    </div>
  );
};
