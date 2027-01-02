import {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  screen,
  shell,
  Tray,
} from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import {
  createDatabaseWithGlobalStats,
  defaultDatabase,
  type GameDatabase,
} from '../src/data/database';
import {
  computePresetCalibration,
  ensureCalibrationSlots4,
} from '../src/engine/calibration';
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
  AppUpdateState,
  ChampSelectState,
  ChatSendRequest,
  GamePhase,
  HexPilotStateSnapshot,
  LiveMatchState,
  NormalizedRect,
  OcrScanResponse,
  PostMatchRecord,
  RawGlobalStatsDataset,
} from '../src/types/game';
import {
  buildChampSelectRosterKey,
  buildHorseChatLines,
  evaluateHorseMatchup,
  normalizeHorseRules,
  selectFreshHorseInputs,
} from '../src/engine/horseEngine';
import {
  AppUpdateService,
  computeFileSha256,
  isAllowedExternalReleaseUrl,
} from './services/appUpdateService';
import { ChatSendService } from './services/chatSendService';
import {
  fetchLatestGlobalStatsFromMirrors,
  isGlobalStatsOverrideCompatibleAndNewer,
} from './services/globalStatsSyncService';
import { LcuService } from './services/lcuService';
import { LiveClientService } from './services/liveClientService';
import { OcrService } from './services/ocrService';
import { MatchQueryService } from './services/sgpService';
import { StorageService } from './services/storageService';

const isDev = !app.isPackaged && Boolean(process.env.VITE_DEV_SERVER_URL || process.env.NODE_ENV === 'development');
const DEV_URL = process.env.VITE_DEV_SERVER_URL || 'http://127.0.0.1:5173';
const START_MINIMIZED = process.argv.includes('--minimized');

let mainWindow: BrowserWindow | null = null;
let overlayWindow: BrowserWindow | null = null;
let calibrationWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;
let trayHintShown = false;

const storage = new StorageService();
let activeGlobalStatsOverride: RawGlobalStatsDataset | null = null;
let activeDatabase: GameDatabase = defaultDatabase;
const ocrService = new OcrService(defaultDatabase);
let appUpdateService: AppUpdateService | null = null;
let startupUpdateTimer: NodeJS.Timeout | null = null;

let settings: AppSettings = createDefaultSettings();
let history: PostMatchRecord[] = createSeedHistory(defaultDatabase);
let lcuConnected = false;
let lcuClientPath: string | undefined;
let lcuDiagnostic: string | undefined = '正在扫描国服英雄联盟客户端...';
let liveClientConnected = false;
let realPhase: GamePhase = 'Disconnected';
let realChampSelect: ChampSelectState | null = null;
let realLiveMatch: LiveMatchState | null = null;
let lastChampSelectRosterKey = '';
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
  refreshTrayMenu();
}

function broadcastGlobalStats(dataset: RawGlobalStatsDataset | null): void {
  for (const win of [mainWindow, overlayWindow, calibrationWindow]) {
    if (win && !win.isDestroyed()) {
      win.webContents.send('hexpilot:global-stats-updated', dataset);
    }
  }
}

function broadcastAppUpdate(update: AppUpdateState): void {
  for (const win of [mainWindow, overlayWindow]) {
    if (win && !win.isDestroyed()) {
      win.webContents.send('hexpilot:app-update-state', update);
    }
  }
}

function getAppUpdateService(): AppUpdateService {
  if (!appUpdateService) {
    let fallbackDownloadsDir: string | undefined;
    try {
      fallbackDownloadsDir = app.getPath('downloads');
    } catch {
      fallbackDownloadsDir = undefined;
    }
    appUpdateService = new AppUpdateService({
      currentVersion: app.getVersion(),
      fallbackDownloadsDir,
      onStateChange: (next) => {
        broadcastAppUpdate(next);
      },
    });
  }
  return appUpdateService;
}

function broadcastToast(message: string): void {
  if (!message) return;
  for (const win of [mainWindow, overlayWindow]) {
    if (win && !win.isDestroyed()) {
      win.webContents.send('hexpilot:toast', message);
    }
  }
}

function applyLoginItemSettings(enabled: boolean): void {
  if (!app.isPackaged) return;
  if (process.platform !== 'win32' && process.platform !== 'darwin') return;
  try {
    app.setLoginItemSettings({
      openAtLogin: enabled,
      path: process.execPath,
      args: enabled ? ['--minimized'] : [],
    });
  } catch {
    // Ignore restricted OS policies
  }
}

function getWindowUrl(hashRoute: string): string {
  if (isDev) {
    return `${DEV_URL}/#${hashRoute}`;
  }
  const indexPath = path.join(__dirname, '../dist/index.html');
  return `file://${indexPath}#${hashRoute}`;
}

function resolveTrayIcon(): Electron.NativeImage {
  const candidates = [
    path.join(process.resourcesPath || '', 'app.asar.unpacked', 'build', 'icon.png'),
    path.join(app.getAppPath(), 'build', 'icon.png'),
    path.join(__dirname, '../build/icon.png'),
  ];
  for (const p of candidates) {
    try {
      if (p && fs.existsSync(p)) {
        const img = nativeImage.createFromPath(p);
        if (!img.isEmpty()) return img.resize({ width: 16, height: 16 });
      }
    } catch {
      // Try next path
    }
  }
  return nativeImage.createEmpty();
}

function showOrFocusMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow(true);
    return;
  }
  if (!mainWindow.isVisible()) {
    mainWindow.show();
  }
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  mainWindow.focus();
}

function refreshTrayMenu(): void {
  if (!tray) return;
  try {
    const statusLabel = liveClientConnected
      ? '状态：2999 实时对局中'
      : lcuConnected
        ? '状态：已连接国服 WeGame'
        : '状态：待机监听国服客户端';
    tray.setToolTip(`HexPilot · ${statusLabel}`);
    const contextMenu = Menu.buildFromTemplate([
      { label: statusLabel, enabled: false },
      { type: 'separator' },
      {
        label: '显示主窗口',
        click: showOrFocusMainWindow,
      },
      {
        label: settings.overlayVisible ? '隐藏桌面悬浮窗' : '显示桌面悬浮窗',
        click: () => {
          settings.overlayVisible = !settings.overlayVisible;
          if (!overlayWindow || overlayWindow.isDestroyed()) {
            createOverlayWindow();
          }
          if (overlayWindow && !overlayWindow.isDestroyed()) {
            if (settings.overlayVisible) overlayWindow.showInactive();
            else overlayWindow.hide();
          }
          void storage.saveSettings(settings);
          broadcastState();
        },
      },
      {
        label: '检查软件更新',
        click: () => {
          showOrFocusMainWindow();
          void getAppUpdateService()
            .checkForUpdates({ silent: false })
            .then((res) => {
              if (res.message) broadcastToast(res.message);
            });
        },
      },
      {
        label: '关闭时最小化到托盘',
        type: 'checkbox',
        checked: Boolean(settings.minimizeToTray),
        click: (menuItem) => {
          settings.minimizeToTray = Boolean(menuItem.checked);
          void storage.saveSettings(settings);
          broadcastState();
        },
      },
      { type: 'separator' },
      {
        label: '退出 HexPilot',
        click: () => {
          isQuitting = true;
          app.quit();
        },
      },
    ]);
    tray.setContextMenu(contextMenu);
  } catch {
    // ignore tray update errors
  }
}

function createTray(): void {
  if (tray) return;
  try {
    const icon = resolveTrayIcon();
    tray = new Tray(icon);
    refreshTrayMenu();
    tray.on('double-click', showOrFocusMainWindow);
    tray.on('click', showOrFocusMainWindow);
  } catch {
    tray = null;
  }
}

function maybeAutoShowOverlay(): void {
  if (!settings.autoShowOverlayOnMatch) return;
  if (!overlayWindow || overlayWindow.isDestroyed()) {
    createOverlayWindow();
  }
  if (overlayWindow && !overlayWindow.isDestroyed() && !overlayWindow.isVisible()) {
    overlayWindow.showInactive();
    if (!settings.overlayVisible) {
      settings.overlayVisible = true;
      void storage.saveSettings(settings);
    }
  }
}

function createMainWindow(forceShow = false): void {
  const startHidden = !forceShow && START_MINIMIZED && settings.minimizeToTray;
  mainWindow = new BrowserWindow({
    width: 1260,
    height: 820,
    minWidth: 980,
    minHeight: 680,
    show: !startHidden,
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
  mainWindow.on('close', (evt) => {
    if (!isQuitting && settings.minimizeToTray && tray) {
      evt.preventDefault();
      mainWindow?.hide();
      if (!trayHintShown && process.platform === 'win32') {
        trayHintShown = true;
        try {
          tray.displayBalloon({
            title: 'HexPilot 已最小化到托盘',
            content: '仍在后台低占用监听国服 WeGame 选人与对局；右键托盘图标可彻底退出。',
          });
        } catch {
          // ignore if OS notifications disabled
        }
      }
    }
  });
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
  overrideSlots?: NormalizedRect[],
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
    // In simulator mode (without explicit calibration overrideSlots), roll 3 or 4 fresh augments directly
    // so the "模拟抽取三选一" button in Electron works identically to browser preview mode.
    if (simulatorActive && (!overrideSlots || overrideSlots.length === 0)) {
      const rarities: Array<'silver' | 'gold' | 'prismatic'> = ['silver', 'gold', 'prismatic'];
      const pickedSet = new Set(simLiveMatch.pickedAugmentIds);
      const chosenRarity = rarities[Math.floor(Math.random() * rarities.length)];
      const pool = activeDatabase.augments.filter(
        (a) => a.rarity === chosenRarity && !pickedSet.has(a.id)
      );
      const fallbackPool =
        pool.length >= 3
          ? pool
          : activeDatabase.augments.filter((a) => !pickedSet.has(a.id));
      const shuffled = [...fallbackPool].sort(() => Math.random() - 0.5);
      const cardCount: 3 | 4 =
        settings.calibration.layoutMode === 4
          ? 4
          : settings.calibration.layoutMode === 3
            ? 3
            : Math.random() < 0.35
              ? 4
              : 3;
      const rolled = shuffled.slice(0, cardCount);
      const matchedIds = rolled.map((a) => a.id);
      const rawTexts = rolled.map((a) => a.name);
      const confidences = rolled.map(() => 0.99);
      const layoutTag = cardCount === 4 ? '（四选一）' : '';

      simLiveMatch = {
        ...simLiveMatch,
        offeredAugmentIds: matchedIds,
        lastOcrRawTexts: rawTexts,
        lastOcrConfidences: confidences,
        lastOcrAt: new Date().toISOString(),
        lastOcrStatus: `模拟抽取 ${matchedIds.length}/${cardCount} 张海克斯符文${layoutTag}`,
        lastOcrError: undefined,
      };
      broadcastState();
      return {
        ok: true,
        elapsedMs: 12,
        engine: 'simulator',
        detectedLayout: cardCount,
        slots: rolled.map((a, idx) => ({
          slotIndex: idx,
          rawText: a.name,
          matchedAugmentId: a.id,
          confidence: 0.99,
          candidates: [{ augmentId: a.id, name: a.name, confidence: 0.99 }],
        })),
      };
    }

    const res =
      overrideSlots && overrideSlots.length > 0
        ? await ocrService.scanScreenSlots(overrideSlots, isAuto)
        : await ocrService.scanDualLayoutSlots(
            settings.calibration.slots,
            ensureCalibrationSlots4(settings.calibration),
            settings.calibration.layoutMode || 'auto',
            isAuto
          );
    const target = simulatorActive ? simLiveMatch : realLiveMatch;

    if (res.ok) {
      const confidentSlots = res.slots.filter(
        (s) => s.matchedAugmentId !== null && s.confidence >= (isAuto ? 0.62 : 0.48)
      );
      // Deduplicate identical augment matches across slots, keeping the highest confidence per ID
      const bestByAugId = new Map<number, { id: number; confidence: number; order: number }>();
      confidentSlots.forEach((s, idx) => {
        const id = s.matchedAugmentId;
        if (id === null) return;
        const prev = bestByAugId.get(id);
        if (!prev || s.confidence > prev.confidence) {
          bestByAugId.set(id, { id, confidence: s.confidence, order: prev ? prev.order : idx });
        }
      });
      const deduped = Array.from(bestByAugId.values()).sort((a, b) => a.order - b.order);
      const matchedIds = deduped.map((d) => d.id);
      const rawTexts = res.slots.map((s) => s.rawText);
      const confidences = deduped.map((d) => d.confidence);
      const totalSlots = res.detectedLayout || (res.slots.length === 4 ? 4 : 3);
      const layoutTag = totalSlots === 4 ? '（四选一）' : '';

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
          target.lastOcrStatus = `已识别 ${matchedIds.length}/${totalSlots} 张海克斯符文${layoutTag} (${res.elapsedMs}ms)`;
          target.lastOcrError = undefined;
        } else {
          realLiveMatch = {
            myChampionId: realChampSelect?.myChampionId || 0,
            level: 3,
            gold: 1400,
            kills: 0,
            deaths: 0,
            assists: 0,
            gameTimeSec: 0,
            currentItemIds: [],
            allyChampionIds: realChampSelect?.allyChampionIds ? [...realChampSelect.allyChampionIds] : [],
            enemyChampionIds: [],
            pickedAugmentIds: [],
            offeredAugmentIds: matchedIds,
            lastOcrRawTexts: rawTexts,
            lastOcrConfidences: confidences,
            lastOcrAt: new Date().toISOString(),
            lastOcrStatus: `已识别 ${matchedIds.length}/${totalSlots} 张海克斯符文${layoutTag} (${res.elapsedMs}ms)`,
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
          ? `未匹配到海克斯名称（读到文字：「${joinedRaw}」），可到「屏幕校准」微调 3卡/4卡 框位置`
          : '未在识别框内读到文字：请确认当前屏幕正显示三选一/四选一界面，且游戏处于「无边框」模式';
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
  const snapshot = getStateSnapshot();
  const activePhase = snapshot.connection.phase;
  let lines = quickChatDraft.lines;
  if (lines.length === 0) {
    const scout =
      simulatorActive && !lcuConnected
        ? createDemoLiveScout(activeDatabase)
        : await matchQueryService.fetchLiveTenPlayerScout({ phase: activePhase });
    const freshInputs = selectFreshHorseInputs({
      phase: activePhase,
      liveScout: scout.ok ? scout : null,
      champSelectTeammates: snapshot.champSelect?.teammates,
    });
    if (freshInputs.allies.length > 0 || freshInputs.enemies.length > 0) {
      const rules = normalizeHorseRules(settings.horseRules);
      const report = evaluateHorseMatchup({
        allies: freshInputs.allies,
        enemies: freshInputs.enemies,
        db: activeDatabase,
        rules,
      });
      const prefs = settings.horseChat || createDefaultSettings().horseChat;
      lines = buildHorseChatLines(report, {
        scope: prefs.scope,
        detail: prefs.detail,
        anonymous: prefs.anonymous,
        polite: prefs.polite,
        rules,
      });
    }
  }
  if (lines.length === 0) {
    broadcastToast('暂无可播报的敌我马匹战力数据');
    return;
  }
  const res = await chatSendService.sendMessages(
    {
      lines,
      mode: 'auto',
      allChat: false,
      focusGame: false,
    },
    activePhase,
    settings.strictReadOnlyMode
  );
  broadcastToast(res.message || res.error || '已处理播报文案');
}

function refreshAutoScanTimer(): void {
  if (autoScanTimer) {
    clearInterval(autoScanTimer);
    autoScanTimer = null;
  }
  if (settings.autoScanEnabled && !settings.strictReadOnlyMode) {
    autoScanTimer = setInterval(() => {
      if (!simulatorActive && liveClientConnected) {
        void performOcrScan(undefined, true);
      }
    }, Math.max(4500, settings.autoScanIntervalMs));
  }
}

let globalStatsSyncInFlight = false;

function setupIpc(): void {
  ipcMain.handle('hexpilot:get-state', () => getStateSnapshot());

  ipcMain.handle('hexpilot:update-settings', async (_evt, partial: Partial<AppSettings>) => {
    const mergedHorseChat = partial.horseChat
      ? {
          ...(settings.horseChat || createDefaultSettings().horseChat),
          ...partial.horseChat,
        }
      : settings.horseChat || createDefaultSettings().horseChat;

    const mergedHorseRules = partial.horseRules
      ? normalizeHorseRules(partial.horseRules)
      : normalizeHorseRules(settings.horseRules);

    const nextCalibrationBase = partial.calibration ?? settings.calibration;
    const nextCalibration = {
      ...nextCalibrationBase,
      slots4: ensureCalibrationSlots4(nextCalibrationBase),
      layoutMode: nextCalibrationBase.layoutMode || 'auto',
    };

    settings = {
      ...settings,
      ...partial,
      calibration: nextCalibration,
      horseChat: mergedHorseChat,
      horseRules: mergedHorseRules,
      autoScanIntervalMs: Math.max(
        4500,
        partial.autoScanIntervalMs ?? settings.autoScanIntervalMs ?? 4500
      ),
    };
    if (settings.strictReadOnlyMode) {
      settings.autoScanEnabled = false;
    }
    await storage.saveSettings(settings);

    if (partial.launchAtStartup !== undefined) {
      applyLoginItemSettings(Boolean(settings.launchAtStartup));
    }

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
        return createDemoPlayerLookup(activeDatabase, params?.query, Boolean(params?.mayhemOnly));
      }
      return matchQueryService.lookupPlayerHistory(params || {});
    }
  );

  ipcMain.handle(
    'hexpilot:fetch-live-scout',
    async (_evt, opts?: { force?: boolean }) => {
      if (simulatorActive && !lcuConnected) {
        return createDemoLiveScout(activeDatabase);
      }
      return matchQueryService.fetchLiveTenPlayerScout({
        phase: getStateSnapshot().connection.phase,
        force: Boolean(opts?.force),
      });
    }
  );

  ipcMain.handle('hexpilot:send-chat-messages', async (_evt, req: ChatSendRequest) => {
    return chatSendService.sendMessages(
      req,
      getStateSnapshot().connection.phase,
      settings.strictReadOnlyMode
    );
  });

  ipcMain.handle(
    'hexpilot:set-quick-chat-draft',
    (_evt, payload: { lines: string[] }) => {
      quickChatDraft = {
        lines: Array.isArray(payload?.lines)
          ? payload.lines.map((l) => String(l || '').trim()).filter(Boolean).slice(0, 4)
          : [],
        allChat: false,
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
    (_evt, overrideSlots?: NormalizedRect[]) =>
      performOcrScan(overrideSlots)
  );

  ipcMain.handle('hexpilot:recognize-data-urls', (_evt, slotDataUrls: string[]) =>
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
        myChampionId: realChampSelect?.myChampionId || 0,
        level: 3,
        gold: 1400,
        kills: 0,
        deaths: 0,
        assists: 0,
        gameTimeSec: 0,
        currentItemIds: [],
        allyChampionIds: realChampSelect?.allyChampionIds ? [...realChampSelect.allyChampionIds] : [],
        enemyChampionIds: [],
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
      meta: activeDatabase.meta,
    };
  });

  ipcMain.handle('hexpilot:get-global-stats-override', () => activeGlobalStatsOverride);

  ipcMain.handle('hexpilot:sync-global-stats', async () => {
    if (globalStatsSyncInFlight) {
      return {
        ok: false,
        message: '正在同步最新国服胜率快照，请稍候...',
        error: '同步中',
      };
    }
    globalStatsSyncInFlight = true;
    try {
      const curMeta = activeDatabase.globalStatsMeta;
      const res = await fetchLatestGlobalStatsFromMirrors(
        curMeta?.seq || 0,
        curMeta?.patch || ''
      );
      if (res.ok && res.dataset && res.isNewer) {
        activeGlobalStatsOverride = res.dataset;
        activeDatabase = createDatabaseWithGlobalStats(res.dataset);
        await storage.saveGlobalStatsOverride(res.dataset);
        broadcastGlobalStats(res.dataset);
      }
      return res;
    } finally {
      globalStatsSyncInFlight = false;
    }
  });

  ipcMain.handle('hexpilot:get-app-update-state', () => getAppUpdateService().getState());

  ipcMain.handle(
    'hexpilot:check-app-update',
    async (_evt, opts?: { silent?: boolean }) => getAppUpdateService().checkForUpdates(opts)
  );

  ipcMain.handle('hexpilot:download-app-update', async () => getAppUpdateService().downloadUpdate());

  ipcMain.handle('hexpilot:cancel-app-update', () => getAppUpdateService().cancelDownload());

  ipcMain.handle('hexpilot:install-app-update', async () => {
    const updater = getAppUpdateService();
    const cur = updater.getState();
    const filePath = cur.downloadedFilePath;
    if (cur.status !== 'downloaded' || !filePath || !cur.assetSha256) {
      return { ok: false, error: '尚未下载完成已校验的新版本安装包' };
    }
    if (!fs.existsSync(filePath)) {
      return { ok: false, error: '已下载的安装文件不存在，请重新点击下载' };
    }
    try {
      // Defense-in-depth: re-verify SHA-256 right before launching the executable
      const actualHash = await computeFileSha256(filePath);
      if (actualHash !== cur.assetSha256) {
        return { ok: false, error: '安装前 SHA-256 复验未通过，已拒绝启动，请重新下载' };
      }
      const openErr = await shell.openPath(filePath);
      if (openErr) {
        return { ok: false, error: `无法启动安装包：${openErr}` };
      }
      isQuitting = true;
      broadcastToast(
        cur.distribution === 'portable'
          ? '已启动新版便携端，正在自动退出旧版...'
          : '已启动新版安装向导，正在自动退出旧版以完成覆盖安装...'
      );
      setTimeout(() => {
        app.quit();
      }, 650);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  ipcMain.handle('hexpilot:open-app-update-folder', async () => {
    const cur = getAppUpdateService().getState();
    if (!cur.downloadedFilePath || !fs.existsSync(cur.downloadedFilePath)) {
      return { ok: false, error: '本地暂无已下载的更新文件' };
    }
    shell.showItemInFolder(cur.downloadedFilePath);
    return { ok: true };
  });

  ipcMain.handle('hexpilot:open-external-url', async (_evt, url: string) => {
    if (!isAllowedExternalReleaseUrl(url)) {
      return { ok: false, error: '仅允许打开官方 GitHub 仓库与 Releases 页面' };
    }
    await shell.openExternal(url);
    return { ok: true };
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
    const prevPhase = realPhase;
    realPhase = phase;
    if (phase === 'ChampSelect' || phase === 'Lobby') {
      realLiveMatch = null;
    }
    if (phase !== 'ChampSelect') {
      realChampSelect = null;
      lastChampSelectRosterKey = '';
    }
    if (phase !== prevPhase) {
      quickChatDraft = { lines: [], allChat: false };
      matchQueryService.resetScoutCache({
        clearPlayerHistory:
          prevPhase === 'InProgress' ||
          phase === 'EndOfGame' ||
          phase === 'Lobby' ||
          phase === 'Idle',
      });
      if (phase === 'ChampSelect' || phase === 'InProgress') {
        maybeAutoShowOverlay();
      }
    }
    broadcastState();
  },
  onChampSelectUpdate: (cs) => {
    const nextRosterKey = buildChampSelectRosterKey(cs?.teammates);
    if (nextRosterKey && lastChampSelectRosterKey && nextRosterKey !== lastChampSelectRosterKey) {
      // Back-to-back ChampSelect (e.g. dodged lobby -> instant new queue) without a Lobby phase poll in between
      quickChatDraft = { lines: [], allChat: false };
      matchQueryService.resetScoutCache({ clearPlayerHistory: true });
    }
    if (nextRosterKey) {
      lastChampSelectRosterKey = nextRosterKey;
    } else if (!cs) {
      lastChampSelectRosterKey = '';
    }
    realChampSelect = cs;
    broadcastState();
  },
  onEndOfGame: (record) => {
    // Merge any OCR-confirmed augments from this match if EoG payload didn't expose them
    if (record.pickedAugmentIds.length === 0 && realLiveMatch?.pickedAugmentIds.length) {
      record.pickedAugmentIds = [...realLiveMatch.pickedAugmentIds];
    }
    matchQueryService.resetScoutCache({ clearPlayerHistory: true });
    quickChatDraft = { lines: [], allChat: false };
    lastPostMatch = record;
    history = [record, ...history.filter((r) => r.id !== record.id)].slice(0, 200);
    void storage.saveHistory(history);
    broadcastState();
  },
});

const matchQueryService = new MatchQueryService(lcuService);
const chatSendService = new ChatSendService(lcuService);

const liveClientService = new LiveClientService(defaultDatabase, (connected, patchData) => {
  const wasConnected = liveClientConnected;
  liveClientConnected = connected;
  if (!connected) {
    realLiveMatch = null;
    if (wasConnected) {
      matchQueryService.resetScoutCache({ clearPlayerHistory: true });
      quickChatDraft = { lines: [], allChat: false };
    }
  } else if (patchData) {
    simulatorActive = false;
    if (!wasConnected) {
      matchQueryService.resetScoutCache();
      quickChatDraft = { lines: [], allChat: false };
      maybeAutoShowOverlay();
    }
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

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    showOrFocusMainWindow();
  });

  app.whenReady().then(async () => {
    settings = await storage.loadSettings();
    if (settings.strictReadOnlyMode) {
      settings.autoScanEnabled = false;
    }

    // Load cached online global win-rate snapshot ONLY if it matches v1.7+ schema and is strictly newer than bundled
    const cachedOverride = await storage.loadGlobalStatsOverride();
    if (
      cachedOverride &&
      isGlobalStatsOverrideCompatibleAndNewer(cachedOverride, defaultDatabase.globalStatsMeta)
    ) {
      activeGlobalStatsOverride = cachedOverride;
      activeDatabase = createDatabaseWithGlobalStats(cachedOverride);
    }

    // Auto-fit default calibration to user's actual primary display resolution unless manually customized
    if (
      !settings.calibration.presetName ||
      settings.calibration.presetName === '1920 × 1080 (16:9)' ||
      settings.calibration.presetName.startsWith('自适应')
    ) {
      const primary = screen.getPrimaryDisplay();
      const physW = Math.round(primary.size.width * primary.scaleFactor);
      const physH = Math.round(primary.size.height * primary.scaleFactor);
      settings.calibration = computePresetCalibration(
        physW,
        physH,
        `自适应 (${physW}×${physH})`,
        settings.calibration.layoutMode || 'auto'
      );
    }

    history = await storage.loadHistory(createSeedHistory(activeDatabase));
    lastPostMatch = history[0] || null;
    // Auto-enable simulator only if non-Windows or client not yet attached so UI is immediately rich
    simulatorActive = process.platform !== 'win32';
    if (settings.customGameDir) {
      lcuService.setCustomGameDir(settings.customGameDir);
    }

    applyLoginItemSettings(Boolean(settings.launchAtStartup));

    getAppUpdateService();
    setupIpc();
    createTray();
    createMainWindow();
    createOverlayWindow();
    registerHotkeys();
    refreshAutoScanTimer();

    lcuService.start();
    liveClientService.start();

    // Non-blocking silent update check 8 seconds after startup (never delays launch)
    if (settings.autoCheckAppUpdate !== false) {
      startupUpdateTimer = setTimeout(() => {
        startupUpdateTimer = null;
        void getAppUpdateService().checkForUpdates({ silent: true });
      }, 8_000);
    }
  });
}

app.on('before-quit', () => {
  isQuitting = true;
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  lcuService.stop();
  liveClientService.stop();
  if (autoScanTimer) clearInterval(autoScanTimer);
  if (startupUpdateTimer) {
    clearTimeout(startupUpdateTimer);
    startupUpdateTimer = null;
  }
  appUpdateService?.cancelDownload();
  if (tray) {
    tray.destroy();
    tray = null;
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && !settings.minimizeToTray) {
    app.quit();
  }
});
