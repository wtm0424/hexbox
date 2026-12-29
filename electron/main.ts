import { app, BrowserWindow, dialog, globalShortcut, ipcMain, screen } from 'electron';
import path from 'node:path';
import { defaultDatabase } from '../src/data/database';
import { computePresetCalibration } from '../src/engine/calibration';
import {
  createDefaultSettings,
  createDemoLiveScout,
  createDemoPlayerLookup,
  createSeedHistory,
  createSimulatorChampSelect,
  createSimulatorLiveMatch,
} from '../src/engine/simulator';
import type {
  AppSettings,
  ChampSelectState,
  ChatSendRequest,
  GamePhase,
  HexPilotStateSnapshot,
  LiveMatchState,
  NormalizedRect,
  OcrScanResponse,
  PostMatchRecord,
} from '../src/types/game';
import { buildHorseChatLines, evaluateHorseMatchup } from '../src/engine/horseEngine';
import { ChatSendService } from './services/chatSendService';
import { LcuService } from './services/lcuService';
import { LiveClientService } from './services/liveClientService';
import { OcrService } from './services/ocrService';
import { MatchQueryService } from './services/sgpService';
import { StorageService } from './services/storageService';

const isDev = !app.isPackaged && Boolean(process.env.VITE_DEV_SERVER_URL || process.env.NODE_ENV === 'development');
const DEV_URL = process.env.VITE_DEV_SERVER_URL || 'http://127.0.0.1:5173';

let mainWindow: BrowserWindow | null = null;
let overlayWindow: BrowserWindow | null = null;
let calibrationWindow: BrowserWindow | null = null;

const storage = new StorageService();
const ocrService = new OcrService(defaultDatabase);

let settings: AppSettings = createDefaultSettings();
let history: PostMatchRecord[] = createSeedHistory(defaultDatabase);
let lcuConnected = false;
let lcuClientPath: string | undefined;
let lcuDiagnostic: string | undefined = '正在扫描国服英雄联盟客户端...';
let liveClientConnected = false;
let realPhase: GamePhase = 'Disconnected';
let realChampSelect: ChampSelectState | null = null;
let realLiveMatch: LiveMatchState | null = null;
let lastPostMatch: PostMatchRecord | null = history[0] || null;

// Simulator state (active by default when LoL isn't running so user can immediately preview)
let simulatorActive = false;
let simPhase: GamePhase = 'InProgress';
let simChampSelect: ChampSelectState = createSimulatorChampSelect(defaultDatabase);
let simLiveMatch: LiveMatchState = createSimulatorLiveMatch(defaultDatabase);

let autoScanTimer: NodeJS.Timeout | null = null;
let quickChatDraft: { lines: string[]; allChat: boolean } = { lines: [], allChat: false };

function getStateSnapshot(): HexPilotStateSnapshot {
  const activePhase = simulatorActive
    ? simPhase
    : liveClientConnected
      ? 'InProgress'
      : realPhase;

  return {
    connection: {
      lcuConnected,
      lcuClientPath,
      lcuDiagnostic,
      liveClientConnected,
      phase: activePhase,
      simulatorActive,
      ocrEngine: simulatorActive ? 'simulator' : ocrService.getEngineName(),
      platform: process.platform,
    },
    champSelect: simulatorActive
      ? simPhase === 'ChampSelect'
        ? simChampSelect
        : null
      : realChampSelect,
    liveMatch: simulatorActive
      ? simPhase === 'InProgress'
        ? simLiveMatch
        : null
      : realLiveMatch,
    lastPostMatch,
    history,
    settings,
  };
}

function broadcastState(): void {
  const snapshot = getStateSnapshot();
  for (const win of [mainWindow, overlayWindow, calibrationWindow]) {
    if (win && !win.isDestroyed()) {
      win.webContents.send('hexpilot:state-updated', snapshot);
    }
  }
}

function getWindowUrl(hashRoute: string): string {
  if (isDev) {
    return `${DEV_URL}/#${hashRoute}`;
  }
  const indexPath = path.join(__dirname, '../dist/index.html');
  return `file://${indexPath}#${hashRoute}`;
}

function createMainWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1260,
    height: 820,
    minWidth: 980,
    minHeight: 680,
    backgroundColor: '#0c1017',
    title: 'HexPilot · 海克斯大乱斗助手',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  void mainWindow.loadURL(getWindowUrl('main'));
  mainWindow.on('closed', () => {
    mainWindow = null;
    if (overlayWindow && !overlayWindow.isDestroyed()) overlayWindow.close();
    if (calibrationWindow && !calibrationWindow.isDestroyed()) calibrationWindow.close();
  });
}

function positionOverlayWindow(): void {
  if (!overlayWindow || overlayWindow.isDestroyed()) return;
  const display = screen.getPrimaryDisplay();
  const { width, height, x, y } = display.workArea;
  const overlayW = 348;
  const overlayH = Math.min(760, Math.max(540, height - 80));
  const margin = 16;
  const targetX = settings.overlaySide === 'left' ? x + margin : x + width - overlayW - margin;
  const targetY = y + Math.round((height - overlayH) / 2);
  overlayWindow.setBounds({ x: targetX, y: targetY, width: overlayW, height: overlayH });
}

function createOverlayWindow(): void {
  if (overlayWindow && !overlayWindow.isDestroyed()) return;

  overlayWindow = new BrowserWindow({
    width: 348,
    height: 700,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: true,
    hasShadow: false,
    show: settings.overlayVisible,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  overlayWindow.setAlwaysOnTop(true, 'screen-saver');
  overlayWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  overlayWindow.setOpacity(settings.overlayOpacity);
  overlayWindow.setIgnoreMouseEvents(settings.overlayClickThrough, { forward: true });
  positionOverlayWindow();

  void overlayWindow.loadURL(getWindowUrl('overlay'));
  overlayWindow.on('closed', () => {
    overlayWindow = null;
  });
}

function openCalibrationWindow(): void {
  if (calibrationWindow && !calibrationWindow.isDestroyed()) {
    calibrationWindow.focus();
    return;
  }

  const display = screen.getPrimaryDisplay();
  const { x, y, width, height } = display.bounds;

  calibrationWindow = new BrowserWindow({
    x,
    y,
    width,
    height,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    fullscreen: false,
    resizable: false,
    movable: false,
    skipTaskbar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  calibrationWindow.setAlwaysOnTop(true, 'screen-saver');
  void calibrationWindow.loadURL(getWindowUrl('calibration'));
  calibrationWindow.on('closed', () => {
    calibrationWindow = null;
  });
}

let ocrScanInFlight = false;

async function performOcrScan(
  overrideSlots?: [NormalizedRect, NormalizedRect, NormalizedRect],
  isAuto = false
): Promise<OcrScanResponse> {
  if (ocrScanInFlight) {
    return {
      ok: false,
      error: '正在识别中，请稍候...',
      slots: [],
      elapsedMs: 0,
      engine: ocrService.getEngineName(),
    };
  }
  ocrScanInFlight = true;
  try {
    const slots = overrideSlots || settings.calibration.slots;
    const res = await ocrService.scanScreenSlots(slots);
    const target = simulatorActive ? simLiveMatch : realLiveMatch;

    if (res.ok) {
      const confidentSlots = res.slots.filter(
        (s) => s.matchedAugmentId !== null && s.confidence >= (isAuto ? 0.62 : 0.48)
      );
      const matchedIds = confidentSlots
        .map((s) => s.matchedAugmentId)
        .filter((id): id is number => id !== null);
      const rawTexts = res.slots.map((s) => s.rawText);
      const confidences = confidentSlots.map((s) => s.confidence);

      // Auto-scan only commits when >=2 real augments are visible on screen (avoids normal combat noise)
      const minRequired = isAuto ? 2 : 1;
      if (matchedIds.length >= minRequired) {
        const sameAsCurrent =
          target &&
          target.offeredAugmentIds.length === matchedIds.length &&
          target.offeredAugmentIds.every((id, i) => id === matchedIds[i]);

        if (target) {
          target.offeredAugmentIds = matchedIds;
          target.lastOcrRawTexts = rawTexts;
          target.lastOcrConfidences = confidences;
          target.lastOcrAt = new Date().toISOString();
          target.lastOcrStatus = `已识别 ${matchedIds.length}/3 张海克斯符文 (${res.elapsedMs}ms)`;
          target.lastOcrError = undefined;
        } else {
          realLiveMatch = {
            myChampionId: 0,
            level: 3,
            gold: 1400,
            kills: 0,
            deaths: 0,
            assists: 0,
            gameTimeSec: 0,
            currentItemIds: [],
            allyChampionIds: [],
            enemyChampionIds: [],
            pickedAugmentIds: [],
            offeredAugmentIds: matchedIds,
            lastOcrRawTexts: rawTexts,
            lastOcrConfidences: confidences,
            lastOcrAt: new Date().toISOString(),
            lastOcrStatus: `已识别 ${matchedIds.length}/3 张海克斯符文 (${res.elapsedMs}ms)`,
          };
        }

        if (!sameAsCurrent) {
          if (overlayWindow && !overlayWindow.isDestroyed() && !overlayWindow.isVisible()) {
            overlayWindow.showInactive();
            settings.overlayVisible = true;
          }
          broadcastState();
        }
      } else if (!isAuto && target) {
        const joinedRaw = rawTexts.filter(Boolean).join(' / ');
        target.lastOcrRawTexts = rawTexts;
        target.lastOcrAt = new Date().toISOString();
        target.lastOcrError = joinedRaw
          ? `未匹配到海克斯名称（读到文字：「${joinedRaw}」），可到「屏幕校准」微调框位置`
          : '未在识别框内读到文字：请确认当前屏幕正显示三选一界面，且游戏处于「无边框」模式';
        broadcastState();
      }
    } else if (!isAuto && target) {
      target.lastOcrAt = new Date().toISOString();
      target.lastOcrError = res.error || '截屏识别失败';
      broadcastState();
    }

    return res;
  } finally {
    ocrScanInFlight = false;
  }
}

function registerHotkeys(): void {
  globalShortcut.unregisterAll();
  const safeRegister = (accel: string, fn: () => void) => {
    if (!accel) return;
    try {
      globalShortcut.register(accel, fn);
    } catch {
      // Ignore invalid or conflicted accelerator
    }
  };

  safeRegister(settings.scanHotkey, () => {
    void performOcrScan(undefined, false);
  });

  safeRegister(settings.toggleOverlayHotkey, () => {
    settings.overlayVisible = !settings.overlayVisible;
    if (overlayWindow && !overlayWindow.isDestroyed()) {
      if (settings.overlayVisible) overlayWindow.showInactive();
      else overlayWindow.hide();
    }
    void storage.saveSettings(settings);
    broadcastState();
  });

  safeRegister(settings.toggleClickThroughHotkey, () => {
    settings.overlayClickThrough = !settings.overlayClickThrough;
    if (overlayWindow && !overlayWindow.isDestroyed()) {
      overlayWindow.setIgnoreMouseEvents(settings.overlayClickThrough, { forward: true });
    }
    void storage.saveSettings(settings);
    broadcastState();
  });

  safeRegister(settings.chatSendHotkey, () => {
    void triggerQuickHorseChatSend();
  });
}

async function triggerQuickHorseChatSend(): Promise<void> {
  const activePhase = getStateSnapshot().connection.phase;
  let lines = quickChatDraft.lines;
  if (lines.length === 0) {
    const scout =
      simulatorActive && !lcuConnected
        ? createDemoLiveScout(defaultDatabase)
        : await matchQueryService.fetchLiveTenPlayerScout();
    if (scout.ok) {
      const report = evaluateHorseMatchup({
        allies: scout.allies,
        enemies: scout.enemies,
        db: defaultDatabase,
      });
      lines = buildHorseChatLines(report, {
        scope: 'both',
        detail: 'summary',
        anonymous: false,
      });
    }
  }
  if (lines.length === 0) return;
  await chatSendService.sendMessages(
    {
      lines,
      mode: 'auto',
      allChat: quickChatDraft.allChat,
      delayMs: 0,
    },
    activePhase
  );
}

function refreshAutoScanTimer(): void {
  if (autoScanTimer) {
    clearInterval(autoScanTimer);
    autoScanTimer = null;
  }
  if (settings.autoScanEnabled) {
    autoScanTimer = setInterval(() => {
      if (!simulatorActive && liveClientConnected) {
        void performOcrScan(undefined, true);
      }
    }, Math.max(2000, settings.autoScanIntervalMs));
  }
}

function setupIpc(): void {
  ipcMain.handle('hexpilot:get-state', () => getStateSnapshot());

  ipcMain.handle('hexpilot:update-settings', async (_evt, partial: Partial<AppSettings>) => {
    settings = {
      ...settings,
      ...partial,
      calibration: partial.calibration ?? settings.calibration,
    };
    await storage.saveSettings(settings);

    if (overlayWindow && !overlayWindow.isDestroyed()) {
      overlayWindow.setOpacity(settings.overlayOpacity);
      overlayWindow.setIgnoreMouseEvents(settings.overlayClickThrough, { forward: true });
      if (partial.overlaySide) positionOverlayWindow();
      if (partial.overlayVisible !== undefined) {
        if (settings.overlayVisible) overlayWindow.showInactive();
        else overlayWindow.hide();
      }
    }

    if (partial.customGameDir !== undefined) {
      lcuService.setCustomGameDir(partial.customGameDir);
    }

    registerHotkeys();
    refreshAutoScanTimer();
    broadcastState();
    return settings;
  });

  ipcMain.handle('hexpilot:pick-game-dir', async () => {
    const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
    const result = win
      ? await dialog.showOpenDialog(win, {
          title: '选择《英雄联盟》安装目录或 LeagueClient 文件夹',
          properties: ['openDirectory'],
        })
      : await dialog.showOpenDialog({
          title: '选择《英雄联盟》安装目录或 LeagueClient 文件夹',
          properties: ['openDirectory'],
        });
    if (result.canceled || !result.filePaths[0]) return null;
    const chosen = result.filePaths[0];
    settings = { ...settings, customGameDir: chosen };
    await storage.saveSettings(settings);
    lcuService.setCustomGameDir(chosen);
    broadcastState();
    return chosen;
  });

  ipcMain.handle('hexpilot:retry-lcu', async () => {
    await lcuService.forceReconnect();
    broadcastState();
  });

  ipcMain.handle(
    'hexpilot:lookup-player-history',
    async (
      _evt,
      params: { query?: string; start?: number; count?: number; mayhemOnly?: boolean }
    ) => {
      if (simulatorActive && !lcuConnected) {
        return createDemoPlayerLookup(defaultDatabase, params?.query, Boolean(params?.mayhemOnly));
      }
      return matchQueryService.lookupPlayerHistory(params || {});
    }
  );

  ipcMain.handle('hexpilot:fetch-live-scout', async () => {
    if (simulatorActive && !lcuConnected) {
      return createDemoLiveScout(defaultDatabase);
    }
    return matchQueryService.fetchLiveTenPlayerScout();
  });

  ipcMain.handle('hexpilot:send-chat-messages', async (_evt, req: ChatSendRequest) => {
    return chatSendService.sendMessages(req, getStateSnapshot().connection.phase);
  });

  ipcMain.handle(
    'hexpilot:set-quick-chat-draft',
    (_evt, payload: { lines: string[]; allChat: boolean }) => {
      quickChatDraft = {
        lines: Array.isArray(payload?.lines)
          ? payload.lines.map((l) => String(l || '').trim()).filter(Boolean).slice(0, 6)
          : [],
        allChat: Boolean(payload?.allChat),
      };
    }
  );

  ipcMain.handle('hexpilot:toggle-overlay', async (_evt, visible?: boolean) => {
    settings.overlayVisible = visible ?? !settings.overlayVisible;
    if (!overlayWindow || overlayWindow.isDestroyed()) {
      createOverlayWindow();
    }
    if (overlayWindow && !overlayWindow.isDestroyed()) {
      if (settings.overlayVisible) overlayWindow.showInactive();
      else overlayWindow.hide();
    }
    await storage.saveSettings(settings);
    broadcastState();
    return settings.overlayVisible;
  });

  ipcMain.handle('hexpilot:set-click-through', async (_evt, enabled: boolean) => {
    settings.overlayClickThrough = enabled;
    if (overlayWindow && !overlayWindow.isDestroyed()) {
      overlayWindow.setIgnoreMouseEvents(enabled, { forward: true });
    }
    await storage.saveSettings(settings);
    broadcastState();
    return enabled;
  });

  ipcMain.handle('hexpilot:open-calibration', () => {
    openCalibrationWindow();
  });

  ipcMain.handle('hexpilot:close-calibration', () => {
    if (calibrationWindow && !calibrationWindow.isDestroyed()) {
      calibrationWindow.close();
    }
  });

  ipcMain.handle('hexpilot:capture-calibration-screen', () => ocrService.capturePrimaryScreen());

  ipcMain.handle(
    'hexpilot:trigger-ocr-scan',
    (_evt, overrideSlots?: [NormalizedRect, NormalizedRect, NormalizedRect]) =>
      performOcrScan(overrideSlots)
  );

  ipcMain.handle('hexpilot:recognize-data-urls', (_evt, slotDataUrls: [string, string, string]) =>
    ocrService.recognizeDataUrls(slotDataUrls)
  );

  ipcMain.handle('hexpilot:confirm-picked-augment', (_evt, augmentId: number) => {
    const target = simulatorActive ? simLiveMatch : realLiveMatch;
    if (target && !target.pickedAugmentIds.includes(augmentId)) {
      target.pickedAugmentIds = [...target.pickedAugmentIds, augmentId];
      broadcastState();
    }
  });

  ipcMain.handle('hexpilot:remove-picked-augment', (_evt, augmentId: number) => {
    const target = simulatorActive ? simLiveMatch : realLiveMatch;
    if (target) {
      target.pickedAugmentIds = target.pickedAugmentIds.filter((id) => id !== augmentId);
      broadcastState();
    }
  });

  ipcMain.handle('hexpilot:set-offered-augments', (_evt, augmentIds: number[]) => {
    const target = simulatorActive ? simLiveMatch : realLiveMatch;
    if (target) {
      target.offeredAugmentIds = augmentIds;
    } else if (!simulatorActive) {
      realLiveMatch = {
        ...createSimulatorLiveMatch(defaultDatabase),
        pickedAugmentIds: [],
        offeredAugmentIds: augmentIds,
      };
    }
    broadcastState();
  });

  ipcMain.handle('hexpilot:set-simulator-mode', (_evt, enabled: boolean, phase?: GamePhase) => {
    simulatorActive = enabled;
    if (phase) simPhase = phase;
    broadcastState();
  });

  ipcMain.handle(
    'hexpilot:update-simulator-state',
    (
      _evt,
      patch: {
        phase?: GamePhase;
        myChampionId?: number;
        offeredAugmentIds?: number[];
        pickedAugmentIds?: number[];
        enemyChampionIds?: number[];
      }
    ) => {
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
      broadcastState();
    }
  );

  ipcMain.handle('hexpilot:save-match-record', async (_evt, record: PostMatchRecord) => {
    history = [record, ...history.filter((r) => r.id !== record.id)].slice(0, 200);
    lastPostMatch = record;
    await storage.saveHistory(history);
    broadcastState();
    return history;
  });

  ipcMain.handle('hexpilot:sync-official-data', async () => {
    return {
      ok: true,
      meta: defaultDatabase.meta,
    };
  });
}

const lcuService = new LcuService(defaultDatabase.meta.patch, {
  onConnectionChange: (connected, clientPath, diagnostic) => {
    lcuConnected = connected;
    if (clientPath) lcuClientPath = clientPath;
    if (diagnostic) lcuDiagnostic = diagnostic;
    if (connected) simulatorActive = false;
    broadcastState();
  },
  onPhaseChange: (phase) => {
    realPhase = phase;
    if (phase === 'ChampSelect' || phase === 'Lobby') {
      realLiveMatch = null;
    }
    broadcastState();
  },
  onChampSelectUpdate: (cs) => {
    realChampSelect = cs;
    broadcastState();
  },
  onEndOfGame: (record) => {
    // Merge any OCR-confirmed augments from this match if EoG payload didn't expose them
    if (record.pickedAugmentIds.length === 0 && realLiveMatch?.pickedAugmentIds.length) {
      record.pickedAugmentIds = [...realLiveMatch.pickedAugmentIds];
    }
    lastPostMatch = record;
    history = [record, ...history.filter((r) => r.id !== record.id)].slice(0, 200);
    void storage.saveHistory(history);
    broadcastState();
  },
});

const matchQueryService = new MatchQueryService(lcuService);
const chatSendService = new ChatSendService(lcuService);

const liveClientService = new LiveClientService(defaultDatabase, (connected, patchData) => {
  liveClientConnected = connected;
  if (!connected) {
    realLiveMatch = null;
  } else if (patchData) {
    simulatorActive = false;
    realLiveMatch = {
      myChampionId: patchData.myChampionId ?? realLiveMatch?.myChampionId ?? 0,
      level: patchData.level ?? realLiveMatch?.level ?? 3,
      gold: patchData.gold ?? realLiveMatch?.gold ?? 0,
      kills: patchData.kills ?? realLiveMatch?.kills ?? 0,
      deaths: patchData.deaths ?? realLiveMatch?.deaths ?? 0,
      assists: patchData.assists ?? realLiveMatch?.assists ?? 0,
      gameTimeSec: patchData.gameTimeSec ?? realLiveMatch?.gameTimeSec ?? 0,
      currentItemIds: patchData.currentItemIds ?? realLiveMatch?.currentItemIds ?? [],
      allyChampionIds: patchData.allyChampionIds ?? realLiveMatch?.allyChampionIds ?? [],
      enemyChampionIds: patchData.enemyChampionIds ?? realLiveMatch?.enemyChampionIds ?? [],
      pickedAugmentIds: realLiveMatch?.pickedAugmentIds ?? [],
      offeredAugmentIds: realLiveMatch?.offeredAugmentIds ?? [],
      lastOcrRawTexts: realLiveMatch?.lastOcrRawTexts,
      lastOcrConfidences: realLiveMatch?.lastOcrConfidences,
      lastOcrAt: realLiveMatch?.lastOcrAt,
      lastOcrStatus: realLiveMatch?.lastOcrStatus,
      lastOcrError: realLiveMatch?.lastOcrError,
    };
  }
  broadcastState();
});

app.whenReady().then(async () => {
  settings = await storage.loadSettings();
  // Auto-fit default calibration to user's actual primary display resolution unless manually customized
  if (!settings.calibration.presetName || settings.calibration.presetName === '1920 × 1080 (16:9)' || settings.calibration.presetName.startsWith('自适应')) {
    const primary = screen.getPrimaryDisplay();
    const physW = Math.round(primary.size.width * primary.scaleFactor);
    const physH = Math.round(primary.size.height * primary.scaleFactor);
    settings.calibration = computePresetCalibration(physW, physH, `自适应 (${physW}×${physH})`);
  }
  history = await storage.loadHistory(createSeedHistory(defaultDatabase));
  lastPostMatch = history[0] || null;
  // Auto-enable simulator only if non-Windows or client not yet attached so UI is immediately rich
  simulatorActive = process.platform !== 'win32';
  if (settings.customGameDir) {
    lcuService.setCustomGameDir(settings.customGameDir);
  }

  setupIpc();
  createMainWindow();
  createOverlayWindow();
  registerHotkeys();
  refreshAutoScanTimer();

  lcuService.start();
  liveClientService.start();
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  lcuService.stop();
  liveClientService.stop();
  if (autoScanTimer) clearInterval(autoScanTimer);
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
