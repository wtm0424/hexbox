import https from 'node:https';
import fs from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import WebSocket from 'ws';
import type {
  ChampSelectState,
  GamePhase,
  PostMatchRecord,
  TeammateProfile,
} from '../../src/types/game';

const execFileAsync = promisify(execFile);

export interface LcuCredentials {
  port: number;
  password: string;
  protocol: 'https';
  installDir?: string;
}

/**
 * Pure parser for LeagueClientUx.exe command-line arguments (supports 国服 WeGame & Riot global clients).
 */
export function parseLeagueClientCommandLine(commandLine: string): LcuCredentials | null {
  if (!commandLine) return null;
  const portMatch = /--app-port=(\d+)/i.exec(commandLine);
  const tokenMatch = /--remoting-auth-token=([\w-]+)/i.exec(commandLine);
  if (!portMatch || !tokenMatch) return null;
  const dirMatch = /--install-directory=([^"\r\n]+|"[^"]+")/i.exec(commandLine);
  const installDir = dirMatch ? dirMatch[1].replace(/^"|"$/g, '').trim() : undefined;
  return {
    port: Number(portMatch[1]),
    password: tokenMatch[1],
    protocol: 'https',
    installDir,
  };
}

export function parseLockfileContent(content: string): LcuCredentials | null {
  const parts = content.trim().split(':');
  if (parts.length < 5) return null;
  const port = Number(parts[2]);
  const password = parts[3];
  if (!port || !password) return null;
  return {
    port,
    password,
    protocol: 'https',
  };
}

const COMMON_WEGAME_LOCKFILES = [
  'C:\\WeGameApps\\英雄联盟\\LeagueClient\\lockfile',
  'D:\\WeGameApps\\英雄联盟\\LeagueClient\\lockfile',
  'E:\\WeGameApps\\英雄联盟\\LeagueClient\\lockfile',
  'F:\\WeGameApps\\英雄联盟\\LeagueClient\\lockfile',
  'C:\\Program Files\\Tencent\\WeGameApps\\英雄联盟\\LeagueClient\\lockfile',
  'D:\\Program Files\\Tencent\\WeGameApps\\英雄联盟\\LeagueClient\\lockfile',
  'C:\\Riot Games\\League of Legends\\lockfile',
  'D:\\Riot Games\\League of Legends\\lockfile',
];

export async function discoverLcuCredentials(): Promise<LcuCredentials | null> {
  if (process.platform !== 'win32') {
    return null;
  }

  // 1. Primary: inspect LeagueClientUx.exe command line via PowerShell (works for any WeGame custom path)
  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        'Get-CimInstance Win32_Process -Filter "name=\'LeagueClientUx.exe\'" | Select-Object -First 1 -ExpandProperty CommandLine',
      ],
      { timeout: 3500, windowsHide: true }
    );
    const parsed = parseLeagueClientCommandLine(stdout || '');
    if (parsed) return parsed;
  } catch {
    // Fall through to lockfile discovery
  }

  // 2. Fallback: read known WeGame / Riot lockfile paths
  for (const lfPath of COMMON_WEGAME_LOCKFILES) {
    try {
      const content = await fs.readFile(lfPath, 'utf8');
      const parsed = parseLockfileContent(content);
      if (parsed) {
        parsed.installDir = lfPath.replace(/\\lockfile$/i, '');
        return parsed;
      }
    } catch {
      // Ignore missing paths
    }
  }

  return null;
}

export interface LcuCallbacks {
  onConnectionChange: (connected: boolean, clientPath?: string) => void;
  onPhaseChange: (phase: GamePhase) => void;
  onChampSelectUpdate: (state: ChampSelectState | null) => void;
  onEndOfGame: (record: PostMatchRecord) => void;
}

export class LcuService {
  private creds: LcuCredentials | null = null;
  private ws: WebSocket | null = null;
  private pollTimer: NodeJS.Timeout | null = null;
  private connected = false;
  private currentQueueId = 2400;
  private patch: string;
  private callbacks: LcuCallbacks;
  private teammateCache = new Map<string, TeammateProfile>();

  constructor(patch: string, callbacks: LcuCallbacks) {
    this.patch = patch;
    this.callbacks = callbacks;
  }

  start(): void {
    if (this.pollTimer) return;
    void this.tick();
    this.pollTimer = setInterval(() => {
      void this.tick();
    }, 4000);
  }

  stop(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    this.disconnect();
  }

  private disconnect(): void {
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.creds = null;
    if (this.connected) {
      this.connected = false;
      this.callbacks.onConnectionChange(false);
      this.callbacks.onPhaseChange('Disconnected');
    }
  }

  private async tick(): Promise<void> {
    if (this.connected && this.creds) {
      // Lightweight heartbeat
      try {
        await this.request('/lol-gameflow/v1/gameflow-phase');
        return;
      } catch {
        this.disconnect();
      }
    }

    const found = await discoverLcuCredentials();
    if (!found) return;
    this.creds = found;

    try {
      const phaseRaw = await this.request<string>('/lol-gameflow/v1/gameflow-phase');
      this.connected = true;
      this.callbacks.onConnectionChange(true, found.installDir);
      this.handlePhase(phaseRaw);
      this.connectWebSocket();
      if (phaseRaw === 'ChampSelect') {
        const session = await this.request<Record<string, unknown>>('/lol-champ-select/v1/session');
        void this.handleChampSelectPayload(session);
      }
    } catch {
      this.creds = null;
    }
  }

  private request<T = unknown>(endpoint: string): Promise<T> {
    return new Promise((resolve, reject) => {
      if (!this.creds) {
        reject(new Error('LCU not connected'));
        return;
      }
      const auth = Buffer.from(`riot:${this.creds.password}`).toString('base64');
      const req = https.request(
        {
          hostname: '127.0.0.1',
          port: this.creds.port,
          path: endpoint,
          method: 'GET',
          rejectUnauthorized: false, // Self-signed Riot localhost LCU cert
          headers: {
            Authorization: `Basic ${auth}`,
            Accept: 'application/json',
          },
          timeout: 3000,
        },
        (res) => {
          let body = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => {
            body += chunk;
          });
          res.on('end', () => {
            if (!res.statusCode || res.statusCode >= 400) {
              reject(new Error(`LCU HTTP ${res.statusCode}`));
              return;
            }
            try {
              resolve(JSON.parse(body) as T);
            } catch {
              resolve(body as unknown as T);
            }
          });
        }
      );
      req.on('error', reject);
      req.on('timeout', () => {
        req.destroy(new Error('LCU timeout'));
      });
      req.end();
    });
  }

  private connectWebSocket(): void {
    if (!this.creds) return;
    const auth = Buffer.from(`riot:${this.creds.password}`).toString('base64');
    const ws = new WebSocket(`wss://127.0.0.1:${this.creds.port}/`, {
      rejectUnauthorized: false,
      headers: { Authorization: `Basic ${auth}` },
    });

    ws.on('open', () => {
      ws.send(JSON.stringify([5, 'OnJsonApiEvent_lol-gameflow_v1_gameflow-phase']));
      ws.send(JSON.stringify([5, 'OnJsonApiEvent_lol-champ-select_v1_session']));
      ws.send(JSON.stringify([5, 'OnJsonApiEvent_lol-end-of-game_v1_eog-stats-block']));
    });

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString('utf8'));
        if (!Array.isArray(msg) || msg[0] !== 8 || !msg[2]) return;
        const evt = msg[2] as { uri?: string; data?: unknown };
        if (evt.uri === '/lol-gameflow/v1/gameflow-phase' && typeof evt.data === 'string') {
          this.handlePhase(evt.data);
        } else if (evt.uri === '/lol-champ-select/v1/session' && evt.data && typeof evt.data === 'object') {
          void this.handleChampSelectPayload(evt.data as Record<string, unknown>);
        } else if (evt.uri === '/lol-end-of-game/v1/eog-stats-block' && evt.data && typeof evt.data === 'object') {
          this.handleEndOfGamePayload(evt.data as Record<string, unknown>);
        }
      } catch {
        // Ignore malformed WAMP frames
      }
    });

    ws.on('close', () => {
      this.ws = null;
    });
    ws.on('error', () => {
      // Handled by heartbeat reconnect
    });

    this.ws = ws;
  }

  private handlePhase(rawPhase: string): void {
    const map: Record<string, GamePhase> = {
      None: 'Idle',
      Lobby: 'Lobby',
      Matchmaking: 'Lobby',
      ReadyCheck: 'Lobby',
      ChampSelect: 'ChampSelect',
      GameStart: 'InProgress',
      InProgress: 'InProgress',
      Reconnect: 'InProgress',
      WaitingForStats: 'EndOfGame',
      PreEndOfGame: 'EndOfGame',
      EndOfGame: 'EndOfGame',
    };
    const phase = map[rawPhase] || 'Idle';
    this.callbacks.onPhaseChange(phase);
    if (phase !== 'ChampSelect') {
      this.callbacks.onChampSelectUpdate(null);
    }
    if (phase === 'ChampSelect' || phase === 'Lobby') {
      void this.refreshQueueId();
    }
  }

  private async refreshQueueId(): Promise<void> {
    try {
      const session = await this.request<{ gameData?: { queue?: { id?: number } } }>(
        '/lol-gameflow/v1/session'
      );
      if (session?.gameData?.queue?.id) {
        this.currentQueueId = session.gameData.queue.id;
      }
    } catch {
      // keep previous queueId
    }
  }

  private async handleChampSelectPayload(data: Record<string, unknown>): Promise<void> {
    const myTeam = Array.isArray(data.myTeam) ? (data.myTeam as Array<Record<string, unknown>>) : [];
    const localCellId = Number(data.localPlayerCellId ?? -1);
    const benchChampions = Array.isArray(data.benchChampions)
      ? (data.benchChampions as Array<Record<string, unknown>>)
      : [];
    const timer = (data.timer || {}) as Record<string, unknown>;

    const me = myTeam.find((p) => Number(p.cellId) === localCellId);
    const myChampionId = Number(me?.championId || 0);
    const allyChampionIds = myTeam
      .map((p) => Number(p.championId || 0))
      .filter((id) => id > 0);
    const benchChampionIds = benchChampions
      .map((b) => Number(b.championId || 0))
      .filter((id) => id > 0);

    const teammates: TeammateProfile[] = await Promise.all(
      myTeam.map(async (member) => {
        const puuid = String(member.puuid || '');
        const championId = Number(member.championId || 0);
        const cached = puuid ? this.teammateCache.get(puuid) : undefined;
        if (cached) {
          return { ...cached, championId };
        }
        const profile = await this.fetchTeammateRecentStats(puuid, championId);
        if (puuid) this.teammateCache.set(puuid, profile);
        return profile;
      })
    );

    this.callbacks.onChampSelectUpdate({
      queueId: this.currentQueueId,
      myChampionId,
      allyChampionIds,
      benchChampionIds,
      teammates,
      timerSeconds: Math.round(Number(timer.adjustedTimeLeftInPhase || 0) / 1000),
    });
  }

  private async fetchTeammateRecentStats(
    puuid: string,
    championId: number
  ): Promise<TeammateProfile> {
    const fallback: TeammateProfile = {
      puuid,
      summonerName: puuid ? `召唤师 ${puuid.slice(0, 6)}` : '匿名队友',
      championId,
      recentGames: 0,
      recentWinRate: 50,
      avgKda: '-',
      avgDamageShare: 20,
      streak: 0,
      badge: '待观察',
      note: '暂无公开近期对局记录',
    };
    if (!puuid) return fallback;

    try {
      const [summoner, matchHistory] = await Promise.all([
        this.request<{ gameName?: string; displayName?: string; tagLine?: string }>(
          `/lol-summoner/v2/summoners/puuid/${encodeURIComponent(puuid)}`
        ).catch(() => null),
        this.request<{ games?: { games?: Array<Record<string, unknown>> } }>(
          `/lol-match-history/v1/products/lol/${encodeURIComponent(puuid)}/matches?begIndex=0&endIndex=9`
        ).catch(() => null),
      ]);

      const summonerName = summoner?.gameName
        ? `${summoner.gameName}${summoner.tagLine ? '#' + summoner.tagLine : ''}`
        : summoner?.displayName || fallback.summonerName;

      const games = matchHistory?.games?.games || [];
      if (games.length === 0) {
        return { ...fallback, summonerName, badge: '战绩隐藏', note: '队友开启隐私或暂无近期记录' };
      }

      let wins = 0;
      let k = 0;
      let d = 0;
      let a = 0;
      let streak = 0;
      let streakBroken = false;

      for (const g of games) {
        const participants = Array.isArray(g.participants) ? (g.participants as Array<Record<string, unknown>>) : [];
        const stats = (participants[0]?.stats || {}) as Record<string, unknown>;
        const win = Boolean(stats.win);
        if (win) wins++;
        k += Number(stats.kills || 0);
        d += Number(stats.deaths || 0);
        a += Number(stats.assists || 0);
        if (!streakBroken) {
          if (streak === 0) streak = win ? 1 : -1;
          else if ((streak > 0 && win) || (streak < 0 && !win)) streak += win ? 1 : -1;
          else streakBroken = true;
        }
      }

      const winRate = Math.round((wins / games.length) * 100);
      const avgKda = ((k + a) / Math.max(1, d)).toFixed(2);
      let badge = '发挥平稳';
      let note = `近 ${games.length} 场胜率 ${winRate}%，KDA ${avgKda}`;

      if (streak >= 3) {
        badge = `${streak}连胜大腿`;
        note = `手感火热！近 ${games.length} 场胜率 ${winRate}%`;
      } else if (winRate >= 65) {
        badge = '乱斗高手';
      } else if (streak <= -3) {
        badge = '近期连败';
        note = `近期 ${Math.abs(streak)} 连败，注意阵容配合`;
      }

      return {
        puuid,
        summonerName,
        championId,
        recentGames: games.length,
        recentWinRate: winRate,
        avgKda,
        avgDamageShare: 20,
        streak,
        badge,
        note,
      };
    } catch {
      return fallback;
    }
  }

  private handleEndOfGamePayload(data: Record<string, unknown>): void {
    try {
      const localPlayer = (data.localPlayer || {}) as Record<string, unknown>;
      const stats = (localPlayer.stats || {}) as Record<string, unknown>;
      const teams = Array.isArray(data.teams) ? (data.teams as Array<Record<string, unknown>>) : [];

      const myTeamId = Number(localPlayer.teamId || 100);
      const allyTeam = teams.find((t) => Number(t.teamId) === myTeamId);
      const enemyTeam = teams.find((t) => Number(t.teamId) !== myTeamId);

      const extractChamps = (team?: Record<string, unknown>) =>
        Array.isArray(team?.players)
          ? (team.players as Array<Record<string, unknown>>)
              .map((p) => Number(p.championId || 0))
              .filter((id) => id > 0)
          : [];

      const items = [0, 1, 2, 3, 4, 5]
        .map((i) => String(stats[`ITEM${i}`] || ''))
        .filter((id) => id && id !== '0');

      const augIds = [1, 2, 3, 4, 5, 6]
        .map((i) => Number(stats[`PLAYER_AUGMENT_${i}`] || 0))
        .filter((id) => id > 0);

      const record: PostMatchRecord = {
        id: `lcu-${String(data.gameId || Date.now())}`,
        timestamp: new Date().toISOString(),
        patch: this.patch,
        championId: Number(localPlayer.championId || 0),
        win: Number(stats.WIN || 0) === 1,
        kills: Number(stats.CHAMPIONS_KILLED || 0),
        deaths: Number(stats.NUM_DEATHS || 0),
        assists: Number(stats.ASSISTS || 0),
        damageDealt: Number(stats.TOTAL_DAMAGE_DEALT_TO_CHAMPIONS || 0),
        damageTaken: Number(stats.TOTAL_DAMAGE_TAKEN || 0),
        healingDone: Number(stats.TOTAL_HEAL || 0),
        goldEarned: Number(stats.GOLD_EARNED || 0),
        durationSec: Number(data.gameLength || 900),
        pickedAugmentIds: augIds,
        itemIds: items,
        allyChampionIds: extractChamps(allyTeam),
        enemyChampionIds: extractChamps(enemyTeam),
      };

      if (record.championId > 0) {
        this.callbacks.onEndOfGame(record);
      }
    } catch {
      // Ignore incomplete EoG payload
    }
  }
}
