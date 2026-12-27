import { app } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { AppSettings, PostMatchRecord } from '../../src/types/game';
import { createDefaultSettings } from '../../src/engine/simulator';

export class StorageService {
  private get settingsPath(): string {
    return path.join(app.getPath('userData'), 'hexpilot-settings.json');
  }

  private get historyPath(): string {
    return path.join(app.getPath('userData'), 'hexpilot-history.json');
  }

  async loadSettings(): Promise<AppSettings> {
    const defaults = createDefaultSettings();
    try {
      const raw = await fs.readFile(this.settingsPath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<AppSettings> & { _v?: number };
      const merged: AppSettings = {
        ...defaults,
        ...parsed,
        calibration: parsed.calibration?.slots?.length === 3
          ? parsed.calibration
          : defaults.calibration,
      };
      if (!parsed._v || parsed._v < 2) {
        merged.autoScanEnabled = true;
        merged.autoScanIntervalMs = 2500;
      }
      if (!parsed._v || parsed._v < 3) {
        merged.theme = 'light';
      }
      return merged;
    } catch {
      return defaults;
    }
  }

  async saveSettings(settings: AppSettings): Promise<void> {
    await fs.mkdir(path.dirname(this.settingsPath), { recursive: true });
    await fs.writeFile(this.settingsPath, JSON.stringify({ ...settings, _v: 3 }, null, 2), 'utf8');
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
}
