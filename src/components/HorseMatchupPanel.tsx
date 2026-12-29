import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Copy,
  Crown,
  Keyboard,
  MessageSquare,
  RefreshCw,
  Send,
  Swords,
  Users,
} from 'lucide-react';
import type { GameDatabase } from '../data/database';
import {
  buildHorseChatLines,
  evaluateHorseMatchup,
  teammateProfilesToScoutPlayers,
  type HorseChatDetail,
  type HorseChatScope,
  type HorseEvaluatedPlayer,
  type HorseTeamSummary,
} from '../engine/horseEngine';
import type {
  ChatSendMode,
  GamePhase,
  HexPilotAPI,
  LiveTenPlayerScoutResult,
  TeammateProfile,
} from '../types/game';
import { SafeIcon } from './Badges';

interface Props {
  phase: GamePhase;
  chatSendHotkey: string;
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
  const [scope, setScope] = useState<HorseChatScope>('both');
  const [detail, setDetail] = useState<HorseChatDetail>('summary');
  const [anonymous, setAnonymous] = useState(false);
  const [allChat, setAllChat] = useState(false);
  const [customText, setCustomText] = useState<string | null>(null);
  const [sendingMode, setSendingMode] = useState<ChatSendMode | null>(null);

  // Prefer SGP/LCU 10-player scout when available; fall back to ChampSelect teammates so allies render instantly
  const { alliesInput, enemiesInput } = useMemo(() => {
    const scoutAllies = liveScout?.ok && liveScout.allies.length > 0 ? liveScout.allies : null;
    const scoutEnemies = liveScout?.ok && liveScout.enemies.length > 0 ? liveScout.enemies : [];
    const fallbackAllies = champSelectTeammates
      ? teammateProfilesToScoutPlayers(champSelectTeammates, 'ally')
      : [];
    return {
      alliesInput: scoutAllies || fallbackAllies,
      enemiesInput: scoutEnemies,
    };
  }, [liveScout, champSelectTeammates]);

  const report = useMemo(
    () =>
      evaluateHorseMatchup({
        allies: alliesInput,
        enemies: enemiesInput,
        db,
      }),
    [alliesInput, enemiesInput, db]
  );

  // If user chose 'enemies' or 'both' when no enemy stats exist yet, buildHorseChatLines gracefully outputs available side
  const autoLines = useMemo(
    () => buildHorseChatLines(report, { scope, detail, anonymous }),
    [report, scope, detail, anonymous]
  );

  const autoText = useMemo(() => autoLines.join('\n'), [autoLines]);
  const displayText = customText !== null ? customText : autoText;

  const activeLines = useMemo(
    () =>
      displayText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .slice(0, 6),
    [displayText]
  );

  // Sync prepared draft to Electron main process so pressing global hotkey (Alt+G) inside game sends it immediately
  useEffect(() => {
    void bridge.setQuickChatDraft({ lines: activeLines, allChat });
  }, [bridge, activeLines, allChat]);

  const handleSend = async (mode: ChatSendMode) => {
    if (activeLines.length === 0) {
      onShowToast('当前暂无可发送的战力播报文案');
      return;
    }
    setSendingMode(mode);
    try {
      const res = await bridge.sendChatMessages({
        lines: activeLines,
        mode,
        allChat,
        delayMs: mode === 'ingame' ? 1800 : 0,
      });
      onShowToast(res.message || res.error || (res.ok ? '已发送' : '发送失败'));
    } finally {
      setSendingMode(null);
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
                        {isEnemy ? '敌方上等马' : '我方上等马'}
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
                            ? '敌方牛马'
                            : '敌方下等马'
                          : side.bottomHorse.horseTier === 'bottom'
                            ? '我方牛马'
                            : '我方下等马'}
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
                        p.horseScore >= 76
                          ? 'var(--emerald)'
                          : p.horseScore < 42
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
            敌我马匹战力榜 · 上等马 / 下等马 / 牛马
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
                  onClick={() => {
                    setScope(val);
                    setCustomText(null);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="segmented" aria-label="播报格式">
              <button
                className={detail === 'summary' ? 'active' : ''}
                style={{ padding: '3px 8px', fontSize: 11.5 }}
                onClick={() => {
                  setDetail('summary');
                  setCustomText(null);
                }}
              >
                精简(上等/牛马)
              </button>
              <button
                className={detail === 'full' ? 'active' : ''}
                style={{ padding: '3px 8px', fontSize: 11.5 }}
                onClick={() => {
                  setDetail('full');
                  setCustomText(null);
                }}
              >
                全队明细
              </button>
            </div>
          </div>

          <div className="row-wrap" style={{ gap: 8 }}>
            <label
              className="row"
              style={{ gap: 4, fontSize: 11.5, color: 'var(--text-secondary)', cursor: 'pointer' }}
              title="隐藏玩家游戏名，只播报英雄名，避免点名尴尬"
            >
              <input
                type="checkbox"
                checked={anonymous}
                onChange={(e) => {
                  setAnonymous(e.target.checked);
                  setCustomText(null);
                }}
              />
              仅报英雄名
            </label>
            <label
              className="row"
              style={{ gap: 4, fontSize: 11.5, color: 'var(--text-secondary)', cursor: 'pointer' }}
              title="对局内发送时使用 Shift+Enter 发送到所有人频道；不勾选则默认发给队友"
            >
              <input
                type="checkbox"
                checked={allChat}
                onChange={(e) => setAllChat(e.target.checked)}
              />
              所有人频道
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
            <button
              className={`btn btn-sm ${phase === 'ChampSelect' ? 'btn-primary' : 'btn-secondary'}`}
              disabled={sendingMode !== null || activeLines.length === 0}
              onClick={() => void handleSend('champ-select')}
              title="通过拳头官方本机 LCU 聊天接口直接发到选人阶段聊天室（不抢焦点、不模拟按键）"
            >
              <Send size={13} />
              {sendingMode === 'champ-select' ? '发送中...' : '直发选人聊天室 (LCU)'}
            </button>

            <button
              className={`btn btn-sm ${phase === 'InProgress' ? 'btn-primary' : 'btn-secondary'}`}
              disabled={sendingMode !== null || activeLines.length === 0}
              onClick={() => void handleSend('ingame')}
              title="1.8秒后自动切回英雄联盟游戏窗口，使用安全剪贴板 + 扫描码逐行输入聊天框（不读内存、不注入）"
            >
              <Keyboard size={13} />
              {sendingMode === 'ingame'
                ? '正在输入游戏聊天框...'
                : `切回游戏自动输入 (${allChat ? '所有人' : '队友'})`}
            </button>

            <button
              className="btn btn-subtle btn-sm"
              disabled={activeLines.length === 0}
              onClick={() => void handleSend('clipboard')}
            >
              <Copy size={13} />
              复制文案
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
            游戏内按 <strong>{chatSendHotkey}</strong> 无需切屏直接发送（共 {activeLines.length} 行）
          </span>
        </div>
      </div>
    </div>
  );
};
