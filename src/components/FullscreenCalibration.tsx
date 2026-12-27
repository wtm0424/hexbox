import React, { useState } from 'react';
import { Check, X } from 'lucide-react';
import type { HexPilotAPI, HexPilotStateSnapshot, NormalizedRect } from '../types/game';
import { CalibrationCanvas } from './CalibrationCanvas';

interface Props {
  state: HexPilotStateSnapshot;
  bridge: HexPilotAPI;
}

export const FullscreenCalibration: React.FC<Props> = ({ state, bridge }) => {
  const [slots, setSlots] = useState<[NormalizedRect, NormalizedRect, NormalizedRect]>(
    state.settings.calibration.slots
  );

  const handleSave = async () => {
    await bridge.updateSettings({
      calibration: {
        presetName: `全屏真机校准 (${window.screen.width}×${window.screen.height})`,
        referenceWidth: window.screen.width,
        referenceHeight: window.screen.height,
        slots,
      },
    });
    await bridge.closeCalibrationOverlay();
  };

  return (
    <div className="fullscreen-calib-root">
      <div className="fullscreen-calib-toolbar">
        <div>
          <div style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--gold-bright)' }}>
            全屏可视化校准模式
          </div>
          <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
            将 3 个金色框分别拖动对准游戏画面中三张海克斯符文的中文标题行，完成后点击保存
          </div>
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
        slots={slots}
        referenceWidth={window.screen.width || 1920}
        referenceHeight={window.screen.height || 1080}
        fullscreen
        onChange={setSlots}
      />
    </div>
  );
};
