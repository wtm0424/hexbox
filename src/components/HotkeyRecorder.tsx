import React, { useEffect, useRef, useState } from 'react';
import { Keyboard, RotateCcw } from 'lucide-react';

interface Props {
  value: string;
  defaultValue: string;
  onChange: (nextAccelerator: string) => void;
  ariaLabel?: string;
}

const SPECIAL_KEY_MAP: Record<string, string> = {
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  Insert: 'Insert',
  Home: 'Home',
  End: 'End',
  Delete: 'Delete',
  Backspace: 'Backspace',
  Tab: 'Tab',
  Space: 'Space',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backquote: '`',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
};

const STANDALONE_SAFE_KEYS = new Set([
  'PageUp',
  'PageDown',
  'Insert',
  'Home',
  'End',
  'Delete',
  'F1',
  'F2',
  'F3',
  'F4',
  'F5',
  'F6',
  'F7',
  'F8',
  'F9',
  'F10',
  'F11',
  'F12',
]);

function eventToAccelerator(e: KeyboardEvent): { accelerator?: string; warning?: string } {
  const rawKey = e.key;
  if (
    rawKey === 'Control' ||
    rawKey === 'Alt' ||
    rawKey === 'Shift' ||
    rawKey === 'Meta' ||
    rawKey === 'OS'
  ) {
    return {};
  }

  let mainKey: string | null = null;
  if (/^Key[A-Z]$/.test(e.code)) {
    mainKey = e.code.slice(3);
  } else if (/^Digit[0-9]$/.test(e.code)) {
    mainKey = e.code.slice(5);
  } else if (/^F([1-9]|1[0-2])$/.test(e.code)) {
    mainKey = e.code;
  } else if (/^Numpad[0-9]$/.test(e.code)) {
    mainKey = `num${e.code.slice(6)}`;
  } else if (SPECIAL_KEY_MAP[e.code]) {
    mainKey = SPECIAL_KEY_MAP[e.code];
  } else if (SPECIAL_KEY_MAP[rawKey]) {
    mainKey = SPECIAL_KEY_MAP[rawKey];
  }

  if (!mainKey) {
    return { warning: '暂不支持该按键，请换用功能键或 Alt/Ctrl 组合键' };
  }

  const mods: string[] = [];
  if (e.ctrlKey) mods.push('Ctrl');
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey) mods.push('Shift');

  // Guard against bare letter/digit/space global shortcuts colliding with in-game skills
  if (mods.length === 0 && !STANDALONE_SAFE_KEYS.has(mainKey)) {
    return { warning: '字母/数字键需搭配 Alt 或 Ctrl（或改用 PageDown / F1~F12）' };
  }

  return { accelerator: [...mods, mainKey].join('+') };
}

export const HotkeyRecorder: React.FC<Props> = ({
  value,
  defaultValue,
  onChange,
  ariaLabel,
}) => {
  const [recording, setRecording] = useState(false);
  const [warning, setWarning] = useState<string | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!recording) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();

      if (e.key === 'Escape') {
        setRecording(false);
        setWarning(null);
        return;
      }

      const result = eventToAccelerator(e);
      if (result.warning) {
        setWarning(result.warning);
        return;
      }
      if (result.accelerator) {
        setRecording(false);
        setWarning(null);
        onChange(result.accelerator);
      }
    };

    const handleMouseDown = (e: MouseEvent) => {
      if (btnRef.current && !btnRef.current.contains(e.target as Node)) {
        setRecording(false);
        setWarning(null);
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('mousedown', handleMouseDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('mousedown', handleMouseDown, true);
    };
  }, [recording, onChange]);

  const showReset = value !== defaultValue;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
      <div className="row" style={{ gap: 6 }}>
        <button
          ref={btnRef}
          type="button"
          className={`hotkey-recorder mono ${recording ? 'recording' : ''}`}
          onClick={() => {
            setRecording((prev) => !prev);
            setWarning(null);
          }}
          aria-label={ariaLabel || '点击录制快捷键'}
          title="点击后直接按下键盘组合键，按 Esc 取消"
        >
          <Keyboard size={13} />
          <span>{recording ? '请按下按键 (Esc 取消)...' : value || defaultValue}</span>
        </button>

        {showReset && (
          <button
            type="button"
            className="btn btn-subtle btn-sm"
            style={{ padding: '4px 7px', fontSize: 11 }}
            title={`恢复默认快捷键 ${defaultValue}`}
            onClick={() => {
              setRecording(false);
              setWarning(null);
              onChange(defaultValue);
            }}
          >
            <RotateCcw size={12} />
          </button>
        )}
      </div>

      {warning && (
        <span style={{ fontSize: 11, color: 'var(--coral)', textAlign: 'right' }}>{warning}</span>
      )}
    </div>
  );
};
