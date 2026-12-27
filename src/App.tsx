import { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Crosshair,
  Eye,
  EyeOff,
  Hexagon,
  History,
  LayoutDashboard,
  Layers,
  Moon,
  Search,
  Sun,
} from 'lucide-react';
import { defaultDatabase } from './data/database';
import { getBridge } from './services/bridge';
import type { HexPilotStateSnapshot } from './types/game';
import { CalibrationView } from './components/CalibrationView';
import { DatabaseView } from './components/DatabaseView';
import { FullscreenCalibration } from './components/FullscreenCalibration';
import { HistoryView } from './components/HistoryView';
import { LiveCompanionView } from './components/LiveCompanionView';
import { MatchLookupView, type LookupNavigationTarget } from './components/MatchLookupView';
import { OverlayHud } from './components/OverlayHud';

type MainTab = 'live' | 'lookup' | 'database' | 'history' | 'calibration';

function getWindowRoute(): 'main' | 'overlay' | 'calibration' {
  const hash = window.location.hash.replace(/^#\/?/, '').toLowerCase();
  if (hash === 'overlay') return 'overlay';
  if (hash === 'calibration') return 'calibration';
  return 'main';
}

export function App() {
  const bridge = useMemo(() => getBridge(), []);
  const [route, setRoute] = useState<'main' | 'overlay' | 'calibration'>(getWindowRoute);
  const [tab, setTab] = useState<MainTab>('live');
  const [lookupTarget, setLookupTarget] = useState<LookupNavigationTarget>({ mode: 'player', nonce: 0 });
  const [state, setState] = useState<HexPilotStateSnapshot | null>(null);
  const [showEmbeddedOverlay, setShowEmbeddedOverlay] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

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
    const unsub = bridge.onStateUpdate((next) => {
      if (mounted) setState(next);
    });
    return () => {
      mounted = false;
      unsub();
    };
  }, [bridge]);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 3400);
  };

  const toggleTheme = async () => {
    const next: 'light' | 'dark' = activeTheme === 'light' ? 'dark' : 'light';
    await bridge.updateSettings({ theme: next });
    showToast(next === 'light' ? '已切换为暖白宣纸浅色主题' : '已切换为暗金深色主题');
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
        正在加载 HexPilot 离线引擎与 Patch {defaultDatabase.meta.patch} 数据库...
      </div>
    );
  }

  if (route === 'overlay') {
    return <OverlayHud state={state} db={defaultDatabase} bridge={bridge} />;
  }

  if (route === 'calibration') {
    return <FullscreenCalibration state={state} bridge={bridge} />;
  }

  const tabTitles: Record<MainTab, string> = {
    live: '实时对局与三选一决策',
    lookup: '国服战绩与 10 人查分',
    database: '英雄与海克斯离线图鉴',
    history: '本地赛后复盘记录',
    calibration: '屏幕框选校准与设置',
  };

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
            <div className="brand-sub mono">v1.2.0 · 数据 {defaultDatabase.meta.patch}</div>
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
            className={`nav-item ${tab === 'history' ? 'active' : ''}`}
            onClick={() => setTab('history')}
          >
            <span className="nav-num">04</span>
            <History size={15} />
            <span>本地复盘</span>
          </button>
          <button
            className={`nav-item ${tab === 'calibration' ? 'active' : ''}`}
            onClick={() => setTab('calibration')}
          >
            <span className="nav-num">05</span>
            <Crosshair size={15} />
            <span>校准与设置</span>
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
                    onClick={() => setTab('calibration')}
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
              <span style={{ color: 'var(--emerald)', fontSize: 11 }}>不读内存/不注入</span>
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
              Patch {defaultDatabase.meta.patch} · {defaultDatabase.meta.augmentCount} 符文 · 开源免费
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
              onClick={() => setTab('calibration')}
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
                  db={defaultDatabase}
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
                  db={defaultDatabase}
                  bridge={bridge}
                  initialTarget={lookupTarget}
                  theme={activeTheme}
                  onShowToast={showToast}
                />
              )}
              {tab === 'database' && <DatabaseView db={defaultDatabase} />}
              {tab === 'history' && <HistoryView history={state.history} db={defaultDatabase} />}
              {tab === 'calibration' && (
                <CalibrationView
                  settings={state.settings}
                  connection={state.connection}
                  db={defaultDatabase}
                  bridge={bridge}
                  onShowToast={showToast}
                />
              )}
            </div>

            {showEmbeddedOverlay && (
              <div style={{ position: 'sticky', top: 0 }}>
                <OverlayHud
                  state={state}
                  db={defaultDatabase}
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
