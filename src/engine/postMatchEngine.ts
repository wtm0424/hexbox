import type { PostMatchAnalysis, PostMatchRecord } from '../types/game';
import type { GameDatabase } from '../data/database';
import { scoreSingleAugment, scoreToTier } from './augmentEngine';

export function analyzePostMatch(record: PostMatchRecord, db: GameDatabase): PostMatchAnalysis {
  const champ = db.championByKey.get(record.championId);
  const durationMin = Math.max(1, record.durationSec / 60);
  const kdaRatio = Number(((record.kills + record.assists) / Math.max(1, record.deaths)).toFixed(2));
  const dpm = Math.round(record.damageDealt / durationMin);
  const goldEfficiency = Number((record.damageDealt / Math.max(1000, record.goldEarned)).toFixed(2));

  let score = 68;
  if (record.win) score += 7;
  score += Math.min(14, kdaRatio * 2.6);
  if (dpm >= 2600) score += 8;
  else if (dpm >= 1800) score += 4;
  if (record.damageTaken / durationMin >= 2200) score += 5;
  if (record.healingDone / durationMin >= 800) score += 5;

  const pickedAugs = record.pickedAugmentIds
    .map((id) => db.augmentById.get(id))
    .filter((a): a is NonNullable<typeof a> => Boolean(a));

  let avgAugScore = 75;
  if (champ && pickedAugs.length > 0) {
    const scores = pickedAugs.map((aug, i) =>
      scoreSingleAugment({
        champion: champ,
        augment: aug,
        pickedAugments: pickedAugs.slice(0, i),
        allyChampions: [],
        enemyChampions: [],
        db,
      }).score
    );
    avgAugScore = Math.round(scores.reduce((s, x) => s + x, 0) / scores.length);
    if (avgAugScore >= 82) score += 4;
  }

  const finalScore = Math.min(99, Math.max(45, Math.round(score)));
  const highlights: string[] = [];
  const suggestions: string[] = [];

  if (kdaRatio >= 4.0) highlights.push(`高 KDA 发挥（${kdaRatio}），团战收割与生存控制极佳。`);
  if (dpm >= 2400) highlights.push(`分均伤害高达 ${dpm}，核心输出拉满。`);
  if (record.damageTaken >= 38000) highlights.push(`承伤 ${Math.round(record.damageTaken / 1000)}k，为团队顶住正面火力。`);
  if (record.healingDone >= 12000) highlights.push(`治疗续航 ${Math.round(record.healingDone / 1000)}k，团战拉扯贡献突出。`);
  if (avgAugScore >= 82 && pickedAugs.length > 0) {
    highlights.push(`本局海克斯符文组合契合度高达 ${avgAugScore} 分，流派成型顺畅。`);
  }
  if (highlights.length === 0) {
    highlights.push(`对局时长 ${Math.round(durationMin)} 分钟，伤害转化率 ${goldEfficiency}。`);
  }

  if (record.deaths >= 10 && kdaRatio < 2.2) {
    suggestions.push('阵亡次数偏高，可在三选一和中期装备中适当提高保命/吸血权重。');
  }
  if (avgAugScore < 72 && pickedAugs.length > 0) {
    suggestions.push(`本局所选符文平均契合度 ${avgAugScore} 分，下次遇到低分牌可果断消耗刷新次数。`);
  }
  if (goldEfficiency < 1.35 && champ?.damageType !== 'tank' && champ?.damageType !== 'support') {
    suggestions.push('伤害/经济转化偏低，留意海克斯联动大件的出装顺序。');
  }
  if (suggestions.length === 0) {
    suggestions.push('整体节奏、选卡与出装都在线，可继续保持该英雄的核心海克斯拿法。');
  }

  return {
    record,
    score: finalScore,
    grade: scoreToTier(finalScore),
    kdaRatio,
    dpm,
    goldEfficiency,
    highlights,
    suggestions,
  };
}

export interface PersonalStatsSummary {
  totalGames: number;
  wins: number;
  winRate: number;
  avgKda: string;
  topChampions: Array<{ championId: number; games: number; wins: number; winRate: number }>;
  topAugments: Array<{ augmentId: number; games: number; wins: number; winRate: number }>;
}

export function aggregateHistoryStats(history: PostMatchRecord[]): PersonalStatsSummary {
  const totalGames = history.length;
  const wins = history.filter((r) => r.win).length;
  const winRate = totalGames > 0 ? Math.round((wins / totalGames) * 100) : 0;

  let k = 0;
  let d = 0;
  let a = 0;
  const champMap = new Map<number, { games: number; wins: number }>();
  const augMap = new Map<number, { games: number; wins: number }>();

  for (const r of history) {
    k += r.kills;
    d += r.deaths;
    a += r.assists;
    const cs = champMap.get(r.championId) || { games: 0, wins: 0 };
    cs.games++;
    if (r.win) cs.wins++;
    champMap.set(r.championId, cs);

    for (const augId of r.pickedAugmentIds) {
      const as = augMap.get(augId) || { games: 0, wins: 0 };
      as.games++;
      if (r.win) as.wins++;
      augMap.set(augId, as);
    }
  }

  const avgKda = totalGames > 0 ? ((k + a) / Math.max(1, d)).toFixed(2) : '0.00';

  const topChampions = Array.from(champMap.entries())
    .map(([championId, s]) => ({
      championId,
      games: s.games,
      wins: s.wins,
      winRate: Math.round((s.wins / s.games) * 100),
    }))
    .sort((x, y) => y.games - x.games || y.winRate - x.winRate)
    .slice(0, 6);

  const topAugments = Array.from(augMap.entries())
    .map(([augmentId, s]) => ({
      augmentId,
      games: s.games,
      wins: s.wins,
      winRate: Math.round((s.wins / s.games) * 100),
    }))
    .sort((x, y) => y.games - x.games || y.winRate - x.winRate)
    .slice(0, 8);

  return {
    totalGames,
    wins,
    winRate,
    avgKda,
    topChampions,
    topAugments,
  };
}
