import https from 'node:https';
import type { GameDatabase } from '../../src/data/database';
import type { LiveMatchState } from '../../src/types/game';

interface RiotLivePlayer {
  championName: string;
  rawChampionName?: string;
  summonerName?: string;
  riotId?: string;
  riotIdGameName?: string;
  riotIdTagLine?: string;
  team: 'ORDER' | 'CHAOS';
  level: number;
  items: Array<{ itemID: number }>;
  scores: {
    kills: number;
    deaths: number;
    assists: number;
  };
}

interface RiotAllGameData {
  activePlayer: {
    summonerName?: string;
    riotId?: string;
    riotIdGameName?: string;
    riotIdTagLine?: string;
    level: number;
    currentGold: number;
  };
  allPlayers: RiotLivePlayer[];
  gameData: {
    gameMode: string;
    gameTime: number;
  };
}

function normStr(val?: string): string {
  return String(val || '').trim().toLowerCase();
}

export function resolveLiveChampionKey(
  player: Pick<RiotLivePlayer, 'championName' | 'rawChampionName'>,
  db: GameDatabase
): number {
  if (player.rawChampionName) {
    // Format: game_character_displayname_Jinx or game_character_displayname_FiddleSticks
    const rawId = player.rawChampionName.replace(/^game_character_displayname_/i, '').trim();
    const byId = db.championById.get(rawId);
    if (byId) return byId.key;
    const rawLower = rawId.toLowerCase();
    const byIdCi = db.champions.find((c) => c.id.toLowerCase() === rawLower);
    if (byIdCi) return byIdCi.key;
  }
  const nameRaw = String(player.championName || '').trim();
  if (!nameRaw) return 0;
  const nameLower = nameRaw.toLowerCase();
  const byExact = db.champions.find(
    (c) =>
      c.name === nameRaw ||
      c.epithet === nameRaw ||
      c.id.toLowerCase() === nameLower
  );
  return byExact?.key ?? 0;
}

export function findActiveLivePlayer(
  activePlayer: RiotAllGameData['activePlayer'] | undefined,
  allPlayers: RiotLivePlayer[]
): RiotLivePlayer | undefined {
  if (!Array.isArray(allPlayers) || allPlayers.length === 0) return undefined;
  if (!activePlayer) return allPlayers[0];

  const activeFullRiotId = normStr(
    activePlayer.riotId ||
      (activePlayer.riotIdGameName && activePlayer.riotIdTagLine
        ? `${activePlayer.riotIdGameName}#${activePlayer.riotIdTagLine}`
        : '')
  );
  const activeSummoner = normStr(activePlayer.summonerName);
  const activeGameName = normStr(activePlayer.riotIdGameName);

  const playerFullRiotId = (p: RiotLivePlayer) =>
    normStr(
      p.riotId ||
        (p.riotIdGameName && p.riotIdTagLine ? `${p.riotIdGameName}#${p.riotIdTagLine}` : '')
    );

  // 1. Exact full Riot ID (gameName#tagLine) — immune to duplicate names and empty summonerName
  if (activeFullRiotId) {
    const m = allPlayers.find(
      (p) =>
        playerFullRiotId(p) === activeFullRiotId ||
        (normStr(p.summonerName) !== '' && normStr(p.summonerName) === activeFullRiotId)
    );
    if (m) return m;
  }

  // 2. Non-empty summonerName exact match
  if (activeSummoner) {
    const m = allPlayers.find(
      (p) =>
        normStr(p.summonerName) === activeSummoner ||
        playerFullRiotId(p) === activeSummoner
    );
    if (m) return m;
  }

  // 3. Non-empty riotIdGameName fallback
  if (activeGameName) {
    const m = allPlayers.find((p) => normStr(p.riotIdGameName) === activeGameName);
    if (m) return m;
  }

  return allPlayers[0];
}

export class LiveClientService {
  private db: GameDatabase;
  private timer: NodeJS.Timeout | null = null;
  private connected = false;
  private onUpdate: (connected: boolean, match: Partial<LiveMatchState> | null) => void;

  constructor(
    db: GameDatabase,
    onUpdate: (connected: boolean, match: Partial<LiveMatchState> | null) => void
  ) {
    this.db = db;
    this.onUpdate = onUpdate;
  }

  start(): void {
    if (this.timer) return;
    void this.poll();
    this.timer = setInterval(() => {
      void this.poll();
    }, 2500);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private fetchAllGameData(): Promise<RiotAllGameData> {
    return new Promise((resolve, reject) => {
      const req = https.request(
        {
          hostname: '127.0.0.1',
          port: 2999,
          path: '/liveclientdata/allgamedata',
          method: 'GET',
          rejectUnauthorized: false, // Riot official localhost Live Client cert
          timeout: 1800,
        },
        (res) => {
          let body = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => {
            body += chunk;
          });
          res.on('end', () => {
            if (!res.statusCode || res.statusCode >= 400) {
              reject(new Error(`LiveClient HTTP ${res.statusCode}`));
              return;
            }
            try {
              resolve(JSON.parse(body) as RiotAllGameData);
            } catch (err) {
              reject(err);
            }
          });
        }
      );
      req.on('error', reject);
      req.on('timeout', () => req.destroy(new Error('LiveClient timeout')));
      req.end();
    });
  }

  private async poll(): Promise<void> {
    try {
      const data = await this.fetchAllGameData();
      const me = findActiveLivePlayer(data.activePlayer, data.allPlayers || []);
      if (!me) return;

      const myChampionId = resolveLiveChampionKey(me, this.db);
      const allyChampionIds = data.allPlayers
        .filter((p) => p.team === me.team)
        .map((p) => resolveLiveChampionKey(p, this.db))
        .filter((id) => id > 0);
      const enemyChampionIds = data.allPlayers
        .filter((p) => p.team !== me.team)
        .map((p) => resolveLiveChampionKey(p, this.db))
        .filter((id) => id > 0);

      this.connected = true;
      this.onUpdate(true, {
        myChampionId,
        level: data.activePlayer.level || me.level || 3,
        gold: Math.round(data.activePlayer.currentGold || 0),
        kills: me.scores?.kills ?? 0,
        deaths: me.scores?.deaths ?? 0,
        assists: me.scores?.assists ?? 0,
        gameTimeSec: Math.round(data.gameData?.gameTime || 0),
        currentItemIds: (me.items || []).map((i) => String(i.itemID)).filter((id) => id !== '0'),
        allyChampionIds,
        enemyChampionIds,
      });
    } catch {
      if (this.connected) {
        this.connected = false;
        this.onUpdate(false, null);
      }
    }
  }
}
