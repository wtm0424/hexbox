import React, { useMemo, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Crosshair,
  Database,
  FolderOpen,
  Maximize2,
  RefreshCw,
  RotateCcw,
  Sliders,
  Upload,
} from 'lucide-react';
import type { GameDatabase } from '../data/database';
import {
  computePresetCalibration,
  normalizedToPixels,
  RESOLUTION_PRESETS,
} from '../engine/calibration';
import { matchAugmentFromOcrText } from '../engine/ocrMatcher';
import type { AppSettings, ConnectionStatus, HexPilotAPI, NormalizedRect } from '../types/game';
import { RarityBadge } from './Badges';
import { CalibrationCanvas } from './CalibrationCanvas';

interface Props {
  settings: AppSettings;
  connection: ConnectionStatus;
  db: GameDatabase;
  bridge: HexPilotAPI;
  onShowToast: (msg: string) => void;
}

export const CalibrationView: React.FC<Props> = ({ settings, connection, db, bridge, onShowToast }) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [bgImage, setBgImage] = useState<string | null>(null);
  const [ocrTestInput, setOcrTestInput] = useState('更方用的描准镜');
  const [customW, setCustomW] = useState(String(settings.calibration.referenceWidth));
  const [customH, setCustomH] = useState(String(settings.calibration.referenceHeight));

  const ocrMatch = useMemo(
    () => matchAugmentFromOcrText(ocrTestInput, db.augments),
    [ocrTestInput, db.augments]
  );

  const handleSlotsChange = async (
    nextSlots: [NormalizedRect, NormalizedRect, NormalizedRect]
  ) => {
    await bridge.updateSettings({
      calibration: {
        ...settings.calibration,
        presetName: '自定义框选',
        slots: nextSlots,
      },
    });
  };

  const applyPreset = async (w: number, h: number, label: string) => {
    const next = computePresetCalibration(w, h, label);
    setCustomW(String(w));
    setCustomH(String(h));
    await bridge.updateSettings({ calibration: next });
    onShowToast(`已应用 ${label} 预设识别框`);
  };

  const handleUploadScreenshot = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const img = new Image();
      img.onload = async () => {
        setBgImage(dataUrl);
        const autoCal = computePresetCalibration(
          img.naturalWidth,
          img.naturalHeight,
          `截图自适应 (${img.naturalWidth}×${img.naturalHeight})`
        );
        setCustomW(String(img.naturalWidth));
        setCustomH(String(img.naturalHeight));
        await bridge.updateSettings({ calibration: autoCal });
        onShowToast(`已导入 ${img.naturalWidth}×${img.naturalHeight} 游戏截图，可直接拖动三个金框对准卡片标题`);
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  };

  const handleCaptureLive = async () => {
    const res = await bridge.captureScreenForCalibration();
    if (res.ok && res.dataUrl && res.width && res.height) {
      setBgImage(res.dataUrl);
      const next = computePresetCalibration(
        res.width,
        res.height,
        `实机截屏 (${res.width}×${res.height})`
      );
      setCustomW(String(res.width));
      setCustomH(String(res.height));
      await bridge.updateSettings({ calibration: next });
      onShowToast(`已截取当前屏幕 (${res.width}×${res.height})，请拖动三个框对准符文标题`);
    } else {
      onShowToast(res.error || '截屏失败');
    }
  };

  return (
    <div className="stack">
      {/* Visual Calibration Panel */}
      <div className="panel">
        <div className="panel-header">
          <div>
            <div className="panel-title">
              <Crosshair size={16} color="var(--gold-bright)" />
              可视化三选一卡片区域校准（全分辨率自适应）
            </div>
            <div className="panel-subtitle" style={{ marginTop: 3 }}>
              拖动金色识别框居中对准游戏内 3 张海克斯符文的「中文标题行」，拖动右下角白点缩放；坐标以百分比保存，支持任意屏幕分辨率。
            </div>
          </div>

          <div className="row-wrap">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              style={{ display: 'none' }}
              onChange={handleUploadScreenshot}
            />
            <button
              className="btn btn-secondary btn-sm"
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload size={14} />
              导入游戏截图校准
            </button>
            <button className="btn btn-secondary btn-sm" onClick={handleCaptureLive}>
              <Camera size={14} />
              截取当前屏幕
            </button>
            {bridge.isElectron && (
              <button
                className="btn btn-primary btn-sm"
                onClick={() => bridge.openCalibrationOverlay()}
              >
                <Maximize2 size={14} />
                全屏覆盖真机校准
              </button>
            )}
          </div>
        </div>

        {/* Resolution Presets + Custom Resolution */}
        <div className="row-wrap" style={{ marginBottom: 12 }}>
          {RESOLUTION_PRESETS.map((p) => (
            <button
              key={p.id}
              className={`btn btn-sm ${
                settings.calibration.presetName === p.label ? 'btn-primary' : 'btn-subtle'
              }`}
              onClick={() => applyPreset(p.width, p.height, p.label)}
            >
              {p.label}
            </button>
          ))}
          <div className="row" style={{ gap: 6, marginLeft: 'auto' }}>
            <input
              className="input-field mono"
              style={{ width: 76, padding: '4px 8px', fontSize: 12 }}
              value={customW}
              onChange={(e) => setCustomW(e.target.value)}
              aria-label="自定义宽度"
            />
            <span style={{ color: 'var(--text-muted)' }}>×</span>
            <input
              className="input-field mono"
              style={{ width: 76, padding: '4px 8px', fontSize: 12 }}
              value={customH}
              onChange={(e) => setCustomH(e.target.value)}
              aria-label="自定义高度"
            />
            <button
              className="btn btn-secondary btn-sm"
              onClick={() => {
                const w = Math.max(800, Number(customW) || 1920);
                const h = Math.max(600, Number(customH) || 1080);
                void applyPreset(w, h, `自定义 (${w}×${h})`);
              }}
            >
              按此分辨率生成框
            </button>
            {bgImage && (
              <button className="btn btn-subtle btn-sm" onClick={() => setBgImage(null)}>
                <RotateCcw size={13} />
                还原参考图
              </button>
            )}
          </div>
        </div>

        <CalibrationCanvas
          slots={settings.calibration.slots}
          referenceWidth={settings.calibration.referenceWidth}
          referenceHeight={settings.calibration.referenceHeight}
          backgroundImageUrl={bgImage}
          onChange={handleSlotsChange}
        />

        {/* Coordinate Readout */}
        <div className="grid-3" style={{ marginTop: 12 }}>
          {settings.calibration.slots.map((rect, idx) => {
            const px = normalizedToPixels(
              rect,
              settings.calibration.referenceWidth,
              settings.calibration.referenceHeight
            );
            return (
              <div key={idx} className="build-item-row" style={{ justifyContent: 'space-between' }}>
                <span style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--gold-bright)' }}>
                  卡槽 {idx + 1}
                </span>
                <span className="mono" style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                  ({px.x}, {px.y}) {px.width}×{px.height}px
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Bottom 2-Column: Overlay & Hotkeys + Fuzzy OCR Live Tester */}
      <div className="grid-2">
        <div className="panel">
          <div className="panel-header">
            <div className="panel-title">
              <Sliders size={16} color="var(--teal)" />
              悬浮窗与快捷键设置
            </div>
          </div>

          <div className="stack" style={{ gap: 12 }}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <div>
                <div style={{ fontSize: 13, fontWeight: 600 }}>触发截屏识别快捷键</div>
                <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                  游戏弹出三选一时按下即刻识别并置顶评分
                </div>
              </div>
              <input
                className="input-field mono"
                style={{ width: 120, textAlign: 'center' }}
                value={settings.scanHotkey}
                onChange={(e) => bridge.updateSettings({ scanHotkey: e.target.value })}
              />
            </div>

            <div className="row" style={{ justifyContent: 'space-between' }}>
              <div>
                <div style={{ fontSize: 13, fontWeight: 600 }}>显隐桌面悬浮窗快捷键</div>
                <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                  一键快速收起或呼出游戏旁悬浮窗
                </div>
              </div>
              <input
                className="input-field mono"
                style={{ width: 120, textAlign: 'center' }}
                value={settings.toggleOverlayHotkey}
                onChange={(e) => bridge.updateSettings({ toggleOverlayHotkey: e.target.value })}
              />
            </div>

            <div className="row" style={{ justifyContent: 'space-between' }}>
              <div>
                <div style={{ fontSize: 13, fontWeight: 600 }}>发送上/下等马到聊天框快捷键</div>
                <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                  选人阶段直发 LCU 聊天室，对局内按下无需切屏直接输入聊天框
                </div>
              </div>
              <input
                className="input-field mono"
                style={{ width: 120, textAlign: 'center' }}
                value={settings.chatSendHotkey || 'Alt+G'}
                onChange={(e) => bridge.updateSettings({ chatSendHotkey: e.target.value })}
              />
            </div>

            <div className="row" style={{ justifyContent: 'space-between' }}>
              <div>
                <div style={{ fontSize: 13, fontWeight: 600 }}>悬浮窗贴边方向</div>
                <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                  建议避开小地图一侧（默认右侧偏中上）
                </div>
              </div>
              <div className="segmented">
                <button
                  className={settings.overlaySide === 'left' ? 'active' : ''}
                  onClick={() => bridge.updateSettings({ overlaySide: 'left' })}
                >
                  左侧贴边
                </button>
                <button
                  className={settings.overlaySide === 'right' ? 'active' : ''}
                  onClick={() => bridge.updateSettings({ overlaySide: 'right' })}
                >
                  右侧贴边
                </button>
              </div>
            </div>

            <div className="row" style={{ justifyContent: 'space-between' }}>
              <div>
                <div style={{ fontSize: 13, fontWeight: 600 }}>
                  悬浮窗不透明度（{Math.round(settings.overlayOpacity * 100)}%）
                </div>
              </div>
              <input
                type="range"
                min={65}
                max={100}
                value={Math.round(settings.overlayOpacity * 100)}
                onChange={(e) =>
                  bridge.updateSettings({ overlayOpacity: Number(e.target.value) / 100 })
                }
                style={{ width: 140, accentColor: 'var(--gold)' }}
              />
            </div>

            <div className="row" style={{ justifyContent: 'space-between' }}>
              <div>
                <div style={{ fontSize: 13, fontWeight: 600 }}>鼠标穿透锁定（{settings.toggleClickThroughHotkey}）</div>
                <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                  开启后鼠标点击悬浮窗不会误触抢焦点
                </div>
              </div>
              <button
                className={`btn btn-sm ${settings.overlayClickThrough ? 'btn-emerald' : 'btn-secondary'}`}
                onClick={() => bridge.setOverlayClickThrough(!settings.overlayClickThrough)}
              >
                {settings.overlayClickThrough ? '已开启穿透' : '正常可点击'}
              </button>
            </div>
          </div>
        </div>

        {/* Offline OCR Fuzzy Matcher Live Playground + Offline Data Meta */}
        <div className="stack">
          <div className="panel">
            <div className="panel-header">
              <div className="panel-title">
                <CheckCircle2 size={16} color="var(--emerald)" />
                离线中文 OCR 容错纠偏测试
              </div>
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 8 }}>
              即使游戏内截屏识别出现错字、多字或白银/黄金噪点，离线字形混淆引擎仍可自动纠偏到官方 244 张海克斯符文：
            </div>
            <input
              className="input-field"
              style={{ width: '100%', marginBottom: 10 }}
              value={ocrTestInput}
              onChange={(e) => setOcrTestInput(e.target.value)}
              placeholder="输入模拟错字，例如：更方用的描准镜 / 棱彩 珠光护乎 / 升级收集着..."
            />

            {ocrMatch.best ? (
              <div className="build-item-row" style={{ justifyContent: 'space-between' }}>
                <div className="row" style={{ gap: 8 }}>
                  <RarityBadge rarity={ocrMatch.best.augment.rarity} />
                  <span style={{ fontWeight: 700, fontSize: 14 }}>
                    {ocrMatch.best.augment.name}
                  </span>
                </div>
                <span className="mono tag-chip good">
                  置信度 {Math.round(ocrMatch.best.confidence * 100)}%
                </span>
              </div>
            ) : (
              <div className="build-item-row" style={{ color: 'var(--text-muted)', fontSize: 12.5 }}>
                未命中高于阈值的符文名称
              </div>
            )}
          </div>

          <div className="panel">
            <div className="panel-header">
              <div className="panel-title">
                <FolderOpen size={16} color="var(--gold-bright)" />
                国服 WeGame / 客户端连接设置
              </div>
              <span className={`tag-chip ${connection.lcuConnected ? 'good' : 'warn'}`}>
                {connection.lcuConnected ? '已连接 LCU' : '等待连接'}
              </span>
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.5, marginBottom: 10 }}>
              {connection.lcuDiagnostic ||
                '自动通过国服注册表、盘符 lockfile 与进程参数发现客户端；若安装在自定义位置或权限受限，可在此直接指定《英雄联盟》目录（免管理员权限）。'}
            </div>
            <div className="row" style={{ gap: 8, marginBottom: 8 }}>
              <input
                className="input-field mono"
                style={{ flex: 1, fontSize: 12 }}
                placeholder="例如：D:\WeGameApps\英雄联盟\LeagueClient"
                value={settings.customGameDir || connection.lcuClientPath || ''}
                onChange={(e) => bridge.updateSettings({ customGameDir: e.target.value })}
              />
              {bridge.isElectron && (
                <button
                  className="btn btn-secondary btn-sm"
                  onClick={async () => {
                    const dir = await bridge.pickGameDirectory();
                    if (dir) onShowToast(`已指定游戏目录：${dir}，正在尝试连接...`);
                  }}
                >
                  <FolderOpen size={14} />
                  浏览目录
                </button>
              )}
              <button
                className="btn btn-primary btn-sm"
                onClick={async () => {
                  await bridge.retryLcuConnect();
                  onShowToast('已触发重新扫描国服客户端');
                }}
              >
                <RefreshCw size={14} />
                重连
              </button>
            </div>
          </div>

          <div className="panel">
            <div className="panel-header">
              <div className="panel-title">
                <Database size={16} color="var(--gold-bright)" />
                离线官方数据包状态
              </div>
              <span className="tag-chip good">100% 离线可用</span>
            </div>
            <div className="row-wrap mono" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
              <span>版本 Patch {db.meta.patch}</span>
              <span>·</span>
              <span>{db.meta.augmentCount} 海克斯符文</span>
              <span>·</span>
              <span>{db.meta.championCount} 英雄</span>
              <span>·</span>
              <span>{db.meta.itemCount} 装备</span>
            </div>
            <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 8, lineHeight: 1.55 }}>
              数据来源于拳头官方 Data Dragon 与 CommunityDragon 简体中文资源；新版本更新时运行{' '}
              <code className="mono">npm run sync-data</code> 即可一键同步最新海克斯池与数值。
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
