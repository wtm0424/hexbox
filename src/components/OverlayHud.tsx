import React, { useMemo } from 'react';
import { Camera, Check, EyeOff, Lock, Unlock } from 'lucide-react';
import type { GameDatabase } from '../data/database';
import { evaluateAugmentChoices } from '../engine/augmentEngine';
import { recommendBuild } from '../engine/buildEngine';
import { evaluateChampSelect } from '../engine/champSelectEngine';
import type { Augment, Champion, HexPilotAPI, HexPilotStateSnapshot } from '../types/game';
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

  const myChampion = useMemo(() => {
    const id =
      connection.phase === 'ChampSelect'
        ? champSelect?.myChampionId
        : liveMatch?.myChampionId;
    return id ? db.championByKey.get(id) ?? null : null;
  }, [connection.phase, champSelect, liveMatch, db]);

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
    return recommendBuild({ champion: myChampion, pickedAugments, enemyChampions, db });
  }, [myChampion, pickedAugments, enemyChampions, db]);

  const csAdvice = useMemo(() => {
    if (!champSelect) return null;
    return evaluateChampSelect(champSelect, db);
  }, [champSelect, db]);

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
            title={`截屏识别三选一 (${settings.scanHotkey})`}
            onClick={() => bridge.triggerOcrScan()}
          >
            <Camera size={13} />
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
                <span style={{ fontSize: 12.5, fontWeight: 700 }}>推荐召唤师技能</span>
                <TierBadge tier={csAdvice.tier} />
              </div>
              <div className="row" style={{ gap: 8 }}>
                {csAdvice.recommendedSpells.map((sp) => (
                  <div key={sp.id} className="row" style={{ gap: 5 }}>
                    <SafeIcon src={sp.iconUrl} alt={sp.name} className="item-icon sm" />
                    <span style={{ fontSize: 12 }}>{sp.name}</span>
                  </div>
                ))}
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
                        <div style={{ fontSize: 12, fontWeight: 600 }}>{b.champion.name}</div>
                        <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>{b.reason}</div>
                      </div>
                    </div>
                    <TierBadge tier={b.tier} />
                  </div>
                ))}
              </div>
            )}
          </>
        )}

        {/* In-Progress 3-Pick-1 Compact View */}
        {connection.phase === 'InProgress' && decision && (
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
              <div style={{ fontSize: 12.5, fontWeight: 700 }}>
                {decision.rerollAdvice.headline}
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
                      onClick={() => bridge.confirmPickedAugment(rec.augment.id)}
                    >
                      <Check size={12} />
                      {isPicked ? '已选' : '选这张'}
                    </button>
                  </div>
                </div>
              );
            })}

            {/* Compact Adaptive Build Bar */}
            {build && (
              <div className="overlay-card">
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <span style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--gold-bright)' }}>
                    动态推荐出装
                  </span>
                  <span style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                    按 {settings.scanHotkey} 重新识别
                  </span>
                </div>
                <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                  <SafeIcon src={build.boots.iconUrl} alt={build.boots.name} className="item-icon sm" />
                  {build.coreItems.map(({ item }) => (
                    <SafeIcon key={item.id} src={item.iconUrl} alt={item.name} className="item-icon sm" />
                  ))}
                  {build.situationalItems.slice(0, 2).map(({ item }) => (
                    <SafeIcon
                      key={item.id}
                      src={item.iconUrl}
                      alt={item.name}
                      className="item-icon sm"
                    />
                  ))}
                </div>
                <div style={{ fontSize: 11, color: 'var(--text-secondary)', lineHeight: 1.4 }}>
                  {build.buildSummary}
                </div>
              </div>
            )}
          </>
        )}

        {connection.phase !== 'ChampSelect' && connection.phase !== 'InProgress' && (
          <div className="overlay-card" style={{ textAlign: 'center', padding: '22px 12px' }}>
            <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 6 }}>悬浮窗待命中</div>
            <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
              进入海克斯大乱斗选人或对局后自动切换面板，按{' '}
              <span className="mono">{settings.scanHotkey}</span> 随时识别三选一。
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
