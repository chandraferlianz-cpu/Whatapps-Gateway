import { LogOut, Plus, Power, QrCode, Settings, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { apiFetch } from '../lib/api';
import type { SessionItem } from '../lib/types';

interface Props {
  sessions: SessionItem[];
  qrMap: Record<string, { qrDataUrl: string | null }>;
  onRefresh: () => void;
}

export function DevicesPage({ sessions, qrMap, onRefresh }: Props) {
  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState('');
  const [newWebhookUrl, setNewWebhookUrl] = useState('');

  const [connectSession, setConnectSession] = useState<SessionItem | null>(null);
  const [connectTab, setConnectTab] = useState<'qr' | 'pairing'>('qr');
  const [pairingPhone, setPairingPhone] = useState('');
  const [pairingCode, setPairingCode] = useState<string | null>(null);

  const [editSession, setEditSession] = useState<SessionItem | null>(null);
  const [editName, setEditName] = useState('');
  const [editWebhook, setEditWebhook] = useState('');
  const [editSecret, setEditSecret] = useState('');
  const [editDelayMin, setEditDelayMin] = useState(3000);
  const [editDelayMax, setEditDelayMax] = useState(8000);
  const [editDailyLimit, setEditDailyLimit] = useState(250);

  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'danger'; text: string } | null>(
    null
  );

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      await apiFetch('/api/v1/sessions', {
        method: 'POST',
        body: JSON.stringify({ name: newName, webhookUrl: newWebhookUrl }),
      });
      setNewName('');
      setNewWebhookUrl('');
      setShowCreate(false);
      setFeedback({ type: 'success', text: 'Device baru berhasil dibuat.' });
      onRefresh();
    } catch (err) {
      setFeedback({ type: 'danger', text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function handleStart(session: SessionItem) {
    setConnectSession(session);
    setConnectTab('qr');
    setPairingCode(null);
    try {
      await apiFetch(`/api/v1/sessions/${session.id}/start`, { method: 'POST' });
      onRefresh();
    } catch (err) {
      setFeedback({ type: 'danger', text: (err as Error).message });
    }
  }

  async function handleRequestPairing(e: React.FormEvent) {
    e.preventDefault();
    if (!connectSession) return;
    setBusy(true);
    setPairingCode(null);
    try {
      const res = await apiFetch<{ data: { pairingCode: string } }>(
        `/api/v1/sessions/${connectSession.id}/pairing-code`,
        {
          method: 'POST',
          body: JSON.stringify({ phoneNumber: pairingPhone }),
        }
      );
      setPairingCode(res.data.pairingCode);
    } catch (err) {
      setFeedback({ type: 'danger', text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function handleAction(sessionId: string, action: 'stop' | 'logout' | 'delete') {
    setBusy(true);
    setFeedback(null);
    try {
      if (action === 'delete') {
        await apiFetch(`/api/v1/sessions/${sessionId}`, { method: 'DELETE' });
      } else {
        await apiFetch(`/api/v1/sessions/${sessionId}/${action}`, { method: 'POST' });
      }
      onRefresh();
    } catch (err) {
      setFeedback({ type: 'danger', text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  function openSettings(s: SessionItem) {
    setEditSession(s);
    setEditName(s.name);
    setEditWebhook(s.webhookUrl ?? '');
    setEditSecret(s.webhookSecret ?? '');
    setEditDelayMin(s.rateLimitConfig.delayMinMs);
    setEditDelayMax(s.rateLimitConfig.delayMaxMs);
    setEditDailyLimit(s.rateLimitConfig.dailyLimit);
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!editSession) return;
    setBusy(true);
    try {
      await apiFetch(`/api/v1/sessions/${editSession.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editName,
          webhookUrl: editWebhook,
          webhookSecret: editSecret,
          rateLimitConfig: {
            delayMinMs: Number(editDelayMin),
            delayMaxMs: Number(editDelayMax),
            dailyLimit: Number(editDailyLimit),
          },
        }),
      });
      setEditSession(null);
      setFeedback({ type: 'success', text: 'Pengaturan device disimpan.' });
      onRefresh();
    } catch (err) {
      setFeedback({ type: 'danger', text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  const activeQrDataUrl = connectSession ? qrMap[connectSession.id]?.qrDataUrl : null;

  return (
    <>
      <div className="card-header" style={{ marginBottom: 0 }}>
        <div>
          <h2 className="card-title">Daftar Nomor WhatsApp (Multi-Device)</h2>
          <p className="card-desc">
            Hubungkan hingga 10 nomor via Scan QR atau Pairing Code, lengkap dengan pengaturan anti-ban per nomor.
          </p>
        </div>
        <button
          id="btn-add-device"
          type="button"
          className="btn btn-primary"
          onClick={() => setShowCreate(true)}
        >
          <Plus size={16} /> Tambah Device
        </button>
      </div>

      {feedback && (
        <div className={`alert alert-${feedback.type}`}>
          <span>{feedback.text}</span>
          <button
            type="button"
            className="btn btn-sm btn-secondary"
            onClick={() => setFeedback(null)}
          >
            Tutup
          </button>
        </div>
      )}

      {sessions.length === 0 ? (
        <div className="card empty-state">
          Belum ada device terdaftar. Klik <strong>Tambah Device</strong> untuk memulai.
        </div>
      ) : (
        <div className="devices-grid">
          {sessions.map((s) => (
            <article className="card" key={s.id}>
              <div className="card-header" style={{ marginBottom: 12 }}>
                <div>
                  <h3 className="card-title">{s.name}</h3>
                  <div className="mono" style={{ fontSize: '0.8rem', color: 'var(--ink-muted)' }}>
                    {s.phoneNumber || 'Belum terhubung'}
                  </div>
                </div>
                <span
                  className={
                    s.status === 'CONNECTED'
                      ? 'badge badge-success'
                      : s.status === 'QR' || s.status === 'CONNECTING'
                        ? 'badge badge-warning'
                        : 'badge badge-neutral'
                  }
                >
                  {s.status}
                </span>
              </div>

              <div
                style={{
                  fontSize: '0.8rem',
                  color: 'var(--ink-secondary)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                  marginBottom: 16,
                }}
              >
                <div>
                  <strong>Session ID:</strong> <span className="mono">{s.id.slice(0, 13)}...</span>
                </div>
                <div>
                  <strong>Anti-Ban:</strong> {s.rateLimitConfig.delayMinMs / 1000}s–
                  {s.rateLimitConfig.delayMaxMs / 1000}s delay · Limit{' '}
                  {s.rateLimitConfig.dailyLimit}/hari
                </div>
                <div>
                  <strong>Webhook:</strong> {s.webhookUrl ? s.webhookUrl : 'Belum diatur'}
                </div>
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {s.status !== 'CONNECTED' ? (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => handleStart(s)}
                  >
                    <QrCode size={14} /> Hubungkan / QR
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={busy}
                    onClick={() => handleAction(s.id, 'stop')}
                  >
                    <Power size={14} /> Putus
                  </button>
                )}

                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => openSettings(s)}
                >
                  <Settings size={14} /> Pengaturan
                </button>

                {s.phoneNumber && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={busy}
                    onClick={() => handleAction(s.id, 'logout')}
                  >
                    <LogOut size={14} /> Logout WA
                  </button>
                )}

                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  disabled={busy}
                  onClick={() => handleAction(s.id, 'delete')}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      {showCreate && (
        <div className="modal-backdrop" onClick={() => setShowCreate(false)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="card-header">
              <h3 className="card-title">Tambah Device WhatsApp Baru</h3>
            </div>
            <form className="form-stack" onSubmit={handleCreate}>
              <div className="field">
                <label htmlFor="device-name">Nama Device / Label</label>
                <input
                  id="device-name"
                  required
                  placeholder="Contoh: CS Utama, Notifikasi Order"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="device-webhook">Webhook URL (Opsional)</label>
                <input
                  id="device-webhook"
                  type="url"
                  placeholder="https://server-anda.com/webhooks/whatsapp"
                  value={newWebhookUrl}
                  onChange={(e) => setNewWebhookUrl(e.target.value)}
                />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setShowCreate(false)}
                >
                  Batal
                </button>
                <button type="submit" className="btn btn-primary" disabled={busy}>
                  Simpan Device
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {connectSession && (
        <div className="modal-backdrop" onClick={() => setConnectSession(null)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="card-header">
              <div>
                <h3 className="card-title">Hubungkan: {connectSession.name}</h3>
                <p className="card-desc">
                  Buka WhatsApp di HP &rarr; Perangkat Tertaut &rarr; Tautkan Perangkat
                </p>
              </div>
            </div>

            <div style={{ marginBottom: 16 }}>
              <div className="tabs">
                <button
                  type="button"
                  className={`tab-btn ${connectTab === 'qr' ? 'active' : ''}`}
                  onClick={() => setConnectTab('qr')}
                >
                  Scan QR Code
                </button>
                <button
                  type="button"
                  className={`tab-btn ${connectTab === 'pairing' ? 'active' : ''}`}
                  onClick={() => setConnectTab('pairing')}
                >
                  Pairing Code (8 Digit)
                </button>
              </div>
            </div>

            {connectTab === 'qr' ? (
              <div className="qr-box">
                {activeQrDataUrl ? (
                  <>
                    <img src={activeQrDataUrl} alt="WhatsApp QR Code" />
                    <span style={{ fontSize: '0.82rem', color: 'var(--ink-secondary)' }}>
                      QR otomatis diperbarui secara real-time via WebSocket
                    </span>
                  </>
                ) : (
                  <span style={{ color: 'var(--ink-muted)' }}>
                    Menunggu QR Code dari server WhatsApp...
                  </span>
                )}
              </div>
            ) : (
              <form className="form-stack" onSubmit={handleRequestPairing}>
                <div className="field">
                  <label htmlFor="pairing-phone">Nomor HP WhatsApp</label>
                  <input
                    id="pairing-phone"
                    required
                    placeholder="6281234567890"
                    value={pairingPhone}
                    onChange={(e) => setPairingPhone(e.target.value)}
                  />
                </div>
                <button type="submit" className="btn btn-primary" disabled={busy}>
                  Minta Pairing Code
                </button>
                {pairingCode && (
                  <div className="qr-box" style={{ minHeight: 140 }}>
                    <span style={{ fontSize: '0.82rem', color: 'var(--ink-secondary)' }}>
                      Masukkan kode ini di WhatsApp HP Anda:
                    </span>
                    <div className="pairing-code-display">{pairingCode}</div>
                  </div>
                )}
              </form>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 16 }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setConnectSession(null)}
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {editSession && (
        <div className="modal-backdrop" onClick={() => setEditSession(null)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="card-header">
              <h3 className="card-title">Pengaturan Device & Anti-Ban</h3>
            </div>
            <form className="form-stack" onSubmit={handleSaveSettings}>
              <div className="field">
                <label>Nama Device</label>
                <input required value={editName} onChange={(e) => setEditName(e.target.value)} />
              </div>
              <div className="field">
                <label>Webhook URL</label>
                <input
                  type="url"
                  placeholder="https://server-anda.com/webhook"
                  value={editWebhook}
                  onChange={(e) => setEditWebhook(e.target.value)}
                />
              </div>
              <div className="field">
                <label>Webhook Secret (HMAC-SHA256)</label>
                <input
                  className="mono"
                  value={editSecret}
                  onChange={(e) => setEditSecret(e.target.value)}
                />
              </div>
              <div className="field-row">
                <div className="field">
                  <label>Delay Min (ms)</label>
                  <input
                    type="number"
                    min={500}
                    value={editDelayMin}
                    onChange={(e) => setEditDelayMin(Number(e.target.value))}
                  />
                </div>
                <div className="field">
                  <label>Delay Max (ms)</label>
                  <input
                    type="number"
                    min={1000}
                    value={editDelayMax}
                    onChange={(e) => setEditDelayMax(Number(e.target.value))}
                  />
                </div>
              </div>
              <div className="field">
                <label>Kuota Harian Maksimal (Anti-Ban Warm-Up)</label>
                <input
                  type="number"
                  min={1}
                  value={editDailyLimit}
                  onChange={(e) => setEditDailyLimit(Number(e.target.value))}
                />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setEditSession(null)}
                >
                  Batal
                </button>
                <button type="submit" className="btn btn-primary" disabled={busy}>
                  Simpan Perubahan
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
