import {
  Bot,
  Code2,
  LayoutDashboard,
  LogOut,
  MessageSquare,
  Radio,
  Smartphone,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import { apiFetch, getSocketBaseUrl, getStoredToken, setStoredToken } from './lib/api';
import type { OverviewStats, SessionItem } from './lib/types';
import { AutomationPage } from './pages/AutomationPage';
import { BroadcastsPage } from './pages/BroadcastsPage';
import { DevicesPage } from './pages/DevicesPage';
import { DeveloperPage } from './pages/DeveloperPage';
import { MessagesPage } from './pages/MessagesPage';
import { OverviewPage } from './pages/OverviewPage';

type TabKey = 'overview' | 'devices' | 'messages' | 'broadcasts' | 'automation' | 'developer';

const NAV_ITEMS: Array<{ key: TabKey; label: string; subtitle: string; icon: typeof LayoutDashboard }> = [
  {
    key: 'overview',
    label: 'Overview',
    subtitle: 'Ringkasan metrik gateway, volume pesan 7 hari, dan status perangkat',
    icon: LayoutDashboard,
  },
  {
    key: 'devices',
    label: 'Devices & QR',
    subtitle: 'Kelola 1–10 nomor WhatsApp, scan QR, pairing code, dan anti-ban',
    icon: Smartphone,
  },
  {
    key: 'messages',
    label: 'Pesan & Tester',
    subtitle: 'Kirim pesan teks/media/dokumen dan pantau log real-time',
    icon: MessageSquare,
  },
  {
    key: 'broadcasts',
    label: 'Broadcast',
    subtitle: 'Kampanye pesan massal dengan template variabel & jadwal kirim',
    icon: Radio,
  },
  {
    key: 'automation',
    label: 'Auto-Reply & AI',
    subtitle: 'Aturan kata kunci/regex, AI chatbot, dan human handoff',
    icon: Bot,
  },
  {
    key: 'developer',
    label: 'API & Webhook',
    subtitle: 'Kelola X-API-Key, log webhook, dan dokumentasi OpenAPI',
    icon: Code2,
  },
];

export default function App() {
  const [token, setToken] = useState<string | null>(() => getStoredToken());
  const [email, setEmail] = useState('admin@gateway.local');
  const [password, setPassword] = useState('');
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loggingIn, setLoggingIn] = useState(false);

  const [activeTab, setActiveTab] = useState<TabKey>('overview');
  const [socketConnected, setSocketConnected] = useState(false);
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [stats, setStats] = useState<OverviewStats | null>(null);
  const [qrMap, setQrMap] = useState<Record<string, { qrDataUrl: string | null }>>({});
  const [liveMessagesTrigger, setLiveMessagesTrigger] = useState(0);

  const refreshCore = useCallback(async () => {
    if (!token) return;
    try {
      const [sRes, stRes] = await Promise.all([
        apiFetch<{ data: SessionItem[] }>('/api/v1/sessions'),
        apiFetch<{ data: OverviewStats }>('/api/v1/stats/overview'),
      ]);
      setSessions(sRes.data);
      setStats(stRes.data);
    } catch {
      if (!getStoredToken()) {
        setToken(null);
      }
    }
  }, [token]);

  useEffect(() => {
    if (!token) return;
    refreshCore();

    const socket = io(getSocketBaseUrl(), {
      auth: { token },
      transports: ['websocket', 'polling'],
    });

    socket.on('connect', () => setSocketConnected(true));
    socket.on('disconnect', () => setSocketConnected(false));

    socket.on('session:qr', (payload: { sessionId: string; qrDataUrl: string | null }) => {
      setQrMap((prev) => ({
        ...prev,
        [payload.sessionId]: { qrDataUrl: payload.qrDataUrl },
      }));
    });

    socket.on('session:status', () => {
      refreshCore();
    });

    socket.on('message:new', () => {
      setLiveMessagesTrigger((v) => v + 1);
      refreshCore();
    });

    socket.on('message:status', () => {
      setLiveMessagesTrigger((v) => v + 1);
    });

    return () => {
      socket.disconnect();
    };
  }, [token, refreshCore]);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setLoggingIn(true);
    setLoginError(null);
    try {
      const res = await apiFetch<{ token: string }>('/api/v1/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      setStoredToken(res.token);
      setToken(res.token);
      setPassword('');
    } catch (err) {
      setLoginError((err as Error).message);
    } finally {
      setLoggingIn(false);
    }
  }

  function handleLogout() {
    setStoredToken(null);
    setToken(null);
  }

  if (!token) {
    return (
      <main className="auth-shell">
        <section className="auth-card">
          <div className="brand-mark" style={{ marginBottom: 8 }}>
            <span className="brand-icon">
              <MessageSquare size={18} />
            </span>
            <span>WA Gateway</span>
          </div>
          <p className="card-desc" style={{ marginBottom: 24 }}>
            Masuk ke panel kontrol Multi-Device WhatsApp Gateway Anda.
          </p>

          {loginError && (
            <div className="alert alert-danger" style={{ marginBottom: 16 }}>
              <span>{loginError}</span>
            </div>
          )}

          <form className="form-stack" onSubmit={handleLogin}>
            <div className="field">
              <label htmlFor="login-email">Email Admin</label>
              <input
                id="login-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="login-password">Password</label>
              <input
                id="login-password"
                type="password"
                required
                placeholder="Masukkan password admin"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
            <button id="btn-login" type="submit" className="btn btn-primary" disabled={loggingIn}>
              {loggingIn ? 'Memverifikasi...' : 'Masuk Dashboard'}
            </button>
          </form>
        </section>
      </main>
    );
  }

  const activeNav = NAV_ITEMS.find((n) => n.key === activeTab)!;

  return (
    <div className="app-layout">
      <aside className="sidebar">
        <div className="brand-mark">
          <span className="brand-icon">
            <MessageSquare size={18} />
          </span>
          <span>WA Gateway</span>
        </div>

        <nav className="sidebar-nav" aria-label="Navigasi utama">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.key}
                id={`nav-${item.key}`}
                type="button"
                className={`nav-item ${activeTab === item.key ? 'active' : ''}`}
                onClick={() => setActiveTab(item.key)}
              >
                <Icon size={17} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="sidebar-footer">
          <div className="socket-pill">
            <span className={`dot ${socketConnected ? 'online' : 'offline'}`} />
            <span>{socketConnected ? 'Realtime Terhubung' : 'Menghubungkan...'}</span>
          </div>
          <button type="button" className="nav-item" onClick={handleLogout}>
            <LogOut size={16} />
            <span>Keluar</span>
          </button>
        </div>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <div>
            <h1>{activeNav.label}</h1>
            <p className="topbar-sub">{activeNav.subtitle}</p>
          </div>
          <span className="badge badge-success">
            {stats?.sessions.connected ?? 0} Device Online
          </span>
        </header>

        <main className="content">
          {activeTab === 'overview' && (
            <OverviewPage
              stats={stats}
              sessions={sessions}
              onNavigateDevices={() => setActiveTab('devices')}
            />
          )}
          {activeTab === 'devices' && (
            <DevicesPage sessions={sessions} qrMap={qrMap} onRefresh={refreshCore} />
          )}
          {activeTab === 'messages' && (
            <MessagesPage sessions={sessions} liveMessagesTrigger={liveMessagesTrigger} />
          )}
          {activeTab === 'broadcasts' && <BroadcastsPage sessions={sessions} />}
          {activeTab === 'automation' && (
            <AutomationPage sessions={sessions} onRefreshSessions={refreshCore} />
          )}
          {activeTab === 'developer' && <DeveloperPage sessions={sessions} />}
        </main>
      </div>
    </div>
  );
}
