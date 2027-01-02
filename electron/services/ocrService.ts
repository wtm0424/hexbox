import { app, desktopCapturer, nativeImage, screen } from 'electron';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { GameDatabase } from '../../src/data/database';
import type {
  CalibrationSlots3,
  CalibrationSlots4,
  NormalizedRect,
  OcrScanResponse,
  OcrSlotResult,
} from '../../src/types/game';
import { normalizedToPixels } from '../../src/engine/calibration';
import { matchAugmentFromOcrText, selectBestOcrLayout } from '../../src/engine/ocrMatcher';

const execFileAsync = promisify(execFile);

async function resolveOcrScriptPath(): Promise<string> {
  const candidates = [
    path.join(process.resourcesPath || '', 'app.asar.unpacked', 'electron', 'scripts', 'winrt-ocr.ps1'),
    path.join(app.getAppPath().replace(/app\.asar$/i, 'app.asar.unpacked'), 'electron', 'scripts', 'winrt-ocr.ps1'),
    path.join(app.getAppPath(), 'electron', 'scripts', 'winrt-ocr.ps1'),
    path.resolve(__dirname, '../electron/scripts/winrt-ocr.ps1'),
  ];
  for (const p of candidates) {
    try {
      await fs.access(p);
      return p;
    } catch {
      // try next
    }
  }
  return candidates[0];
}

export class OcrService {
  private db: GameDatabase;
  private lastAutoFrameHash = '';

  constructor(db: GameDatabase) {
    this.db = db;
  }

  getEngineName(): 'winrt' | 'fallback' {
    return process.platform === 'win32' ? 'winrt' : 'fallback';
  }

  async capturePrimaryScreen(): Promise<{
    ok: boolean;
    dataUrl?: string;
    width?: number;
    height?: number;
    error?: string;
  }> {
    try {
      const primary = screen.getPrimaryDisplay();
      const physW = Math.round(primary.size.width * primary.scaleFactor);
      const physH = Math.round(primary.size.height * primary.scaleFactor);

      const sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: { width: physW, height: physH },
      });

      const primarySource =
        sources.find((s) => s.display_id === String(primary.id)) || sources[0];
      if (!primarySource) {
        return { ok: false, error: '未找到可用的桌面显示源。' };
      }

      const img = primarySource.thumbnail;
      const size = img.getSize();
      return {
        ok: true,
        dataUrl: img.toDataURL(),
        width: size.width,
        height: size.height,
      };
    } catch (err) {
      return {
        ok: false,
        error: `桌面截屏失败：${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  /**
   * Captures screen once and automatically detects whether 3-card (standard) or
   * 4-card (Maestro Jhin / 音乐大师) augment choices are displayed on screen.
   */
  async scanDualLayoutSlots(
    slots3: CalibrationSlots3,
    slots4: CalibrationSlots4,
    layoutMode: 'auto' | 3 | 4 = 'auto',
    isAuto = false
  ): Promise<OcrScanResponse> {
    if (layoutMode === 3) {
      const res = await this.scanScreenSlots(slots3, isAuto);
      return { ...res, detectedLayout: 3 };
    }
    if (layoutMode === 4) {
      const res = await this.scanScreenSlots(slots4, isAuto);
      return { ...res, detectedLayout: 4 };
    }

    const start = Date.now();
    const capture = await this.capturePrimaryScreen();
    if (!capture.ok || !capture.dataUrl || !capture.width || !capture.height) {
      return {
        ok: false,
        error: capture.error || '截屏失败',
        slots: [],
        elapsedMs: Date.now() - start,
        engine: this.getEngineName(),
      };
    }

    const fullImage = nativeImage.createFromDataURL(capture.dataUrl);
    const allRects: NormalizedRect[] = [...slots3, ...slots4];
    const buffers = allRects.map((rect) => {
      const px = normalizedToPixels(rect, capture.width!, capture.height!);
      return fullImage.crop(px).toPNG();
    });

    if (isAuto) {
      const hash = crypto.createHash('sha1');
      for (const b of buffers) hash.update(b);
      const digest = hash.digest('hex');
      if (digest === this.lastAutoFrameHash) {
        return {
          ok: true,
          slots: [],
          elapsedMs: Date.now() - start,
          engine: this.getEngineName(),
        };
      }
      this.lastAutoFrameHash = digest;
    }

    const combined = await this.recognizePngBuffers(buffers, start, capture.dataUrl);
    if (!combined.ok || combined.slots.length < 7) {
      return combined;
    }

    const res3 = combined.slots.slice(0, 3).map((s, idx) => ({ ...s, slotIndex: idx }));
    const res4 = combined.slots.slice(3, 7).map((s, idx) => ({ ...s, slotIndex: idx }));
    const picked = selectBestOcrLayout(res3, res4, isAuto ? 0.62 : 0.48);

    return {
      ...combined,
      slots: picked.slots,
      detectedLayout: picked.layout,
    };
  }

  async scanScreenSlots(
    slots: NormalizedRect[],
    isAuto = false
  ): Promise<OcrScanResponse> {
    const start = Date.now();
    const capture = await this.capturePrimaryScreen();
    if (!capture.ok || !capture.dataUrl || !capture.width || !capture.height) {
      return {
        ok: false,
        error: capture.error || '截屏失败',
        slots: [],
        elapsedMs: Date.now() - start,
        engine: this.getEngineName(),
      };
    }

    const fullImage = nativeImage.createFromDataURL(capture.dataUrl);
    const buffers = slots.map((rect) => {
      const px = normalizedToPixels(rect, capture.width!, capture.height!);
      return fullImage.crop(px).toPNG();
    });

    if (isAuto) {
      const hash = crypto.createHash('sha1');
      for (const b of buffers) hash.update(b);
      const digest = hash.digest('hex');
      if (digest === this.lastAutoFrameHash) {
        return {
          ok: true,
          slots: [],
          elapsedMs: Date.now() - start,
          engine: this.getEngineName(),
        };
      }
      this.lastAutoFrameHash = digest;
    }

    const res = await this.recognizePngBuffers(buffers, start, capture.dataUrl);
    return {
      ...res,
      detectedLayout: slots.length === 4 ? 4 : 3,
    };
  }

  async recognizeDataUrls(slotDataUrls: string[]): Promise<OcrScanResponse> {
    const start = Date.now();
    const buffers = slotDataUrls.map((url) => nativeImage.createFromDataURL(url).toPNG());
    const res = await this.recognizePngBuffers(buffers, start);
    return {
      ...res,
      detectedLayout: slotDataUrls.length === 4 ? 4 : 3,
    };
  }

  private async recognizePngBuffers(
    buffers: Buffer[],
    startTime: number,
    previewDataUrl?: string
  ): Promise<OcrScanResponse> {
    if (process.platform !== 'win32') {
      return {
        ok: false,
        error: '当前处于非 Windows 环境，无法调用系统原生 WinRT 中文 OCR。',
        slots: buffers.map((_, idx) => ({
          slotIndex: idx,
          rawText: '',
          matchedAugmentId: null,
          confidence: 0,
          candidates: [],
        })),
        elapsedMs: Date.now() - startTime,
        engine: 'fallback',
        capturedPreviewDataUrl: previewDataUrl,
      };
    }

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'hexpilot-ocr-'));
    const tempFiles: string[] = [];
    const outJsonPath = path.join(tmpDir, 'ocr_result.json');

    try {
      for (let i = 0; i < buffers.length; i++) {
        const filePath = path.join(tmpDir, `slot_${i}.png`);
        await fs.writeFile(filePath, buffers[i]);
        tempFiles.push(filePath);
      }

      const scriptPath = await resolveOcrScriptPath();
      await execFileAsync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          scriptPath,
          '-ImagePathsPipe',
          tempFiles.join('|'),
          '-OutputJsonPath',
          outJsonPath,
        ],
        { timeout: 14000, windowsHide: true }
      );

      const rawJson = await fs.readFile(outJsonPath, 'utf8');
      const parsed = JSON.parse(rawJson.replace(/^\uFEFF/, '').trim()) as {
        ok?: boolean;
        errorCode?: string;
        error?: string;
        texts?: string[] | string;
      };

      if (!parsed.ok) {
        const friendlyError =
          parsed.errorCode === 'OCR_ENGINE_UNAVAILABLE'
            ? 'Windows 离线 OCR 引擎不可用，请在系统「设置 → 时间和语言 → 语言」中确认已安装中文(简体)语言功能。'
            : parsed.error || 'WinRT OCR 执行失败';
        return {
          ok: false,
          error: friendlyError,
          slots: [],
          elapsedMs: Date.now() - startTime,
          engine: 'winrt',
          capturedPreviewDataUrl: previewDataUrl,
        };
      }

      const rawTexts = Array.isArray(parsed.texts)
        ? parsed.texts
        : typeof parsed.texts === 'string'
          ? [parsed.texts]
          : [];

      const slotResults: OcrSlotResult[] = buffers.map((_, slotIndex) => {
        const rawText = rawTexts[slotIndex] || '';
        const match = matchAugmentFromOcrText(rawText, this.db.augments);
        return {
          slotIndex,
          rawText,
          matchedAugmentId: match.best?.augment.id ?? null,
          confidence: match.best?.confidence ?? 0,
          candidates: match.candidates.map((c) => ({
            augmentId: c.augment.id,
            name: c.augment.name,
            confidence: c.confidence,
          })),
        };
      });

      return {
        ok: true,
        slots: slotResults,
        elapsedMs: Date.now() - startTime,
        engine: 'winrt',
        capturedPreviewDataUrl: previewDataUrl,
      };
    } catch (err) {
      return {
        ok: false,
        error: `OCR 识别异常：${err instanceof Error ? err.message : String(err)}`,
        slots: [],
        elapsedMs: Date.now() - startTime,
        engine: 'winrt',
        capturedPreviewDataUrl: previewDataUrl,
      };
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}
