import { Pause, Play, Radio, XCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { apiFetch } from '../lib/api';
import type { BroadcastItem, SessionItem } from '../lib/types';

interface Props {
  sessions: SessionItem[];
}

function parseRecipientLines(raw: string): Array<{ phoneNumber: string; variables: Record<string, string> }> {
  return raw
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [phone, nama = '', info = ''] = line.split(',').map((part) => part.trim());
      return {
        phoneNumber: phone,
        variables: { nama, info },
      };
    })
    .filter((r) => r.phoneNumber.length >= 7);
}

export function BroadcastsPage({ sessions }: Props) {
  const [broadcasts, setBroadcasts] = useState<BroadcastItem[]>([]);
  const [sessionId, setSessionId] = useState(sessions[0]?.id ?? '');
  const [name, setName] = useState('');
  const [template, setTemplate] = useState('Halo {{nama}}, berikut informasi terbaru untuk Anda: {{info}}');
  const [recipientLines, setRecipientLines] = useState('6281234567890, Budi, Promo Akhir Tahun');
  const [scheduledAt, setScheduledAt] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ type: 'success' | 'danger'; text: string } | null>(null);

  useEffect(() => {
    if (!sessionId && sessions.length > 0) setSessionId(sessions[0].id);
  }, [sessions, sessionId]);

  async function loadBroadcasts() {
    const res = await apiFetch<{ data: BroadcastItem[] }>('/api/v1/broadcasts');
    setBroadcasts(res.data);
  }

  useEffect(() => {
    loadBroadcasts().catch(() => undefined);
  }, []);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    const recipients = parseRecipientLines(recipientLines);
    if (recipients.length === 0) {
      setNotice({ type: 'danger', text: 'Masukkan minimal 1 nomor penerima valid.' });
      return;
    }

    setBusy(true);
    setNotice(null);
    try {
      await apiFetch('/api/v1/broadcasts', {
        method: 'POST',
        body: JSON.stringify({
          sessionId,
          name,
          template,
          scheduledAt: scheduledAt ? new Date(scheduledAt).toISOString() : null,
          recipients,
        }),
      });
      setName('');
      setNotice({
        type: 'success',
        text: `Broadcast dibuat untuk ${recipients.length} penerima (diproses dengan random anti-ban delay).`,
      });
      await loadBroadcasts();
    } catch (err) {
      setNotice({ type: 'danger', text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function handleControl(id: string, action: 'pause' | 'resume' | 'cancel') {
    await apiFetch(`/api/v1/broadcasts/${id}/${action}`, { method: 'POST' });
    await loadBroadcasts();
  }

  const parsedCount = parseRecipientLines(recipientLines).length;

  return (
    <div className="grid-split">
      <section className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">Buat Kampanye Broadcast</h2>
            <p className="card-desc">Mendukung variabel template {'{{nama}}'}, {'{{info}}'} & jadwal kirim</p>
          </div>
        </div>

        {notice && (
          <div className={`alert alert-${notice.type}`} style={{ marginBottom: 14 }}>
            <span>{notice.text}</span>
          </div>
        )}

        <form className="form-stack" onSubmit={handleCreate}>
          <div className="field">
            <label>Device Pengirim</label>
            <select required value={sessionId} onChange={(e) => setSessionId(e.target.value)}>
              <option value="">-- Pilih Device --</option>
              {sessions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.status})
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label>Nama Kampanye</label>
            <input
              required
              placeholder="Promo Pelanggan Desember"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>

          <div className="field">
            <label>Template Pesan</label>
            <textarea
              rows={4}
              required
              value={template}
              onChange={(e) => setTemplate(e.target.value)}
            />
          </div>

          <div className="field">
            <label>Daftar Penerima (Format CSV: nomor, nama, info) — {parsedCount} nomor</label>
            <textarea
              rows={5}
              className="mono"
              value={recipientLines}
              onChange={(e) => setRecipientLines(e.target.value)}
            />
          </div>

          <div className="field">
            <label>Jadwal Kirim (Kosongkan untuk langsung jalan)</label>
            <input
              type="datetime-local"
              value={scheduledAt}
              onChange={(e) => setScheduledAt(e.target.value)}
            />
          </div>

          <button type="submit" className="btn btn-primary" disabled={busy}>
            <Radio size={15} /> Mulai Broadcast
          </button>
        </form>
      </section>

      <section className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">Riwayat & Progres Broadcast</h2>
            <p className="card-desc">Setiap pesan melewati antrian BullMQ & kuota harian anti-ban</p>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => loadBroadcasts()}
          >
            Refresh
          </button>
        </div>

        {broadcasts.length === 0 ? (
          <div className="empty-state">Belum ada kampanye broadcast.</div>
        ) : (
          <div className="form-stack">
            {broadcasts.map((b) => {
              const processed = b.sentCount + b.failedCount;
              const pct = b.totalCount > 0 ? Math.round((processed / b.totalCount) * 100) : 0;
              return (
                <div
                  key={b.id}
                  style={{
                    border: '1px solid var(--border-subtle)',
                    borderRadius: 12,
                    padding: 16,
                  }}
                >
                  <div className="card-header" style={{ marginBottom: 10 }}>
                    <div>
                      <strong>{b.name}</strong>
                      <div style={{ fontSize: '0.78rem', color: 'var(--ink-muted)' }}>
                        Device: {b.session?.name || b.sessionId} ·{' '}
                        {new Date(b.createdAt).toLocaleString('id-ID')}
                      </div>
                    </div>
                    <span
                      className={
                        b.status === 'COMPLETED'
                          ? 'badge badge-success'
                          : b.status === 'CANCELED'
                            ? 'badge badge-danger'
                            : 'badge badge-warning'
                      }
                    >
                      {b.status}
                    </span>
                  </div>

                  <div className="progress-track" style={{ marginBottom: 8 }}>
                    <div className="progress-fill" style={{ width: `${pct}%` }} />
                  </div>

                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      fontSize: '0.82rem',
                      color: 'var(--ink-secondary)',
                    }}
                  >
                    <span>
                      Terkirim: <strong>{b.sentCount}</strong> · Gagal:{' '}
                      <strong>{b.failedCount}</strong> / Total {b.totalCount} ({pct}%)
                    </span>

                    <div style={{ display: 'flex', gap: 6 }}>
                      {b.status === 'RUNNING' && (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => handleControl(b.id, 'pause')}
                        >
                          <Pause size={13} /> Jeda
                        </button>
                      )}
                      {b.status === 'PAUSED' && (
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() => handleControl(b.id, 'resume')}
                        >
                          <Play size={13} /> Lanjut
                        </button>
                      )}
                      {(b.status === 'RUNNING' || b.status === 'PAUSED' || b.status === 'SCHEDULED') && (
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          onClick={() => handleControl(b.id, 'cancel')}
                        >
                          <XCircle size={13} /> Batal
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
