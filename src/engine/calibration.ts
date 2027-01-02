import type {
  CalibrationConfig,
  CalibrationSlots3,
  CalibrationSlots4,
  NormalizedRect,
} from '../types/game';

/**
 * Resolution-independent KIWI 3-Pick-1 & 4-Pick-1 (Maestro Jhin / 音乐大师) card title geometry
 * derived from Riot's official KiwiAugmentSelection UI layout (reference height 1200,
 * Anchor [0.5, 1.0], IgnoreGlobalScale = true).
 *
 * In 1200p reference units:
 * - 3-card standard layout: horizontal center offsets = [-1, 0, +1] * 388
 * - 4-card Maestro layout:  horizontal center offsets = [-1.5, -0.5, +0.5, +1.5] * 384
 * - Card title box (Augment_Name): centered on card X, width ~290, Y [470..522]
 */
const REF_HEIGHT = 1200;
const CARD_STRIDE_3_REF = 388;
const CARD_STRIDE_4_REF = 384;
const TITLE_WIDTH_3_REF = 290;
const TITLE_WIDTH_4_REF = 296;
const TITLE_TOP_REF = 470;
const TITLE_HEIGHT_REF = 54;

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

export function computeThreeSlotDefaults(
  screenWidth: number,
  screenHeight: number
): CalibrationSlots3 {
  const scale = screenHeight / REF_HEIGHT;
  const centerX = screenWidth / 2;
  const boxW = TITLE_WIDTH_3_REF * scale;
  const boxH = TITLE_HEIGHT_REF * scale;
  const boxTop = TITLE_TOP_REF * scale;
  const stridePx = CARD_STRIDE_3_REF * scale;

  const makeSlot = (offsetIndex: -1 | 0 | 1): NormalizedRect => {
    const slotCenterX = centerX + offsetIndex * stridePx;
    return clampRect({
      x: (slotCenterX - boxW / 2) / screenWidth,
      y: boxTop / screenHeight,
      width: boxW / screenWidth,
      height: boxH / screenHeight,
    });
  };

  return [makeSlot(-1), makeSlot(0), makeSlot(1)];
}

export function computeFourSlotDefaults(
  screenWidth: number,
  screenHeight: number
): CalibrationSlots4 {
  const scale = screenHeight / REF_HEIGHT;
  const centerX = screenWidth / 2;
  const boxW = TITLE_WIDTH_4_REF * scale;
  const boxH = TITLE_HEIGHT_REF * scale;
  const boxTop = TITLE_TOP_REF * scale;
  const stridePx = CARD_STRIDE_4_REF * scale;

  const makeSlot = (offsetIndex: -1.5 | -0.5 | 0.5 | 1.5): NormalizedRect => {
    const slotCenterX = centerX + offsetIndex * stridePx;
    return clampRect({
      x: (slotCenterX - boxW / 2) / screenWidth,
      y: boxTop / screenHeight,
      width: boxW / screenWidth,
      height: boxH / screenHeight,
    });
  };

  return [makeSlot(-1.5), makeSlot(-0.5), makeSlot(0.5), makeSlot(1.5)];
}

export function ensureCalibrationSlots4(calibration: CalibrationConfig): CalibrationSlots4 {
  if (Array.isArray(calibration.slots4) && calibration.slots4.length === 4) {
    return calibration.slots4;
  }
  return computeFourSlotDefaults(
    calibration.referenceWidth || 1920,
    calibration.referenceHeight || 1080
  );
}

/**
 * Computes mathematically height-scaled normalized [0..1] capture regions for BOTH
 * 3-card standard & 4-card Maestro Jhin layouts across any screen aspect ratio.
 */
export function computePresetCalibration(
  screenWidth: number,
  screenHeight: number,
  presetName = '自适应预设',
  layoutMode: 'auto' | 3 | 4 = 'auto'
): CalibrationConfig {
  return {
    presetName,
    referenceWidth: screenWidth,
    referenceHeight: screenHeight,
    slots: computeThreeSlotDefaults(screenWidth, screenHeight),
    slots4: computeFourSlotDefaults(screenWidth, screenHeight),
    layoutMode,
  };
}

export function normalizedToPixels(
  rect: NormalizedRect,
  imageWidth: number,
  imageHeight: number
): { x: number; y: number; width: number; height: number } {
  const safeImgW = Math.max(1, Math.floor(imageWidth));
  const safeImgH = Math.max(1, Math.floor(imageHeight));
  const minW = Math.min(16, safeImgW);
  const minH = Math.min(12, safeImgH);
  const x = Math.min(Math.max(0, safeImgW - minW), Math.max(0, Math.round(rect.x * safeImgW)));
  const y = Math.min(Math.max(0, safeImgH - minH), Math.max(0, Math.round(rect.y * safeImgH)));
  const width = Math.max(minW, Math.min(safeImgW - x, Math.round(rect.width * safeImgW)));
  const height = Math.max(minH, Math.min(safeImgH - y, Math.round(rect.height * safeImgH)));
  return { x, y, width, height };
}
