import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpCircle,
  Camera,
  CheckCircle2,
  CloudDownload,
  Crosshair,
  Database,
  Download,
  ExternalLink,
  FolderOpen,
  Keyboard,
  Lock,
  Maximize2,
  MessageSquare,
  Moon,
  Power,
  RefreshCw,
  RotateCcw,
  Settings,
  ShieldCheck,
  Sliders,
  Sun,
  Upload,
} from 'lucide-react';
import pkg from '../../package.json';
import type { GameDatabase } from '../data/database';
import {
  computePresetCalibration,
  ensureCalibrationSlots4,
  normalizedToPixels,
  RESOLUTION_PRESETS,
} from '../engine/calibration';
import {
  buildHorseChatLines,
  DEFAULT_HORSE_RULES,
  evaluateHorseMatchup,
  normalizeHorseRules,
} from '../engine/horseEngine';
import { matchAugmentFromOcrText } from '../engine/ocrMatcher';
import { createDefaultSettings, createDemoLiveScout } from '../engine/simulator';
import type {
  AppSettings,
  AppUpdateState,
  CalibrationSlots3,
  CalibrationSlots4,
  ConnectionStatus,
  HexPilotAPI,
  HorseTierRuleConfig,
  NormalizedRect,
} from '../types/game';
import { RarityBadge } from './Badges';
import { CalibrationCanvas } from './CalibrationCanvas';
import { HotkeyRecorder } from './HotkeyRecorder';

export type SettingsSubTab = 'general' | 'horse' | 'overlay' | 'calibration' | 'client';

interface Props {
  settings: AppSettings;
  connection: ConnectionStatus;
  db: GameDatabase;
  bridge: HexPilotAPI;
  appUpdate?: AppUpdateState | null;
  initialSubTab?: SettingsSubTab;
  subTabNonce?: number;
  onShowToast: (msg: string) => void;
}

const DEFAULTS = createDefaultSettings();

export const CalibrationView: React.FC<Props> = ({
  settings,
  connection,
  db,
  bridge,
  appUpdate,
  initialSubTab = 'general',
  subTabNonce = 0,
  onShowToast,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [activeSubTab, setActiveSubTab] = useState<SettingsSubTab>(initialSubTab);
  const [calibLayout, setCalibLayout] = useState<3 | 4>(3);
  const [bgImage, setBgImage] = useState<string | null>(null);
  const [ocrTestInput, setOcrTestInput] = useState('更方用的描准镜');
  const [customW, setCustomW] = useState(String(settings.calibration.referenceWidth));
  const [customH, setCustomH] = useState(String(settings.calibration.referenceHeight));
  const [customDirDraft, setCustomDirDraft] = useState(
    settings.customGameDir || connection.lcuClientPath || ''
  );
  const [syncingStats, setSyncingStats] = useState(false);
  const [lastSyncNote, setLastSyncNote] = useState<string | null>(null);

  useEffect(() => {
    setActiveSubTab(initialSubTab);
  }, [initialSubTab, subTabNonce]);

  useEffect(() => {
    setCustomW(String(settings.calibration.referenceWidth));
    setCustomH(String(settings.calibration.referenceHeight));
  }, [settings.calibration.referenceWidth, settings.calibration.referenceHeight]);

  useEffect(() => {
    setCustomDirDraft(settings.customGameDir || connection.lcuClientPath || '');
  }, [settings.customGameDir, connection.lcuClientPath]);

  const horseChat = settings.horseChat || DEFAULTS.horseChat;
  const horseRules = useMemo(
    () => normalizeHorseRules(settings.horseRules),
    [settings.horseRules]
  );

  // Local draft inputs so users can type Chinese labels & numbers smoothly before blur/commit
  const [labelDrafts, setLabelDrafts] = useState(horseRules.labels);
  const [thresholdDrafts, setThresholdDrafts] = useState({
    topMin: String(horseRules.thresholds.topMin),
    midMin: String(horseRules.thresholds.midMin),
    lowerMin: String(horseRules.thresholds.lowerMin),
  });

  useEffect(() => {
    setLabelDrafts(horseRules.labels);
    setThresholdDrafts({
      topMin: String(horseRules.thresholds.topMin),
      midMin: String(horseRules.thresholds.midMin),
      lowerMin: String(horseRules.thresholds.lowerMin),
    });
  }, [horseRules]);

  const commitHorseRules = async (next: HorseTierRuleConfig) => {
    const normalized = normalizeHorseRules(next);
    await bridge.updateSettings({ horseRules: normalized });
  };

  const handleLabelChange = (key: keyof HorseTierRuleConfig['labels'], value: string) => {
    const nextLabels = { ...labelDrafts, [key]: value };
    setLabelDrafts(nextLabels);
    // Avoid snapping back to default while the user clears the input or uses Chinese IME composition;
    // empty values fall back gracefully on blur/Enter via handleLabelCommit.
    if (value.trim().length > 0) {
      void commitHorseRules({
        labels: nextLabels,
        thresholds: horseRules.thresholds,
      });
    }
  };

  const handleLabelCommit = () => {
    const normalized = normalizeHorseRules({
      labels: labelDrafts,
      thresholds: horseRules.thresholds,
    });
    setLabelDrafts(normalized.labels);
    void bridge.updateSettings({ horseRules: normalized });
  };

  const commitCustomGameDir = async (dirValue = customDirDraft) => {
    const trimmed = dirValue.trim();
    if (trimmed !== (settings.customGameDir || '')) {
      await bridge.updateSettings({ customGameDir: trimmed });
    }
  };

  const handleThresholdCommit = (
    key: keyof HorseTierRuleConfig['thresholds'],
    rawValue: string
  ) => {
    const parsed = Number(rawValue);
    if (!Number.isFinite(parsed)) {
      setThresholdDrafts({
        topMin: String(horseRules.thresholds.topMin),
        midMin: String(horseRules.thresholds.midMin),
        lowerMin: String(horseRules.thresholds.lowerMin),
      });
      return;
    }
    const nextThresholds = {
      ...horseRules.thresholds,
      [key]: Math.round(parsed),
    };
    void commitHorseRules({
      labels: labelDrafts,
      thresholds: nextThresholds,
    });
  };

  const handleResetHorseRules = async () => {
    await bridge.updateSettings({
      horseRules: {
        labels: { ...DEFAULT_HORSE_RULES.labels },
        thresholds: { ...DEFAULT_HORSE_RULES.thresholds },
      },
    });
    onShowToast('已恢复默认马匹称呼与 4 档分数线');
  };

  const sampleReport = useMemo(() => {
    const demo = createDemoLiveScout(db);
    return evaluateHorseMatchup({
      allies: demo.allies,
      enemies: demo.enemies,
      db,
      rules: horseRules,
    });
  }, [db, horseRules]);

  const previewLines = useMemo(
    () => buildHorseChatLines(sampleReport, { ...horseChat, rules: horseRules }),
    [sampleReport, horseChat, horseRules]
  );

  const ocrMatch = useMemo(
    () => matchAugmentFromOcrText(ocrTestInput, db.augments),
    [ocrTestInput, db.augments]
  );

  const updateHorseChat = async (partial: Partial<AppSettings['horseChat']>) => {
    await bridge.updateSettings({
      horseChat: {
        ...horseChat,
        ...partial,
      },
    });
  };

  const activeSlots4 = useMemo(
    () => ensureCalibrationSlots4(settings.calibration),
    [settings.calibration]
  );

  const activeCalibSlots: NormalizedRect[] =
    calibLayout === 4 ? activeSlots4 : settings.calibration.slots;

  const handleSlotsChange = async (nextSlots: NormalizedRect[]) => {
    if (calibLayout === 4 && nextSlots.length === 4) {
      await bridge.updateSettings({
        calibration: {
          ...settings.calibration,
          presetName: '自定义框选',
          slots4: nextSlots as CalibrationSlots4,
        },
      });
    } else if (calibLayout === 3 && nextSlots.length === 3) {
      await bridge.updateSettings({
        calibration: {
          ...settings.calibration,
          presetName: '自定义框选',
          slots: nextSlots as CalibrationSlots3,
        },
      });
    }
  };

  const applyPreset = async (w: number, h: number, label: string) => {
    const next = computePresetCalibration(
      w,
      h,
      label,
      settings.calibration.layoutMode || 'auto'
    );
    setCustomW(String(w));
    setCustomH(String(h));
    await bridge.updateSettings({ calibration: next });
    onShowToast(`已应用 ${label} 预设识别框（同步更新 3 卡 & 4 卡布局）`);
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
          `截图自适应 (${img.naturalWidth}×${img.naturalHeight})`,
          settings.calibration.layoutMode || 'auto'
        );
        setCustomW(String(img.naturalWidth));
        setCustomH(String(img.naturalHeight));
        await bridge.updateSettings({ calibration: autoCal });
        onShowToast(
          `已导入 ${img.naturalWidth}×${img.naturalHeight} 游戏截图，可切换 3 卡 / 4 卡拖动金框对准卡片标题`
        );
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
        `实机截屏 (${res.width}×${res.height})`,
        settings.calibration.layoutMode || 'auto'
      );
      setCustomW(String(res.width));
      setCustomH(String(res.height));
      await bridge.updateSettings({ calibration: next });
      onShowToast(`已截取当前屏幕 (${res.width}×${res.height})，可切换 3 卡 / 4 卡拖动金框对准符文标题`);
    } else {
      onShowToast(res.error || '截屏失败');
    }
  };

  const handleSyncGlobalStats = async () => {
    if (!bridge.syncGlobalStats || syncingStats) return;
    setSyncingStats(true);
    try {
      const res = await bridge.syncGlobalStats();
      setLastSyncNote(res.message || res.error || null);
      onShowToast(res.message || res.error || (res.ok ? '已更新全服胜率' : '更新失败'));
    } finally {
      setSyncingStats(false);
    }
  };

  const handleResetDefaults = async () => {
    const fresh = createDefaultSettings();
    await bridge.updateSettings({
      ...fresh,
      // Keep user's tuned screen calibration box & game dir intact
      calibration: settings.calibration,
      customGameDir: settings.customGameDir,
    });
    onShowToast('已恢复全部默认偏好、马匹规则、快捷键与安全设置（保留当前屏幕校准框）');
  };

  const tabs: Array<{ id: SettingsSubTab; label: string; icon: React.ReactNode }> = [
    { id: 'general', label: '常规与安全', icon: <ShieldCheck size={14} /> },
    { id: 'horse', label: '马匹与播报', icon: <MessageSquare size={14} /> },
    { id: 'overlay', label: '快捷键与悬浮窗', icon: <Keyboard size={14} /> },
    { id: 'calibration', label: '屏幕框选校准', icon: <Crosshair size={14} /> },
    { id: 'client', label: '客户端与数据', icon: <Database size={14} /> },
  ];

  const snapshotTimeText = db.globalStatsMeta?.snapshotAt
    ? db.globalStatsMeta.snapshotAt.slice(0, 16).replace('T', ' ')
    : '内置离线版';

  return (
    <div className="stack">
      {/* 5-Group Sub-Tab Bar */}
      <div className="settings-tabs" role="tablist" aria-label="设置分组">
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={activeSubTab === item.id}
            className={`settings-tab-btn ${activeSubTab === item.id ? 'active' : ''}`}
            onClick={() => setActiveSubTab(item.id)}
          >
            {item.icon}
            <span>{item.label}</span>
          </button>
        ))}

        {settings.strictReadOnlyMode && (
          <span className="tag-chip good" style={{ marginLeft: 'auto' }}>
            <Lock size={11} /> 纯只读安全模式已开启
          </span>
        )}
      </div>

      {/* 1. General & Safety */}
      {activeSubTab === 'general' && (
        <div className="panel">
          <div className="panel-header">
            <div>
              <div className="panel-title">
                <Settings size={16} color="var(--gold-bright)" />
                常规偏好、托盘常驻与安全总开关
              </div>
              <div className="panel-subtitle" style={{ marginTop: 3 }}>
                所有设置即时自动保存到本地，无需重启客户端；零 DLL 注入、不读游戏内存，局内仅在手动点击「一键发到游戏内」按钮时通过 Windows Unicode 模拟输入。
              </div>
            </div>
            <button className="btn btn-subtle btn-sm" onClick={() => void handleResetDefaults()}>
              <RotateCcw size={13} />
              恢复默认设置
            </button>
          </div>

          <div className="stack" style={{ gap: 10 }}>
            {/* Theme */}
            <div className="settings-row">
              <div className="settings-row-info">
                <div className="settings-row-title">外观主题</div>
                <div className="settings-row-desc">
                  主窗口支持暖白宣纸浅色与暗金深色一键切换（桌面游戏悬浮窗始终保持高对比半透明暗底）。
                </div>
              </div>
              <div className="segmented">
                <button
                  type="button"
                  className={settings.theme !== 'dark' ? 'active' : ''}
                  onClick={() => void bridge.updateSettings({ theme: 'light' })}
                >
                  <Sun size={13} style={{ marginRight: 4, verticalAlign: '-2px' }} />
                  暖白浅色
                </button>
                <button
                  type="button"
                  className={settings.theme === 'dark' ? 'active' : ''}
                  onClick={() => void bridge.updateSettings({ theme: 'dark' })}
                >
                  <Moon size={13} style={{ marginRight: 4, verticalAlign: '-2px' }} />
                  暗金深色
                </button>
              </div>
            </div>

            {/* Strict Read-Only Safety Master Switch */}
            <div
              className="settings-row"
              style={{
                borderColor: settings.strictReadOnlyMode
                  ? 'rgba(31, 122, 83, 0.45)'
                  : 'var(--border-subtle)',
                background: settings.strictReadOnlyMode ? 'var(--emerald-soft)' : 'var(--bg-inset)',
              }}
            >
              <div className="settings-row-info">
                <div className="settings-row-title">
                  <ShieldCheck size={15} color="var(--emerald)" />
                  纯只读安全总开关（最高防风控档）
                </div>
                <div className="settings-row-desc">
                  开启后彻底禁用一切自动发言（同时锁定选人 LCU 直发与局内一键发送按钮，仅保留手动复制）并关闭后台定时 OCR。
                </div>
              </div>
              <button
                type="button"
                className={`btn btn-sm ${
                  settings.strictReadOnlyMode ? 'btn-emerald' : 'btn-secondary'
                }`}
                onClick={async () => {
                  const next = !settings.strictReadOnlyMode;
                  await bridge.updateSettings({
                    strictReadOnlyMode: next,
                    ...(next ? { autoScanEnabled: false } : {}),
                  });
                  onShowToast(
                    next
                      ? '已开启纯只读安全模式：选人直发、局内一键发送与后台自动 OCR 已锁定'
                      : '已切换为标准模式（允许选人直发与局内按钮一键发送）'
                  );
                }}
              >
                {settings.strictReadOnlyMode ? '已开启（纯只读）' : '当前：标准模式'}
              </button>
            </div>

            {/* Auto-show overlay on match */}
            <div className="settings-row">
              <div className="settings-row-info">
                <div className="settings-row-title">选人 / 开局自动呼出游戏旁悬浮窗</div>
                <div className="settings-row-desc">
                  检测到进入选人阶段或 2999 实战读条完成时，自动以非抢焦方式展开悬浮窗；手动隐藏后本局不会反复打扰。
                </div>
              </div>
              <button
                type="button"
                className={`btn btn-sm ${
                  settings.autoShowOverlayOnMatch ? 'btn-primary' : 'btn-secondary'
                }`}
                onClick={() =>
                  void bridge.updateSettings({
                    autoShowOverlayOnMatch: !settings.autoShowOverlayOnMatch,
                  })
                }
              >
                {settings.autoShowOverlayOnMatch ? '已开启' : '已关闭'}
              </button>
            </div>

            {/* Minimize to system tray */}
            <div className="settings-row">
              <div className="settings-row-info">
                <div className="settings-row-title">关闭主窗口时最小化到右下角托盘</div>
                <div className="settings-row-desc">
                  开启后点右上角关闭按钮将缩入 Windows 系统托盘继续低占用监听 WeGame 选人，不占任务栏；右键托盘图标选「退出 HexPilot」即可彻底关闭。
                </div>
              </div>
              <button
                type="button"
                className={`btn btn-sm ${settings.minimizeToTray ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() =>
                  void bridge.updateSettings({ minimizeToTray: !settings.minimizeToTray })
                }
              >
                {settings.minimizeToTray ? '已开启（常驻托盘）' : '直接退出'}
              </button>
            </div>

            {/* Launch at Windows startup */}
            <div className="settings-row">
              <div className="settings-row-info">
                <div className="settings-row-title">
                  <Power size={14} color="var(--gold-bright)" />
                  开机自动启动（随 Windows 启动）
                </div>
                <div className="settings-row-desc">
                  开启后随 Windows 开机自启；若同时开启「关闭时最小化到托盘」，开机时将自动静默缩入右下角托盘待机，开游戏即用。
                </div>
              </div>
              <button
                type="button"
                className={`btn btn-sm ${
                  settings.launchAtStartup ? 'btn-primary' : 'btn-secondary'
                }`}
                onClick={async () => {
                  const next = !settings.launchAtStartup;
                  await bridge.updateSettings({ launchAtStartup: next });
                  onShowToast(
                    next
                      ? '已开启开机自动启动（Windows 打包客户端即时写入登录启动项）'
                      : '已关闭开机自动启动'
                  );
                }}
              >
                {settings.launchAtStartup ? '已开启自启' : '已关闭'}
              </button>
            </div>

            {/* Auto-check app updates on startup */}
            <div className="settings-row">
              <div className="settings-row-info">
                <div className="settings-row-title">
                  <ArrowUpCircle size={14} color="var(--gold-bright)" />
                  启动时静默检查软件新版本
                </div>
                <div className="settings-row-desc">
                  启动 8 秒后在后台通过国服多镜像检查 GitHub Releases 最新版本；有新版本仅在主界面顶部轻量提醒，绝不打断游戏内悬浮窗。
                </div>
              </div>
              <button
                type="button"
                className={`btn btn-sm ${
                  settings.autoCheckAppUpdate !== false ? 'btn-primary' : 'btn-secondary'
                }`}
                onClick={() =>
                  void bridge.updateSettings({
                    autoCheckAppUpdate: settings.autoCheckAppUpdate === false,
                  })
                }
              >
                {settings.autoCheckAppUpdate !== false ? '已开启自动检查' : '仅手动检查'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 2. Horse Tiers & Chat Broadcast */}
      {activeSubTab === 'horse' && (
        <div className="stack">
          <div className="panel">
            <div className="panel-header">
              <div>
                <div className="panel-title">
                  <MessageSquare size={16} color="var(--gold-bright)" />
                  自定义马匹称呼与分数线（4 档 + 隐身马）
                </div>
                <div className="panel-subtitle" style={{ marginTop: 3 }}>
                  自由修改界面和原版聊天播报里的 4 档称呼与分数阈值（10~99 分），修改立即生效，可一键恢复默认。
                </div>
              </div>
              <button
                type="button"
                className="btn btn-subtle btn-sm"
                onClick={() => void handleResetHorseRules()}
              >
                <RotateCcw size={13} />
                恢复默认称呼与分数线
              </button>
            </div>

            <div className="stack" style={{ gap: 8 }}>
              {/* Top tier */}
              <div className="settings-row" style={{ padding: '9px 12px' }}>
                <div className="row" style={{ gap: 10, flex: 1 }}>
                  <span className="horse-badge top" style={{ minWidth: 74, justifyContent: 'center' }}>
                    ★ {horseRules.labels.top}
                  </span>
                  <input
                    className="input-field"
                    style={{ width: 130, fontSize: 12.5, padding: '4px 8px' }}
                    maxLength={8}
                    value={labelDrafts.top}
                    aria-label="最高档称呼"
                    onChange={(e) => handleLabelChange('top', e.target.value)}
                    onBlur={handleLabelCommit}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleLabelCommit();
                    }}
                  />
                  <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                    强力大腿档（≥ 分数线）
                  </span>
                </div>
                <div className="row mono" style={{ gap: 6, fontSize: 12 }}>
                  <span>≥</span>
                  <input
                    type="number"
                    min={55}
                    max={95}
                    className="input-field mono"
                    style={{ width: 64, padding: '4px 8px', textAlign: 'center', fontSize: 12.5 }}
                    aria-label="上等马最低分数线"
                    value={thresholdDrafts.topMin}
                    onChange={(e) =>
                      setThresholdDrafts((prev) => ({ ...prev, topMin: e.target.value }))
                    }
                    onBlur={() => handleThresholdCommit('topMin', thresholdDrafts.topMin)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleThresholdCommit('topMin', thresholdDrafts.topMin);
                    }}
                  />
                  <span>分</span>
                </div>
              </div>

              {/* Mid tier */}
              <div className="settings-row" style={{ padding: '9px 12px' }}>
                <div className="row" style={{ gap: 10, flex: 1 }}>
                  <span className="horse-badge mid" style={{ minWidth: 74, justifyContent: 'center' }}>
                    {horseRules.labels.mid}
                  </span>
                  <input
                    className="input-field"
                    style={{ width: 130, fontSize: 12.5, padding: '4px 8px' }}
                    maxLength={8}
                    value={labelDrafts.mid}
                    aria-label="中等档称呼"
                    onChange={(e) => handleLabelChange('mid', e.target.value)}
                    onBlur={handleLabelCommit}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleLabelCommit();
                    }}
                  />
                  <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                    正常发挥档（{horseRules.thresholds.midMin} ~ {horseRules.thresholds.topMin - 1} 分）
                  </span>
                </div>
                <div className="row mono" style={{ gap: 6, fontSize: 12 }}>
                  <span>≥</span>
                  <input
                    type="number"
                    min={30}
                    max={horseRules.thresholds.topMin - 5}
                    className="input-field mono"
                    style={{ width: 64, padding: '4px 8px', textAlign: 'center', fontSize: 12.5 }}
                    aria-label="中等马最低分数线"
                    value={thresholdDrafts.midMin}
                    onChange={(e) =>
                      setThresholdDrafts((prev) => ({ ...prev, midMin: e.target.value }))
                    }
                    onBlur={() => handleThresholdCommit('midMin', thresholdDrafts.midMin)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleThresholdCommit('midMin', thresholdDrafts.midMin);
                    }}
                  />
                  <span>分</span>
                </div>
              </div>

              {/* Lower tier */}
              <div className="settings-row" style={{ padding: '9px 12px' }}>
                <div className="row" style={{ gap: 10, flex: 1 }}>
                  <span
                    className="horse-badge lower"
                    style={{ minWidth: 74, justifyContent: 'center' }}
                  >
                    {horseRules.labels.lower}
                  </span>
                  <input
                    className="input-field"
                    style={{ width: 130, fontSize: 12.5, padding: '4px 8px' }}
                    maxLength={8}
                    value={labelDrafts.lower}
                    aria-label="偏弱档称呼"
                    onChange={(e) => handleLabelChange('lower', e.target.value)}
                    onBlur={handleLabelCommit}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleLabelCommit();
                    }}
                  />
                  <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                    状态起伏档（{horseRules.thresholds.lowerMin} ~ {horseRules.thresholds.midMin - 1} 分）
                  </span>
                </div>
                <div className="row mono" style={{ gap: 6, fontSize: 12 }}>
                  <span>≥</span>
                  <input
                    type="number"
                    min={15}
                    max={horseRules.thresholds.midMin - 5}
                    className="input-field mono"
                    style={{ width: 64, padding: '4px 8px', textAlign: 'center', fontSize: 12.5 }}
                    aria-label="下等马最低分数线"
                    value={thresholdDrafts.lowerMin}
                    onChange={(e) =>
                      setThresholdDrafts((prev) => ({ ...prev, lowerMin: e.target.value }))
                    }
                    onBlur={() => handleThresholdCommit('lowerMin', thresholdDrafts.lowerMin)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        handleThresholdCommit('lowerMin', thresholdDrafts.lowerMin);
                      }
                    }}
                  />
                  <span>分</span>
                </div>
              </div>

              {/* Bottom tier */}
              <div className="settings-row" style={{ padding: '9px 12px' }}>
                <div className="row" style={{ gap: 10, flex: 1 }}>
                  <span
                    className="horse-badge bottom"
                    style={{ minWidth: 74, justifyContent: 'center' }}
                  >
                    ▼ {horseRules.labels.bottom}
                  </span>
                  <input
                    className="input-field"
                    style={{ width: 130, fontSize: 12.5, padding: '4px 8px' }}
                    maxLength={8}
                    value={labelDrafts.bottom}
                    aria-label="垫底档称呼"
                    onChange={(e) => handleLabelChange('bottom', e.target.value)}
                    onBlur={handleLabelCommit}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleLabelCommit();
                    }}
                  />
                  <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                    连败/低胜率重点关注档
                  </span>
                </div>
                <span className="mono" style={{ fontSize: 12, fontWeight: 700, color: 'var(--coral)' }}>
                  &lt; {horseRules.thresholds.lowerMin} 分
                </span>
              </div>

              {/* Unknown tier */}
              <div className="settings-row" style={{ padding: '9px 12px' }}>
                <div className="row" style={{ gap: 10, flex: 1 }}>
                  <span
                    className="horse-badge unknown"
                    style={{ minWidth: 74, justifyContent: 'center' }}
                  >
                    {horseRules.labels.unknown}
                  </span>
                  <input
                    className="input-field"
                    style={{ width: 130, fontSize: 12.5, padding: '4px 8px' }}
                    maxLength={8}
                    value={labelDrafts.unknown}
                    aria-label="隐藏战绩称呼"
                    onChange={(e) => handleLabelChange('unknown', e.target.value)}
                    onBlur={handleLabelCommit}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleLabelCommit();
                    }}
                  />
                  <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                    战绩隐私隐藏或无近期对局记录
                  </span>
                </div>
                <span className="mono" style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                  0 场 / 隐藏
                </span>
              </div>
            </div>
          </div>

          <div className="panel">
            <div className="panel-header">
              <div>
                <div className="panel-title">
                  <ShieldCheck size={16} color="var(--emerald)" />
                  默认战力播报偏好（与选人页实时双向同步）
                </div>
                <div className="panel-subtitle" style={{ marginTop: 3 }}>
                  界面自己看始终使用上方自定义马匹称呼；关闭「文明防举报文案」后，聊天播报也会同步使用你自定义的 4 档称呼。
                </div>
              </div>
            </div>

            <div className="stack" style={{ gap: 10 }}>
              <div className="settings-row">
                <div className="settings-row-info">
                  <div className="settings-row-title">默认播报范围</div>
                  <div className="settings-row-desc">
                    选择按下 <strong>{settings.chatSendHotkey || 'PageDown'}</strong> 或点击播报时默认包含的阵营。
                  </div>
                </div>
                <div className="segmented">
                  {(
                    [
                      ['both', '敌我双方'],
                      ['allies', '仅我方'],
                      ['enemies', '仅敌方'],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      className={horseChat.scope === val ? 'active' : ''}
                      onClick={() => void updateHorseChat({ scope: val })}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="settings-row">
                <div className="settings-row-info">
                  <div className="settings-row-title">默认播报格式</div>
                  <div className="settings-row-desc">
                    精简模式只报双方最强/最弱（1~2 行防刷屏），全队明细按档位列出 5 人概览（最多 4 行）。
                  </div>
                </div>
                <div className="segmented">
                  <button
                    type="button"
                    className={horseChat.detail === 'summary' ? 'active' : ''}
                    onClick={() => void updateHorseChat({ detail: 'summary' })}
                  >
                    精简({horseRules.labels.top}/{horseRules.labels.bottom})
                  </button>
                  <button
                    type="button"
                    className={horseChat.detail === 'full' ? 'active' : ''}
                    onClick={() => void updateHorseChat({ detail: 'full' })}
                  >
                    全队明细
                  </button>
                </div>
              </div>

              <div className="settings-row">
                <div className="settings-row-info">
                  <div className="settings-row-title">文明防举报文案（强烈推荐开启）</div>
                  <div className="settings-row-desc">
                    发往聊天框时将敏感称呼柔和替换为「核心大腿 / 状态起伏 / 状态低迷」，大幅降低国服言语举报禁言风险；关闭后将输出上方自定义称呼。
                  </div>
                </div>
                <button
                  type="button"
                  className={`btn btn-sm ${horseChat.polite ? 'btn-emerald' : 'btn-secondary'}`}
                  onClick={() => void updateHorseChat({ polite: !horseChat.polite })}
                >
                  {horseChat.polite
                    ? '已开启（文明版）'
                    : `自定义/原版（${horseRules.labels.top}/${horseRules.labels.bottom}）`}
                </button>
              </div>

              <div className="settings-row">
                <div className="settings-row-info">
                  <div className="settings-row-title">仅报英雄名（不点名玩家 ID）</div>
                  <div className="settings-row-desc">
                    开启后只显示英雄名（如「金克丝 胜率72%」），隐藏队友/对手的召唤师 ID，更体面且减少引战。
                  </div>
                </div>
                <button
                  type="button"
                  className={`btn btn-sm ${horseChat.anonymous ? 'btn-primary' : 'btn-secondary'}`}
                  onClick={() => void updateHorseChat({ anonymous: !horseChat.anonymous })}
                >
                  {horseChat.anonymous ? '仅报英雄名' : '含玩家 ID'}
                </button>
              </div>

              <div>
                <div
                  style={{
                    fontSize: 12,
                    fontWeight: 700,
                    color: 'var(--text-secondary)',
                    marginBottom: 6,
                  }}
                >
                  实时播报输出预览（共 {previewLines.length} 行）
                </div>
                <div className="horse-preview-box">
                  {previewLines.join('\n') || '暂无预览数据'}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 3. Hotkeys & Overlay */}
      {activeSubTab === 'overlay' && (
        <div className="grid-2">
          <div className="panel">
            <div className="panel-header">
              <div>
                <div className="panel-title">
                  <Keyboard size={16} color="var(--gold-bright)" />
                  全局快捷键（点击即可录键）
                </div>
                <div className="panel-subtitle" style={{ marginTop: 3 }}>
                  点击下方按钮后直接按下键盘组合键；为防与技能冲突，字母/数字键必须搭配 Alt 或 Ctrl。
                </div>
              </div>
            </div>

            <div className="stack" style={{ gap: 10 }}>
              <div className="settings-row">
                <div className="settings-row-info">
                  <div className="settings-row-title">触发截屏识别海克斯</div>
                  <div className="settings-row-desc">三选一弹窗出现时手动按此键极速识别评分</div>
                </div>
                <HotkeyRecorder
                  value={settings.scanHotkey}
                  defaultValue={DEFAULTS.scanHotkey}
                  ariaLabel="触发截屏识别快捷键"
                  onChange={(accel) => {
                    void bridge.updateSettings({ scanHotkey: accel });
                    onShowToast(`已绑定截屏识别快捷键：${accel}`);
                  }}
                />
              </div>

              <div className="settings-row">
                <div className="settings-row-info">
                  <div className="settings-row-title">敌我战力一键发送（远离技能区）</div>
                  <div className="settings-row-desc">
                    默认 PageDown：选人阶段 LCU 直发聊天室；对局内仅当游戏处于前台时 Unicode 直发队内（也可随时点主界面/悬浮窗「一键发队内」按钮自动切焦发送）
                  </div>
                </div>
                <HotkeyRecorder
                  value={settings.chatSendHotkey || DEFAULTS.chatSendHotkey}
                  defaultValue={DEFAULTS.chatSendHotkey}
                  ariaLabel="战力播报快捷键"
                  onChange={(accel) => {
                    void bridge.updateSettings({ chatSendHotkey: accel });
                    onShowToast(`已绑定战力播报快捷键：${accel}`);
                  }}
                />
              </div>

              <div className="settings-row">
                <div className="settings-row-info">
                  <div className="settings-row-title">显隐桌面悬浮窗</div>
                  <div className="settings-row-desc">一键快速收起或呼出游戏旁悬浮窗</div>
                </div>
                <HotkeyRecorder
                  value={settings.toggleOverlayHotkey}
                  defaultValue={DEFAULTS.toggleOverlayHotkey}
                  ariaLabel="显隐悬浮窗快捷键"
                  onChange={(accel) => {
                    void bridge.updateSettings({ toggleOverlayHotkey: accel });
                    onShowToast(`已绑定显隐悬浮窗快捷键：${accel}`);
                  }}
                />
              </div>

              <div className="settings-row">
                <div className="settings-row-info">
                  <div className="settings-row-title">悬浮窗鼠标穿透锁定</div>
                  <div className="settings-row-desc">开启穿透后团战鼠标滑过悬浮窗完全不会误触</div>
                </div>
                <HotkeyRecorder
                  value={settings.toggleClickThroughHotkey}
                  defaultValue={DEFAULTS.toggleClickThroughHotkey}
                  ariaLabel="鼠标穿透锁定快捷键"
                  onChange={(accel) => {
                    void bridge.updateSettings({ toggleClickThroughHotkey: accel });
                    onShowToast(`已绑定鼠标穿透快捷键：${accel}`);
                  }}
                />
              </div>
            </div>
          </div>

          <div className="panel">
            <div className="panel-header">
              <div className="panel-title">
                <Sliders size={16} color="var(--teal)" />
                悬浮窗外观与低频 OCR 策略
              </div>
            </div>

            <div className="stack" style={{ gap: 10 }}>
              <div className="settings-row">
                <div className="settings-row-info">
                  <div className="settings-row-title">悬浮窗贴边方向</div>
                  <div className="settings-row-desc">默认右侧偏中上，自动避开右下角小地图</div>
                </div>
                <div className="segmented">
                  <button
                    type="button"
                    className={settings.overlaySide === 'left' ? 'active' : ''}
                    onClick={() => void bridge.updateSettings({ overlaySide: 'left' })}
                  >
                    左侧贴边
                  </button>
                  <button
                    type="button"
                    className={settings.overlaySide === 'right' ? 'active' : ''}
                    onClick={() => void bridge.updateSettings({ overlaySide: 'right' })}
                  >
                    右侧贴边
                  </button>
                </div>
              </div>

              <div className="settings-row">
                <div className="settings-row-info">
                  <div className="settings-row-title">
                    悬浮窗不透明度（{Math.round(settings.overlayOpacity * 100)}%）
                  </div>
                  <div className="settings-row-desc">拖动调节游戏内覆盖透明度（65% ~ 100%）</div>
                </div>
                <input
                  type="range"
                  min={65}
                  max={100}
                  value={Math.round(settings.overlayOpacity * 100)}
                  onChange={(e) =>
                    void bridge.updateSettings({ overlayOpacity: Number(e.target.value) / 100 })
                  }
                  style={{ width: 130, accentColor: 'var(--gold)' }}
                  aria-label="悬浮窗不透明度"
                />
              </div>

              <div className="settings-row">
                <div className="settings-row-info">
                  <div className="settings-row-title">当前鼠标穿透状态</div>
                  <div className="settings-row-desc">
                    也可随时按 <strong>{settings.toggleClickThroughHotkey}</strong> 切换
                  </div>
                </div>
                <button
                  type="button"
                  className={`btn btn-sm ${
                    settings.overlayClickThrough ? 'btn-emerald' : 'btn-secondary'
                  }`}
                  onClick={() => void bridge.setOverlayClickThrough(!settings.overlayClickThrough)}
                >
                  {settings.overlayClickThrough ? '已开启穿透' : '正常可点击'}
                </button>
              </div>

              <div className="settings-row">
                <div className="settings-row-info">
                  <div className="settings-row-title">局内后台自动 OCR 检测（可选）</div>
                  <div className="settings-row-desc">
                    {settings.strictReadOnlyMode
                      ? '已因「纯只读安全总开关」锁定关闭；推荐日常直接手动按 Alt+F 零噪音触发。'
                      : '默认关闭以减少后台进程唤起；开启后配合画面 SHA-1 去重，仅三选一画面变化时才调用 WinRT OCR。'}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={settings.strictReadOnlyMode}
                  className={`btn btn-sm ${
                    settings.autoScanEnabled && !settings.strictReadOnlyMode
                      ? 'btn-primary'
                      : 'btn-secondary'
                  }`}
                  onClick={() =>
                    void bridge.updateSettings({ autoScanEnabled: !settings.autoScanEnabled })
                  }
                >
                  {settings.strictReadOnlyMode
                    ? '已锁定关闭'
                    : settings.autoScanEnabled
                      ? '自动检测：开'
                      : '手动按键（推荐）'}
                </button>
              </div>

              {settings.autoScanEnabled && !settings.strictReadOnlyMode && (
                <div className="settings-row">
                  <div className="settings-row-info">
                    <div className="settings-row-title">自动 OCR 检测间隔</div>
                    <div className="settings-row-desc">下限 4.5 秒，且画面未变化时直接跳过不耗 CPU</div>
                  </div>
                  <div className="segmented">
                    {[
                      [4500, '4.5 秒'],
                      [6000, '6 秒'],
                      [8000, '8 秒'],
                    ].map(([ms, label]) => (
                      <button
                        key={ms}
                        type="button"
                        className={settings.autoScanIntervalMs === ms ? 'active' : ''}
                        onClick={() => void bridge.updateSettings({ autoScanIntervalMs: Number(ms) })}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 4. Screen Box Calibration & Offline OCR Tester */}
      {activeSubTab === 'calibration' && (
        <div className="stack">
          <div className="panel">
            <div className="panel-header">
              <div>
                <div className="panel-title">
                  <Crosshair size={16} color="var(--gold-bright)" />
                  可视化三选一 / 四选一卡片区域校准（全分辨率自适应）
                </div>
                <div className="panel-subtitle" style={{ marginTop: 3 }}>
                  同时内置「常规 3 卡」与海克斯 4.0「音乐大师 4 卡」两套坐标；拖动金色框对准符文中文标题行，拖动右下角白点缩放，局内按快捷键自动判别布局。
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

            {/* 3-Card / 4-Card Calibration Switcher & Auto-Detection Mode */}
            <div
              className="row-wrap"
              style={{
                justifyContent: 'space-between',
                gap: 10,
                padding: '9px 12px',
                borderRadius: 8,
                background: 'var(--bg-inset)',
                border: '1px solid var(--border-subtle)',
                marginBottom: 12,
              }}
            >
              <div className="row-wrap" style={{ gap: 8 }}>
                <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-secondary)' }}>
                  正在校准布局：
                </span>
                <div className="segmented" aria-label="选择要微调的卡片数量布局">
                  <button
                    type="button"
                    className={calibLayout === 3 ? 'active' : ''}
                    onClick={() => setCalibLayout(3)}
                  >
                    常规 3 卡槽（三选一）
                  </button>
                  <button
                    type="button"
                    className={calibLayout === 4 ? 'active' : ''}
                    onClick={() => setCalibLayout(4)}
                  >
                    音乐大师 4 卡槽（四选一）
                  </button>
                </div>
              </div>

              <div className="row-wrap" style={{ gap: 8 }}>
                <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-secondary)' }}>
                  局内识别模式：
                </span>
                <div className="segmented" aria-label="局内三四选一识别模式">
                  {(
                    [
                      ['auto', '自动判别 3/4 卡 (推荐)'],
                      [3, '仅扫 3 卡'],
                      [4, '仅扫 4 卡'],
                    ] as const
                  ).map(([mode, label]) => (
                    <button
                      key={String(mode)}
                      type="button"
                      className={(settings.calibration.layoutMode || 'auto') === mode ? 'active' : ''}
                      onClick={() =>
                        void bridge.updateSettings({
                          calibration: {
                            ...settings.calibration,
                            layoutMode: mode,
                          },
                        })
                      }
                    >
                      {label}
                    </button>
                  ))}
                </div>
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
              slots={activeCalibSlots}
              referenceWidth={settings.calibration.referenceWidth}
              referenceHeight={settings.calibration.referenceHeight}
              backgroundImageUrl={bgImage}
              onChange={handleSlotsChange}
            />

            {/* Coordinate Readout */}
            <div className={calibLayout === 4 ? 'grid-4' : 'grid-3'} style={{ marginTop: 12 }}>
              {activeCalibSlots.map((rect, idx) => {
                const px = normalizedToPixels(
                  rect,
                  settings.calibration.referenceWidth,
                  settings.calibration.referenceHeight
                );
                return (
                  <div
                    key={idx}
                    className="build-item-row"
                    style={{ justifyContent: 'space-between' }}
                  >
                    <span style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--gold-bright)' }}>
                      {calibLayout === 4 ? `4卡·槽 ${idx + 1}` : `卡槽 ${idx + 1}`}
                    </span>
                    <span className="mono" style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                      ({px.x}, {px.y}) {px.width}×{px.height}px
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="panel">
            <div className="panel-header">
              <div className="panel-title">
                <CheckCircle2 size={16} color="var(--emerald)" />
                离线中文 OCR 容错纠偏测试
              </div>
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 8 }}>
              即使游戏内截屏识别出现错字、多字或白银/黄金噪点，离线字形混淆引擎仍可自动纠偏到官方 {db.meta.augmentCount} 张海克斯符文：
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
                  <span style={{ fontWeight: 700, fontSize: 14 }}>{ocrMatch.best.augment.name}</span>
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
        </div>
      )}

      {/* 5. Client Connection & Offline Data + One-Click Online Global Win-Rate Sync */}
      {activeSubTab === 'client' && (
        <div className="stack">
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
            <div
              style={{
                fontSize: 12.5,
                color: 'var(--text-secondary)',
                lineHeight: 1.55,
                marginBottom: 10,
              }}
            >
              {connection.lcuDiagnostic ||
                '自动通过国服注册表、盘符 lockfile 与进程参数发现客户端；若安装在自定义位置或权限受限，可在此直接指定《英雄联盟》目录（免管理员权限）。'}
            </div>
            <div className="row" style={{ gap: 8 }}>
              <input
                className="input-field mono"
                style={{ flex: 1, fontSize: 12 }}
                placeholder="例如：D:\WeGameApps\英雄联盟\LeagueClient"
                value={customDirDraft}
                onChange={(e) => setCustomDirDraft(e.target.value)}
                onBlur={() => void commitCustomGameDir()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    void commitCustomGameDir().then(() => bridge.retryLcuConnect());
                  }
                }}
              />
              {bridge.isElectron && (
                <button
                  className="btn btn-secondary btn-sm"
                  onClick={async () => {
                    const dir = await bridge.pickGameDirectory();
                    if (dir) {
                      setCustomDirDraft(dir);
                      onShowToast(`已指定游戏目录：${dir}，正在尝试连接...`);
                    }
                  }}
                >
                  <FolderOpen size={14} />
                  浏览目录
                </button>
              )}
              <button
                className="btn btn-primary btn-sm"
                onClick={async () => {
                  await commitCustomGameDir();
                  await bridge.retryLcuConnect();
                  onShowToast('已触发重新扫描国服客户端');
                }}
              >
                <RefreshCw size={14} />
                重连
              </button>
            </div>
          </div>

          {/* Software Auto-Update Card (Scheme 1: GitHub Releases Multi-Mirror + SHA-256 + One-Click Install) */}
          {(() => {
            const curVer = appUpdate?.currentVersion || pkg.version;
            const status = appUpdate?.status || 'idle';
            const distLabel =
              appUpdate?.distribution === 'portable' ? '绿色便携版 (Portable)' : '标准安装版 (NSIS)';
            const isBusy = status === 'checking' || status === 'downloading' || status === 'verifying';
            const speedText =
              appUpdate && appUpdate.speedBytesPerSec > 0
                ? appUpdate.speedBytesPerSec >= 1024 * 1024
                  ? `${(appUpdate.speedBytesPerSec / 1024 / 1024).toFixed(1)} MB/s`
                  : `${Math.round(appUpdate.speedBytesPerSec / 1024)} KB/s`
                : '';
            const releasesUrl =
              appUpdate?.releaseUrl || 'https://github.com/wtm0424/hexbox/releases';

            return (
              <div className="panel">
                <div className="panel-header">
                  <div>
                    <div className="panel-title">
                      <ArrowUpCircle size={16} color="var(--gold-bright)" />
                      软件版本与一键更新（多镜像 + SHA-256 校验）
                    </div>
                    <div className="panel-subtitle" style={{ marginTop: 3 }}>
                      应用内直接检测 GitHub Releases 新版本，自动切换国服加速节点下载并通过 SHA-256 防篡改校验，保留全部本地配置与校准框。
                    </div>
                  </div>
                  <div className="row-wrap" style={{ gap: 6 }}>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={isBusy}
                      onClick={async () => {
                        const res = await bridge.checkAppUpdate?.({ silent: false });
                        if (res?.message) onShowToast(res.message);
                      }}
                    >
                      <RefreshCw size={13} className={status === 'checking' ? 'spin' : undefined} />
                      {status === 'checking' ? '正在检查...' : '检查更新'}
                    </button>

                    {(status === 'available' || (status === 'error' && appUpdate?.assetFileName)) && (
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={async () => {
                          const res = await bridge.downloadAppUpdate?.();
                          if (res?.message) onShowToast(res.message);
                        }}
                      >
                        <Download size={13} />
                        一键下载 v{appUpdate?.latestVersion}
                      </button>
                    )}

                    {status === 'downloading' && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => void bridge.cancelAppUpdateDownload?.()}
                      >
                        取消下载
                      </button>
                    )}

                    {status === 'downloaded' && (
                      <>
                        <button
                          type="button"
                          className="btn btn-emerald btn-sm"
                          onClick={async () => {
                            const res = await bridge.installAppUpdate?.();
                            if (res && !res.ok && res.error) onShowToast(res.error);
                          }}
                        >
                          <CheckCircle2 size={13} />
                          {appUpdate?.distribution === 'portable'
                            ? '运行新版并退出旧版'
                            : '立即安装并重启'}
                        </button>
                        <button
                          type="button"
                          className="btn btn-subtle btn-sm"
                          onClick={async () => {
                            const res = await bridge.openAppUpdateFolder?.();
                            if (res && !res.ok && res.error) onShowToast(res.error);
                          }}
                        >
                          <FolderOpen size={13} />
                          打开目录
                        </button>
                      </>
                    )}

                    <button
                      type="button"
                      className="btn btn-subtle btn-sm"
                      onClick={async () => {
                        const res = await bridge.openExternalUrl?.(releasesUrl);
                        if (res && !res.ok && res.error) onShowToast(res.error);
                      }}
                    >
                      <ExternalLink size={13} />
                      Releases
                    </button>
                  </div>
                </div>

                <div className="grid-3" style={{ marginBottom: 10 }}>
                  <div className="build-item-row" style={{ justifyContent: 'space-between' }}>
                    <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>当前版本</span>
                    <span className="mono" style={{ fontWeight: 700 }}>
                      v{curVer}
                    </span>
                  </div>
                  <div className="build-item-row" style={{ justifyContent: 'space-between' }}>
                    <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>运行形态</span>
                    <span style={{ fontWeight: 600, fontSize: 12 }}>{distLabel}</span>
                  </div>
                  <div className="build-item-row" style={{ justifyContent: 'space-between' }}>
                    <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>最新版本</span>
                    <span
                      className="mono"
                      style={{
                        fontWeight: 700,
                        color:
                          status === 'available' || status === 'downloaded'
                            ? 'var(--emerald)'
                            : 'var(--text-primary)',
                      }}
                    >
                      {appUpdate?.latestVersion ? `v${appUpdate.latestVersion}` : '未检查'}
                    </span>
                  </div>
                </div>

                {(status === 'downloading' || status === 'verifying' || status === 'downloaded') &&
                  appUpdate && (
                    <div
                      className="stack"
                      style={{
                        gap: 6,
                        marginBottom: 10,
                        padding: '10px 12px',
                        borderRadius: 'var(--radius-sm)',
                        background:
                          status === 'downloaded' ? 'var(--emerald-soft)' : 'var(--bg-inset)',
                        border:
                          status === 'downloaded'
                            ? '1px solid rgba(31, 122, 83, 0.35)'
                            : '1px solid var(--border-subtle)',
                      }}
                    >
                      <div
                        className="row-wrap mono"
                        style={{ justifyContent: 'space-between', fontSize: 11.5, gap: 8 }}
                      >
                        <span style={{ fontWeight: 700 }}>
                          {status === 'downloaded'
                            ? `✓ 已校验通过：${appUpdate.assetFileName}`
                            : status === 'verifying'
                              ? '正在进行 SHA-256 完整性校验...'
                              : `${(appUpdate.downloadedBytes / 1024 / 1024).toFixed(1)} / ${(
                                  Math.max(1, appUpdate.totalBytes) /
                                  1024 /
                                  1024
                                ).toFixed(1)} MB (${appUpdate.progressPercent}%)`}
                        </span>
                        <span style={{ color: 'var(--text-secondary)' }}>
                          {[speedText, appUpdate.activeMirror].filter(Boolean).join(' · ')}
                        </span>
                      </div>
                      <div className="update-progress-track">
                        <div
                          className={`update-progress-fill ${status === 'downloaded' ? 'ready' : ''}`}
                          style={{
                            width: `${
                              status === 'downloaded' || status === 'verifying'
                                ? 100
                                : Math.max(2, appUpdate.progressPercent)
                            }%`,
                          }}
                        />
                      </div>
                      {status === 'downloaded' && appUpdate.assetSha256 && (
                        <div className="mono" style={{ fontSize: 11, color: 'var(--emerald)' }}>
                          SHA-256 校验一致：{appUpdate.assetSha256.slice(0, 16)}…
                          {appUpdate.assetSha256.slice(-12)}
                        </div>
                      )}
                    </div>
                  )}

                {appUpdate?.message &&
                  status !== 'downloading' &&
                  status !== 'verifying' &&
                  status !== 'downloaded' && (
                    <div
                      className="build-item-row"
                      style={{
                        marginBottom: 10,
                        fontSize: 12,
                        borderColor:
                          status === 'error'
                            ? 'rgba(194, 65, 54, 0.35)'
                            : status === 'available'
                              ? 'var(--border-gold)'
                              : 'rgba(31, 122, 83, 0.35)',
                        background:
                          status === 'error'
                            ? 'var(--coral-soft)'
                            : status === 'available'
                              ? 'var(--gold-soft)'
                              : 'var(--emerald-soft)',
                      }}
                    >
                      {appUpdate.message}
                      {appUpdate.error && status === 'error' ? `（${appUpdate.error}）` : ''}
                    </div>
                  )}

                {appUpdate?.notes && appUpdate.notes.length > 0 && (
                  <div
                    style={{
                      marginBottom: 10,
                      padding: '9px 12px',
                      borderRadius: 'var(--radius-sm)',
                      background: 'var(--bg-inset)',
                      border: '1px solid var(--border-subtle)',
                      fontSize: 12,
                      color: 'var(--text-secondary)',
                      lineHeight: 1.6,
                    }}
                  >
                    <div
                      style={{
                        fontWeight: 700,
                        color: 'var(--text-primary)',
                        marginBottom: 4,
                      }}
                    >
                      v{appUpdate.latestVersion} 更新日志
                    </div>
                    {appUpdate.notes.map((line, i) => (
                      <div key={i}>• {line}</div>
                    ))}
                  </div>
                )}

                <div style={{ fontSize: 11.5, color: 'var(--text-muted)', lineHeight: 1.6 }}>
                  • 加速节点自动故障切换：GHFast → GH-Proxy → GHProxy.net → GitHub Releases 直连；下载前检验 PE 可执行头，下载后与启动安装前双重核对 SHA-256 哈希，任一异常自动丢弃并切下一节点。
                </div>
              </div>
            );
          })()}

          <div className="panel">
            <div className="panel-header">
              <div>
                <div className="panel-title">
                  <Database size={16} color="var(--gold-bright)" />
                  离线官方数据包 & 一键在线更新全服胜率
                </div>
                <div className="panel-subtitle" style={{ marginTop: 3 }}>
                  小版本更新无需重下 .exe：点击右侧按钮直接从公开源 czgreat/aramhex-data 拉取最新国服胜率快照并热生效。
                </div>
              </div>
              <div className="row" style={{ gap: 8 }}>
                <span className="tag-chip good">100% 离线可用</span>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={syncingStats}
                  onClick={() => void handleSyncGlobalStats()}
                >
                  <CloudDownload size={14} className={syncingStats ? 'spin' : ''} />
                  {syncingStats ? '正在同步胜率快照...' : '一键在线更新全服胜率'}
                </button>
              </div>
            </div>

            <div className="grid-3" style={{ marginBottom: 12 }}>
              <div className="build-item-row" style={{ justifyContent: 'space-between' }}>
                <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>客户端基础库</span>
                <span className="mono" style={{ fontWeight: 700 }}>
                  Patch {db.meta.patch} · {db.meta.augmentCount} 符文
                </span>
              </div>
              <div className="build-item-row" style={{ justifyContent: 'space-between' }}>
                <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>全服胜率快照</span>
                <span className="mono" style={{ fontWeight: 700, color: 'var(--emerald)' }}>
                  {db.globalStatsMeta
                    ? `Patch ${db.globalStatsMeta.patch} · ${Math.round(
                        db.globalStatsMeta.validMatches / 10000
                      ).toLocaleString('zh-CN')} 万场`
                    : '内建基准'}
                </span>
              </div>
              <div className="build-item-row" style={{ justifyContent: 'space-between' }}>
                <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>快照更新时间</span>
                <span className="mono" style={{ fontWeight: 700, fontSize: 11.5 }}>
                  {snapshotTimeText}
                </span>
              </div>
            </div>

            {lastSyncNote && (
              <div
                className="build-item-row"
                style={{
                  marginBottom: 10,
                  borderColor: 'rgba(31, 122, 83, 0.35)',
                  background: 'var(--emerald-soft)',
                  fontSize: 12,
                  color: 'var(--text-primary)',
                }}
              >
                {lastSyncNote}
              </div>
            )}

            <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.65 }}>
              <div>
                • 在线同步内置国内友好 CDN 多节点自动容灾（jsDelivr Fastly / Global CDN / GHFast / GitHub Raw），拉取后持久化到本地用户目录并即时热更新，无需重启软件。
              </div>
              <div>
                • 英雄、符文与装备图标及官方中文文案来自拳头 <strong>Data Dragon</strong> 与{' '}
                <strong>CommunityDragon</strong>；全服海克斯大乱斗真实胜率源自开源项目{' '}
                <strong>github.com/czgreat/aramhex-data</strong>（遵循{' '}
                <strong>CC BY-NC 4.0</strong> 非商业共享协议）。
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
