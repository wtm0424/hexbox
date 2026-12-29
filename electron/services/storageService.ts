import { app } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { AppSettings, PostMatchRecord, RawGlobalStatsDataset } from '../../src/types/game';
import { ensureCalibrationSlots4 } from '../../src/engine/calibration';
import { normalizeHorseRules } from '../../src/engine/horseEngine';
import { createDefaultSettings } from '../../src/engine/simulator';

export class StorageService {
  private get settingsPath(): string {
    return path.join(app.getPath('userData'), 'hexpilot-settings.json');
  }

  private get historyPath(): string {
    return path.join(app.getPath('userData'), 'hexpilot-history.json');
  }

  private get globalStatsPath(): string {
    return path.join(app.getPath('userData'), 'hexpilot-global-stats.json');
  }

  async loadSettings(): Promise<AppSettings> {
    const defaults = createDefaultSettings();
    try {
      const raw = await fs.readFile(this.settingsPath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<AppSettings> & { _v?: number };
      const baseCal =
        parsed.calibration?.slots?.length === 3 ? parsed.calibration : defaults.calibration;
      const hydratedCal = {
        ...baseCal,
        slots4: ensureCalibrationSlots4(baseCal),
        layoutMode: baseCal.layoutMode || 'auto',
      };
      const merged: AppSettings = {
        ...defaults,
        ...parsed,
        horseChat: {
          ...defaults.horseChat,
          ...(parsed.horseChat || {}),
        },
        horseRules: normalizeHorseRules(parsed.horseRules),
        calibration: hydratedCal,
      };
      if (!parsed._v || parsed._v < 2) {
        merged.autoScanEnabled = true;
        merged.autoScanIntervalMs = 2500;
      }
      if (!parsed._v || parsed._v < 3) {
        merged.theme = 'light';
      }
      if (!parsed._v || parsed._v < 4) {
        merged.autoScanEnabled = false;
        merged.autoScanIntervalMs = Math.max(4500, merged.autoScanIntervalMs || 4500);
        if (!merged.chatSendHotkey || merged.chatSendHotkey === 'Alt+G') {
          merged.chatSendHotkey = 'PageDown';
        }
      }
      return merged;
    } catch {
      return defaults;
    }
  }

  async saveSettings(settings: AppSettings): Promise<void> {
    await fs.mkdir(path.dirname(this.settingsPath), { recursive: true });
    await fs.writeFile(this.settingsPath, JSON.stringify({ ...settings, _v: 4 }, null, 2), 'utf8');
  }

  async loadHistory(seed: PostMatchRecord[]): Promise<PostMatchRecord[]> {
    try {
      const raw = await fs.readFile(this.historyPath, 'utf8');
      const parsed = JSON.parse(raw) as PostMatchRecord[];
      return Array.isArray(parsed) && parsed.length > 0 ? parsed : seed;
    } catch {
      return seed;
    }
  }

  async saveHistory(history: PostMatchRecord[]): Promise<void> {
    await fs.mkdir(path.dirname(this.historyPath), { recursive: true });
    await fs.writeFile(this.historyPath, JSON.stringify(history.slice(0, 200), null, 2), 'utf8');
  }

  async loadGlobalStatsOverride(): Promise<RawGlobalStatsDataset | null> {
    try {
      const raw = await fs.readFile(this.globalStatsPath, 'utf8');
      const parsed = JSON.parse(raw) as RawGlobalStatsDataset;
      if (parsed?.meta?.patch && parsed?.champions && Object.keys(parsed.champions).length >= 50) {
        return parsed;
      }
      return null;
    } catch {
      return null;
    }
  }

  async saveGlobalStatsOverride(dataset: RawGlobalStatsDataset): Promise<void> {
    await fs.mkdir(path.dirname(this.globalStatsPath), { recursive: true });
    await fs.writeFile(this.globalStatsPath, JSON.stringify(dataset), 'utf8');
  }
}
