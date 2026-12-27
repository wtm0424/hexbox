import type { CalibrationConfig, NormalizedRect } from '../types/game';

/**
 * Resolution-independent KIWI 3-Pick-1 card title geometry derived directly
 * from Riot's official KiwiAugmentSelection UI layout (reference height 1200,
 * Anchor [0.5, 1.0], IgnoreGlobalScale = true).
 *
 * In 1200p reference units:
 * - Center card X: [618, 982] (width 364, center 800)
 * - Card title box (Augment_Name): X offset from card center = [-144, +144] (width 288)
 * - Card title Y: [498, 531] (padded slightly to [488, 542] for crisp Chinese OCR)
 * - Horizontal card center-to-center stride: ~396 units
 */
const REF_HEIGHT = 1200;
const CARD_STRIDE_REF = 388;
const TITLE_WIDTH_REF = 290;
const TITLE_TOP_REF = 470;
const TITLE_HEIGHT_REF = 52;

export interface ResolutionPreset {
  id: string;
  label: string;
  width: number;
  height: number;
  aspectNote: string;
}

export const RESOLUTION_PRESETS: ResolutionPreset[] = [
  { id: '1080p', label: '1920 × 1080 (16:9)', width: 1920, height: 1080, aspectNote: '常见 1080p' },
  { id: '2k', label: '2560 × 1440 (16:9)', width: 2560, height: 1440, aspectNote: '常见 2K' },
  { id: '4k', label: '3840 × 2160 (16:9)', width: 3840, height: 2160, aspectNote: '4K 超清' },
  { id: '16x10', label: '2560 × 1600 (16:10)', width: 2560, height: 1600, aspectNote: '游戏本 16:10' },
  { id: 'ultrawide', label: '3440 × 1440 (21:9)', width: 3440, height: 1440, aspectNote: '带鱼屏 21:9' },
  { id: 'uw1080', label: '2560 × 1080 (21:9)', width: 2560, height: 1080, aspectNote: '带鱼屏 1080p' },
];

export function clampRect(rect: NormalizedRect): NormalizedRect {
  const width = Math.min(0.45, Math.max(0.04, rect.width));
  const height = Math.min(0.25, Math.max(0.02, rect.height));
  const x = Math.min(1 - width, Math.max(0, rect.x));
  const y = Math.min(1 - height, Math.max(0, rect.y));
  return {
    x: Number(x.toFixed(4)),
    y: Number(y.toFixed(4)),
    width: Number(width.toFixed(4)),
    height: Number(height.toFixed(4)),
  };
}

/**
 * Computes mathematically height-scaled normalized [0..1] capture regions for any screen aspect ratio.
 */
export function computePresetCalibration(
  screenWidth: number,
  screenHeight: number,
  presetName = '自适应预设'
): CalibrationConfig {
  const scale = screenHeight / REF_HEIGHT;
  const centerX = screenWidth / 2;
  const boxW = TITLE_WIDTH_REF * scale;
  const boxH = TITLE_HEIGHT_REF * scale;
  const boxTop = TITLE_TOP_REF * scale;
  const stridePx = CARD_STRIDE_REF * scale;

  const makeSlot = (offsetIndex: -1 | 0 | 1): NormalizedRect => {
    const slotCenterX = centerX + offsetIndex * stridePx;
    return clampRect({
      x: (slotCenterX - boxW / 2) / screenWidth,
      y: boxTop / screenHeight,
      width: boxW / screenWidth,
      height: boxH / screenHeight,
    });
  };

  return {
    presetName,
    referenceWidth: screenWidth,
    referenceHeight: screenHeight,
    slots: [makeSlot(-1), makeSlot(0), makeSlot(1)],
  };
}

export function normalizedToPixels(
  rect: NormalizedRect,
  imageWidth: number,
  imageHeight: number
): { x: number; y: number; width: number; height: number } {
  const x = Math.max(0, Math.round(rect.x * imageWidth));
  const y = Math.max(0, Math.round(rect.y * imageHeight));
  const width = Math.max(16, Math.min(imageWidth - x, Math.round(rect.width * imageWidth)));
  const height = Math.max(12, Math.min(imageHeight - y, Math.round(rect.height * imageHeight)));
  return { x, y, width, height };
}
