import https from 'node:https';
import type {
  DetailedMatch,
  GamePhase,
  LiveScoutPlayer,
  LiveTenPlayerScoutResult,
  MatchParticipantDetail,
  PlayerLookupStats,
  PlayerMatchLookupResult,
  SummonerOverview,
} from '../../src/types/game';
import type { LcuService } from './lcuService';

export interface SgpServerInfo {
  platformKey: string;
  serverName: string;
  baseUrl: string;
}

const MAYHEM_QUEUE_IDS = new Set([2400, 2401, 2403, 2405, 2410, 2450, 3240, 3270, 3280]);

/**
 * China Tencent SGP gateway endpoints (covers all merged Tencent LoL clusters).
 */
export const TENCENT_SGP_SERVERS: Record<string, SgpServerInfo> = {
  HN1: { platformKey: 'TENCENT_HN1', serverName: '艾欧尼亚', baseUrl: 'https://hn1-k8s-sgp.lol.qq.com:21019' },
  HN10: { platformKey: 'TENCENT_HN10', serverName: '黑色玫瑰', baseUrl: 'https://hn10-k8s-sgp.lol.qq.com:21019' },
  NJ100: { platformKey: 'TENCENT_NJ100', serverName: '联盟一区', baseUrl: 'https://nj100-sgp.lol.qq.com:21019' },
  GZ100: { platformKey: 'TENCENT_GZ100', serverName: '联盟二区', baseUrl: 'https://gz100-sgp.lol.qq.com:21019' },
  CQ100: { platformKey: 'TENCENT_CQ100', serverName: '联盟三区', baseUrl: 'https://cq100-sgp.lol.qq.com:21019' },
  TJ100: { platformKey: 'TENCENT_TJ100', serverName: '联盟四区', baseUrl: 'https://tj100-sgp.lol.qq.com:21019' },
  TJ101: { platformKey: 'TENCENT_TJ101', serverName: '联盟五区', baseUrl: 'https://tj101-sgp.lol.qq.com:21019' },
  BGP2: { platformKey: 'TENCENT_BGP2', serverName: '峡谷之巅', baseUrl: 'https://bgp2-k8s-sgp.lol.qq.com:21019' },
  PBE: { platformKey: 'TENCENT_PBE', serverName: '国服体验服', baseUrl: 'https://pbe-sgp.lol.qq.com:21019' },
  PREPBE: { platformKey: 'TENCENT_PREPBE', serverName: '先遣服', baseUrl: 'https://prepbe-sgp.lol.qq.com:21019' },
};

// Legacy pre-merge China server IDs mapped to their merged SGP clusters
const LEGACY_SERVER_CLUSTER: Record<string, string> = {
  HN2: 'NJ100', HN3: 'NJ100', HN4: 'NJ100', HN5: 'NJ100', HN6: 'NJ100',
  HN7: 'GZ100', HN8: 'GZ100', HN9: 'GZ100', HN11: 'GZ100', HN12: 'GZ100',
  HN13: 'CQ100', HN14: 'CQ100', HN15: 'CQ100', HN16: 'CQ100', HN17: 'CQ100', HN18: 'CQ100', HN19: 'CQ100',
  WT1: 'TJ100', WT2: 'TJ100', WT3: 'TJ100', WT4: 'TJ100',
  WT5: 'TJ101', WT6: 'TJ101', WT7: 'TJ101',
  BGP1: 'TJ101', EDU1: 'TJ101',
};

export function resolveTencentSgpServer(rawPlatformId?: string): SgpServerInfo | null {
  if (!rawPlatformId) return null;
  const cleaned = rawPlatformId
    .toUpperCase()
    .replace(/^TENCENT_/, '')
    .trim();
  if (TENCENT_SGP_SERVERS[cleaned]) return TENCENT_SGP_SERVERS[cleaned];
  const mapped = LEGACY_SERVER_CLUSTER[cleaned];
  if (mapped && TENCENT_SGP_SERVERS[mapped]) return TENCENT_SGP_SERVERS[mapped];
  return null;
}

export function getQueueMeta(queueId: number): { name: string; isMayhem: boolean } {
  if (queueId === 2410) return { name: '海克斯大乱斗 巅峰赛', isMayhem: true };
  if (MAYHEM_QUEUE_IDS.has(queueId)) return { name: '海克斯大乱斗', isMayhem: true };
  const map: Record<number, string> = {
    420: '单双排位',
    430: '匹配模式',
    440: '灵活组排',
    450: '极地大乱斗',
    480: '快速模式',
    490: '匹配模式',
    900: '无限乱斗',
    1700: '斗魂竞技场',
    1710: '斗魂竞技场',
    1900: '无限火力',
    0: '自定义对局',
  };
  return { name: map[queueId] || `队列 #${queueId}`, isMayhem: false };
}

export function parseSummonerSearchQuery(raw?: string): {
  type: 'self' | 'puuid' | 'riotId' | 'name';
  gameName?: string;
  tagLine?: string;
  puuid?: string;
  name?: string;
} {
  const trimmed = (raw || '').trim().replace(/＃/g, '#');
  if (!trimmed) return { type: 'self' };
  if (trimmed.startsWith('puuid:')) {
    return { type: 'puuid', puuid: trimmed.slice(6).trim() };
  }
  // Standard UUID / PUUID direct lookup
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(trimmed)) {
    return { type: 'puuid', puuid: trimmed };
  }
  const hashIdx = trimmed.indexOf('#');
  if (hashIdx > 0 && hashIdx < trimmed.length - 1) {
    return {
      type: 'riotId',
      gameName: trimmed.slice(0, hashIdx).trim(),
      tagLine: trimmed.slice(hashIdx + 1).trim(),
    };
  }
  return { type: 'name', name: trimmed };
}

function formatTierZh(tier?: string, division?: string, lp?: number): string | undefined {
  if (!tier || tier === 'NONE' || tier === 'UNRANKED') return undefined;
  const map: Record<string, string> = {
    IRON: '黑铁',
    BRONZE: '青铜',
    SILVER: '白银',
    GOLD: '黄金',
    PLATINUM: '铂金',
    EMERALD: '翡翠',
    DIAMOND: '钻石',
    MASTER: '超凡大师',
    GRANDMASTER: '傲世宗师',
    CHALLENGER: '最强王者',
  };
  const zh = map[tier.toUpperCase()] || tier;
  const isApex = ['MASTER', 'GRANDMASTER', 'CHALLENGER'].includes(tier.toUpperCase());
  const divPart = !isApex && division && division !== 'NA' ? ` ${division}` : '';
  const lpPart = typeof lp === 'number' ? ` ${lp}LP` : '';
  return `${zh}${divPart}${lpPart}`;
}

function extractAugments(obj: Record<string, unknown>): number[] {
  return [1, 2, 3, 4, 5, 6]
    .map((i) => Number(obj[`playerAugment${i}`] ?? obj[`PLAYER_AUGMENT_${i}`] ?? 0))
    .filter((id) => Number.isFinite(id) && id > 0);
}

function extractItems(obj: Record<string, unknown>): string[] {
  return [0, 1, 2, 3, 4, 5]
    .map((i) => String(obj[`item${i}`] ?? '0'))
    .filter((id) => id && id !== '0');
}

/**
 * Normalizes a China SGP `SUMMARY` game object into a DetailedMatch.
 */
export function parseSgpGame(
  rawGame: Record<string, unknown>,
  targetPuuid: string
): DetailedMatch | null {
  const json = (rawGame.json || rawGame) as Record<string, unknown>;
  const rawParticipants = Array.isArray(json.participants)
    ? (json.participants as Array<Record<string, unknown>>)
    : [];
  if (rawParticipants.length === 0) return null;

  const queueId = Number(json.queueId || 0);
  const gameMode = String(json.gameMode || '').toUpperCase();
  const qMeta = getQueueMeta(queueId);

  const participants: MatchParticipantDetail[] = rawParticipants.map((p) => {
    const gName = String(p.riotIdGameName || p.summonerName || '召唤师');
    const tag = String(p.riotIdTagline || '');
    return {
      puuid: String(p.puuid || ''),
      riotId: tag ? `${gName}#${tag}` : gName,
      profileIconId: Number(p.profileIcon || p.profileIconId || 0) || undefined,
      teamId: Number(p.teamId || 100),
      championId: Number(p.championId || 0),
      champLevel: Number(p.champLevel || 0),
      spell1Id: Number(p.summoner1Id || p.spell1Id || 0),
      spell2Id: Number(p.summoner2Id || p.spell2Id || 0),
      win: Boolean(p.win),
      kills: Number(p.kills || 0),
      deaths: Number(p.deaths || 0),
      assists: Number(p.assists || 0),
      damageDealt: Number(p.totalDamageDealtToChampions || 0),
      damageTaken: Number(p.totalDamageTaken || 0),
      damageSelfMitigated: Number(p.damageSelfMitigated || 0),
      healingDone: Number(p.totalHeal || 0),
      goldEarned: Number(p.goldEarned || 0),
      cs: Number(p.totalMinionsKilled || 0) + Number(p.neutralMinionsKilled || 0),
      largestMultiKill: Number(p.largestMultiKill || 0),
      itemIds: extractItems(p),
      augmentIds: extractAugments(p),
    };
  });

  const me = participants.find((p) => p.puuid === targetPuuid) || participants[0];
  if (!me) return null;

  const rawDuration = Number(json.gameDuration || 0);
  const durationSec = rawDuration > 100000 ? Math.round(rawDuration / 1000) : rawDuration;
  const hasAugments = participants.some((p) => p.augmentIds.length > 0);
  const isCustomMayhem =
    queueId === 0 && (gameMode === 'KIWI' || (hasAugments && Number(json.mapId || 0) === 12));
  const isMayhem =
    qMeta.isMayhem ||
    isCustomMayhem ||
    (hasAugments && queueId !== 1700 && queueId !== 1710);
  const earlySurrender = rawParticipants.some((p) => Boolean(p.gameEndedInEarlySurrender));
  const isRemake =
    earlySurrender ||
    durationSec < 240 ||
    participants.every((p) => p.kills === 0 && p.deaths === 0 && p.assists === 0);

  return {
    gameId: String(json.gameId || (rawGame.metadata as Record<string, unknown>)?.match_id || Date.now()),
    gameCreation: Number(json.gameCreation || json.gameStartTimestamp || Date.now()),
    gameDurationSec: Math.max(30, durationSec),
    queueId,
    queueName: isCustomMayhem ? '海克斯大乱斗(自定义)' : qMeta.name,
    isMayhem,
    isRemake,
    source: 'sgp',
    me,
    participants,
  };
}

/**
 * Normalizes an LCU match summary or full game detail into DetailedMatch.
 */
export function parseLcuGame(
  rawGame: Record<string, unknown>,
  targetPuuid: string
): DetailedMatch | null {
  const rawParticipants = Array.isArray(rawGame.participants)
    ? (rawGame.participants as Array<Record<string, unknown>>)
    : [];
  if (rawParticipants.length === 0) return null;

  const identities = Array.isArray(rawGame.participantIdentities)
    ? (rawGame.participantIdentities as Array<Record<string, unknown>>)
    : [];
  const idByParticipantId = new Map<number, Record<string, unknown>>();
  for (const ident of identities) {
    const pid = Number(ident.participantId || 0);
    if (pid > 0 && ident.player && typeof ident.player === 'object') {
      idByParticipantId.set(pid, ident.player as Record<string, unknown>);
    }
  }

  const queueId = Number(rawGame.queueId || 0);
  const gameMode = String(rawGame.gameMode || '').toUpperCase();
  const qMeta = getQueueMeta(queueId);

  const participants: MatchParticipantDetail[] = rawParticipants.map((p) => {
    const pid = Number(p.participantId || 0);
    const player = idByParticipantId.get(pid) || {};
    const stats = (p.stats || {}) as Record<string, unknown>;
    const gName = String(player.gameName || player.summonerName || '召唤师');
    const tag = String(player.tagLine || '');
    return {
      puuid: String(player.puuid || ''),
      riotId: tag ? `${gName}#${tag}` : gName,
      profileIconId: Number(player.profileIcon || 0) || undefined,
      teamId: Number(p.teamId || 100),
      championId: Number(p.championId || 0),
      champLevel: Number(stats.champLevel || 0),
      spell1Id: Number(p.spell1Id || 0),
      spell2Id: Number(p.spell2Id || 0),
      win: Boolean(stats.win),
      kills: Number(stats.kills || 0),
      deaths: Number(stats.deaths || 0),
      assists: Number(stats.assists || 0),
      damageDealt: Number(stats.totalDamageDealtToChampions || 0),
      damageTaken: Number(stats.totalDamageTaken || 0),
      damageSelfMitigated: Number(stats.damageSelfMitigated || 0),
      healingDone: Number(stats.totalHeal || 0),
      goldEarned: Number(stats.goldEarned || 0),
      cs: Number(stats.totalMinionsKilled || 0) + Number(stats.neutralMinionsKilled || 0),
      largestMultiKill: Number(stats.largestMultiKill || 0),
      itemIds: extractItems(stats),
      augmentIds: extractAugments(stats),
    };
  });

  const me = participants.find((p) => p.puuid === targetPuuid) || participants[0];
  if (!me) return null;

  const durationSec = Math.max(30, Number(rawGame.gameDuration || 600));
  const hasAugments = participants.some((p) => p.augmentIds.length > 0);
  const isCustomMayhem =
    queueId === 0 && (gameMode === 'KIWI' || (hasAugments && Number(rawGame.mapId || 0) === 12));
  const isMayhem =
    qMeta.isMayhem ||
    isCustomMayhem ||
    (hasAugments && queueId !== 1700 && queueId !== 1710);
  const earlySurrender = rawParticipants.some((p) =>
    Boolean((p.stats as Record<string, unknown> | undefined)?.gameEndedInEarlySurrender)
  );
  const isRemake =
    earlySurrender ||
    durationSec < 240 ||
    participants.every((p) => p.kills === 0 && p.deaths === 0 && p.assists === 0);

  return {
    gameId: String(rawGame.gameId || Date.now()),
    gameCreation: Number(rawGame.gameCreation || Date.now()),
    gameDurationSec: durationSec,
    queueId,
    queueName: isCustomMayhem ? '海克斯大乱斗(自定义)' : qMeta.name,
    isMayhem,
    isRemake,
    source: 'lcu',
    me,
    participants,
  };
}

export function summarizePlayerMatches(matches: DetailedMatch[]): PlayerLookupStats {
  const validMatches = matches.filter((m) => !m.isRemake);
  const totalGames = validMatches.length;
  let wins = 0;
  let k = 0;
  let d = 0;
  let a = 0;
  let dpmSum = 0;
  let streak = 0;
  let streakBroken = false;

  const champMap = new Map<number, { games: number; wins: number }>();
  const augMap = new Map<number, { games: number; wins: number }>();

  for (const m of validMatches) {
    const me = m.me;
    if (me.win) wins++;
    k += me.kills;
    d += me.deaths;
    a += me.assists;
    dpmSum += me.damageDealt / Math.max(1, m.gameDurationSec / 60);

    if (!streakBroken) {
      if (streak === 0) streak = me.win ? 1 : -1;
      else if ((streak > 0 && me.win) || (streak < 0 && !me.win)) streak += me.win ? 1 : -1;
      else streakBroken = true;
    }

    if (me.championId > 0) {
      const cs = champMap.get(me.championId) || { games: 0, wins: 0 };
      cs.games++;
      if (me.win) cs.wins++;
      champMap.set(me.championId, cs);
    }

    for (const augId of me.augmentIds) {
      const as = augMap.get(augId) || { games: 0, wins: 0 };
      as.games++;
      if (me.win) as.wins++;
      augMap.set(augId, as);
    }
  }

  const topChampions = Array.from(champMap.entries())
    .map(([championId, s]) => ({
      championId,
      games: s.games,
      wins: s.wins,
      winRate: Math.round((s.wins / s.games) * 100),
    }))
    .sort((x, y) => y.games - x.games || y.winRate - x.winRate)
    .slice(0, 5);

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
    winRate: totalGames > 0 ? Math.round((wins / totalGames) * 100) : 0,
    avgKda: totalGames > 0 ? ((k + a) / Math.max(1, d)).toFixed(2) : '0.00',
    avgDpm: totalGames > 0 ? Math.round(dpmSum / totalGames) : 0,
    streak,
    topChampions,
    topAugments,
  };
}

function httpsGetJson<T = unknown>(
  fullUrl: string,
  headers: Record<string, string>,
  timeoutMs = 10000
): Promise<{ status: number; data: T }> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(fullUrl);
    const req = https.request(
      {
        hostname: parsed.hostname,
        port: parsed.port || 443,
        path: `${parsed.pathname}${parsed.search}`,
        method: 'GET',
        headers,
        timeout: timeoutMs,
      },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          body += chunk;
        });
        res.on('end', () => {
          const status = res.statusCode || 0;
          if (status >= 400) {
            reject(Object.assign(new Error(`SGP HTTP ${status}`), { status }));
            return;
          }
          try {
            resolve({ status, data: JSON.parse(body) as T });
          } catch (err) {
            reject(err);
          }
        });
      }
    );
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('SGP timeout')));
    req.end();
  });
}

async function runWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx]);
    }
  });
  await Promise.all(runners);
  return results;
}

/**
 * Determines which LCU endpoint should supply the live match roster so that stale previous-game
 * `gameData.teamOne/teamTwo` in `/lol-gameflow/v1/session` is NEVER used during ChampSelect or Lobby.
 */
export function resolveScoutSourceMode(
  activePhase?: GamePhase,
  gameflowPhaseRaw?: string
): 'champ-select' | 'in-progress' | 'none' {
  const gfPhase = String(gameflowPhaseRaw || '').trim();

  if (gfPhase === 'ChampSelect') {
    return 'champ-select';
  }
  if (gfPhase === 'GameStart' || gfPhase === 'InProgress' || gfPhase === 'Reconnect') {
    return 'in-progress';
  }
  if (
    gfPhase === 'None' ||
    gfPhase === 'Lobby' ||
    gfPhase === 'Matchmaking' ||
    gfPhase === 'ReadyCheck' ||
    gfPhase === 'EndOfGame' ||
    gfPhase === 'PreEndOfGame' ||
    gfPhase === 'WaitingForStats'
  ) {
    return activePhase === 'ChampSelect' ? 'champ-select' : 'none';
  }

  // Fallback when /lol-gameflow/v1/session phase wasn't available
  if (activePhase === 'ChampSelect') return 'champ-select';
  if (activePhase === 'InProgress') return 'in-progress';
  return 'none';
}

export class MatchQueryService {
  private lcu: LcuService;
  private sgpToken: string | null = null;
  private sgpServer: SgpServerInfo | null = null;
  private scoutCache = new Map<string, { at: number; matches: DetailedMatch[]; channel: 'sgp' | 'lcu' }>();
  private lastFullScout: { at: number; signature: string; result: LiveTenPlayerScoutResult } | null = null;

  constructor(lcu: LcuService) {
    this.lcu = lcu;
  }

  resetScoutCache(opts?: { clearPlayerHistory?: boolean }): void {
    this.lastFullScout = null;
    if (opts?.clearPlayerHistory) {
      this.scoutCache.clear();
    }
  }

  private async ensureSgpContext(forceRefreshToken = false): Promise<{
    server: SgpServerInfo;
    token: string;
  } | null> {
    if (!this.lcu.isConnected()) {
      this.sgpServer = null;
      this.sgpToken = null;
      return null;
    }

    if (!this.sgpServer) {
      try {
        const auth = await this.lcu.apiGet<{ currentPlatformId?: string }>(
          '/lol-rso-auth/v1/authorization'
        ).catch(() => null);
        const login = !auth?.currentPlatformId
          ? await this.lcu.apiGet<{ rsoPlatformId?: string; platformId?: string }>(
              '/lol-login/v1/session'
            ).catch(() => null)
          : null;
        const env = !auth?.currentPlatformId && !login?.rsoPlatformId
          ? await this.lcu.apiGet<{ rsoPlatformId?: string; region?: string }>(
              '/riotclient/region-locale'
            ).catch(() => null)
          : null;

        const platformId =
          auth?.currentPlatformId ||
          login?.rsoPlatformId ||
          login?.platformId ||
          env?.rsoPlatformId ||
          env?.region;
        this.sgpServer = resolveTencentSgpServer(platformId);
      } catch {
        this.sgpServer = null;
      }
    }

    if (!this.sgpServer) return null;

    if (!this.sgpToken || forceRefreshToken) {
      try {
        const tokResp = await this.lcu.apiGet<{ accessToken?: string; token?: string }>(
          '/entitlements/v1/token'
        );
        this.sgpToken = tokResp?.accessToken || tokResp?.token || null;
      } catch {
        this.sgpToken = null;
      }
    }

    if (!this.sgpToken) return null;
    return { server: this.sgpServer, token: this.sgpToken };
  }

  private async fetchMatchesViaSgp(
    puuid: string,
    start: number,
    count: number
  ): Promise<DetailedMatch[] | null> {
    const ctx = await this.ensureSgpContext(false);
    if (!ctx) return null;

    const callSgp = async (token: string) => {
      const url = `${ctx.server.baseUrl}/match-history-query/v1/products/lol/player/${encodeURIComponent(
        puuid
      )}/SUMMARY?startIndex=${start}&count=${count}`;
      return httpsGetJson<{ games?: Array<Record<string, unknown>> }>(url, {
        Authorization: `Bearer ${token}`,
        'User-Agent': 'LeagueOfLegendsClient/16.24.0.0 (rcp-be-lol-match-history)',
        Accept: 'application/json',
      });
    };

    try {
      let resp;
      try {
        resp = await callSgp(ctx.token);
      } catch (err: unknown) {
        const st = (err as { status?: number })?.status;
        if (st === 401 || st === 403) {
          const refreshed = await this.ensureSgpContext(true);
          if (!refreshed) return null;
          resp = await callSgp(refreshed.token);
        } else {
          throw err;
        }
      }

      const rawGames = Array.isArray(resp.data?.games) ? resp.data.games : [];
      return rawGames
        .map((g) => parseSgpGame(g, puuid))
        .filter((m): m is DetailedMatch => Boolean(m));
    } catch {
      return null;
    }
  }

  private async fetchMatchesViaLcu(
    puuid: string,
    start: number,
    count: number,
    enrichDetailsCount = 10
  ): Promise<DetailedMatch[]> {
    const endIndex = Math.max(start, start + count - 1);
    const resp = await this.lcu.apiGet<{ games?: { games?: Array<Record<string, unknown>> } }>(
      `/lol-match-history/v1/products/lol/${encodeURIComponent(puuid)}/matches?begIndex=${start}&endIndex=${endIndex}`
    );
    const rawGames = resp?.games?.games || [];
    const parsed = rawGames
      .map((g) => parseLcuGame(g, puuid))
      .filter((m): m is DetailedMatch => Boolean(m));

    // Enrich top games with full 10-player detail + augments via /lol-match-history/v1/games/{gameId}
    const toEnrich = parsed.slice(0, enrichDetailsCount);
    const enriched = await runWithConcurrency(toEnrich, 3, async (match) => {
      if (match.participants.length >= 6) return match;
      try {
        const detail = await this.lcu.apiGet<Record<string, unknown>>(
          `/lol-match-history/v1/games/${encodeURIComponent(match.gameId)}`
        );
        return parseLcuGame(detail, puuid) || match;
      } catch {
        return match;
      }
    });

    return [...enriched, ...parsed.slice(enrichDetailsCount)];
  }

  private async fetchMatchesDualChannel(
    puuid: string,
    start: number,
    count: number,
    enrichLcuCount = 10
  ): Promise<{ matches: DetailedMatch[]; channel: 'sgp' | 'lcu' }> {
    const sgpMatches = await this.fetchMatchesViaSgp(puuid, start, count);
    if (sgpMatches !== null) {
      return { matches: sgpMatches, channel: 'sgp' };
    }
    const lcuMatches = await this.fetchMatchesViaLcu(puuid, start, count, enrichLcuCount);
    return { matches: lcuMatches, channel: 'lcu' };
  }

  private async resolveSummoner(query?: string): Promise<SummonerOverview> {
    const parsed = parseSummonerSearchQuery(query);
    let raw: Record<string, unknown> | null = null;

    if (parsed.type === 'self') {
      raw = await this.lcu.apiGet<Record<string, unknown>>('/lol-summoner/v1/current-summoner');
    } else if (parsed.type === 'puuid' && parsed.puuid) {
      raw = await this.lcu.apiGet<Record<string, unknown>>(
        `/lol-summoner/v2/summoners/puuid/${encodeURIComponent(parsed.puuid)}`
      );
    } else if (parsed.type === 'riotId' && parsed.gameName && parsed.tagLine) {
      try {
        raw = await this.lcu.apiGet<Record<string, unknown>>(
          `/lol-summoner/v1/alias/lookup?gameName=${encodeURIComponent(parsed.gameName)}&tagLine=${encodeURIComponent(parsed.tagLine)}`
        );
      } catch {
        raw = await this.lcu.apiGet<Record<string, unknown>>(
          `/lol-summoner/v1/summoners?name=${encodeURIComponent(`${parsed.gameName}#${parsed.tagLine}`)}`
        );
      }
    } else if (parsed.name) {
      raw = await this.lcu.apiGet<Record<string, unknown>>(
        `/lol-summoner/v1/summoners?name=${encodeURIComponent(parsed.name)}`
      );
    }

    if (!raw || !raw.puuid) {
      throw new Error('未找到该同大区玩家，请检查「游戏名#标签」是否拼写完整（例如：玩家名#12345）');
    }

    const puuid = String(raw.puuid);
    const gameName = String(raw.gameName || raw.displayName || '召唤师');
    const tagLine = String(raw.tagLine || '');
    const displayName = tagLine ? `${gameName}#${tagLine}` : gameName;

    let soloRank: string | undefined;
    let flexRank: string | undefined;
    try {
      const rankEndpoint =
        parsed.type === 'self'
          ? '/lol-ranked/v1/current-ranked-stats'
          : `/lol-ranked/v1/ranked-stats/${encodeURIComponent(puuid)}`;
      const ranked = await this.lcu.apiGet<{
        queueMap?: {
          RANKED_SOLO_5x5?: { tier?: string; division?: string; leaguePoints?: number };
          RANKED_FLEX_SR?: { tier?: string; division?: string; leaguePoints?: number };
        };
      }>(rankEndpoint);
      const solo = ranked?.queueMap?.RANKED_SOLO_5x5;
      const flex = ranked?.queueMap?.RANKED_FLEX_SR;
      soloRank = formatTierZh(solo?.tier, solo?.division, solo?.leaguePoints);
      flexRank = formatTierZh(flex?.tier, flex?.division, flex?.leaguePoints);
    } catch {
      // ignore rank fetch errors
    }

    await this.ensureSgpContext(false).catch(() => null);

    return {
      puuid,
      gameName,
      tagLine,
      displayName,
      summonerLevel: Number(raw.summonerLevel || 0),
      profileIconId: Number(raw.profileIconId || 29),
      platformId: this.sgpServer?.platformKey,
      serverName: this.sgpServer?.serverName,
      soloRank,
      flexRank,
    };
  }

  async lookupPlayerHistory(params: {
    query?: string;
    start?: number;
    count?: number;
    mayhemOnly?: boolean;
  }): Promise<PlayerMatchLookupResult> {
    if (!this.lcu.isConnected()) {
      return {
        ok: false,
        error: '尚未连接到本地国服英雄联盟客户端，请先启动游戏大厅（或在「屏幕校准与设置」指定游戏目录）。',
        channel: 'lcu',
        matches: [],
        hasMore: false,
      };
    }

    const start = Math.max(0, params.start ?? 0);
    const count = Math.min(50, Math.max(5, params.count ?? 30));

    try {
      const summoner = await this.resolveSummoner(params.query);
      // Fetch extra window if filtering mayhemOnly so player still sees rich matches
      const fetchCount = params.mayhemOnly ? Math.min(50, count + 15) : count;
      const { matches: rawMatches, channel } = await this.fetchMatchesDualChannel(
        summoner.puuid,
        start,
        fetchCount,
        Math.min(15, count)
      );

      const matches = params.mayhemOnly
        ? rawMatches.filter((m) => m.isMayhem)
        : rawMatches;

      return {
        ok: true,
        channel,
        serverName: summoner.serverName,
        summoner,
        matches,
        stats: summarizePlayerMatches(matches),
        hasMore: rawMatches.length >= fetchCount,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : '战绩查询失败',
        channel: 'lcu',
        matches: [],
        hasMore: false,
      };
    }
  }

  async fetchLiveTenPlayerScout(options?: {
    phase?: GamePhase;
    force?: boolean;
  }): Promise<LiveTenPlayerScoutResult> {
    if (!this.lcu.isConnected()) {
      this.lastFullScout = null;
      return {
        ok: false,
        error: '尚未连接到国服客户端，无法读取当前对局 10 人列表。',
        channel: 'lcu',
        allies: [],
        enemies: [],
        updatedAt: new Date().toISOString(),
      };
    }

    const force = Boolean(options?.force);

    try {
      const [me, gf] = await Promise.all([
        this.lcu.apiGet<{ puuid?: string }>('/lol-summoner/v1/current-summoner').catch(() => null),
        this.lcu
          .apiGet<{
            phase?: string;
            gameData?: {
              gameId?: number;
              teamOne?: Array<Record<string, unknown>>;
              teamTwo?: Array<Record<string, unknown>>;
            };
          }>('/lol-gameflow/v1/session')
          .catch(() => null),
      ]);

      const myPuuid = String(me?.puuid || '');
      const sourceMode = resolveScoutSourceMode(options?.phase, gf?.phase);

      if (sourceMode === 'none') {
        this.lastFullScout = null;
        return {
          ok: false,
          error: '当前未在选人或对局中，进入海克斯大乱斗选人/载入后即可自动拉取敌我战绩。',
          channel: 'lcu',
          allies: [],
          enemies: [],
          updatedAt: new Date().toISOString(),
        };
      }

      type RosterItem = { puuid: string; riotId: string; championId: number; team: 'ally' | 'enemy' };
      const roster: RosterItem[] = [];

      if (sourceMode === 'in-progress') {
        // Active in-progress / loading screen: /lol-gameflow/v1/session holds the live 10 players
        const t1 = gf?.gameData?.teamOne || [];
        const t2 = gf?.gameData?.teamTwo || [];
        if (t1.length > 0 || t2.length > 0) {
          const meInT1 = t1.some((p) => String(p.puuid || '') === myPuuid);
          const allyList = meInT1 || !myPuuid ? t1 : t2;
          const enemyList = meInT1 || !myPuuid ? t2 : t1;

          for (const p of allyList) {
            const puuid = String(p.puuid || '');
            if (!puuid) continue;
            const name = String(p.gameName || p.summonerName || '友方召唤师');
            const tag = String(p.tagLine || '');
            roster.push({
              puuid,
              riotId: tag ? `${name}#${tag}` : name,
              championId: Number(p.championId || 0),
              team: 'ally',
            });
          }
          for (const p of enemyList) {
            const puuid = String(p.puuid || '');
            if (!puuid) continue;
            const name = String(p.gameName || p.summonerName || '敌方召唤师');
            const tag = String(p.tagLine || '');
            roster.push({
              puuid,
              riotId: tag ? `${name}#${tag}` : name,
              championId: Number(p.championId || 0),
              team: 'enemy',
            });
          }
        }
      } else {
        // ChampSelect ONLY: NEVER read /lol-gameflow/v1/session teamOne/teamTwo,
        // which retains the PREVIOUS match's 10 players until the new game enters loading!
        const cs = await this.lcu
          .apiGet<{
            myTeam?: Array<Record<string, unknown>>;
            theirTeam?: Array<Record<string, unknown>>;
          }>('/lol-champ-select/v1/session')
          .catch(() => null);
        for (const p of cs?.myTeam || []) {
          const puuid = String(p.puuid || '');
          if (!puuid) continue;
          const gName = String(p.gameName || p.summonerName || '').trim();
          const tag = String(p.tagLine || '').trim();
          roster.push({
            puuid,
            riotId: gName ? (tag ? `${gName}#${tag}` : gName) : `队友 ${puuid.slice(0, 5)}`,
            championId: Number(p.championId || p.championPickIntent || 0),
            team: 'ally',
          });
        }
        for (const p of cs?.theirTeam || []) {
          const puuid = String(p.puuid || '');
          if (!puuid) continue;
          const gName = String(p.gameName || p.summonerName || '').trim();
          const tag = String(p.tagLine || '').trim();
          roster.push({
            puuid,
            riotId: gName ? (tag ? `${gName}#${tag}` : gName) : `对手 ${puuid.slice(0, 5)}`,
            championId: Number(p.championId || p.championPickIntent || 0),
            team: 'enemy',
          });
        }
      }

      if (roster.length === 0) {
        this.lastFullScout = null;
        return {
          ok: false,
          error: '当前未在选人或对局中，进入海克斯大乱斗选人/载入后即可一键查敌我 10 人战绩。',
          channel: 'lcu',
          allies: [],
          enemies: [],
          updatedAt: new Date().toISOString(),
        };
      }

      // Key the 10s anti-burst cache by live phase + exact roster signature (PUUIDs & champion IDs)
      // so a new lobby, dodge, or bench champion swap NEVER serves stale data from a prior match.
      const rosterSignature =
        `${sourceMode}|` +
        roster
          .map((m) => `${m.team}:${m.puuid}:${m.championId}`)
          .sort()
          .join(',');

      if (
        !force &&
        this.lastFullScout &&
        this.lastFullScout.signature === rosterSignature &&
        this.lastFullScout.result.ok &&
        this.lastFullScout.result.allies.length > 0 &&
        Date.now() - this.lastFullScout.at < 10_000
      ) {
        return this.lastFullScout.result;
      }

      let usedChannel: 'sgp' | 'lcu' = 'lcu';
      const now = Date.now();

      const scouted = await runWithConcurrency(roster, 3, async (member): Promise<LiveScoutPlayer> => {
        let matches: DetailedMatch[] = [];
        const cached = this.scoutCache.get(member.puuid);
        if (!force && cached && now - cached.at < 120000) {
          matches = cached.matches;
          if (cached.channel === 'sgp') usedChannel = 'sgp';
        } else {
          try {
            const res = await this.fetchMatchesDualChannel(member.puuid, 0, 12, 0);
            matches = res.matches;
            if (res.channel === 'sgp') usedChannel = 'sgp';
            this.scoutCache.set(member.puuid, { at: now, matches, channel: res.channel });
          } catch {
            matches = [];
          }
        }

        // Resolve proper Riot ID if session only had legacy/placeholder name
        let riotId = member.riotId;
        if (!riotId.includes('#') && matches[0]?.me?.riotId?.includes('#')) {
          riotId = matches[0].me.riotId;
        }
        if (
          !riotId.includes('#') &&
          (riotId.startsWith('队友 ') || riotId.startsWith('对手 ') || riotId === '友方召唤师' || riotId === '敌方召唤师')
        ) {
          try {
            const sum = await this.lcu.apiGet<{
              gameName?: string;
              tagLine?: string;
              displayName?: string;
            }>(`/lol-summoner/v2/summoners/puuid/${encodeURIComponent(member.puuid)}`);
            if (sum?.gameName) {
              riotId = sum.tagLine ? `${sum.gameName}#${sum.tagLine}` : sum.gameName;
            } else if (sum?.displayName) {
              riotId = sum.displayName;
            }
          } catch {
            // keep placeholder if summoner lookup unavailable
          }
        }

        const stats = summarizePlayerMatches(matches);
        const mayhemMatches = matches.filter((m) => m.isMayhem);
        const mayhemStats = summarizePlayerMatches(mayhemMatches);

        let badge = '发挥平稳';
        if (stats.totalGames === 0) badge = '战绩隐藏';
        else if (stats.streak >= 4) badge = `${stats.streak}连胜大腿`;
        else if (stats.streak >= 3) badge = `${stats.streak}连胜`;
        else if (stats.winRate >= 65 && stats.totalGames >= 5) badge = '高胜率绝活';
        else if (stats.streak <= -3) badge = `${Math.abs(stats.streak)}连败`;
        else if (stats.winRate <= 35 && stats.totalGames >= 5) badge = '状态低迷';

        return {
          puuid: member.puuid,
          riotId,
          team: member.team,
          championId: member.championId,
          recentGames: stats.totalGames,
          recentWinRate: stats.winRate,
          mayhemGames: mayhemStats.totalGames,
          mayhemWinRate: mayhemStats.winRate,
          avgKda: stats.avgKda,
          streak: stats.streak,
          badge,
          topChampionIds: stats.topChampions.slice(0, 3).map((c) => c.championId),
        };
      });

      const result: LiveTenPlayerScoutResult = {
        ok: true,
        channel: usedChannel,
        sourcePhase: sourceMode === 'champ-select' ? 'ChampSelect' : 'InProgress',
        allies: scouted.filter((p) => p.team === 'ally'),
        enemies: scouted.filter((p) => p.team === 'enemy'),
        updatedAt: new Date().toISOString(),
      };
      this.lastFullScout = { at: Date.now(), signature: rosterSignature, result };
      return result;
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : '读取 10 人对局战绩失败',
        channel: 'lcu',
        allies: [],
        enemies: [],
        updatedAt: new Date().toISOString(),
      };
    }
  }
}
