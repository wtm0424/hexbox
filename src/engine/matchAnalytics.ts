import type { DetailedMatch, MatchParticipantDetail } from '../types/game';

export interface MatchDerivedMetrics {
  gameId: string;
  isRemake: boolean;
  kdaRatio: number;
  killParticipation: number; // 0..100
  damageShare: number; // 0..100
  effectiveTaken: number;
  tankShare: number; // 0..100
  goldShare: number; // 0..100
  damageConversion: number; // damageShare / goldShare
  csPerMin: number;
  dpm: number;
  matchScore: number | null; // null if remake
  badges: Array<{ label: string; tone: 'gold' | 'good' | 'warn' | 'muted' }>;
}

export interface RecentTeammateSummary {
  puuid: string;
  riotId: string;
  displayShort: string;
  games: number;
  wins: number;
  losses: number;
  winRate: number;
  lastChampionId: number;
  profileIconId?: number;
}

export interface ChampionCareerStat {
  championId: number;
  games: number;
  wins: number;
  losses: number;
  winRate: number;
  avgKda: string;
  avgScore: number;
  avgDamageShare: number;
  avgDpm: number;
}

export interface AugmentCareerStat {
  augmentId: number;
  games: number;
  wins: number;
  losses: number;
  winRate: number;
}

export interface QueueCareerStat {
  queueName: string;
  games: number;
  wins: number;
  losses: number;
  winRate: number;
  avgScore: number;
}

export interface ComprehensivePlayerReport {
  totalSampled: number;
  validGames: number;
  remakeGames: number;
  wins: number;
  losses: number;
  winRate: number;
  avgScore: number;
  avgKda: string;
  avgKillParticipation: number;
  avgDamageShare: number;
  avgTankShare: number;
  avgGoldShare: number;
  damageConversion: string;
  avgCsPerMin: string;
  avgDpm: number;
  streak: number;
  estimatedRating: number;
  sessionRecord: { games: number; wins: number; losses: number };
  sideDistribution: { blueGames: number; blueWins: number; redGames: number; redWins: number };
  recentTeammates: RecentTeammateSummary[];
  championStats: ChampionCareerStat[];
  augmentStats: AugmentCareerStat[];
  queueStats: QueueCareerStat[];
  perMatch: Record<string, MatchDerivedMetrics>;
  heroChampionId: number | null;
}

function getEffectiveTaken(p: MatchParticipantDetail): number {
  return Math.max(0, (p.damageTaken || 0) + (p.damageSelfMitigated || 0));
}

export function computeMatchMetrics(match: DetailedMatch): MatchDerivedMetrics {
  const me = match.me;
  const durationMin = Math.max(0.5, match.gameDurationSec / 60);
  const allAllies = match.participants.filter((p) => p.teamId === me.teamId);
  const allies = allAllies.length > 0 ? allAllies : [me];

  const teamKills = allies.reduce((s, p) => s + p.kills, 0);
  const teamDmg = allies.reduce((s, p) => s + p.damageDealt, 0);
  const teamTaken = allies.reduce((s, p) => s + getEffectiveTaken(p), 0);
  const teamGold = allies.reduce((s, p) => s + p.goldEarned, 0);

  const effectiveTaken = getEffectiveTaken(me);
  const kdaRatio = (me.kills + me.assists) / Math.max(1, me.deaths);
  const killParticipation =
    teamKills > 0 ? Math.min(100, Math.round(((me.kills + me.assists) / teamKills) * 100)) : 0;
  const damageShare =
    teamDmg > 0 ? Math.min(100, Math.round((me.damageDealt / teamDmg) * 100)) : 20;
  const tankShare =
    teamTaken > 0 ? Math.min(100, Math.round((effectiveTaken / teamTaken) * 100)) : 20;
  const goldShare =
    teamGold > 0 ? Math.min(100, Math.round((me.goldEarned / teamGold) * 100)) : 20;
  const damageConversion = goldShare > 0 ? damageShare / goldShare : 1;
  const csPerMin = me.cs / durationMin;
  const dpm = Math.round(me.damageDealt / durationMin);

  const isRemake =
    Boolean(match.isRemake) ||
    match.gameDurationSec < 240 ||
    (teamKills === 0 && me.damageDealt < 500);

  if (isRemake) {
    return {
      gameId: match.gameId,
      isRemake: true,
      kdaRatio: 0,
      killParticipation: 0,
      damageShare: 0,
      effectiveTaken,
      tankShare: 0,
      goldShare: 0,
      damageConversion: 0,
      csPerMin: Number(csPerMin.toFixed(2)),
      dpm: 0,
      matchScore: null,
      badges: [{ label: '疑似重开', tone: 'muted' }],
    };
  }

  // Calibrated editorial match score (typical range 42..94, average ~62-66)
  const rawScore =
    36 +
    (me.win ? 9.5 : 0) +
    Math.min(16, kdaRatio * 3.4) +
    Math.min(14, Math.max(0, killParticipation - 32) * 0.34) +
    Math.min(13, Math.max(0, damageShare - 12) * 0.72) +
    Math.min(8, Math.max(0, tankShare - 14) * 0.5) +
    Math.min(5, Math.max(0, damageConversion - 0.85) * 8) -
    Math.max(0, me.deaths - 11) * 0.65;

  const matchScore = Number(Math.max(32, Math.min(98, rawScore)).toFixed(1));

  const badges: MatchDerivedMetrics['badges'] = [];
  if (me.largestMultiKill >= 5) {
    badges.push({ label: '五杀', tone: 'gold' });
  } else if (me.largestMultiKill === 4) {
    badges.push({ label: '四杀', tone: 'gold' });
  } else if (me.largestMultiKill === 3) {
    badges.push({ label: '三杀', tone: 'good' });
  }

  if (matchScore >= 78 && me.win) {
    badges.push({ label: '天胡局', tone: 'gold' });
  } else if (matchScore >= 70 && !me.win) {
    badges.push({ label: '尽力局', tone: 'warn' });
  }

  if (match.gameDurationSec < 600) {
    badges.push({ label: '短局', tone: 'muted' });
  }

  return {
    gameId: match.gameId,
    isRemake: false,
    kdaRatio: Number(kdaRatio.toFixed(2)),
    killParticipation,
    damageShare,
    effectiveTaken,
    tankShare,
    goldShare,
    damageConversion: Number(damageConversion.toFixed(2)),
    csPerMin: Number(csPerMin.toFixed(2)),
    dpm,
    matchScore,
    badges: badges.slice(0, 3),
  };
}

export function computeComprehensivePlayerReport(
  matches: DetailedMatch[]
): ComprehensivePlayerReport {
  const perMatch: Record<string, MatchDerivedMetrics> = {};
  const sorted = [...matches].sort((a, b) => b.gameCreation - a.gameCreation);

  let validGames = 0;
  let remakeGames = 0;
  let wins = 0;
  let losses = 0;
  let scoreSum = 0;
  let kSum = 0;
  let dSum = 0;
  let aSum = 0;
  let kpSum = 0;
  let dmgShareSum = 0;
  let tankShareSum = 0;
  let goldShareSum = 0;
  let csPerMinSum = 0;
  let dpmSum = 0;
  let streak = 0;
  let streakBroken = false;

  let blueGames = 0;
  let blueWins = 0;
  let redGames = 0;
  let redWins = 0;

  const mateMap = new Map<
    string,
    {
      puuid: string;
      riotId: string;
      games: number;
      wins: number;
      lastChampionId: number;
      profileIconId?: number;
    }
  >();

  const champMap = new Map<
    number,
    {
      games: number;
      wins: number;
      k: number;
      d: number;
      a: number;
      scoreSum: number;
      dmgShareSum: number;
      dpmSum: number;
    }
  >();

  const augMap = new Map<number, { games: number; wins: number }>();
  const queueMap = new Map<string, { games: number; wins: number; scoreSum: number }>();

  const validOrdered: DetailedMatch[] = [];

  for (const m of sorted) {
    const metrics = computeMatchMetrics(m);
    perMatch[m.gameId] = metrics;

    if (m.me.teamId === 100) {
      blueGames++;
      if (!metrics.isRemake && m.me.win) blueWins++;
    } else {
      redGames++;
      if (!metrics.isRemake && m.me.win) redWins++;
    }

    if (metrics.isRemake) {
      remakeGames++;
      continue;
    }

    validOrdered.push(m);
    validGames++;
    const me = m.me;
    if (me.win) wins++;
    else losses++;

    scoreSum += metrics.matchScore ?? 55;
    kSum += me.kills;
    dSum += me.deaths;
    aSum += me.assists;
    kpSum += metrics.killParticipation;
    dmgShareSum += metrics.damageShare;
    tankShareSum += metrics.tankShare;
    goldShareSum += metrics.goldShare;
    csPerMinSum += metrics.csPerMin;
    dpmSum += metrics.dpm;

    if (!streakBroken) {
      if (streak === 0) streak = me.win ? 1 : -1;
      else if ((streak > 0 && me.win) || (streak < 0 && !me.win)) streak += me.win ? 1 : -1;
      else streakBroken = true;
    }

    // Track recent teammates on the same team (excluding self)
    for (const p of m.participants) {
      if (p.teamId !== me.teamId) continue;
      if ((p.puuid && p.puuid === me.puuid) || p.riotId === me.riotId) continue;
      const key = p.puuid || p.riotId;
      if (!key) continue;
      const prev = mateMap.get(key);
      if (prev) {
        prev.games++;
        if (me.win) prev.wins++;
      } else {
        mateMap.set(key, {
          puuid: p.puuid || key,
          riotId: p.riotId,
          games: 1,
          wins: me.win ? 1 : 0,
          lastChampionId: p.championId,
          profileIconId: p.profileIconId,
        });
      }
    }

    // Track champions
    if (me.championId > 0) {
      const prev = champMap.get(me.championId) || {
        games: 0,
        wins: 0,
        k: 0,
        d: 0,
        a: 0,
        scoreSum: 0,
        dmgShareSum: 0,
        dpmSum: 0,
      };
      prev.games++;
      if (me.win) prev.wins++;
      prev.k += me.kills;
      prev.d += me.deaths;
      prev.a += me.assists;
      prev.scoreSum += metrics.matchScore ?? 55;
      prev.dmgShareSum += metrics.damageShare;
      prev.dpmSum += metrics.dpm;
      champMap.set(me.championId, prev);
    }

    // Track augments
    for (const augId of me.augmentIds) {
      const prev = augMap.get(augId) || { games: 0, wins: 0 };
      prev.games++;
      if (me.win) prev.wins++;
      augMap.set(augId, prev);
    }

    // Track queues
    const qPrev = queueMap.get(m.queueName) || { games: 0, wins: 0, scoreSum: 0 };
    qPrev.games++;
    if (me.win) qPrev.wins++;
    qPrev.scoreSum += metrics.matchScore ?? 55;
    queueMap.set(m.queueName, qPrev);
  }

  // Compute current continuous gaming session (gap <= 3 hours between consecutive valid games)
  let sessionGames = 0;
  let sessionWins = 0;
  let sessionLosses = 0;
  if (validOrdered.length > 0) {
    sessionGames = 1;
    if (validOrdered[0].me.win) sessionWins = 1;
    else sessionLosses = 1;
    for (let i = 1; i < validOrdered.length; i++) {
      const gapMs = validOrdered[i - 1].gameCreation - validOrdered[i].gameCreation;
      if (gapMs <= 3 * 60 * 60 * 1000) {
        sessionGames++;
        if (validOrdered[i].me.win) sessionWins++;
        else sessionLosses++;
      } else {
        break;
      }
    }
  }

  const winRate = validGames > 0 ? Math.round((wins / validGames) * 100) : 0;
  const avgScore = validGames > 0 ? Number((scoreSum / validGames).toFixed(1)) : 0;
  const avgKda = validGames > 0 ? ((kSum + aSum) / Math.max(1, dSum)).toFixed(2) : '0.00';
  const avgKillParticipation = validGames > 0 ? Math.round(kpSum / validGames) : 0;
  const avgDamageShare = validGames > 0 ? Math.round(dmgShareSum / validGames) : 0;
  const avgTankShare = validGames > 0 ? Math.round(tankShareSum / validGames) : 0;
  const avgGoldShare = validGames > 0 ? Math.round(goldShareSum / validGames) : 0;
  const rawConv = avgGoldShare > 0 ? avgDamageShare / avgGoldShare : 0;
  const damageConversion = validGames > 0 ? rawConv.toFixed(2) : '0.00';
  const avgCsPerMin = validGames > 0 ? (csPerMinSum / validGames).toFixed(2) : '0.00';
  const avgDpm = validGames > 0 ? Math.round(dpmSum / validGames) : 0;

  // Transparent local ELO-style Mayhem power estimation (free, unlimited, purely client-side)
  const estimatedRating =
    validGames === 0
      ? 1500
      : Math.round(
          Math.max(
            1050,
            Math.min(
              2750,
              1520 +
                (winRate - 50) * 11 +
                (avgScore - 56) * 16 +
                (rawConv - 1) * 180 +
                (avgKillParticipation - 55) * 4 +
                Math.min(validGames, 30) * 9.5
            )
          )
        );

  const recentTeammates: RecentTeammateSummary[] = Array.from(mateMap.values())
    .filter((m) => m.games >= 2)
    .map((m) => ({
      puuid: m.puuid,
      riotId: m.riotId,
      displayShort: m.riotId.split('#')[0] || m.riotId,
      games: m.games,
      wins: m.wins,
      losses: m.games - m.wins,
      winRate: Math.round((m.wins / m.games) * 100),
      lastChampionId: m.lastChampionId,
      profileIconId: m.profileIconId,
    }))
    .sort((a, b) => b.games - a.games || b.winRate - a.winRate)
    .slice(0, 8);

  const championStats: ChampionCareerStat[] = Array.from(champMap.entries())
    .map(([championId, s]) => ({
      championId,
      games: s.games,
      wins: s.wins,
      losses: s.games - s.wins,
      winRate: Math.round((s.wins / s.games) * 100),
      avgKda: ((s.k + s.a) / Math.max(1, s.d)).toFixed(2),
      avgScore: Number((s.scoreSum / s.games).toFixed(1)),
      avgDamageShare: Math.round(s.dmgShareSum / s.games),
      avgDpm: Math.round(s.dpmSum / s.games),
    }))
    .sort((a, b) => b.games - a.games || b.winRate - a.winRate || b.avgScore - a.avgScore);

  const augmentStats: AugmentCareerStat[] = Array.from(augMap.entries())
    .map(([augmentId, s]) => ({
      augmentId,
      games: s.games,
      wins: s.wins,
      losses: s.games - s.wins,
      winRate: Math.round((s.wins / s.games) * 100),
    }))
    .sort((a, b) => b.games - a.games || b.winRate - a.winRate);

  const queueStats: QueueCareerStat[] = Array.from(queueMap.entries())
    .map(([queueName, s]) => ({
      queueName,
      games: s.games,
      wins: s.wins,
      losses: s.games - s.wins,
      winRate: Math.round((s.wins / s.games) * 100),
      avgScore: Number((s.scoreSum / s.games).toFixed(1)),
    }))
    .sort((a, b) => b.games - a.games);

  const heroChampionId = validOrdered[0]?.me.championId ?? championStats[0]?.championId ?? null;

  return {
    totalSampled: sorted.length,
    validGames,
    remakeGames,
    wins,
    losses,
    winRate,
    avgScore,
    avgKda,
    avgKillParticipation,
    avgDamageShare,
    avgTankShare,
    avgGoldShare,
    damageConversion,
    avgCsPerMin,
    avgDpm,
    streak,
    estimatedRating,
    sessionRecord: { games: sessionGames, wins: sessionWins, losses: sessionLosses },
    sideDistribution: { blueGames, blueWins, redGames, redWins },
    recentTeammates,
    championStats,
    augmentStats,
    queueStats,
    perMatch,
    heroChampionId,
  };
}
