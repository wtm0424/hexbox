import type { GameDatabase } from '../data/database';
import type {
  GamePhase,
  HorseTierRuleConfig,
  LiveScoutPlayer,
  LiveTenPlayerScoutResult,
  TeammateProfile,
} from '../types/game';

export type HorseTier = 'top' | 'mid' | 'lower' | 'bottom' | 'unknown';

export const DEFAULT_HORSE_RULES: HorseTierRuleConfig = {
  labels: {
    top: '上等马',
    mid: '中等马',
    lower: '下等马',
    bottom: '牛马',
    unknown: '隐身马',
  },
  thresholds: {
    topMin: 70,
    midMin: 48,
    lowerMin: 34,
  },
};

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
  horseLabel: string; // default: 上等马 / 中等马 / 下等马 / 牛马 / 隐身马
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
  polite?: boolean; // true = 文明防举报文案 (核心大腿 / 状态低迷); false = 自定义/原版马匹称呼
  rules?: Partial<HorseTierRuleConfig> | null;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function sanitizeLabel(input: string | undefined, fallback: string): string {
  const cleaned = String(input ?? '').trim().slice(0, 8);
  return cleaned || fallback;
}

export function normalizeHorseRules(
  rules?: Partial<HorseTierRuleConfig> | null
): HorseTierRuleConfig {
  const rawTop = Number(rules?.thresholds?.topMin);
  const rawMid = Number(rules?.thresholds?.midMin);
  const rawLower = Number(rules?.thresholds?.lowerMin);

  const topMin = clamp(
    Number.isFinite(rawTop) ? Math.round(rawTop) : DEFAULT_HORSE_RULES.thresholds.topMin,
    55,
    95
  );
  const midMin = clamp(
    Number.isFinite(rawMid) ? Math.round(rawMid) : DEFAULT_HORSE_RULES.thresholds.midMin,
    30,
    topMin - 5
  );
  const lowerMin = clamp(
    Number.isFinite(rawLower) ? Math.round(rawLower) : DEFAULT_HORSE_RULES.thresholds.lowerMin,
    15,
    midMin - 5
  );

  return {
    labels: {
      top: sanitizeLabel(rules?.labels?.top, DEFAULT_HORSE_RULES.labels.top),
      mid: sanitizeLabel(rules?.labels?.mid, DEFAULT_HORSE_RULES.labels.mid),
      lower: sanitizeLabel(rules?.labels?.lower, DEFAULT_HORSE_RULES.labels.lower),
      bottom: sanitizeLabel(rules?.labels?.bottom, DEFAULT_HORSE_RULES.labels.bottom),
      unknown: sanitizeLabel(rules?.labels?.unknown, DEFAULT_HORSE_RULES.labels.unknown),
    },
    thresholds: {
      topMin,
      midMin,
      lowerMin,
    },
  };
}

export function extractShortSummonerName(riotId: string): string {
  const clean = (riotId || '召唤师').trim();
  const hashIdx = clean.indexOf('#');
  const base = hashIdx > 0 ? clean.slice(0, hashIdx).trim() : clean;
  return base.length > 10 ? `${base.slice(0, 10)}…` : base;
}

export function computeHorseScore(
  player: {
    recentGames: number;
    recentWinRate: number;
    mayhemGames?: number;
    mayhemWinRate?: number;
    avgKda: string;
    streak: number;
  },
  rules?: Partial<HorseTierRuleConfig> | null
): { score: number; tier: HorseTier; label: string } {
  const norm = normalizeHorseRules(rules);
  const games = Math.max(0, Number(player.recentGames || 0));
  if (games === 0) {
    return { score: 50, tier: 'unknown', label: norm.labels.unknown };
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

  if (score >= norm.thresholds.topMin) return { score, tier: 'top', label: norm.labels.top };
  if (score >= norm.thresholds.midMin) return { score, tier: 'mid', label: norm.labels.mid };
  if (score >= norm.thresholds.lowerMin) return { score, tier: 'lower', label: norm.labels.lower };
  return { score, tier: 'bottom', label: norm.labels.bottom };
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
  db: GameDatabase,
  rules?: Partial<HorseTierRuleConfig> | null
): HorseTeamSummary {
  const evaluated: HorseEvaluatedPlayer[] = rawPlayers.map((p) => {
    const champ = db.championByKey.get(p.championId);
    const { score, tier, label } = computeHorseScore(p, rules);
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

/**
 * Computes a stable, order-independent roster key for the current ChampSelect ally PUUIDs
 * (ignoring placeholder `slot-*` IDs before LCU fills real PUUIDs).
 */
export function buildChampSelectRosterKey(teammates?: TeammateProfile[]): string {
  if (!teammates || teammates.length === 0) return '';
  return teammates
    .map((t) => String(t.puuid || '').trim())
    .filter((p) => Boolean(p) && !p.startsWith('slot-'))
    .sort()
    .join(',');
}

/**
 * Selects fresh ally/enemy scout inputs while strictly preventing previous-match scout data
 * from leaking into a new ChampSelect lobby, and keeping live champion swaps synchronized.
 */
export function selectFreshHorseInputs(params: {
  phase: GamePhase;
  liveScout: LiveTenPlayerScoutResult | null;
  champSelectTeammates?: TeammateProfile[];
}): {
  allies: LiveScoutPlayer[];
  enemies: LiveScoutPlayer[];
  isStaleScout: boolean;
} {
  const { phase, liveScout, champSelectTeammates } = params;
  const fallbackAllies = champSelectTeammates
    ? teammateProfilesToScoutPlayers(champSelectTeammates, 'ally')
    : [];

  if (phase === 'ChampSelect') {
    const csMap = new Map<string, TeammateProfile>();
    const realCsPuuids = new Set<string>();
    for (const tm of champSelectTeammates || []) {
      const p = String(tm.puuid || '').trim();
      if (p && !p.startsWith('slot-')) {
        csMap.set(p, tm);
        realCsPuuids.add(p);
      }
    }

    if (!liveScout?.ok || liveScout.allies.length === 0) {
      return { allies: fallbackAllies, enemies: [], isStaleScout: false };
    }

    // Never accept an InProgress 10-player scout snapshot inside ChampSelect
    if (liveScout.sourcePhase === 'InProgress') {
      return { allies: fallbackAllies, enemies: [], isStaleScout: true };
    }

    // When ChampSelect has real ally PUUIDs, verify liveScout allies belong to THIS lobby
    if (realCsPuuids.size > 0) {
      const isDemoScout = liveScout.channel === 'demo';
      if (!isDemoScout) {
        const matchCount = liveScout.allies.filter((a) => realCsPuuids.has(a.puuid)).length;
        const hasForeignAlly = liveScout.allies.some((a) => !realCsPuuids.has(a.puuid));
        if (matchCount === 0 || hasForeignAlly) {
          return { allies: fallbackAllies, enemies: [], isStaleScout: true };
        }
      }

      // Sync latest champion swaps & resolved names from ChampSelect teammates in real time
      const syncedAllies = liveScout.allies.map((ally) => {
        const liveTm = csMap.get(ally.puuid);
        if (!liveTm) return ally;
        const freshChampId = liveTm.championId > 0 ? liveTm.championId : ally.championId;
        const betterName =
          ally.riotId.startsWith('队友 ') &&
          liveTm.summonerName &&
          !liveTm.summonerName.startsWith('召唤师 ') &&
          !liveTm.summonerName.startsWith('队友 ')
            ? liveTm.summonerName
            : ally.riotId;
        return {
          ...ally,
          championId: freshChampId,
          riotId: betterName,
        };
      });

      return {
        allies: syncedAllies,
        enemies: liveScout.enemies,
        isStaleScout: false,
      };
    }

    return {
      allies: liveScout.allies,
      enemies: liveScout.enemies,
      isStaleScout: false,
    };
  }

  // Non-match phases (Lobby / EndOfGame / Idle / Disconnected): never leak previous-match scout data
  if (phase !== 'InProgress') {
    return {
      allies: [],
      enemies: [],
      isStaleScout: Boolean(liveScout?.ok && (liveScout.allies.length > 0 || liveScout.enemies.length > 0)),
    };
  }

  // InProgress: use full 10-player live scout when available
  const scoutAllies = liveScout?.ok && liveScout.allies.length > 0 ? liveScout.allies : null;
  const scoutEnemies = liveScout?.ok && liveScout.enemies.length > 0 ? liveScout.enemies : [];
  return {
    allies: scoutAllies || fallbackAllies,
    enemies: scoutEnemies,
    isStaleScout: false,
  };
}

/**
 * Formats broadcast lines for OS clipboard copy:
 * joins concise 1-2 line summaries into a single line (no `\n`) so single-line chat inputs
 * (such as ChampSelect/Lobby chat) never truncate or reject pasted text, while keeping multi-line
 * layout for longer 3-4 line full-roster reports meant for group/voice chats.
 */
export function formatClipboardBroadcast(lines: string[]): string {
  const clean = (lines || [])
    .map((l) => String(l || '').replace(/\r?\n/g, ' ').trim())
    .filter(Boolean)
    .slice(0, 4);
  if (clean.length <= 1) return clean[0] || '';
  const singleLine = clean.join(' ｜ ');
  if (clean.length <= 2 && singleLine.length <= 165) {
    return singleLine;
  }
  return clean.join('\n');
}

export function evaluateHorseMatchup(params: {
  allies: LiveScoutPlayer[];
  enemies: LiveScoutPlayer[];
  db: GameDatabase;
  rules?: Partial<HorseTierRuleConfig> | null;
}): HorseMatchupReport {
  const allies = summarizeTeam(params.allies, params.db, params.rules);
  const enemies = summarizeTeam(params.enemies, params.db, params.rules);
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
 * LCU ChampSelect room chat and zero-injection clipboard paste during InProgress.
 */
export function buildHorseChatLines(
  report: HorseMatchupReport,
  options: HorseChatFormatOptions
): string[] {
  const polite = options.polite ?? true;
  const norm = normalizeHorseRules(options.rules);
  const lines: string[] = [];

  const politeFullTag = (p: HorseEvaluatedPlayer): string => {
    if (p.isTeamTopHorse || p.horseTier === 'top') return '★大腿';
    if (p.horseTier === 'bottom') return '▼低迷';
    if (p.horseTier === 'lower') return '▼起伏';
    if (p.horseTier === 'unknown') return '隐藏';
    return '稳健';
  };

  const formatSide = (prefix: string, side: HorseTeamSummary) => {
    if (side.players.length === 0) return;

    if (options.detail === 'summary') {
      if (side.knownCount === 0) {
        lines.push(`[${prefix}] 战绩隐藏或加载中（共 ${side.players.length} 人）`);
        return;
      }
      const parts: string[] = [];
      if (side.topHorse) {
        const topLabel = polite ? '核心大腿' : norm.labels.top;
        parts.push(`${topLabel}:${formatPlayerToken(side.topHorse, options.anonymous)}`);
      }
      if (side.bottomHorse && side.bottomHorse.puuid !== side.topHorse?.puuid) {
        const bottomTag = polite
          ? side.bottomHorse.horseTier === 'bottom'
            ? '状态低迷'
            : '状态起伏'
          : side.bottomHorse.horseTier === 'bottom'
            ? norm.labels.bottom
            : norm.labels.lower;
        parts.push(`${bottomTag}:${formatPlayerToken(side.bottomHorse, options.anonymous)}`);
      }
      lines.push(`[${prefix}] ${parts.join(' | ')}`);
      return;
    }

    // Full roster mode: split into 2 compact lines per side so no single line gets truncated by LoL chat
    const tokens = side.players.map((p) => {
      const id =
        options.anonymous || !p.shortName
          ? p.championName
          : `${p.championName}(${p.shortName})`;
      const tag = polite
        ? politeFullTag(p)
        : p.isTeamTopHorse
          ? `★${p.horseLabel}`
          : p.horseTier === 'bottom' || p.isTeamBottomHorse
            ? `▼${p.horseLabel}`
            : p.horseLabel;
      const stat = p.recentGames > 0 ? `${p.recentWinRate}%` : '隐';
      return `${tag}:${id}(${stat})`;
    });

    if (tokens.length <= 3) {
      lines.push(`[${prefix}] ${tokens.join(' / ')}`);
    } else {
      lines.push(`[${prefix}1] ${tokens.slice(0, 3).join(' / ')}`);
      lines.push(`[${prefix}2] ${tokens.slice(3).join(' / ')}`);
    }
  };

  if (options.scope === 'both' || options.scope === 'allies') {
    formatSide('我方', report.allies);
  }
  if (options.scope === 'both' || options.scope === 'enemies') {
    formatSide('敌方', report.enemies);
  }

  return lines.slice(0, 4);
}
