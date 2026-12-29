import type { GameDatabase } from '../data/database';
import type { LiveScoutPlayer, TeammateProfile } from '../types/game';

export type HorseTier = 'top' | 'upper' | 'mid' | 'lower' | 'bottom' | 'unknown';

export interface HorseEvaluatedPlayer {
  puuid: string;
  riotId: string;
  shortName: string;
  team: 'ally' | 'enemy';
  championId: number;
  championName: string;
  recentGames: number;
  recentWinRate: number;
  mayhemGames: number;
  mayhemWinRate: number;
  avgKda: string;
  streak: number;
  badge: string;
  note?: string;
  topChampionIds: number[];
  horseScore: number; // 10..99
  horseTier: HorseTier;
  horseLabel: string; // 上等马 / 中上马 / 中等马 / 中下马 / 下等马 / 隐身马
  isTeamTopHorse: boolean;
  isTeamBottomHorse: boolean;
}

export interface HorseTeamSummary {
  players: HorseEvaluatedPlayer[];
  topHorse: HorseEvaluatedPlayer | null;
  bottomHorse: HorseEvaluatedPlayer | null;
  avgScore: number;
  avgWinRate: number;
  knownCount: number;
}

export interface HorseMatchupReport {
  allies: HorseTeamSummary;
  enemies: HorseTeamSummary;
  advantageLabel: string;
  scoreDiff: number; // allies.avgScore - enemies.avgScore
}

export type HorseChatScope = 'both' | 'allies' | 'enemies';
export type HorseChatDetail = 'summary' | 'full';

export interface HorseChatFormatOptions {
  scope: HorseChatScope;
  detail: HorseChatDetail;
  anonymous: boolean;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export function extractShortSummonerName(riotId: string): string {
  const clean = (riotId || '召唤师').trim();
  const hashIdx = clean.indexOf('#');
  const base = hashIdx > 0 ? clean.slice(0, hashIdx).trim() : clean;
  return base.length > 10 ? `${base.slice(0, 10)}…` : base;
}

export function computeHorseScore(player: {
  recentGames: number;
  recentWinRate: number;
  mayhemGames?: number;
  mayhemWinRate?: number;
  avgKda: string;
  streak: number;
}): { score: number; tier: HorseTier; label: string } {
  const games = Math.max(0, Number(player.recentGames || 0));
  if (games === 0) {
    return { score: 50, tier: 'unknown', label: '隐身马' };
  }

  const mayhemGames = Math.max(0, Number(player.mayhemGames || 0));
  const mayhemWr = Number(player.mayhemWinRate ?? player.recentWinRate);
  const recentWr = Number(player.recentWinRate ?? 50);

  // Favor ARAM: Mayhem win rate when enough Mayhem games exist
  const effectiveWr =
    mayhemGames >= 4 ? mayhemWr * 0.65 + recentWr * 0.35 : recentWr;

  // Bayesian shrinkage toward 50% for tiny samples (k = 3)
  const smoothedWr = (effectiveWr * games + 50 * 3) / (games + 3);

  const kdaVal = Number.parseFloat(String(player.avgKda || '').replace(/[^\d.]/g, ''));
  const safeKda = Number.isFinite(kdaVal) && kdaVal > 0 ? kdaVal : 2.8;
  const kdaBonus = clamp((safeKda - 3.0) * 5.2, -14, 16);

  const streak = Number(player.streak || 0);
  const streakBonus = clamp(streak * 2.2, -10, 10);

  const raw = 50 + (smoothedWr - 50) * 1.15 + kdaBonus + streakBonus;
  const score = Math.round(clamp(raw, 10, 99));

  if (score >= 76) return { score, tier: 'top', label: '上等马' };
  if (score >= 62) return { score, tier: 'upper', label: '中上马' };
  if (score >= 46) return { score, tier: 'mid', label: '中等马' };
  if (score >= 34) return { score, tier: 'lower', label: '下等马' };
  return { score, tier: 'bottom', label: '牛马' };
}

function summarizeTeam(
  rawPlayers: Array<{
    puuid: string;
    riotId: string;
    team: 'ally' | 'enemy';
    championId: number;
    recentGames: number;
    recentWinRate: number;
    mayhemGames: number;
    mayhemWinRate: number;
    avgKda: string;
    streak: number;
    badge: string;
    note?: string;
    topChampionIds: number[];
  }>,
  db: GameDatabase
): HorseTeamSummary {
  const evaluated: HorseEvaluatedPlayer[] = rawPlayers.map((p) => {
    const champ = db.championByKey.get(p.championId);
    const { score, tier, label } = computeHorseScore(p);
    return {
      puuid: p.puuid,
      riotId: p.riotId,
      shortName: extractShortSummonerName(p.riotId),
      team: p.team,
      championId: p.championId,
      championName: champ?.name || '待选',
      recentGames: p.recentGames,
      recentWinRate: p.recentWinRate,
      mayhemGames: p.mayhemGames,
      mayhemWinRate: p.mayhemWinRate,
      avgKda: p.avgKda,
      streak: p.streak,
      badge: p.badge,
      note: p.note,
      topChampionIds: p.topChampionIds,
      horseScore: score,
      horseTier: tier,
      horseLabel: label,
      isTeamTopHorse: false,
      isTeamBottomHorse: false,
    };
  });

  // Sort descending by known stats first, then horseScore
  evaluated.sort((a, b) => {
    const ka = a.recentGames > 0 ? 1 : 0;
    const kb = b.recentGames > 0 ? 1 : 0;
    if (kb !== ka) return kb - ka;
    return b.horseScore - a.horseScore;
  });

  const known = evaluated.filter((p) => p.recentGames > 0);
  let topHorse: HorseEvaluatedPlayer | null = null;
  let bottomHorse: HorseEvaluatedPlayer | null = null;

  if (known.length >= 1) {
    topHorse = known[0];
    topHorse.isTeamTopHorse = true;
  }
  if (known.length >= 2) {
    bottomHorse = known[known.length - 1];
    bottomHorse.isTeamBottomHorse = true;
  }

  const avgScore =
    known.length > 0
      ? Math.round(known.reduce((acc, p) => acc + p.horseScore, 0) / known.length)
      : 50;
  const avgWinRate =
    known.length > 0
      ? Math.round(known.reduce((acc, p) => acc + p.recentWinRate, 0) / known.length)
      : 50;

  return {
    players: evaluated,
    topHorse,
    bottomHorse,
    avgScore,
    avgWinRate,
    knownCount: known.length,
  };
}

export function teammateProfilesToScoutPlayers(
  teammates: TeammateProfile[],
  team: 'ally' | 'enemy' = 'ally'
): LiveScoutPlayer[] {
  return teammates.map((tm) => ({
    puuid: tm.puuid,
    riotId: tm.summonerName,
    team,
    championId: tm.championId,
    recentGames: tm.recentGames,
    recentWinRate: tm.recentWinRate,
    mayhemGames: 0,
    mayhemWinRate: tm.recentWinRate,
    avgKda: tm.avgKda,
    streak: tm.streak,
    badge: tm.badge,
    topChampionIds: [],
  }));
}

export function evaluateHorseMatchup(params: {
  allies: LiveScoutPlayer[];
  enemies: LiveScoutPlayer[];
  db: GameDatabase;
}): HorseMatchupReport {
  const allies = summarizeTeam(params.allies, params.db);
  const enemies = summarizeTeam(params.enemies, params.db);
  const scoreDiff = allies.avgScore - enemies.avgScore;

  let advantageLabel = '等待敌方战绩载入';
  if (allies.knownCount > 0 && enemies.knownCount > 0) {
    if (scoreDiff >= 8) advantageLabel = `我方纸面大优 (+${scoreDiff})`;
    else if (scoreDiff >= 3) advantageLabel = `我方略占上风 (+${scoreDiff})`;
    else if (scoreDiff <= -8) advantageLabel = `敌方纸面更强 (${scoreDiff})`;
    else if (scoreDiff <= -3) advantageLabel = `敌方略占上风 (${scoreDiff})`;
    else advantageLabel = '双方纸面势均力敌';
  } else if (allies.knownCount > 0) {
    advantageLabel = `我方均分 ${allies.avgScore} · 胜率 ${allies.avgWinRate}%`;
  }

  return {
    allies,
    enemies,
    advantageLabel,
    scoreDiff,
  };
}

function formatPlayerToken(p: HorseEvaluatedPlayer, anonymous: boolean): string {
  const identity =
    anonymous || !p.shortName
      ? p.championName
      : p.championName && p.championName !== '待选'
        ? `${p.championName}(${p.shortName})`
        : p.shortName;

  if (p.recentGames === 0) {
    return `${identity}[隐藏]`;
  }
  const streakPart =
    p.streak >= 3
      ? ` ${p.streak}连胜`
      : p.streak <= -3
        ? ` ${Math.abs(p.streak)}连败`
        : '';
  return `${identity} 胜率${p.recentWinRate}% KDA${p.avgKda}${streakPart}`;
}

/**
 * Generates clean, rate-limit-friendly chat lines (each <= 170 chars) suitable for both
 * LCU ChampSelect team chat and in-game chat box pasting.
 */
export function buildHorseChatLines(
  report: HorseMatchupReport,
  options: HorseChatFormatOptions
): string[] {
  const lines: string[] = [];
  const includeAllies = options.scope === 'both' || options.scope === 'allies';
  const includeEnemies = options.scope === 'both' || options.scope === 'enemies';

  const pushSideSummary = (label: string, side: HorseTeamSummary) => {
    if (side.knownCount === 0) return;
    const parts: string[] = [];
    if (side.topHorse) {
      parts.push(`上等马:${formatPlayerToken(side.topHorse, options.anonymous)}`);
    }
    if (side.bottomHorse && side.bottomHorse.puuid !== side.topHorse?.puuid) {
      const bottomTitle = side.bottomHorse.horseTier === 'bottom' ? '牛马' : '下等马';
      parts.push(`${bottomTitle}:${formatPlayerToken(side.bottomHorse, options.anonymous)}`);
    }
    if (parts.length > 0) {
      lines.push(`[${label}] ${parts.join(' | ')}`);
    }
  };

  const pushSideFull = (label: string, side: HorseTeamSummary) => {
    if (side.players.length === 0) return;
    const formatCompact = (p: HorseEvaluatedPlayer) => {
      const roleTag =
        p.horseTier === 'bottom'
          ? '▼牛马'
          : p.isTeamTopHorse
            ? '★上等'
            : p.isTeamBottomHorse
              ? '▼下等'
              : p.horseLabel.slice(0, 2);
      const idText =
        options.anonymous || !p.shortName
          ? p.championName
          : p.championName && p.championName !== '待选'
            ? `${p.championName}(${p.shortName})`
            : p.shortName;
      if (p.recentGames === 0) return `${roleTag}:${idText}[隐藏]`;
      const streak =
        p.streak >= 3 ? ` ${p.streak}连胜` : p.streak <= -3 ? ` ${Math.abs(p.streak)}连败` : '';
      return `${roleTag}:${idText} ${p.recentWinRate}%${streak}`;
    };

    const items = side.players.map(formatCompact);
    const firstChunk = items.slice(0, 3);
    const secondChunk = items.slice(3);
    lines.push(`[${label}均${side.avgScore}] ${firstChunk.join(' | ')}`);
    if (secondChunk.length > 0) {
      lines.push(`[${label}] ${secondChunk.join(' | ')}`);
    }
  };

  if (options.detail === 'summary') {
    if (includeAllies) pushSideSummary('我方', report.allies);
    if (includeEnemies) pushSideSummary('敌方', report.enemies);
  } else {
    if (includeAllies) pushSideFull('我方', report.allies);
    if (includeEnemies) pushSideFull('敌方', report.enemies);
  }

  return lines.slice(0, 6);
}
