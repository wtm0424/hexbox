import React, { useMemo, useState } from 'react';
import { Award, History, TrendingUp } from 'lucide-react';
import type { GameDatabase } from '../data/database';
import { aggregateHistoryStats, analyzePostMatch } from '../engine/postMatchEngine';
import type { PostMatchRecord } from '../types/game';
import { RarityBadge, SafeIcon, TierBadge } from './Badges';

interface Props {
  history: PostMatchRecord[];
  db: GameDatabase;
}

export const HistoryView: React.FC<Props> = ({ history, db }) => {
  const [selectedId, setSelectedId] = useState<string>(history[0]?.id || '');

  const stats = useMemo(() => aggregateHistoryStats(history), [history]);
  const selectedRecord = useMemo(
    () => history.find((h) => h.id === selectedId) || history[0] || null,
    [history, selectedId]
  );
  const analysis = useMemo(
    () => (selectedRecord ? analyzePostMatch(selectedRecord, db) : null),
    [selectedRecord, db]
  );

  return (
    <div className="stack">
      {/* Personal Aggregate Metrics */}
      <div className="grid-3">
        <div className="panel">
          <div className="panel-subtitle">本地累计记录场次</div>
          <div className="mono" style={{ fontSize: 26, fontWeight: 700, marginTop: 6 }}>
            {stats.totalGames} <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>场</span>
          </div>
          <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 4 }}>
            每场赛后自动通过 LCU 写入本地战绩库
          </div>
        </div>
        <div className="panel">
          <div className="panel-subtitle">海克斯大乱斗个人胜率</div>
          <div
            className="mono"
            style={{
              fontSize: 26,
              fontWeight: 700,
              marginTop: 6,
              color: stats.winRate >= 50 ? 'var(--emerald)' : 'var(--amber)',
            }}
          >
            {stats.winRate}%
          </div>
          <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 4 }}>
            {stats.wins} 胜 {stats.totalGames - stats.wins} 负
          </div>
        </div>
        <div className="panel">
          <div className="panel-subtitle">个人场均 KDA</div>
          <div className="mono" style={{ fontSize: 26, fontWeight: 700, marginTop: 6, color: 'var(--gold-bright)' }}>
            {stats.avgKda}
          </div>
          <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 4 }}>
            离线沉淀属于你自己的高胜率符文偏好
          </div>
        </div>
      </div>

      <div className="grid-main-aside">
        {/* Match History List */}
        <div className="panel">
          <div className="panel-header">
            <div className="panel-title">
              <History size={16} color="var(--gold-bright)" />
              近期海克斯大乱斗对局
            </div>
            <span className="panel-subtitle">点击任意场次查看详细复盘</span>
          </div>

          <div className="stack" style={{ gap: 8 }}>
            {history.map((rec) => {
              const champ = db.championByKey.get(rec.championId);
              const augs = rec.pickedAugmentIds
                .map((id) => db.augmentById.get(id))
                .filter((a): a is NonNullable<typeof a> => Boolean(a));
              const mAnalysis = analyzePostMatch(rec, db);
              return (
                <button
                  key={rec.id}
                  className={`list-row ${selectedRecord?.id === rec.id ? 'selected' : ''}`}
                  style={{ width: '100%', textAlign: 'left' }}
                  onClick={() => setSelectedId(rec.id)}
                >
                  <SafeIcon src={champ?.iconUrl} alt={champ?.name || '英雄'} className="champ-avatar" />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="row-wrap" style={{ gap: 7 }}>
                      <span style={{ fontWeight: 700, fontSize: 13.5 }}>{champ?.name || '未知英雄'}</span>
                      <span className={`tag-chip ${rec.win ? 'good' : 'warn'}`}>
                        {rec.win ? '胜利' : '失利'}
                      </span>
                      <span className="mono" style={{ fontSize: 12.5 }}>
                        {rec.kills}/{rec.deaths}/{rec.assists}
                      </span>
                      <span className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                        {Math.round(rec.durationSec / 60)} 分钟
                      </span>
                    </div>
                    <div className="row-wrap" style={{ gap: 5, marginTop: 5 }}>
                      {augs.map((a) => (
                        <span key={a.id} className="tag-chip">
                          {a.name}
                        </span>
                      ))}
                    </div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <TierBadge tier={mAnalysis.grade} />
                    <div className="mono" style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 3 }}>
                      {mAnalysis.score} 分
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Selected Match Review + Top Personal Augments */}
        <div className="stack">
          {analysis && (
            <div className="panel">
              <div className="panel-header">
                <div className="panel-title">
                  <Award size={16} color="var(--gold-bright)" />
                  对局深度复盘
                </div>
                <span className="mono" style={{ fontSize: 16, fontWeight: 700, color: 'var(--gold-bright)' }}>
                  {analysis.score} 分 · {analysis.grade}
                </span>
              </div>

              <div className="row-wrap" style={{ gap: 8, marginBottom: 12 }}>
                <span className="tag-chip">DPM {analysis.dpm}</span>
                <span className="tag-chip">承伤 {Math.round(analysis.record.damageTaken / 1000)}k</span>
                <span className="tag-chip">伤害经济比 {analysis.goldEfficiency}</span>
              </div>

              <div className="stack" style={{ gap: 8 }}>
                {analysis.highlights.map((h, i) => (
                  <div key={i} className="augment-reason">
                    {h}
                  </div>
                ))}
                {analysis.suggestions.map((s, i) => (
                  <div
                    key={i}
                    style={{
                      fontSize: 12.5,
                      color: 'var(--amber)',
                      background: 'var(--amber-soft)',
                      padding: '8px 10px',
                      borderRadius: 6,
                    }}
                  >
                    建议：{s}
                  </div>
                ))}
              </div>

              <div style={{ marginTop: 12 }}>
                <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 6 }}>
                  最终出装
                </div>
                <div className="row-wrap">
                  {analysis.record.itemIds.map((id) => {
                    const item = db.itemById.get(id);
                    return (
                      <SafeIcon
                        key={id}
                        src={item?.iconUrl}
                        alt={item?.name || id}
                        className="item-icon sm"
                      />
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          <div className="panel">
            <div className="panel-header">
              <div className="panel-title">
                <TrendingUp size={16} color="var(--emerald)" />
                个人常选海克斯统计
              </div>
            </div>
            <div className="stack" style={{ gap: 7 }}>
              {stats.topAugments.map((entry) => {
                const aug = db.augmentById.get(entry.augmentId);
                if (!aug) return null;
                return (
                  <div key={aug.id} className="list-row" style={{ padding: '7px 10px' }}>
                    <SafeIcon src={aug.iconUrl} alt={aug.name} className="item-icon sm" />
                    <div style={{ flex: 1 }}>
                      <div className="row" style={{ gap: 6 }}>
                        <span style={{ fontSize: 12.5, fontWeight: 600 }}>{aug.name}</span>
                        <RarityBadge rarity={aug.rarity} />
                      </div>
                    </div>
                    <span className="mono" style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                      {entry.games}场
                    </span>
                    <span
                      className="mono"
                      style={{
                        fontSize: 12.5,
                        fontWeight: 700,
                        color: entry.winRate >= 50 ? 'var(--emerald)' : 'var(--amber)',
                      }}
                    >
                      {entry.winRate}%
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
