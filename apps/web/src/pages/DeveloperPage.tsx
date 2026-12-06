import { BookOpen, Copy, KeyRound, Plus, RefreshCw, RotateCcw, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { apiFetch } from '../lib/api';
import type { ApiKeyItem, SessionItem, WebhookLogItem } from '../lib/types';

interface Props {
  sessions: SessionItem[];
}

export function DeveloperPage({ sessions }: Props) {
  const [keys, setKeys] = useState<ApiKeyItem[]>([]);
  const [webhookLogs, setWebhookLogs] = useState<WebhookLogItem[]>([]);
  const [keyName, setKeyName] = useState('');
  const [scopedSessionId, setScopedSessionId] = useState('');
  const [newlyCreatedKey, setNewlyCreatedKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function loadAll() {
    const [kRes, wRes] = await Promise.all([
      apiFetch<{ data: ApiKeyItem[] }>('/api/v1/api-keys'),
      apiFetch<{ data: WebhookLogItem[] }>('/api/v1/webhooks/logs?limit=30'),
    ]);
    setKeys(kRes.data);
    setWebhookLogs(wRes.data);
  }

  useEffect(() => {
    loadAll().catch(() => undefined);
  }, []);

  async function handleCreateKey(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await apiFetch<{ rawKey: string }>('/api/v1/api-keys', {
        method: 'POST',
        body: JSON.stringify({
          name: keyName,
          sessionId: scopedSessionId || null,
        }),
      });
      setNewlyCreatedKey(res.rawKey);
      setKeyName('');
      setScopedSessionId('');
      await loadAll();
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteKey(id: string) {
    await apiFetch(`/api/v1/api-keys/${id}`, { method: 'DELETE' });
    setKeys((prev) => prev.filter((k) => k.id !== id));
  }

  async function handleRetryWebhook(id: string) {
    await apiFetch(`/api/v1/webhooks/logs/${id}/retry`, { method: 'POST' });
    await loadAll();
  }

  const sampleSessionId = sessions[0]?.id || 'SESSION_UUID_ANDA';
  const curlExample = `curl -X POST "${window.location.origin}/api/v1/messages/send-text" \\
  -H "Content-Type: application/json" \\
  -H "X-API-Key: ${newlyCreatedKey || 'wagw_live_xxxxxxxx'}" \\
  -d '{
    "sessionId": "${sampleSessionId}",
    "to": "6281234567890",
    "text": "Halo dari WhatsApp Gateway REST API!"
  }'`;

  return (
    <>
      <div className="grid-2">
        <section className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">API Keys Integrasi</h2>
              <p className="card-desc">
                Gunakan header <span className="mono">X-API-Key</span> dari ERP, CRM, atau backend Anda.
              </p>
            </div>
            <KeyRound size={18} color="#059669" />
          </div>

          {newlyCreatedKey && (
            <div className="alert alert-success" style={{ marginBottom: 14, flexDirection: 'column' }}>
              <strong>Simpan API Key ini sekarang (hanya ditampilkan sekali):</strong>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%' }}>
                <code className="mono" style={{ wordBreak: 'break-all', flex: 1 }}>
                  {newlyCreatedKey}
                </code>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() => navigator.clipboard.writeText(newlyCreatedKey)}
                >
                  <Copy size={13} /> Salin
                </button>
              </div>
            </div>
          )}

          <form className="form-stack" onSubmit={handleCreateKey} style={{ marginBottom: 18 }}>
            <div className="field-row">
              <div className="field">
                <label>Nama API Key</label>
                <input
                  required
                  placeholder="Contoh: Backend Toko Online"
                  value={keyName}
                  onChange={(e) => setKeyName(e.target.value)}
                />
              </div>
              <div className="field">
                <label>Cakupan Device</label>
                <select
                  value={scopedSessionId}
                  onChange={(e) => setScopedSessionId(e.target.value)}
                >
                  <option value="">Semua Device (Global)</option>
                  {sessions.map((s) => (
                    <option key={s.id} value={s.id}>
                      Khusus: {s.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              <Plus size={15} /> Buat API Key Baru
            </button>
          </form>

          {keys.length === 0 ? (
            <div className="empty-state">Belum ada API Key yang dibuat.</div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Nama</th>
                    <th>Prefix</th>
                    <th>Scope</th>
                    <th>Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {keys.map((k) => (
                    <tr key={k.id}>
                      <td>
                        <strong>{k.name}</strong>
                      </td>
                      <td className="mono">{k.keyPrefix}...</td>
                      <td>
                        <span className="badge badge-neutral">
                          {k.session ? k.session.name : 'Global'}
                        </span>
                      </td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          onClick={() => handleDeleteKey(k.id)}
                        >
                          <Trash2 size={13} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">Dokumentasi API & Contoh Cepat</h2>
              <p className="card-desc">OpenAPI Swagger interaktif tersedia langsung di server</p>
            </div>
            <a
              href="/docs"
              target="_blank"
              rel="noreferrer"
              className="btn btn-secondary btn-sm"
              style={{ textDecoration: 'none' }}
            >
              <BookOpen size={14} /> Buka Swagger UI
            </a>
          </div>

          <pre className="code-block">{curlExample}</pre>

          <p className="card-desc" style={{ marginTop: 14 }}>
            Verifikasi Webhook: validasi header <span className="mono">X-Webhook-Signature</span>{' '}
            menggunakan <span className="mono">HMAC_SHA256(webhookSecret, timestamp + "." + rawBody)</span>.
          </p>
        </section>
      </div>

      <section className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">Log Pengiriman Webhook</h2>
            <p className="card-desc">Riwayat event message.received, message.status, dan session.status</p>
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => loadAll()}>
            <RefreshCw size={14} /> Refresh
          </button>
        </div>

        {webhookLogs.length === 0 ? (
          <div className="empty-state">Belum ada log pengiriman webhook.</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Waktu</th>
                  <th>Event</th>
                  <th>URL Tujuan</th>
                  <th>HTTP</th>
                  <th>Percobaan</th>
                  <th>Aksi</th>
                </tr>
              </thead>
              <tbody>
                {webhookLogs.map((w) => (
                  <tr key={w.id}>
                    <td style={{ whiteSpace: 'nowrap', fontSize: '0.78rem', color: 'var(--ink-muted)' }}>
                      {new Date(w.createdAt).toLocaleString('id-ID')}
                    </td>
                    <td className="mono" style={{ fontSize: '0.8rem' }}>
                      {w.event}
                    </td>
                    <td style={{ maxWidth: 280, wordBreak: 'break-all', fontSize: '0.8rem' }}>
                      {w.url}
                    </td>
                    <td>
                      <span
                        className={
                          w.statusCode && w.statusCode >= 200 && w.statusCode < 300
                            ? 'badge badge-success'
                            : 'badge badge-danger'
                        }
                      >
                        {w.statusCode ?? 'ERR'}
                      </span>
                    </td>
                    <td>{w.attempts}x</td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => handleRetryWebhook(w.id)}
                      >
                        <RotateCcw size={13} /> Retry
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
