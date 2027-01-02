import https from 'node:https';
import fs from 'node:fs/promises';
import path from 'node:path';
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
  source?: 'custom-dir' | 'registry' | 'lockfile-scan' | 'wmic' | 'powershell';
}

export interface LcuDiscoveryResult {
  creds: LcuCredentials | null;
  processRunning: boolean;
  diagnostic: string;
}

/**
 * Pure parser for LeagueClientUx.exe command-line arguments (supports 国服 WeGame & Riot global clients).
 */
export function parseLeagueClientCommandLine(commandLine: string): LcuCredentials | null {
  if (!commandLine) return null;
  const portMatch = /--app-port=(\d+)/i.exec(commandLine);
  const tokenMatch = /--remoting-auth-token=([^\s"']+)/i.exec(commandLine);
  if (!portMatch || !tokenMatch) return null;
  const dirMatch = /--install-directory=("[^"]+"|[^\r\n]+?(?=\s--|$))/i.exec(commandLine);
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

/**
 * Parses `reg query` output for Tencent LOL / WeGame install path values.
 */
export function parseRegistryInstallPath(regOutput: string): string | null {
  if (!regOutput) return null;
  for (const line of regOutput.split(/\r?\n/)) {
    const m = /REG_(?:SZ|EXPAND_SZ)\s+(.+)$/i.exec(line.trim());
    if (m && m[1]) {
      const cleaned = m[1].trim().replace(/^"|"$/g, '');
      if (cleaned.length >= 3) return cleaned;
    }
  }
  return null;
}

/**
 * Expands a game root or LeagueClient folder into candidate lockfile paths.
 */
export function buildCandidateLockfiles(baseDir: string): string[] {
  const trimmed = baseDir.trim().replace(/[\\/]+$/, '');
  if (!trimmed) return [];
  const join = trimmed.includes('\\') ? path.win32.join : path.join;
  const candidates = [
    join(trimmed, 'lockfile'),
    join(trimmed, 'LeagueClient', 'lockfile'),
    join(trimmed, '英雄联盟', 'LeagueClient', 'lockfile'),
    join(trimmed, 'League of Legends', 'lockfile'),
  ];
  // If user selected .../LeagueClient/LeagueClient.exe or .../TCLS, also check parent
  const parent = trimmed.includes('\\') ? path.win32.dirname(trimmed) : path.dirname(trimmed);
  if (parent && parent !== trimmed) {
    candidates.push(join(parent, 'lockfile'));
    candidates.push(join(parent, 'LeagueClient', 'lockfile'));
  }
  return Array.from(new Set(candidates));
}

const DRIVE_LETTERS = ['C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'];
const COMMON_RELATIVE_LOCKFILES = [
  'WeGameApps\\英雄联盟\\LeagueClient\\lockfile',
  'WeGameApps\\英雄联盟\\lockfile',
  'WeGame\\WeGameApps\\英雄联盟\\LeagueClient\\lockfile',
  'Program Files\\Tencent\\WeGameApps\\英雄联盟\\LeagueClient\\lockfile',
  'Program Files (x86)\\Tencent\\WeGameApps\\英雄联盟\\LeagueClient\\lockfile',
  'Tencent\\WeGameApps\\英雄联盟\\LeagueClient\\lockfile',
  '腾讯游戏\\英雄联盟\\LeagueClient\\lockfile',
  '英雄联盟\\LeagueClient\\lockfile',
  'Games\\英雄联盟\\LeagueClient\\lockfile',
  'Games\\WeGameApps\\英雄联盟\\LeagueClient\\lockfile',
  'Riot Games\\League of Legends\\lockfile',
];

async function readLockfileSafely(filePath: string): Promise<string | null> {
  try {
    const content = await fs.readFile(filePath, 'utf8');
    if (content && content.includes(':')) return content;
  } catch (err: unknown) {
    // On Windows, LeagueClient holds an exclusive-ish handle; retry with FileShare.ReadWrite via PowerShell
    const code = (err as NodeJS.ErrnoException)?.code;
    if (process.platform === 'win32' && (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES')) {
      try {
        const escaped = filePath.replace(/'/g, "''");
        const { stdout } = await execFileAsync(
          'powershell.exe',
          [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            `$fs=[System.IO.File]::Open('${escaped}','Open','Read','ReadWrite');$sr=New-Object System.IO.StreamReader($fs);$txt=$sr.ReadToEnd();$sr.Close();$fs.Close();Write-Output $txt`,
          ],
          { timeout: 5000, windowsHide: true }
        );
        if (stdout && stdout.includes(':')) return stdout.trim();
      } catch {
        // ignore
      }
    }
  }
  return null;
}

async function queryRegistryLolDirs(): Promise<string[]> {
  if (process.platform !== 'win32') return [];
  const keys: Array<[string, string]> = [
    ['HKCU\\Software\\Tencent\\LOL', 'InstallPath'],
    ['HKLM\\SOFTWARE\\WOW6432Node\\Tencent\\LOL', 'InstallPath'],
    ['HKLM\\SOFTWARE\\Tencent\\LOL', 'InstallPath'],
    ['HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\英雄联盟', 'InstallLocation'],
    ['HKCU\\Software\\Tencent\\WeGame', 'install_path'],
  ];

  const found: string[] = [];
  await Promise.all(
    keys.map(async ([key, value]) => {
      try {
        const { stdout } = await execFileAsync(
          'reg.exe',
          ['query', key, '/v', value],
          { timeout: 2500, windowsHide: true }
        );
        const dir = parseRegistryInstallPath(stdout || '');
        if (dir) found.push(dir);
      } catch {
        // Key absent
      }
    })
  );

  // Also check RiotClientInstalls.json for global/PBE clients
  try {
    const raw = await fs.readFile('C:\\ProgramData\\Riot Games\\RiotClientInstalls.json', 'utf8');
    const json = JSON.parse(raw) as { associated_client?: Record<string, string> };
    if (json.associated_client) {
      for (const clientPath of Object.keys(json.associated_client)) {
        found.push(clientPath);
      }
    }
  } catch {
    // ignore
  }

  return Array.from(new Set(found));
}

async function isLeagueClientProcessRunning(): Promise<boolean> {
  if (process.platform !== 'win32') return false;
  try {
    const { stdout } = await execFileAsync(
      'tasklist.exe',
      ['/FI', 'IMAGENAME eq LeagueClientUx.exe', '/NH'],
      { timeout: 3000, windowsHide: true }
    );
    return /LeagueClientUx\.exe/i.test(stdout || '');
  } catch {
    return false;
  }
}

export async function discoverLcuCredentials(
  customGameDir?: string
): Promise<LcuDiscoveryResult> {
  if (process.platform !== 'win32') {
    return {
      creds: null,
      processRunning: false,
      diagnostic: '当前非 Windows 环境，已启用离线模拟支持',
    };
  }

  // 1. User-specified custom game folder (zero Admin privileges required)
  if (customGameDir) {
    for (const lfPath of buildCandidateLockfiles(customGameDir)) {
      const content = await readLockfileSafely(lfPath);
      const parsed = content ? parseLockfileContent(content) : null;
      if (parsed) {
        parsed.installDir = path.win32.dirname(lfPath);
        parsed.source = 'custom-dir';
        return { creds: parsed, processRunning: true, diagnostic: `已从指定目录连接 (${parsed.port})` };
      }
    }
  }

  // 2. Windows Registry Tencent LOL / WeGame install path -> lockfile (works WITHOUT Admin!)
  const regDirs = await queryRegistryLolDirs();
  for (const dir of regDirs) {
    for (const lfPath of buildCandidateLockfiles(dir)) {
      const content = await readLockfileSafely(lfPath);
      const parsed = content ? parseLockfileContent(content) : null;
      if (parsed) {
        parsed.installDir = path.win32.dirname(lfPath);
        parsed.source = 'registry';
        return { creds: parsed, processRunning: true, diagnostic: `已通过国服注册表自动连接 (${parsed.port})` };
      }
    }
  }

  // 3. Scan common WeGame / Tencent / Riot lockfile paths across drives C:..J:
  for (const drive of DRIVE_LETTERS) {
    for (const rel of COMMON_RELATIVE_LOCKFILES) {
      const lfPath = `${drive}:\\${rel}`;
      const content = await readLockfileSafely(lfPath);
      const parsed = content ? parseLockfileContent(content) : null;
      if (parsed) {
        parsed.installDir = path.win32.dirname(lfPath);
        parsed.source = 'lockfile-scan';
        return { creds: parsed, processRunning: true, diagnostic: `已自动发现 lockfile (${parsed.port})` };
      }
    }
  }

  // 4. Fast WMIC process command-line probe (if available on this Windows build)
  try {
    const { stdout } = await execFileAsync(
      'wmic.exe',
      ['PROCESS', 'WHERE', "name='LeagueClientUx.exe'", 'GET', 'commandline'],
      { timeout: 4000, windowsHide: true }
    );
    const parsed = parseLeagueClientCommandLine(stdout || '');
    if (parsed) {
      parsed.source = 'wmic';
      return { creds: parsed, processRunning: true, diagnostic: `已从进程参数连接 (${parsed.port})` };
    }
  } catch {
    // Windows 11 24H2+ removed wmic by default; continue to PowerShell
  }

  // 5. PowerShell Win32_Process inspection (10s timeout for cold starts; inspects all matching processes)
  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        'Get-CimInstance Win32_Process -Filter "name=\'LeagueClientUx.exe\'" | ForEach-Object { $_.CommandLine }',
      ],
      { timeout: 10000, windowsHide: true }
    );
    const parsed = parseLeagueClientCommandLine(stdout || '');
    if (parsed) {
      parsed.source = 'powershell';
      return { creds: parsed, processRunning: true, diagnostic: `已从进程参数连接 (${parsed.port})` };
    }
  } catch {
    // Fall through to diagnostic check
  }

  const processRunning = await isLeagueClientProcessRunning();
  if (processRunning) {
    return {
      creds: null,
      processRunning: true,
      diagnostic:
        '检测到英雄联盟已启动，但因 WeGame 管理员权限隔离或自定义目录未能自动读取；请「右键以管理员身份运行」或在设置中手动选择英雄联盟目录',
    };
  }

  return {
    creds: null,
    processRunning: false,
    diagnostic: '未检测到英雄联盟大厅进程，请先通过 WeGame 启动进入游戏大厅',
  };
}

export interface LcuCallbacks {
  onConnectionChange: (connected: boolean, clientPath?: string, diagnostic?: string) => void;
  onPhaseChange: (phase: GamePhase) => void;
  onChampSelectUpdate: (state: ChampSelectState | null) => void;
  onEndOfGame: (record: PostMatchRecord) => void;
}

export class LcuService {
  private creds: LcuCredentials | null = null;
  private ws: WebSocket | null = null;
  private pollTimer: NodeJS.Timeout | null = null;
  private connected = false;
  private ticking = false;
  private customGameDir?: string;
  private lastDiagnostic = '正在等待检测国服客户端...';
  private currentQueueId = 2400;
  private patch: string;
  private callbacks: LcuCallbacks;
  private teammateCache = new Map<string, { at: number; profile: TeammateProfile }>();
  private teammateFetchInFlight = new Map<string, Promise<TeammateProfile>>();
  private champSelectGen = 0;
  private lastPhase: GamePhase = 'Disconnected';
  private lastChampSelectChatId: string | null = null;

  constructor(patch: string, callbacks: LcuCallbacks) {
    this.patch = patch;
    this.callbacks = callbacks;
  }

  setCustomGameDir(dir?: string): void {
    this.customGameDir = dir;
    if (!this.connected) {
      void this.forceReconnect();
    }
  }

  isConnected(): boolean {
    return this.connected && this.creds !== null;
  }

  async apiGet<T = unknown>(endpoint: string): Promise<T> {
    return this.request<T>(endpoint);
  }

  async forceReconnect(): Promise<void> {
    this.disconnect();
    await this.tick();
  }

  start(): void {
    if (this.pollTimer) return;
    void this.tick();
    this.pollTimer = setInterval(() => {
      void this.tick();
    }, 2500);
  }

  stop(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    this.disconnect();
  }

  private disconnect(): void {
    this.champSelectGen++;
    this.lastChampSelectChatId = null;
    this.lastPhase = 'Disconnected';
    this.teammateCache.clear();
    this.teammateFetchInFlight.clear();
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
      this.callbacks.onConnectionChange(false, undefined, this.lastDiagnostic);
      this.callbacks.onPhaseChange('Disconnected');
    }
  }

  private async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      if (this.connected && this.creds) {
        try {
          const phaseRaw = await this.request<string>('/lol-gameflow/v1/gameflow-phase');
          const cleanPhase = String(phaseRaw || 'None').replace(/^"|"$/g, '').trim();
          this.handlePhase(cleanPhase);
          if (cleanPhase === 'ChampSelect') {
            try {
              const session = await this.request<Record<string, unknown>>('/lol-champ-select/v1/session');
              void this.handleChampSelectPayload(session);
            } catch {
              // ignore transient champ-select 404
            }
          }
          if (!this.ws) {
            this.connectWebSocket();
          }
          return;
        } catch {
          this.disconnect();
        }
      }

      const discovery = await discoverLcuCredentials(this.customGameDir);
      this.lastDiagnostic = discovery.diagnostic;

      if (!discovery.creds) {
        this.callbacks.onConnectionChange(false, undefined, discovery.diagnostic);
        return;
      }

      this.creds = discovery.creds;

      try {
        let phaseRaw = 'None';
        try {
          phaseRaw = await this.request<string>('/lol-gameflow/v1/gameflow-phase');
        } catch {
          // Early client boot may briefly 404 gameflow-phase; verify LCU responsiveness via current-summoner
          await this.request('/lol-summoner/v1/current-summoner');
        }
        const cleanPhase = String(phaseRaw || 'None').replace(/^"|"$/g, '').trim();
        this.connected = true;
        this.lastDiagnostic = `已连接国服客户端 (端口 ${discovery.creds.port})`;
        this.callbacks.onConnectionChange(true, discovery.creds.installDir, this.lastDiagnostic);
        this.handlePhase(cleanPhase);
        this.connectWebSocket();
        if (cleanPhase === 'ChampSelect') {
          try {
            const session = await this.request<Record<string, unknown>>('/lol-champ-select/v1/session');
            void this.handleChampSelectPayload(session);
          } catch {
            // ignore
          }
        }
      } catch {
        this.creds = null;
        this.lastDiagnostic = `已发现端口 ${discovery.creds.port}，但接口暂未就绪（客户端可能正在登录加载中）`;
        this.callbacks.onConnectionChange(false, discovery.creds.installDir, this.lastDiagnostic);
      }
    } finally {
      this.ticking = false;
    }
  }

  private request<T = unknown>(
    endpoint: string,
    method: 'GET' | 'POST' = 'GET',
    payload?: unknown
  ): Promise<T> {
    return new Promise((resolve, reject) => {
      if (!this.creds) {
        reject(new Error('LCU not connected'));
        return;
      }
      const auth = Buffer.from(`riot:${this.creds.password}`).toString('base64');
      const bodyStr = payload !== undefined ? JSON.stringify(payload) : undefined;
      const headers: Record<string, string | number> = {
        Authorization: `Basic ${auth}`,
        Accept: 'application/json',
      };
      if (bodyStr !== undefined) {
        headers['Content-Type'] = 'application/json; charset=utf-8';
        headers['Content-Length'] = Buffer.byteLength(bodyStr, 'utf8');
      }
      const req = https.request(
        {
          hostname: '127.0.0.1',
          port: this.creds.port,
          path: endpoint,
          method,
          rejectUnauthorized: false, // Self-signed Riot localhost LCU cert
          headers,
          timeout: 4000,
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
            if (!body) {
              resolve(undefined as T);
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
      if (bodyStr !== undefined) {
        req.write(bodyStr, 'utf8');
      }
      req.end();
    });
  }

  async apiPost<T = unknown>(endpoint: string, payload: unknown): Promise<T> {
    return this.request<T>(endpoint, 'POST', payload);
  }

  /**
   * Sends lines directly into the active League Client ChampSelect (or Lobby/Custom) chat room
   * via the official local LCU `/lol-chat/v1/conversations` API. Zero injection or keystroke hacking.
   */
  async sendChampSelectChat(lines: string[]): Promise<{
    ok: boolean;
    sentCount: number;
    conversationType?: string;
    error?: string;
  }> {
    if (!this.isConnected()) {
      return { ok: false, sentCount: 0, error: '尚未连接到国服客户端（LCU），无法直发选人聊天室' };
    }
    const cleanLines = lines
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(0, 4);
    if (cleanLines.length === 0) {
      return { ok: false, sentCount: 0, error: '发送内容为空' };
    }

    try {
      const conversations = await this.request<Array<{ id?: string; type?: string }>>(
        '/lol-chat/v1/conversations'
      );
      const list = Array.isArray(conversations) ? conversations : [];
      const reversed = [...list].reverse();
      const target =
        (this.lastChampSelectChatId
          ? reversed.find(
              (c) =>
                c.id &&
                (c.id === this.lastChampSelectChatId ||
                  c.id.includes(this.lastChampSelectChatId!))
            )
          : undefined) ||
        reversed.find((c) => c.type === 'championSelect' && c.id) ||
        reversed.find((c) => c.type === 'customGame' && c.id) ||
        reversed.find((c) => c.type === 'lobby' && c.id);

      if (!target?.id) {
        return {
          ok: false,
          sentCount: 0,
          error: '未找到活跃的选人/房间聊天室（请在选人阶段直发；对局内英雄联盟客户端原生禁用外部粘贴，推荐直接查看悬浮窗）',
        };
      }

      let sent = 0;
      for (let i = 0; i < cleanLines.length; i++) {
        await this.apiPost(
          `/lol-chat/v1/conversations/${encodeURIComponent(target.id)}/messages`,
          {
            body: cleanLines[i],
            type: 'chat',
          }
        );
        sent++;
        if (i < cleanLines.length - 1) {
          await new Promise((r) => setTimeout(r, 650));
        }
      }
      return { ok: true, sentCount: sent, conversationType: target.type };
    } catch (err) {
      return {
        ok: false,
        sentCount: 0,
        error: err instanceof Error ? `选人聊天室发送失败：${err.message}` : '选人聊天室发送失败',
      };
    }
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
          if (evt.data === 'ChampSelect') {
            this.request<Record<string, unknown>>('/lol-champ-select/v1/session')
              .then((s) => this.handleChampSelectPayload(s))
              .catch(() => {});
          }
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
    const prevPhase = this.lastPhase;
    this.lastPhase = phase;

    if (phase !== prevPhase) {
      if (phase !== 'ChampSelect') {
        this.champSelectGen++;
        this.lastChampSelectChatId = null;
      }
      if (
        prevPhase === 'InProgress' ||
        phase === 'EndOfGame' ||
        phase === 'Lobby' ||
        phase === 'Idle'
      ) {
        this.teammateCache.clear();
        this.teammateFetchInFlight.clear();
      }
    }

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

  private getFreshCachedTeammate(puuid: string): TeammateProfile | undefined {
    if (!puuid) return undefined;
    const entry = this.teammateCache.get(puuid);
    if (!entry) return undefined;
    if (Date.now() - entry.at > 90_000) {
      this.teammateCache.delete(puuid);
      return undefined;
    }
    return entry.profile;
  }

  private getOrFetchTeammateStats(puuid: string, championId: number): Promise<TeammateProfile> {
    if (!puuid) {
      return this.fetchTeammateRecentStats(puuid, championId);
    }
    const existing = this.teammateFetchInFlight.get(puuid);
    if (existing) {
      return existing.then((profile) => ({ ...profile, championId }));
    }
    const promise = this.fetchTeammateRecentStats(puuid, championId)
      .then((profile) => {
        this.teammateCache.set(puuid, { at: Date.now(), profile });
        return profile;
      })
      .finally(() => {
        if (this.teammateFetchInFlight.get(puuid) === promise) {
          this.teammateFetchInFlight.delete(puuid);
        }
      });
    this.teammateFetchInFlight.set(puuid, promise);
    return promise.then((profile) => ({ ...profile, championId }));
  }

  private async handleChampSelectPayload(data: Record<string, unknown>): Promise<void> {
    const myGen = ++this.champSelectGen;
    const myTeam = Array.isArray(data.myTeam) ? (data.myTeam as Array<Record<string, unknown>>) : [];
    const localCellId = Number(data.localPlayerCellId ?? -1);
    const benchChampions = Array.isArray(data.benchChampions)
      ? (data.benchChampions as Array<Record<string, unknown>>)
      : [];
    const timer = (data.timer || {}) as Record<string, unknown>;
    const chatDetails = (data.chatDetails || {}) as Record<string, unknown>;
    const mucId = String(chatDetails.multiUserChatId || chatDetails.chatRoomName || '').trim();
    if (mucId) {
      this.lastChampSelectChatId = mucId;
    }

    const me = myTeam.find((p) => Number(p.cellId) === localCellId) || myTeam[0];
    const myChampionId = Number(me?.championId || me?.championPickIntent || 0);
    const allyChampionIds = myTeam
      .map((p) => Number(p.championId || p.championPickIntent || 0))
      .filter((id) => id > 0);
    const benchChampionIds = benchChampions
      .map((b) => Number(b.championId || 0))
      .filter((id) => id > 0);

    const timerSeconds = Math.round(Number(timer.adjustedTimeLeftInPhase || 0) / 1000);

    // 1. Emit immediately (<10ms) with cached or placeholder teammate profiles so ChampSelect UI renders instantly!
    const immediateTeammates: TeammateProfile[] = myTeam.map((member, idx) => {
      const puuid = String(member.puuid || '');
      const championId = Number(member.championId || member.championPickIntent || 0);
      const cached = this.getFreshCachedTeammate(puuid);
      if (cached) return { ...cached, championId };
      return {
        puuid: puuid || `slot-${idx}`,
        summonerName: String(member.gameName || member.summonerName || (puuid ? `召唤师 ${puuid.slice(0, 5)}` : `队友 ${idx + 1}`)),
        championId,
        recentGames: 0,
        recentWinRate: 50,
        avgKda: '-',
        avgDamageShare: 20,
        streak: 0,
        badge: '查询中',
        note: '正在读取近期战绩...',
      };
    });

    this.callbacks.onChampSelectUpdate({
      queueId: this.currentQueueId,
      myChampionId,
      allyChampionIds,
      benchChampionIds,
      teammates: immediateTeammates,
      timerSeconds,
    });

    // 2. Enrich uncached teammates asynchronously in the background (deduplicating in-flight PUUID requests)
    const hasUncached = myTeam.some((m) => {
      const p = String(m.puuid || '');
      return Boolean(p && !this.getFreshCachedTeammate(p));
    });
    if (!hasUncached) return;

    const enriched: TeammateProfile[] = await Promise.all(
      myTeam.map(async (member) => {
        const puuid = String(member.puuid || '');
        const championId = Number(member.championId || member.championPickIntent || 0);
        const cached = this.getFreshCachedTeammate(puuid);
        if (cached) return { ...cached, championId };
        return this.getOrFetchTeammateStats(puuid, championId);
      })
    );

    // Discard stale async completion if phase left ChampSelect or a newer ChampSelect event superseded it
    if (this.champSelectGen !== myGen || this.lastPhase !== 'ChampSelect') {
      return;
    }

    this.callbacks.onChampSelectUpdate({
      queueId: this.currentQueueId,
      myChampionId,
      allyChampionIds,
      benchChampionIds,
      teammates: enriched,
      timerSeconds,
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

      const allGames = matchHistory?.games?.games || [];
      if (allGames.length === 0) {
        return { ...fallback, summonerName, badge: '战绩隐藏', note: '队友开启隐私或暂无近期记录' };
      }

      const games = allGames.filter((g) => {
        const durationSec = Number(g.gameDuration || 0);
        const participants = Array.isArray(g.participants)
          ? (g.participants as Array<Record<string, unknown>>)
          : [];
        const stats = (participants[0]?.stats || {}) as Record<string, unknown>;
        const earlySurrender = Boolean(stats.gameEndedInEarlySurrender);
        return !earlySurrender && (durationSec === 0 || durationSec >= 240);
      });
      if (games.length === 0) {
        return { ...fallback, summonerName, badge: '待观察', note: '近期仅重开对局，暂无有效战绩' };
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
