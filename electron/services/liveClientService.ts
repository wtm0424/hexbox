import https from 'node:https';
import type { GameDatabase } from '../../src/data/database';
import type { LiveMatchState } from '../../src/types/game';

interface RiotLivePlayer {
  championName: string;
  rawChampionName?: string;
  summonerName: string;
  riotIdGameName?: string;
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
    summonerName: string;
    riotIdGameName?: string;
    level: number;
    currentGold: number;
  };
  allPlayers: RiotLivePlayer[];
  gameData: {
    gameMode: string;
    gameTime: number;
  };
}

function resolveChampionKey(
  player: RiotLivePlayer,
  db: GameDatabase
): number {
  if (player.rawChampionName) {
    // Format: game_character_displayname_Jinx
    const rawId = player.rawChampionName.replace(/^game_character_displayname_/i, '');
    const byId = db.championById.get(rawId);
    if (byId) return byId.key;
  }
  const byExact = db.champions.find(
    (c) =>
      c.name === player.championName ||
      c.epithet === player.championName ||
      c.id.toLowerCase() === player.championName.toLowerCase()
  );
  return byExact?.key ?? 0;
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
      const activeName = data.activePlayer.riotIdGameName || data.activePlayer.summonerName;
      const me =
        data.allPlayers.find(
          (p) =>
            p.summonerName === data.activePlayer.summonerName ||
            (p.riotIdGameName && p.riotIdGameName === activeName)
        ) || data.allPlayers[0];

      if (!me) return;

      const myChampionId = resolveChampionKey(me, this.db);
      const allyChampionIds = data.allPlayers
        .filter((p) => p.team === me.team)
        .map((p) => resolveChampionKey(p, this.db))
        .filter((id) => id > 0);
      const enemyChampionIds = data.allPlayers
        .filter((p) => p.team !== me.team)
        .map((p) => resolveChampionKey(p, this.db))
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
