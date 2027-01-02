export type AugmentRarity = 'silver' | 'gold' | 'prismatic';

export type PowerTier = 'S+' | 'S' | 'A' | 'B' | 'C';

export type DamageType = 'ad' | 'ap' | 'hybrid' | 'tank' | 'support';

export type GamePhase =
  | 'Disconnected'
  | 'Idle'
  | 'Lobby'
  | 'ChampSelect'
  | 'InProgress'
  | 'EndOfGame';

export interface Augment {
  id: number;
  apiName: string;
  name: string;
  rarity: AugmentRarity;
  displayTags: string[];
  description: string;
  iconUrl: string;
  traits: string[];
  basePower: number;
  linkedItemId: string | null;
}

export interface Champion {
  id: string;
  key: number;
  name: string;
  epithet: string;
  fullName: string;
  roles: string[];
  damageType: DamageType;
  attackRange: number;
  isRanged: boolean;
  resource: string;
  traits: string[];
  recommendedSpells: string[];
  spellReason: string;
  baseRating: number;
  iconUrl: string;
}

export interface GameItem {
  id: string;
  name: string;
  gold: number;
  plaintext: string;
  tags: string[];
  traits: string[];
  isBoots: boolean;
  isStarter: boolean;
  iconUrl: string;
}

export interface SummonerSpell {
  id: string;
  shortKey: string;
  key: number;
  name: string;
  description: string;
  cooldown: number;
  iconUrl: string;
}

export interface GameDataMeta {
  patch: string;
  syncedAt: string;
  source: string;
  augmentCount: number;
  championCount: number;
  itemCount: number;
  mayhemQueueIds: number[];
  globalStatsPatch?: string;
  globalStatsMatches?: number;
  globalStatsSnapshotAt?: string;
  globalStatsSource?: string;
}

export interface GlobalStatsMeta {
  source: string;
  repoUrl: string;
  license: string;
  patch: string;
  seq: number;
  snapshotAt: string;
  validMatches: number;
  collectedMatches: number;
  regions: string[];
}

export interface ChampionGlobalStat {
  winRate: number; // % e.g. 52.34
  pickRate: number; // % e.g. 1.25
  games: number;
  rank: number;
  highWinRate: number | null;
  highGames: number;
  highRank: number | null;
}

export interface AugmentGlobalStat {
  winRate: number; // raw %
  smoothedWinRate: number; // Bayesian-smoothed % (k=300)
  winRateDelta: number; // smoothedWinRate - champion baseline winRate
  games: number;
  highWinRate: number | null;
  highGames: number;
  lowSample: boolean;
}

export interface CoreBuildGlobalStat {
  items: string[];
  winRate: number; // %
  pickRate: number; // %
  games: number;
}

export interface ItemGlobalStat {
  winRate: number; // %
  pickRate: number; // %
  games: number;
}

export interface HeroItemEntryGlobalStat extends ItemGlobalStat {
  itemId: string;
}

export interface AugmentItemGlobalStat {
  itemId: string;
  winRate: number; // %
  delta: number; // % lift vs control/baseline
  games: number;
}

export interface SpellPairGlobalStat {
  spells: [number, number];
  winRate: number; // %
  pickRate: number; // %
  games: number;
}

export interface RawGlobalStatsDataset {
  meta: GlobalStatsMeta;
  champions: Record<
    string,
    { w: number; p: number; g: number; r: number; hw: number | null; hg: number; hr: number | null }
  >;
  heroAugments: Record<string, Record<string, [number, number, number | null, number]>>;
  coreBuilds: Record<string, Array<{ items: string[]; w: number; p: number; g: number }>>;
  heroItems: Record<string, Record<string, [number, number, number]>>;
  heroBoots?: Record<string, Array<[string, number, number, number]>>;
  heroStarters?: Record<string, Array<[string, number, number, number]>>;
  heroAugmentItems?: Record<string, Record<string, Array<[string, number, number, number]>>>;
  heroSpells: Record<string, Array<{ s: [number, number]; w: number; p: number; g: number }>>;
}

export interface TeammateProfile {
  puuid: string;
  summonerName: string;
  championId: number;
  recentGames: number;
  recentWinRate: number; // 0..100
  avgKda: string;
  avgDamageShare: number; // 0..100
  streak: number; // positive win streak, negative loss streak
  badge: string;
  note: string;
}

export interface ChampSelectState {
  queueId: number;
  myChampionId: number;
  allyChampionIds: number[];
  benchChampionIds: number[];
  teammates: TeammateProfile[];
  timerSeconds: number;
}

export interface LiveMatchState {
  myChampionId: number;
  level: number;
  gold: number;
  kills: number;
  deaths: number;
  assists: number;
  gameTimeSec: number;
  currentItemIds: string[];
  allyChampionIds: number[];
  enemyChampionIds: number[];
  pickedAugmentIds: number[];
  offeredAugmentIds: number[];
  lastOcrRawTexts?: string[];
  lastOcrConfidences?: number[];
  lastOcrAt?: string;
  lastOcrStatus?: string;
  lastOcrError?: string;
}

export interface PostMatchRecord {
  id: string;
  timestamp: string;
  patch: string;
  championId: number;
  win: boolean;
  kills: number;
  deaths: number;
  assists: number;
  damageDealt: number;
  damageTaken: number;
  healingDone: number;
  goldEarned: number;
  durationSec: number;
  pickedAugmentIds: number[];
  itemIds: string[];
  allyChampionIds: number[];
  enemyChampionIds: number[];
}

export interface PostMatchAnalysis {
  record: PostMatchRecord;
  score: number;
  grade: PowerTier;
  kdaRatio: number;
  dpm: number;
  goldEfficiency: number;
  highlights: string[];
  suggestions: string[];
}

export interface AugmentRecommendation {
  augment: Augment;
  slotIndex: number;
  rank: number;
  score: number;
  tier: PowerTier;
  actionLabel: '必拿核心' | '优先选择' | '稳健可用' | '建议刷新';
  synergyTags: string[];
  reasons: string[];
  linkedItem?: GameItem;
  confidence?: number;
  globalWinRate?: number;
  globalGames?: number;
  highWinRate?: number | null;
  highGames?: number;
  winRateDelta?: number;
  lowSample?: boolean;
}

export interface AugmentDecisionResult {
  recommendations: AugmentRecommendation[];
  rerollAdvice: {
    shouldReroll: boolean;
    headline: string;
    detail: string;
  };
  archetypeSummary: string;
}

export interface BenchSuggestion {
  champion: Champion;
  score: number;
  tier: PowerTier;
  reason: string;
  fillsGap: boolean;
  globalWinRate?: number;
  globalPickRate?: number;
  globalRank?: number;
  highWinRate?: number | null;
}

export interface ChampSelectAdvice {
  myChampion: Champion | null;
  rating: number;
  tier: PowerTier;
  globalStat?: ChampionGlobalStat | null;
  recommendedSpells: SummonerSpell[];
  spellReason: string;
  spellPairWinRate?: number;
  spellPairPickRate?: number;
  compSummary: {
    adCount: number;
    apCount: number;
    tankCount: number;
    supportCount: number;
    warnings: string[];
  };
  benchSuggestions: BenchSuggestion[];
}

export type CoreBuildVariantTag = '主流稳健' | '高胜率' | '备选流派';

export interface BuildRecommendation {
  starter: GameItem | null;
  starterMeta?: {
    winRate?: number;
    pickRate?: number;
    games?: number;
    reason?: string;
  };
  boots: GameItem;
  bootsMeta?: {
    winRate?: number;
    pickRate?: number;
    games?: number;
    reason: string;
    alternates?: Array<{
      item: GameItem;
      winRate?: number;
      pickRate?: number;
      games?: number;
    }>;
  };
  activeBuildIndex?: number;
  coreItems: Array<{
    item: GameItem;
    reason: string;
    forcedByAugment?: string;
    winRate?: number;
    pickRate?: number;
    delta?: number;
    games?: number;
  }>;
  situationalItems: Array<{
    item: GameItem;
    reason: string;
    winRate?: number;
    pickRate?: number;
    games?: number;
  }>;
  globalCoreBuilds?: Array<{
    items: GameItem[];
    winRate: number;
    pickRate: number;
    games: number;
    tag?: CoreBuildVariantTag;
  }>;
  augmentItemSynergies?: Array<{
    augmentName: string;
    item: GameItem;
    winRate: number;
    delta: number;
    games: number;
  }>;
  buildSummary: string;
}

export interface NormalizedRect {
  x: number; // 0..1
  y: number; // 0..1
  width: number; // 0..1
  height: number; // 0..1
}

export type CalibrationSlots3 = [NormalizedRect, NormalizedRect, NormalizedRect];
export type CalibrationSlots4 = [NormalizedRect, NormalizedRect, NormalizedRect, NormalizedRect];

export interface CalibrationConfig {
  presetName: string;
  referenceWidth: number;
  referenceHeight: number;
  slots: CalibrationSlots3;
  slots4?: CalibrationSlots4;
  layoutMode?: 'auto' | 3 | 4;
}

export interface HorseChatPreferences {
  scope: 'both' | 'allies' | 'enemies';
  detail: 'summary' | 'full';
  polite: boolean;
  anonymous: boolean;
}

export interface HorseTierRuleConfig {
  labels: {
    top: string;
    mid: string;
    lower: string;
    bottom: string;
    unknown: string;
  };
  thresholds: {
    topMin: number;
    midMin: number;
    lowerMin: number;
  };
}

export interface AppSettings {
  theme: 'light' | 'dark';
  scanHotkey: string;
  toggleOverlayHotkey: string;
  toggleClickThroughHotkey: string;
  chatSendHotkey: string;
  overlayVisible: boolean;
  overlayClickThrough: boolean;
  overlayOpacity: number; // 0.65..1
  overlaySide: 'left' | 'right';
  autoShowOverlayOnMatch: boolean;
  autoScanEnabled: boolean;
  autoScanIntervalMs: number;
  strictReadOnlyMode: boolean;
  minimizeToTray: boolean;
  launchAtStartup: boolean;
  autoCheckAppUpdate?: boolean;
  horseChat: HorseChatPreferences;
  horseRules: HorseTierRuleConfig;
  customGameDir?: string;
  calibration: CalibrationConfig;
}

export interface ConnectionStatus {
  lcuConnected: boolean;
  lcuClientPath?: string;
  lcuDiagnostic?: string;
  liveClientConnected: boolean;
  phase: GamePhase;
  simulatorActive: boolean;
  ocrEngine: 'winrt' | 'fallback' | 'simulator';
  platform: string;
}

export interface OcrSlotResult {
  slotIndex: number;
  rawText: string;
  matchedAugmentId: number | null;
  confidence: number;
  candidates: Array<{ augmentId: number; name: string; confidence: number }>;
}

export interface OcrScanResponse {
  ok: boolean;
  error?: string;
  slots: OcrSlotResult[];
  detectedLayout?: 3 | 4;
  elapsedMs: number;
  engine: string;
  capturedPreviewDataUrl?: string;
}

export interface MatchParticipantDetail {
  puuid: string;
  riotId: string;
  profileIconId?: number;
  teamId: number;
  championId: number;
  champLevel: number;
  spell1Id: number;
  spell2Id: number;
  win: boolean;
  kills: number;
  deaths: number;
  assists: number;
  damageDealt: number;
  damageTaken: number;
  damageSelfMitigated: number;
  healingDone: number;
  goldEarned: number;
  cs: number;
  largestMultiKill: number;
  itemIds: string[];
  augmentIds: number[];
}

export interface DetailedMatch {
  gameId: string;
  gameCreation: number;
  gameDurationSec: number;
  queueId: number;
  queueName: string;
  isMayhem: boolean;
  isRemake: boolean;
  source: 'sgp' | 'lcu' | 'demo';
  me: MatchParticipantDetail;
  participants: MatchParticipantDetail[];
}

export interface SummonerOverview {
  puuid: string;
  gameName: string;
  tagLine: string;
  displayName: string;
  summonerLevel: number;
  profileIconId: number;
  platformId?: string;
  serverName?: string;
  soloRank?: string;
  flexRank?: string;
}

export interface PlayerLookupStats {
  totalGames: number;
  wins: number;
  winRate: number;
  avgKda: string;
  avgDpm: number;
  streak: number;
  topChampions: Array<{ championId: number; games: number; wins: number; winRate: number }>;
  topAugments: Array<{ augmentId: number; games: number; wins: number; winRate: number }>;
}

export interface PlayerMatchLookupResult {
  ok: boolean;
  error?: string;
  channel: 'sgp' | 'lcu' | 'demo';
  serverName?: string;
  summoner?: SummonerOverview;
  matches: DetailedMatch[];
  stats?: PlayerLookupStats;
  hasMore: boolean;
}

export interface LiveScoutPlayer {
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
  topChampionIds: number[];
}

export interface LiveTenPlayerScoutResult {
  ok: boolean;
  error?: string;
  channel: 'sgp' | 'lcu' | 'demo';
  sourcePhase?: GamePhase;
  allies: LiveScoutPlayer[];
  enemies: LiveScoutPlayer[];
  updatedAt: string;
}

export interface HexPilotStateSnapshot {
  connection: ConnectionStatus;
  champSelect: ChampSelectState | null;
  liveMatch: LiveMatchState | null;
  lastPostMatch: PostMatchRecord | null;
  history: PostMatchRecord[];
  settings: AppSettings;
}

export type ChatSendMode = 'auto' | 'champ-select' | 'in-game' | 'clipboard';

export interface ChatSendRequest {
  lines: string[];
  mode: ChatSendMode;
  allChat?: boolean;
  focusGame?: boolean;
}

export interface ChatSendResponse {
  ok: boolean;
  channel: 'lcu-champ-select' | 'in-game-unicode' | 'clipboard' | 'none';
  sentCount: number;
  message: string;
  error?: string;
  uipiBlocked?: boolean;
}

export interface GlobalStatsSyncResponse {
  ok: boolean;
  meta?: GlobalStatsMeta;
  dataset?: RawGlobalStatsDataset;
  mirror?: string;
  isNewer?: boolean;
  message: string;
  error?: string;
}

export type AppUpdateStatus =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'available'
  | 'downloading'
  | 'verifying'
  | 'downloaded'
  | 'error';

export interface AppUpdateAsset {
  fileName: string;
  size: number;
  sha256: string;
  url: string;
}

export interface AppUpdateManifest {
  version: string;
  tag: string;
  publishedAt: string;
  releaseUrl: string;
  notes: string[];
  installer?: AppUpdateAsset;
  portable?: AppUpdateAsset;
}

export interface AppUpdateState {
  status: AppUpdateStatus;
  currentVersion: string;
  distribution: 'installer' | 'portable';
  latestVersion?: string;
  publishedAt?: string;
  releaseUrl?: string;
  notes: string[];
  assetFileName?: string;
  assetSize?: number;
  assetSha256?: string;
  downloadedBytes: number;
  totalBytes: number;
  progressPercent: number;
  speedBytesPerSec: number;
  activeMirror?: string;
  downloadedFilePath?: string;
  lastCheckedAt?: string;
  message?: string;
  error?: string;
}

export interface HexPilotAPI {
  isElectron: boolean;
  getState: () => Promise<HexPilotStateSnapshot>;
  onStateUpdate: (cb: (state: HexPilotStateSnapshot) => void) => () => void;
  onToast?: (cb: (message: string) => void) => () => void;
  onGlobalStatsUpdated?: (cb: (dataset: RawGlobalStatsDataset | null) => void) => () => void;
  onAppUpdateState?: (cb: (update: AppUpdateState) => void) => () => void;
  updateSettings: (partial: Partial<AppSettings>) => Promise<AppSettings>;
  pickGameDirectory: () => Promise<string | null>;
  retryLcuConnect: () => Promise<void>;
  lookupPlayerHistory: (params: {
    query?: string; // empty = current logged-in self; "name#tag", plain name, or "puuid:..."
    start?: number;
    count?: number;
    mayhemOnly?: boolean;
  }) => Promise<PlayerMatchLookupResult>;
  fetchLiveTenPlayerScout: (opts?: { force?: boolean }) => Promise<LiveTenPlayerScoutResult>;
  sendChatMessages: (req: ChatSendRequest) => Promise<ChatSendResponse>;
  setQuickChatDraft: (payload: { lines: string[] }) => Promise<void>;
  toggleOverlay: (visible?: boolean) => Promise<boolean>;
  setOverlayClickThrough: (enabled: boolean) => Promise<boolean>;
  openCalibrationOverlay: () => Promise<void>;
  closeCalibrationOverlay: () => Promise<void>;
  captureScreenForCalibration: () => Promise<{
    ok: boolean;
    dataUrl?: string;
    width?: number;
    height?: number;
    error?: string;
  }>;
  triggerOcrScan: (overrideSlots?: NormalizedRect[]) => Promise<OcrScanResponse>;
  recognizeImageDataUrls: (slotDataUrls: string[]) => Promise<OcrScanResponse>;
  confirmPickedAugment: (augmentId: number) => Promise<void>;
  removePickedAugment: (augmentId: number) => Promise<void>;
  setOfferedAugments: (augmentIds: number[]) => Promise<void>;
  setSimulatorMode: (enabled: boolean, phase?: GamePhase) => Promise<void>;
  updateSimulatorState: (patch: {
    phase?: GamePhase;
    myChampionId?: number;
    offeredAugmentIds?: number[];
    pickedAugmentIds?: number[];
    enemyChampionIds?: number[];
  }) => Promise<void>;
  saveMatchRecord: (record: PostMatchRecord) => Promise<PostMatchRecord[]>;
  syncOfficialData: () => Promise<{ ok: boolean; meta?: GameDataMeta; error?: string }>;
  getGlobalStatsOverride?: () => Promise<RawGlobalStatsDataset | null>;
  syncGlobalStats?: () => Promise<GlobalStatsSyncResponse>;
  getAppUpdateState?: () => Promise<AppUpdateState>;
  checkAppUpdate?: (opts?: { silent?: boolean }) => Promise<AppUpdateState>;
  downloadAppUpdate?: () => Promise<AppUpdateState>;
  cancelAppUpdateDownload?: () => Promise<AppUpdateState>;
  installAppUpdate?: () => Promise<{ ok: boolean; error?: string }>;
  openAppUpdateFolder?: () => Promise<{ ok: boolean; error?: string }>;
  openExternalUrl?: (url: string) => Promise<{ ok: boolean; error?: string }>;
}

declare global {
  interface Window {
    hexpilot?: HexPilotAPI;
  }
}
