import { contextBridge, ipcRenderer } from 'electron';
import type {
  AppSettings,
  GamePhase,
  HexPilotAPI,
  HexPilotStateSnapshot,
  NormalizedRect,
  PostMatchRecord,
  RawGlobalStatsDataset,
} from '../src/types/game';

const api: HexPilotAPI = {
  isElectron: true,
  getState: () => ipcRenderer.invoke('hexpilot:get-state'),
  onStateUpdate: (cb: (state: HexPilotStateSnapshot) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, state: HexPilotStateSnapshot) => cb(state);
    ipcRenderer.on('hexpilot:state-updated', listener);
    return () => ipcRenderer.removeListener('hexpilot:state-updated', listener);
  },
  onToast: (cb: (message: string) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, message: string) => cb(message);
    ipcRenderer.on('hexpilot:toast', listener);
    return () => ipcRenderer.removeListener('hexpilot:toast', listener);
  },
  onGlobalStatsUpdated: (cb: (dataset: RawGlobalStatsDataset | null) => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      dataset: RawGlobalStatsDataset | null
    ) => cb(dataset);
    ipcRenderer.on('hexpilot:global-stats-updated', listener);
    return () => ipcRenderer.removeListener('hexpilot:global-stats-updated', listener);
  },
  updateSettings: (partial: Partial<AppSettings>) =>
    ipcRenderer.invoke('hexpilot:update-settings', partial),
  pickGameDirectory: () => ipcRenderer.invoke('hexpilot:pick-game-dir'),
  retryLcuConnect: () => ipcRenderer.invoke('hexpilot:retry-lcu'),
  lookupPlayerHistory: (params) => ipcRenderer.invoke('hexpilot:lookup-player-history', params),
  fetchLiveTenPlayerScout: () => ipcRenderer.invoke('hexpilot:fetch-live-scout'),
  sendChatMessages: (req) => ipcRenderer.invoke('hexpilot:send-chat-messages', req),
  setQuickChatDraft: (payload) => ipcRenderer.invoke('hexpilot:set-quick-chat-draft', payload),
  toggleOverlay: (visible?: boolean) => ipcRenderer.invoke('hexpilot:toggle-overlay', visible),
  setOverlayClickThrough: (enabled: boolean) =>
    ipcRenderer.invoke('hexpilot:set-click-through', enabled),
  openCalibrationOverlay: () => ipcRenderer.invoke('hexpilot:open-calibration'),
  closeCalibrationOverlay: () => ipcRenderer.invoke('hexpilot:close-calibration'),
  captureScreenForCalibration: () => ipcRenderer.invoke('hexpilot:capture-calibration-screen'),
  triggerOcrScan: (overrideSlots?: [NormalizedRect, NormalizedRect, NormalizedRect]) =>
    ipcRenderer.invoke('hexpilot:trigger-ocr-scan', overrideSlots),
  recognizeImageDataUrls: (slotDataUrls: [string, string, string]) =>
    ipcRenderer.invoke('hexpilot:recognize-data-urls', slotDataUrls),
  confirmPickedAugment: (augmentId: number) =>
    ipcRenderer.invoke('hexpilot:confirm-picked-augment', augmentId),
  removePickedAugment: (augmentId: number) =>
    ipcRenderer.invoke('hexpilot:remove-picked-augment', augmentId),
  setOfferedAugments: (augmentIds: number[]) =>
    ipcRenderer.invoke('hexpilot:set-offered-augments', augmentIds),
  setSimulatorMode: (enabled: boolean, phase?: GamePhase) =>
    ipcRenderer.invoke('hexpilot:set-simulator-mode', enabled, phase),
  updateSimulatorState: (patch) => ipcRenderer.invoke('hexpilot:update-simulator-state', patch),
  saveMatchRecord: (record: PostMatchRecord) =>
    ipcRenderer.invoke('hexpilot:save-match-record', record),
  syncOfficialData: () => ipcRenderer.invoke('hexpilot:sync-official-data'),
  getGlobalStatsOverride: () => ipcRenderer.invoke('hexpilot:get-global-stats-override'),
  syncGlobalStats: () => ipcRenderer.invoke('hexpilot:sync-global-stats'),
};

contextBridge.exposeInMainWorld('hexpilot', api);
