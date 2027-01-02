import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpCircle,
  BookOpen,
  CheckCircle2,
  Crosshair,
  Download,
  Eye,
  EyeOff,
  Hexagon,
  LayoutDashboard,
  Layers,
  Moon,
  Search,
  Settings,
  Sun,
  X,
} from 'lucide-react';
import pkg from '../package.json';
import { createDatabaseWithGlobalStats } from './data/database';
import { getBridge } from './services/bridge';
import type {
  AppUpdateState,
  HexPilotStateSnapshot,
  RawGlobalStatsDataset,
} from './types/game';
import { CalibrationView, type SettingsSubTab } from './components/CalibrationView';
import { DatabaseView } from './components/DatabaseView';
import { FullscreenCalibration } from './components/FullscreenCalibration';
import { LiveCompanionView } from './components/LiveCompanionView';
import { MatchLookupView, type LookupNavigationTarget } from './components/MatchLookupView';
import { OverlayHud } from './components/OverlayHud';

type MainTab = 'live' | 'lookup' | 'database' | 'calibration';

function getWindowRoute(): 'main' | 'overlay' | 'calibration' {
  const hash = window.location.hash.replace(/^#\/?/, '').toLowerCase();
  if (hash === 'overlay') return 'overlay';
  if (hash === 'calibration') return 'calibration';
  return 'main';
}

function formatUpdateSpeed(bytesPerSec: number): string {
  if (!bytesPerSec || bytesPerSec <= 0) return '';
  if (bytesPerSec >= 1024 * 1024) return `${(bytesPerSec / 1024 / 1024).toFixed(1)} MB/s`;
  return `${Math.round(bytesPerSec / 1024)} KB/s`;
}

export function App() {
  const bridge = useMemo(() => getBridge(), []);
  const [route, setRoute] = useState<'main' | 'overlay' | 'calibration'>(getWindowRoute);
  const [tab, setTab] = useState<MainTab>('live');
  const [settingsSubTab, setSettingsSubTab] = useState<SettingsSubTab>('general');
  const [settingsSubTabNonce, setSettingsSubTabNonce] = useState(0);
  const [lookupTarget, setLookupTarget] = useState<LookupNavigationTarget>({ mode: 'player', nonce: 0 });
  const [state, setState] = useState<HexPilotStateSnapshot | null>(null);
  const [globalStatsOverride, setGlobalStatsOverride] = useState<RawGlobalStatsDataset | null>(null);
  const [appUpdate, setAppUpdate] = useState<AppUpdateState | null>(null);
  const [dismissedUpdateVer, setDismissedUpdateVer] = useState<string | null>(null);
  const [showEmbeddedOverlay, setShowEmbeddedOverlay] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((msg: string, durationMs = 3400) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToast(msg);
    toastTimerRef.current = window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
      toastTimerRef.current = null;
    }, durationMs);
  }, []);

  const activeDb = useMemo(
    () => createDatabaseWithGlobalStats(globalStatsOverride),
    [globalStatsOverride]
  );

  const openSettingsTab = (subTab: SettingsSubTab) => {
    setSettingsSubTab(subTab);
    setSettingsSubTabNonce((n) => n + 1);
    setTab('calibration');
  };

  const activeTheme: 'light' | 'dark' =
    route === 'main' ? (state?.settings?.theme === 'dark' ? 'dark' : 'light') : 'dark';

  useEffect(() => {
    const onHash = () => setRoute(getWindowRoute());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = activeTheme;
  }, [activeTheme]);

  useEffect(() => {
    if (route === 'overlay' || route === 'calibration') {
      document.body.classList.add('transparent-mode');
    } else {
      document.body.classList.remove('transparent-mode');
    }
  }, [route]);

  useEffect(() => {
    let mounted = true;
    void bridge.getState().then((initial) => {
      if (mounted) setState(initial);
    });
    void bridge.getGlobalStatsOverride?.().then((override) => {
      if (mounted && override) setGlobalStatsOverride(override);
    });
    void bridge.getAppUpdateState?.().then((upd) => {
      if (mounted && upd) setAppUpdate(upd);
    });
    const unsub = bridge.onStateUpdate((next) => {
      if (mounted) setState(next);
    });
    const unsubStats = bridge.onGlobalStatsUpdated?.((dataset) => {
      if (mounted) setGlobalStatsOverride(dataset);
    });
    const unsubUpdate = bridge.onAppUpdateState?.((next) => {
      if (mounted) setAppUpdate(next);
    });
    const unsubToast = bridge.onToast?.((msg) => {
      if (mounted && msg) {
        showToast(msg, 3600);
      }
    });
    return () => {
      mounted = false;
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
      unsub();
      unsubStats?.();
      unsubUpdate?.();
      unsubToast?.();
    };
  }, [bridge, showToast]);

  const toggleTheme = async () => {
    const next: 'light' | 'dark' = activeTheme === 'light' ? 'dark' : 'light';
    await bridge.updateSettings({ theme: next });
    showToast(next === 'light' ? '已切换为暖白宣纸浅色主题' : '已切换为暗金深色主题');
  };

  const handleInstallUpdate = async () => {
    const res = await bridge.installAppUpdate?.();
    if (res && !res.ok && res.error) {
      showToast(res.error, 4500);
    }
  };

  if (!state) {
    return (
      <div
        style={{
          height: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: 'var(--text-secondary)',
          fontSize: 14,
        }}
      >
        正在加载 HexPilot 离线引擎与 Patch {activeDb.meta.patch} 数据库...
      </div>
    );
  }

  if (route === 'overlay') {
    return <OverlayHud state={state} db={activeDb} bridge={bridge} />;
  }

  if (route === 'calibration') {
    return <FullscreenCalibration state={state} bridge={bridge} />;
  }

  const tabTitles: Record<MainTab, string> = {
    live: '实时对局与三/四选一决策',
    lookup: '国服战绩与 10 人查分',
    database: '英雄与海克斯离线图鉴',
    calibration: '设置中心与屏幕校准',
  };

  const currentVersionLabel = appUpdate?.currentVersion || pkg.version;
  const hasActionableUpdate = Boolean(
    appUpdate &&
      (appUpdate.status === 'available' ||
        appUpdate.status === 'downloading' ||
        appUpdate.status === 'verifying' ||
        appUpdate.status === 'downloaded')
  );
  const showUpdateBanner = Boolean(
    hasActionableUpdate &&
      appUpdate &&
      (appUpdate.status === 'downloading' ||
        appUpdate.status === 'verifying' ||
        dismissedUpdateVer !== appUpdate.latestVersion)
  );

  return (
    <div className="app-shell">
      {/* Left Navigation Sidebar */}
      <aside className="sidebar">
        <div className="brand-header">
          <div className="brand-mark">
            <Hexagon size={19} strokeWidth={2.2} />
          </div>
          <div>
            <div className="brand-title">HexPilot</div>
            <div className="brand-sub mono">
              v{currentVersionLabel} · 数据 {activeDb.meta.patch}
            </div>
          </div>
        </div>

        <div className="nav-section-label">工作台</div>
        <nav className="nav-list" aria-label="主导航">
          <button
            className={`nav-item ${tab === 'live' ? 'active' : ''}`}
            onClick={() => setTab('live')}
          >
            <span className="nav-num">01</span>
            <LayoutDashboard size={15} />
            <span>实时对局</span>
          </button>
          <button
            className={`nav-item ${tab === 'lookup' ? 'active' : ''}`}
            onClick={() => {
              setLookupTarget((prev) => ({ mode: 'player', query: '', nonce: prev.nonce + 1 }));
              setTab('lookup');
            }}
          >
            <span className="nav-num">02</span>
            <Search size={15} />
            <span>战绩 / 10人</span>
          </button>
          <button
            className={`nav-item ${tab === 'database' ? 'active' : ''}`}
            onClick={() => setTab('database')}
          >
            <span className="nav-num">03</span>
            <BookOpen size={15} />
            <span>符文图鉴</span>
          </button>
          <button
            className={`nav-item ${tab === 'calibration' ? 'active' : ''}`}
            onClick={() => openSettingsTab(hasActionableUpdate ? 'client' : 'general')}
          >
            <span className="nav-num">04</span>
            <Settings size={15} />
            <span>设置中心</span>
            {hasActionableUpdate && appUpdate && (
              <span
                className={`nav-update-pill mono ${appUpdate.status === 'downloaded' ? 'ready' : ''}`}
              >
                {appUpdate.status === 'downloaded'
                  ? '可安装'
                  : appUpdate.status === 'downloading'
                    ? `${appUpdate.progressPercent}%`
                    : appUpdate.status === 'verifying'
                      ? '校验'
                      : '新版'}
              </span>
            )}
          </button>
        </nav>

        <div className="sidebar-footer">
          <div className="status-card">
            <div className="status-row">
              <span>
                <span
                  className={`status-dot ${state.connection.lcuConnected ? 'ok' : 'off'}`}
                />
                国服 WeGame / LCU
              </span>
              <span className="mono">{state.connection.lcuConnected ? '在线' : '待机'}</span>
            </div>
            {state.connection.lcuDiagnostic && !state.connection.lcuConnected && (
              <div
                style={{
                  fontSize: 11,
                  color: 'var(--amber)',
                  lineHeight: 1.4,
                  background: 'var(--amber-soft)',
                  borderRadius: 6,
                  padding: '5px 7px',
                }}
              >
                {state.connection.lcuDiagnostic}
                <div className="row" style={{ gap: 6, marginTop: 5 }}>
                  <button
                    className="btn btn-subtle btn-sm"
                    style={{ padding: '2px 7px', fontSize: 11 }}
                    onClick={async () => {
                      await bridge.retryLcuConnect();
                      showToast('已重新扫描国服客户端连接');
                    }}
                  >
                    重连
                  </button>
                  <button
                    className="btn btn-subtle btn-sm"
                    style={{ padding: '2px 7px', fontSize: 11 }}
                    onClick={() => openSettingsTab('client')}
                  >
                    指定目录
                  </button>
                </div>
              </div>
            )}
            <div className="status-row">
              <span>
                <span
                  className={`status-dot ${
                    state.connection.liveClientConnected ? 'ok' : 'off'
                  }`}
                />
                2999 实时对局
              </span>
              <span className="mono">
                {state.connection.liveClientConnected ? '游戏中' : '待机'}
              </span>
            </div>
            <div className="status-row">
              <span>
                <span className="status-dot ok" />
                安全模式
              </span>
              <span style={{ color: 'var(--emerald)', fontSize: 11 }}>
                {state.settings.strictReadOnlyMode ? '纯只读锁定' : '零注入/按需发送'}
              </span>
            </div>
          </div>

          <button
            className="btn btn-secondary btn-sm"
            style={{ width: '100%' }}
            onClick={() => {
              if (bridge.isElectron) {
                void bridge.toggleOverlay();
              } else {
                setShowEmbeddedOverlay((v) => !v);
              }
            }}
          >
            {bridge.isElectron ? (
              state.settings.overlayVisible ? (
                <>
                  <EyeOff size={14} /> 隐藏桌面悬浮窗
                </>
              ) : (
                <>
                  <Eye size={14} /> 显示桌面悬浮窗
                </>
              )
            ) : (
              <>
                <Layers size={14} />
                {showEmbeddedOverlay ? '关闭悬浮窗预览' : '预览游戏旁悬浮窗'}
              </>
            )}
          </button>
        </div>
      </aside>

      {/* Main Content Container */}
      <main className="main-area">
        <header className="topbar">
          <div className="topbar-left">
            <h1 className="page-title">{tabTitles[tab]}</h1>
            <span className="patch-pill mono">
              Patch {activeDb.meta.patch} · {activeDb.meta.augmentCount} 符文
              {activeDb.globalStatsMeta
                ? ` · ${Math.round(activeDb.globalStatsMeta.validMatches / 10000).toLocaleString('zh-CN')}万场国服胜率`
                : ' · 开源免费'}
            </span>
          </div>

          <div className="topbar-actions">
            <button
              className="btn btn-subtle btn-sm"
              onClick={() => void toggleTheme()}
              title={activeTheme === 'light' ? '切换到暗金深色主题' : '切换到暖白宣纸浅色主题'}
              aria-label="切换浅色深色主题"
            >
              {activeTheme === 'light' ? <Moon size={14} /> : <Sun size={14} />}
              {activeTheme === 'light' ? '深色' : '浅色'}
            </button>
            <button
              className="btn btn-subtle btn-sm"
              onClick={() => openSettingsTab('calibration')}
            >
              <Crosshair size={14} />
              校准 ({state.settings.calibration.referenceWidth}×{state.settings.calibration.referenceHeight})
            </button>
            <button
              className={`btn btn-sm ${
                state.connection.simulatorActive ? 'btn-emerald' : 'btn-secondary'
              }`}
              onClick={() =>
                bridge.setSimulatorMode(!state.connection.simulatorActive, 'InProgress')
              }
            >
              {state.connection.simulatorActive ? '模拟模式：开' : '模拟模式：关'}
            </button>
          </div>
        </header>

        <div className={`content-scroll ${tab === 'lookup' ? 'dense-scroll' : ''}`}>
          {/* Non-intrusive Main-Window Update Banner (never interrupts Overlay HUD) */}
          {showUpdateBanner && appUpdate && (
            <div
              className={`update-banner ${appUpdate.status === 'downloaded' ? 'ready' : ''}`}
              role="region"
              aria-label="软件版本更新提示"
            >
              <div className="row-wrap" style={{ justifyContent: 'space-between', gap: 10 }}>
                <div className="row" style={{ gap: 8, minWidth: 0 }}>
                  {appUpdate.status === 'downloaded' ? (
                    <CheckCircle2 size={16} color="var(--emerald)" style={{ flexShrink: 0 }} />
                  ) : (
                    <ArrowUpCircle size={16} color="var(--gold-bright)" style={{ flexShrink: 0 }} />
                  )}
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)' }}>
                      {appUpdate.status === 'downloaded'
                        ? `新版 HexPilot v${appUpdate.latestVersion} 已就绪（SHA-256 校验通过）`
                        : appUpdate.status === 'downloading'
                          ? `正在下载 HexPilot v${appUpdate.latestVersion} · ${appUpdate.progressPercent}%`
                          : appUpdate.status === 'verifying'
                            ? `正在校验 HexPilot v${appUpdate.latestVersion} SHA-256 完整性...`
                            : `发现新版本 HexPilot v${appUpdate.latestVersion}`}
                    </div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 2 }}>
                      {appUpdate.status === 'downloading'
                        ? `${(appUpdate.downloadedBytes / 1024 / 1024).toFixed(1)} / ${(
                            Math.max(1, appUpdate.totalBytes) /
                            1024 /
                            1024
                          ).toFixed(1)} MB${
                            appUpdate.speedBytesPerSec > 0
                              ? ` · ${formatUpdateSpeed(appUpdate.speedBytesPerSec)}`
                              : ''
                          }${appUpdate.activeMirror ? ` · 节点：${appUpdate.activeMirror}` : ''}`
                        : appUpdate.notes[0] || appUpdate.message || '包含性能优化与最新体验修复'}
                    </div>
                  </div>
                </div>

                <div className="row-wrap" style={{ gap: 6 }}>
                  {appUpdate.status === 'available' && (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => void bridge.downloadAppUpdate?.()}
                    >
                      <Download size={13} />
                      一键下载更新
                    </button>
                  )}
                  {appUpdate.status === 'downloading' && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => void bridge.cancelAppUpdateDownload?.()}
                    >
                      取消下载
                    </button>
                  )}
                  {appUpdate.status === 'downloaded' && (
                    <button
                      type="button"
                      className="btn btn-emerald btn-sm"
                      onClick={() => void handleInstallUpdate()}
                    >
                      {appUpdate.distribution === 'portable' ? '运行新版便携端' : '立即安装并重启'}
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-subtle btn-sm"
                    onClick={() => openSettingsTab('client')}
                  >
                    更新详情
                  </button>
                  {appUpdate.status !== 'downloading' && appUpdate.status !== 'verifying' && (
                    <button
                      type="button"
                      className="btn btn-subtle btn-sm"
                      style={{ padding: '4px 6px' }}
                      aria-label="本次暂不提示"
                      title="本次启动暂不提示（随时可在设置中心更新）"
                      onClick={() => setDismissedUpdateVer(appUpdate.latestVersion || 'dismissed')}
                    >
                      <X size={13} />
                    </button>
                  )}
                </div>
              </div>

              {(appUpdate.status === 'downloading' || appUpdate.status === 'verifying') && (
                <div className="update-progress-track">
                  <div
                    className="update-progress-fill"
                    style={{ width: `${Math.max(3, appUpdate.progressPercent)}%` }}
                  />
                </div>
              )}
            </div>
          )}

          <div
            style={
              showEmbeddedOverlay
                ? { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 352px', gap: 18, alignItems: 'start' }
                : undefined
            }
          >
            <div>
              {tab === 'live' && (
                <LiveCompanionView
                  state={state}
                  db={activeDb}
                  bridge={bridge}
                  onShowToast={showToast}
                  onLookupPlayer={(puuid, riotId) => {
                    const usePuuid = Boolean(puuid && !puuid.startsWith('sim-') && !puuid.startsWith('demo-'));
                    setLookupTarget((prev) => ({
                      mode: 'player',
                      query: usePuuid ? `puuid:${puuid}` : riotId,
                      displayLabel: riotId,
                      nonce: prev.nonce + 1,
                    }));
                    setTab('lookup');
                  }}
                  onOpenLiveScout={() => {
                    setLookupTarget((prev) => ({ mode: 'scout', nonce: prev.nonce + 1 }));
                    setTab('lookup');
                  }}
                />
              )}
              {tab === 'lookup' && (
                <MatchLookupView
                  db={activeDb}
                  bridge={bridge}
                  initialTarget={lookupTarget}
                  theme={activeTheme}
                  horseChatPrefs={state.settings.horseChat}
                  horseRules={state.settings.horseRules}
                  strictReadOnlyMode={Boolean(state.settings.strictReadOnlyMode)}
                  onShowToast={showToast}
                />
              )}
              {tab === 'database' && <DatabaseView db={activeDb} />}
              {tab === 'calibration' && (
                <CalibrationView
                  settings={state.settings}
                  connection={state.connection}
                  db={activeDb}
                  bridge={bridge}
                  appUpdate={appUpdate}
                  initialSubTab={settingsSubTab}
                  subTabNonce={settingsSubTabNonce}
                  onShowToast={showToast}
                />
              )}
            </div>

            {showEmbeddedOverlay && (
              <div style={{ position: 'sticky', top: 0 }}>
                <OverlayHud
                  state={state}
                  db={activeDb}
                  bridge={bridge}
                  embeddedPreview
                />
              </div>
            )}
          </div>
        </div>
      </main>

      {/* Subtle Floating Toast */}
      {toast && (
        <div
          role="status"
          style={{
            position: 'fixed',
            bottom: 20,
            right: 24,
            zIndex: 90,
            background: 'var(--bg-toast)',
            border: '1px solid var(--border-gold)',
            color: 'var(--text-toast)',
            padding: '10px 15px',
            borderRadius: 9,
            fontSize: 13,
            boxShadow: 'var(--shadow-popover)',
          }}
        >
          {toast}
        </div>
      )}
    </div>
  );
}

export default App;
