import pkg from '../../package.json';
import { defaultDatabase } from '../data/database';
import { ensureCalibrationSlots4 } from '../engine/calibration';
import { formatClipboardBroadcast, normalizeHorseRules } from '../engine/horseEngine';
import {
  createDefaultSettings,
  createDemoLiveScout,
  createDemoPlayerLookup,
  createSeedHistory,
  createSimulatorChampSelect,
  createSimulatorLiveMatch,
} from '../engine/simulator';
import type {
  AppSettings,
  AppUpdateState,
  GamePhase,
  HexPilotAPI,
  HexPilotStateSnapshot,
  NormalizedRect,
  OcrScanResponse,
  PostMatchRecord,
  RawGlobalStatsDataset,
} from '../types/game';

const SETTINGS_KEY = 'hexpilot_web_settings_v1';
const HISTORY_KEY = 'hexpilot_web_history_v1';

/**
 * Browser-safe fallback implementation of HexPilotAPI when running in web preview (Vite dev server)
 * outside Electron. Inside Electron, window.hexpilot (preload IPC) is used directly.
 */
function createWebFallbackBridge(): HexPilotAPI {
  const listeners = new Set<(state: HexPilotStateSnapshot) => void>();
  const statsListeners = new Set<(dataset: RawGlobalStatsDataset | null) => void>();
  const updateListeners = new Set<(update: AppUpdateState) => void>();
  let cachedGlobalOverride: RawGlobalStatsDataset | null = null;
  let webUpdateState: AppUpdateState = {
    status: 'idle',
    currentVersion: pkg.version,
    distribution: 'installer',
    releaseUrl: 'https://github.com/wtm0424/hexbox/releases',
    notes: [],
    downloadedBytes: 0,
    totalBytes: 0,
    progressPercent: 0,
    speedBytesPerSec: 0,
  };
  const emitUpdate = (next: AppUpdateState) => {
    webUpdateState = next;
    for (const cb of updateListeners) cb({ ...webUpdateState });
    return { ...webUpdateState };
  };

  let settings: AppSettings = createDefaultSettings();
  try {
    const saved = localStorage.getItem(SETTINGS_KEY);
    if (saved) {
      const parsed = JSON.parse(saved) as Partial<AppSettings>;
      const baseCal =
        parsed.calibration?.slots?.length === 3 ? parsed.calibration : settings.calibration;
      settings = {
        ...settings,
        ...parsed,
        horseChat: {
          ...settings.horseChat,
          ...(parsed.horseChat || {}),
        },
        horseRules: normalizeHorseRules(parsed.horseRules),
        calibration: {
          ...baseCal,
          slots4: ensureCalibrationSlots4(baseCal),
          layoutMode: baseCal.layoutMode || 'auto',
        },
      };
    }
  } catch {
    // ignore storage errors
  }

  let history: PostMatchRecord[] = createSeedHistory(defaultDatabase);
  try {
    const saved = localStorage.getItem(HISTORY_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed) && parsed.length > 0) history = parsed;
    }
  } catch {
    // ignore
  }

  let simulatorActive = true;
  let simPhase: GamePhase = 'InProgress';
  const simChampSelect = createSimulatorChampSelect(defaultDatabase);
  const simLiveMatch = createSimulatorLiveMatch(defaultDatabase);
  let lastPostMatch: PostMatchRecord | null = history[0] || null;

  const getSnapshot = (): HexPilotStateSnapshot => ({
    connection: {
      lcuConnected: false,
      lcuDiagnostic: '网页预览模式（在 Windows 桌面端中会自动连接国服客户端）',
      liveClientConnected: false,
      phase: simulatorActive ? simPhase : 'Disconnected',
      simulatorActive,
      ocrEngine: 'simulator',
      platform: 'web-preview',
    },
    champSelect: simulatorActive && simPhase === 'ChampSelect' ? { ...simChampSelect } : null,
    liveMatch: simulatorActive && simPhase === 'InProgress' ? { ...simLiveMatch } : null,
    lastPostMatch,
    history: [...history],
    settings: {
      ...settings,
      horseChat: { ...settings.horseChat },
      horseRules: normalizeHorseRules(settings.horseRules),
      calibration: {
        ...settings.calibration,
        slots4: ensureCalibrationSlots4(settings.calibration),
        layoutMode: settings.calibration.layoutMode || 'auto',
      },
    },
  });

  const emit = () => {
    const snap = getSnapshot();
    for (const cb of listeners) cb(snap);
  };

  return {
    isElectron: false,
    async getState() {
      return getSnapshot();
    },
    onStateUpdate(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    onGlobalStatsUpdated(cb) {
      statsListeners.add(cb);
      return () => statsListeners.delete(cb);
    },
    onAppUpdateState(cb) {
      updateListeners.add(cb);
      return () => updateListeners.delete(cb);
    },
    async updateSettings(partial) {
      const nextCal = partial.calibration ?? settings.calibration;
      settings = {
        ...settings,
        ...partial,
        horseChat: partial.horseChat
          ? { ...settings.horseChat, ...partial.horseChat }
          : settings.horseChat,
        horseRules: partial.horseRules
          ? normalizeHorseRules(partial.horseRules)
          : normalizeHorseRules(settings.horseRules),
        calibration: {
          ...nextCal,
          slots4: ensureCalibrationSlots4(nextCal),
          layoutMode: nextCal.layoutMode || 'auto',
        },
      };
      if (settings.strictReadOnlyMode) {
        settings.autoScanEnabled = false;
      }
      try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
      } catch {
        // ignore
      }
      emit();
      return settings;
    },
    async pickGameDirectory() {
      return null;
    },
    async retryLcuConnect() {
      emit();
    },
    async lookupPlayerHistory(params) {
      return createDemoPlayerLookup(defaultDatabase, params.query, Boolean(params.mayhemOnly));
    },
    async fetchLiveTenPlayerScout() {
      const demo = createDemoLiveScout(defaultDatabase);
      return {
        ...demo,
        sourcePhase: simPhase === 'ChampSelect' ? 'ChampSelect' : 'InProgress',
      };
    },
    async sendChatMessages(req) {
      const cleanLines = (req.lines || []).map((l) => l.trim()).filter(Boolean).slice(0, 4);
      if (cleanLines.length === 0) {
        return { ok: false, channel: 'none', sentCount: 0, message: '播报内容为空', error: '播报内容为空' };
      }
      if (req.mode === 'clipboard') {
        const joined = formatClipboardBroadcast(cleanLines);
        const isSingleLine = !joined.includes('\n');
        try {
          if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(joined);
          }
        } catch {
          // ignore headless clipboard permission errors
        }
        return {
          ok: true,
          channel: 'clipboard',
          sentCount: cleanLines.length,
          message: `已复制${isSingleLine ? '单行文案' : `${cleanLines.length} 行文案`}到剪贴板（可粘贴至开黑群/选人框）`,
        };
      }
      if (settings.strictReadOnlyMode) {
        return {
          ok: false,
          channel: 'none',
          sentCount: 0,
          message: '当前已开启「纯只读安全模式」，请在设置中心关闭后再一键发送',
          error: '纯只读安全模式已开启',
        };
      }
      if (req.mode === 'champ-select' || (req.mode === 'auto' && simPhase === 'ChampSelect')) {
        return {
          ok: true,
          channel: 'lcu-champ-select',
          sentCount: cleanLines.length,
          message: `模拟直发成功：已输出 ${cleanLines.length} 行到选人聊天室（Windows 桌面端连接国服后将通过 LCU 接口直发）`,
        };
      }
      return {
        ok: true,
        channel: 'in-game-unicode',
        sentCount: cleanLines.length,
        message: `模拟局内直发成功：已通过 Unicode 输入 ${cleanLines.length} 行到${req.allChat ? '全体聊天 (/all)' : '队内聊天'}`,
      };
    },
    async setQuickChatDraft() {
      // Electron main process caches draft for PageDown global hotkey; no-op in browser preview
    },
    async toggleOverlay(visible) {
      settings.overlayVisible = visible ?? !settings.overlayVisible;
      emit();
      return settings.overlayVisible;
    },
    async setOverlayClickThrough(enabled) {
      settings.overlayClickThrough = enabled;
      emit();
      return enabled;
    },
    async openCalibrationOverlay() {
      // Handled inline in web preview
    },
    async closeCalibrationOverlay() {
      // Handled inline in web preview
    },
    async captureScreenForCalibration() {
      return {
        ok: false,
        error: '网页预览模式无法直接截屏，请使用下方模拟底图或上传任意游戏截图进行框选校准；打包为 Windows 桌面端后支持一键截取当前游戏画面。',
      };
    },
    async triggerOcrScan(overrideSlots?: NormalizedRect[]): Promise<OcrScanResponse> {
      const targetCount: 3 | 4 =
        overrideSlots?.length === 4 ||
        settings.calibration.layoutMode === 4 ||
        simLiveMatch.offeredAugmentIds.length === 4
          ? 4
          : 3;
      const rarities: Array<'silver' | 'gold' | 'prismatic'> = ['silver', 'gold', 'prismatic'];
      const chosenRarity = rarities[Math.floor(Math.random() * rarities.length)];
      const pool = defaultDatabase.augments.filter(
        (a) => a.rarity === chosenRarity && !simLiveMatch.pickedAugmentIds.includes(a.id)
      );
      const shuffled = [...pool].sort(() => Math.random() - 0.5).slice(0, targetCount);
      simLiveMatch.offeredAugmentIds = shuffled.map((a) => a.id);
      simLiveMatch.lastOcrRawTexts = shuffled.map((a) => a.name);
      simLiveMatch.lastOcrConfidences = shuffled.map((_, idx) => Number((0.98 - idx * 0.015).toFixed(3)));
      simLiveMatch.lastOcrAt = new Date().toISOString();
      emit();
      return {
        ok: true,
        elapsedMs: 112,
        engine: 'simulator',
        detectedLayout: targetCount,
        slots: shuffled.map((aug, idx) => ({
          slotIndex: idx,
          rawText: aug.name,
          matchedAugmentId: aug.id,
          confidence: simLiveMatch.lastOcrConfidences![idx],
          candidates: [{ augmentId: aug.id, name: aug.name, confidence: 0.98 }],
        })),
      };
    },
    async recognizeImageDataUrls() {
      return this.triggerOcrScan();
    },
    async confirmPickedAugment(augmentId) {
      if (!simLiveMatch.pickedAugmentIds.includes(augmentId)) {
        simLiveMatch.pickedAugmentIds = [...simLiveMatch.pickedAugmentIds, augmentId];
        emit();
      }
    },
    async removePickedAugment(augmentId) {
      simLiveMatch.pickedAugmentIds = simLiveMatch.pickedAugmentIds.filter((id) => id !== augmentId);
      emit();
    },
    async setOfferedAugments(augmentIds) {
      simLiveMatch.offeredAugmentIds = augmentIds;
      emit();
    },
    async setSimulatorMode(enabled, phase) {
      simulatorActive = enabled;
      if (phase) simPhase = phase;
      emit();
    },
    async updateSimulatorState(patch) {
      if (patch.phase) simPhase = patch.phase;
      if (patch.myChampionId) {
        simChampSelect.myChampionId = patch.myChampionId;
        simChampSelect.allyChampionIds = [
          patch.myChampionId,
          ...simChampSelect.allyChampionIds.filter((id) => id !== patch.myChampionId).slice(0, 4),
        ];
        simLiveMatch.myChampionId = patch.myChampionId;
      }
      if (patch.offeredAugmentIds) simLiveMatch.offeredAugmentIds = patch.offeredAugmentIds;
      if (patch.pickedAugmentIds) simLiveMatch.pickedAugmentIds = patch.pickedAugmentIds;
      if (patch.enemyChampionIds) simLiveMatch.enemyChampionIds = patch.enemyChampionIds;
      emit();
    },
    async saveMatchRecord(record) {
      history = [record, ...history.filter((r) => r.id !== record.id)].slice(0, 200);
      lastPostMatch = record;
      try {
        localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
      } catch {
        // ignore
      }
      emit();
      return history;
    },
    async syncOfficialData() {
      return { ok: true, meta: defaultDatabase.meta };
    },
    async getGlobalStatsOverride() {
      return cachedGlobalOverride;
    },
    async syncGlobalStats() {
      const meta = defaultDatabase.globalStatsMeta;
      const matchesWan = meta
        ? Math.round(meta.validMatches / 10000).toLocaleString('zh-CN')
        : '6,445';
      for (const cb of statsListeners) cb(cachedGlobalOverride);
      return {
        ok: true,
        meta: meta || undefined,
        dataset: cachedGlobalOverride || undefined,
        mirror: '内置离线快照（网页预览）',
        isNewer: false,
        message: `网页预览模式已校验当前快照（Patch ${meta?.patch || defaultDatabase.meta.patch} · ${matchesWan} 万场）；打包为 Windows 客户端后将直连 CDN 镜像拉取 czgreat/aramhex-data 最新国服胜率`,
      };
    },
    async getAppUpdateState() {
      return { ...webUpdateState };
    },
    async checkAppUpdate() {
      return emitUpdate({
        ...webUpdateState,
        status: 'up-to-date',
        latestVersion: pkg.version,
        activeMirror: '网页预览模式',
        lastCheckedAt: new Date().toISOString(),
        message: `当前为最新版本 v${pkg.version}（Windows 桌面端将通过多镜像自动检测 GitHub Releases）`,
        error: undefined,
      });
    },
    async downloadAppUpdate() {
      return { ...webUpdateState };
    },
    async cancelAppUpdateDownload() {
      return { ...webUpdateState };
    },
    async installAppUpdate() {
      return { ok: false, error: '仅 Windows 桌面端支持应用内安装更新' };
    },
    async openAppUpdateFolder() {
      return { ok: false, error: '仅 Windows 桌面端支持打开本地目录' };
    },
    async openExternalUrl(url: string) {
      if (typeof window !== 'undefined' && url.startsWith('https://github.com/wtm0424/hexbox')) {
        window.open(url, '_blank', 'noopener,noreferrer');
        return { ok: true };
      }
      return { ok: false, error: '链接不在白名单内' };
    },
  };
}

let cachedBridge: HexPilotAPI | null = null;

export function getBridge(): HexPilotAPI {
  if (typeof window !== 'undefined' && window.hexpilot) {
    return window.hexpilot;
  }
  if (!cachedBridge) {
    cachedBridge = createWebFallbackBridge();
  }
  return cachedBridge;
}
