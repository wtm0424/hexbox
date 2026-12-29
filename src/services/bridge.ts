import { defaultDatabase } from '../data/database';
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
  GamePhase,
  HexPilotAPI,
  HexPilotStateSnapshot,
  NormalizedRect,
  OcrScanResponse,
  PostMatchRecord,
} from '../types/game';

const SETTINGS_KEY = 'hexpilot_web_settings_v1';
const HISTORY_KEY = 'hexpilot_web_history_v1';

/**
 * Browser-safe fallback implementation of HexPilotAPI when running in web preview (Vite dev server)
 * outside Electron. Inside Electron, window.hexpilot (preload IPC) is used directly.
 */
function createWebFallbackBridge(): HexPilotAPI {
  const listeners = new Set<(state: HexPilotStateSnapshot) => void>();

  let settings: AppSettings = createDefaultSettings();
  try {
    const saved = localStorage.getItem(SETTINGS_KEY);
    if (saved) settings = { ...settings, ...JSON.parse(saved) };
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
    settings: { ...settings },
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
    async updateSettings(partial) {
      settings = {
        ...settings,
        ...partial,
        calibration: partial.calibration ?? settings.calibration,
      };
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
      return createDemoLiveScout(defaultDatabase);
    },
    async sendChatMessages(req) {
      const cleanLines = (req.lines || []).map((l) => l.trim()).filter(Boolean);
      if (cleanLines.length === 0) {
        return { ok: false, channel: 'none', sentCount: 0, message: '播报内容为空', error: '播报内容为空' };
      }
      const joined = cleanLines.join('\n');
      try {
        if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(joined);
        }
      } catch {
        // ignore headless clipboard permission errors
      }
      if (req.mode === 'champ-select') {
        return {
          ok: true,
          channel: 'lcu-champ-select',
          sentCount: cleanLines.length,
          message: `模拟发送成功：已输出 ${cleanLines.length} 行到选人聊天室（Windows 桌面端连接国服后将直发 LCU 聊天框）`,
        };
      }
      if (req.mode === 'ingame') {
        return {
          ok: true,
          channel: 'ingame-paste',
          sentCount: cleanLines.length,
          message: `已复制 ${cleanLines.length} 行（Windows 桌面端将在游戏中自动按键粘贴发送到${req.allChat ? '所有人' : '队友'}聊天框）`,
        };
      }
      return {
        ok: true,
        channel: 'clipboard',
        sentCount: cleanLines.length,
        message: `已复制 ${cleanLines.length} 行播报文案到剪贴板，游戏内按 Enter → Ctrl+V 即可发送`,
      };
    },
    async setQuickChatDraft() {
      // Electron main process caches draft for global hotkey; no-op in browser preview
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
    async triggerOcrScan(_overrideSlots?: [NormalizedRect, NormalizedRect, NormalizedRect]): Promise<OcrScanResponse> {
      // Simulate picking 3 realistic same-rarity augments from official Patch 16.24 pool
      const rarities: Array<'silver' | 'gold' | 'prismatic'> = ['silver', 'gold', 'prismatic'];
      const chosenRarity = rarities[Math.floor(Math.random() * rarities.length)];
      const pool = defaultDatabase.augments.filter(
        (a) => a.rarity === chosenRarity && !simLiveMatch.pickedAugmentIds.includes(a.id)
      );
      const shuffled = [...pool].sort(() => Math.random() - 0.5).slice(0, 3);
      simLiveMatch.offeredAugmentIds = shuffled.map((a) => a.id);
      simLiveMatch.lastOcrRawTexts = shuffled.map((a) => a.name);
      simLiveMatch.lastOcrConfidences = [0.98, 0.95, 0.97];
      simLiveMatch.lastOcrAt = new Date().toISOString();
      emit();
      return {
        ok: true,
        elapsedMs: 112,
        engine: 'simulator',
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
