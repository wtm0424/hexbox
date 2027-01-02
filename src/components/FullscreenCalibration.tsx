import React, { useState } from 'react';
import { Check, X } from 'lucide-react';
import { ensureCalibrationSlots4 } from '../engine/calibration';
import type {
  CalibrationSlots3,
  CalibrationSlots4,
  HexPilotAPI,
  HexPilotStateSnapshot,
  NormalizedRect,
} from '../types/game';
import { CalibrationCanvas } from './CalibrationCanvas';

interface Props {
  state: HexPilotStateSnapshot;
  bridge: HexPilotAPI;
}

export const FullscreenCalibration: React.FC<Props> = ({ state, bridge }) => {
  const [activeLayout, setActiveLayout] = useState<3 | 4>(3);
  const [slots3, setSlots3] = useState<CalibrationSlots3>(state.settings.calibration.slots);
  const [slots4, setSlots4] = useState<CalibrationSlots4>(() =>
    ensureCalibrationSlots4(state.settings.calibration)
  );

  const handleSlotsChange = (next: NormalizedRect[]) => {
    if (activeLayout === 4 && next.length === 4) {
      setSlots4(next as CalibrationSlots4);
    } else if (activeLayout === 3 && next.length === 3) {
      setSlots3(next as CalibrationSlots3);
    }
  };

  const handleSave = async () => {
    const dpr = window.devicePixelRatio || 1;
    const physW = Math.round(window.screen.width * dpr);
    const physH = Math.round(window.screen.height * dpr);
    await bridge.updateSettings({
      calibration: {
        presetName: `全屏真机校准 (${physW}×${physH})`,
        referenceWidth: physW,
        referenceHeight: physH,
        slots: slots3,
        slots4,
        layoutMode: state.settings.calibration.layoutMode || 'auto',
      },
    });
    await bridge.closeCalibrationOverlay();
  };

  return (
    <div className="fullscreen-calib-root">
      <div className="fullscreen-calib-toolbar">
        <div>
          <div style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--gold-bright)' }}>
            全屏可视化校准模式（支持三选一 / 音乐大师四选一）
          </div>
          <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
            将 {activeLayout} 个金色框分别拖动对准游戏画面中海克斯符文的中文标题行，可切换校准两套布局后一并保存
          </div>
        </div>
        <div className="segmented" aria-label="切换校准布局">
          <button
            type="button"
            className={activeLayout === 3 ? 'active' : ''}
            onClick={() => setActiveLayout(3)}
          >
            常规 3 卡
          </button>
          <button
            type="button"
            className={activeLayout === 4 ? 'active' : ''}
            onClick={() => setActiveLayout(4)}
          >
            音乐大师 4 卡
          </button>
        </div>
        <button className="btn btn-primary btn-sm" onClick={handleSave}>
          <Check size={14} />
          保存坐标并关闭
        </button>
        <button
          className="btn btn-secondary btn-sm"
          onClick={() => bridge.closeCalibrationOverlay()}
        >
          <X size={14} />
          取消
        </button>
      </div>

      <CalibrationCanvas
        slots={activeLayout === 4 ? slots4 : slots3}
        referenceWidth={window.screen.width || 1920}
        referenceHeight={window.screen.height || 1080}
        fullscreen
        onChange={handleSlotsChange}
      />
    </div>
  );
};
