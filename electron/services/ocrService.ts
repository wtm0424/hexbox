import { app, desktopCapturer, nativeImage, screen } from 'electron';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { GameDatabase } from '../../src/data/database';
import type { NormalizedRect, OcrScanResponse, OcrSlotResult } from '../../src/types/game';
import { normalizedToPixels } from '../../src/engine/calibration';
import { matchAugmentFromOcrText } from '../../src/engine/ocrMatcher';

const execFileAsync = promisify(execFile);

function resolveOcrScriptPath(): string {
  // Packaged app places unpacked scripts inside app.asar.unpacked
  const candidatePaths = [
    path.join(process.resourcesPath || '', 'app.asar.unpacked', 'electron', 'scripts', 'winrt-ocr.ps1'),
    path.join(app.getAppPath(), 'electron', 'scripts', 'winrt-ocr.ps1'),
    path.resolve(__dirname, '../electron/scripts/winrt-ocr.ps1'),
  ];
  return candidatePaths[0] && app.isPackaged ? candidatePaths[0] : candidatePaths[1];
}

export class OcrService {
  private db: GameDatabase;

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

  async scanScreenSlots(
    slots: [NormalizedRect, NormalizedRect, NormalizedRect]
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

    return this.recognizePngBuffers(buffers, start, capture.dataUrl);
  }

  async recognizeDataUrls(slotDataUrls: [string, string, string]): Promise<OcrScanResponse> {
    const start = Date.now();
    const buffers = slotDataUrls.map((url) => nativeImage.createFromDataURL(url).toPNG());
    return this.recognizePngBuffers(buffers, start);
  }

  private async recognizePngBuffers(
    buffers: Buffer[],
    startTime: number,
    previewDataUrl?: string
  ): Promise<OcrScanResponse> {
    if (process.platform !== 'win32') {
      return {
        ok: false,
        error: '当前处于非 Windows 环境，无法调用系统原生 WinRT 中文 OCR；请打包到 Windows 真机使用，或使用模拟/手动选卡测试。',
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

    try {
      for (let i = 0; i < buffers.length; i++) {
        const filePath = path.join(tmpDir, `slot_${i}.png`);
        await fs.writeFile(filePath, buffers[i]);
        tempFiles.push(filePath);
      }

      const scriptPath = resolveOcrScriptPath();
      const { stdout } = await execFileAsync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          scriptPath,
          '-ImagePaths',
          ...tempFiles,
        ],
        { timeout: 10000, windowsHide: true }
      );

      const parsed = JSON.parse((stdout || '{}').trim()) as {
        ok?: boolean;
        error?: string;
        texts?: string[];
      };

      if (!parsed.ok) {
        return {
          ok: false,
          error: parsed.error || 'WinRT OCR 执行失败',
          slots: [],
          elapsedMs: Date.now() - startTime,
          engine: 'winrt',
          capturedPreviewDataUrl: previewDataUrl,
        };
      }

      const rawTexts = Array.isArray(parsed.texts) ? parsed.texts : [];
      const slotResults: OcrSlotResult[] = [0, 1, 2].map((slotIndex) => {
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
