import React, { useRef, useState } from 'react';
import { clampRect } from '../engine/calibration';
import type { NormalizedRect } from '../types/game';

interface Props {
  slots: [NormalizedRect, NormalizedRect, NormalizedRect];
  referenceWidth: number;
  referenceHeight: number;
  backgroundImageUrl?: string | null;
  fullscreen?: boolean;
  onChange: (nextSlots: [NormalizedRect, NormalizedRect, NormalizedRect]) => void;
}

const SLOT_TITLES = ['卡槽 1', '卡槽 2', '卡槽 3'];
const MOCK_SAMPLE_NAMES = ['暴击律动', '升级：无尽之刃', '全心为你'];

export const CalibrationCanvas: React.FC<Props> = ({
  slots,
  referenceWidth,
  referenceHeight,
  backgroundImageUrl,
  fullscreen = false,
  onChange,
}) => {
  const stageRef = useRef<HTMLDivElement>(null);
  const [activeIndex, setActiveIndex] = useState<number>(0);
  const dragRef = useRef<{
    index: number;
    mode: 'move' | 'resize';
    startClientX: number;
    startClientY: number;
    origRect: NormalizedRect;
  } | null>(null);

  const handlePointerDown = (
    e: React.PointerEvent,
    index: number,
    mode: 'move' | 'resize'
  ) => {
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setActiveIndex(index);
    dragRef.current = {
      index,
      mode,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origRect: { ...slots[index] },
    };
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    const drag = dragRef.current;
    const stage = stageRef.current;
    if (!drag || !stage) return;

    const bounds = stage.getBoundingClientRect();
    if (bounds.width <= 0 || bounds.height <= 0) return;

    const dx = (e.clientX - drag.startClientX) / bounds.width;
    const dy = (e.clientY - drag.startClientY) / bounds.height;

    const updated =
      drag.mode === 'move'
        ? clampRect({
            ...drag.origRect,
            x: drag.origRect.x + dx,
            y: drag.origRect.y + dy,
          })
        : clampRect({
            ...drag.origRect,
            width: drag.origRect.width + dx,
            height: drag.origRect.height + dy,
          });

    const next: [NormalizedRect, NormalizedRect, NormalizedRect] = [
      slots[0],
      slots[1],
      slots[2],
    ];
    next[drag.index] = updated;
    onChange(next);
  };

  const handlePointerUp = () => {
    dragRef.current = null;
  };

  const stageStyle: React.CSSProperties = fullscreen
    ? { position: 'fixed', inset: 0, width: '100vw', height: '100vh', background: 'transparent', border: 'none', borderRadius: 0 }
    : { aspectRatio: `${referenceWidth} / ${referenceHeight}` };

  // Compute Riot's exact height-scaled 1200p reference card positions so mockup matches any aspect ratio (16:9, 16:10, 21:9)
  const scale = referenceHeight / 1200;
  const mockCardW = (364 * scale) / referenceWidth;
  const mockCardH = 586 / 1200;
  const mockCardTop = 237 / 1200;
  const mockStride = (396 * scale) / referenceWidth;

  return (
    <div
      ref={stageRef}
      className="calibration-stage"
      style={stageStyle}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
    >
      {backgroundImageUrl ? (
        <img
          src={backgroundImageUrl}
          alt="游戏画面截图"
          className="calibration-bg-img"
        />
      ) : !fullscreen ? (
        <div className="mock-game-cards">
          {MOCK_SAMPLE_NAMES.map((title, idx) => {
            const offset = idx - 1;
            const leftPct = (0.5 + offset * mockStride - mockCardW / 2) * 100;
            return (
              <div
                key={idx}
                className="mock-card-frame"
                style={{
                  position: 'absolute',
                  left: `${leftPct}%`,
                  top: `${mockCardTop * 100}%`,
                  width: `${mockCardW * 100}%`,
                  height: `${mockCardH * 100}%`,
                }}
              >
                <div className="mock-card-circle" />
                <div className="mock-card-title">{title}</div>
                <div className="mock-card-lines">
                  <span />
                  <span style={{ width: '82%' }} />
                  <span style={{ width: '68%' }} />
                </div>
              </div>
            );
          })}
        </div>
      ) : null}

      {slots.map((rect, idx) => (
        <div
          key={idx}
          className={`calib-box ${activeIndex === idx ? 'active' : ''}`}
          style={{
            left: `${rect.x * 100}%`,
            top: `${rect.y * 100}%`,
            width: `${rect.width * 100}%`,
            height: `${rect.height * 100}%`,
          }}
          onPointerDown={(e) => handlePointerDown(e, idx, 'move')}
        >
          <span className="calib-label mono">{SLOT_TITLES[idx]}</span>
          <div
            className="calib-handle"
            title="拖动右下角调整识别框大小"
            onPointerDown={(e) => handlePointerDown(e, idx, 'resize')}
          />
        </div>
      ))}
    </div>
  );
};
