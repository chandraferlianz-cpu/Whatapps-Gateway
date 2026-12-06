import { RefreshCw, Send, Upload } from 'lucide-react';
import { useEffect, useState } from 'react';
import { apiFetch } from '../lib/api';
import type { MessageItem, SessionItem } from '../lib/types';

interface Props {
  sessions: SessionItem[];
  liveMessagesTrigger: number;
}

function statusClass(status: string): string {
  if (status === 'READ') return 'badge badge-info';
  if (status === 'DELIVERED' || status === 'SENT') return 'badge badge-success';
  if (status === 'FAILED') return 'badge badge-danger';
  return 'badge badge-warning';
}

export function MessagesPage({ sessions, liveMessagesTrigger }: Props) {
  const [messages, setMessages] = useState<MessageItem[]>([]);
  const [filterSession, setFilterSession] = useState('');
  const [filterDirection, setFilterDirection] = useState('');
  const [search, setSearch] = useState('');

  const [sendSessionId, setSendSessionId] = useState(sessions[0]?.id ?? '');
  const [msgType, setMsgType] = useState<'TEXT' | 'IMAGE' | 'DOCUMENT'>('TEXT');
  const [to, setTo] = useState('');
  const [text, setText] = useState('');
  const [mediaUrl, setMediaUrl] = useState('');
  const [fileName, setFileName] = useState('');
  const [scheduledAt, setScheduledAt] = useState('');

  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<{ type: 'success' | 'danger'; text: string } | null>(null);

  useEffect(() => {
    if (!sendSessionId && sessions.length > 0) {
      setSendSessionId(sessions[0].id);
    }
  }, [sessions, sendSessionId]);

  async function loadMessages() {
    const qs = new URLSearchParams();
    qs.set('limit', '50');
    if (filterSession) qs.set('sessionId', filterSession);
    if (filterDirection) qs.set('direction', filterDirection);
    if (search) qs.set('search', search);
    const res = await apiFetch<{ data: MessageItem[] }>(`/api/v1/messages?${qs.toString()}`);
    setMessages(res.data);
  }

  useEffect(() => {
    loadMessages().catch(() => undefined);
  }, [filterSession, filterDirection, liveMessagesTrigger]);

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const form = new FormData();
    form.append('file', file);
    try {
      const res = await apiFetch<{ data: { publicUrl: string; originalName: string } }>(
        '/api/v1/messages/upload',
        { method: 'POST', body: form }
      );
      setMediaUrl(res.data.publicUrl);
      setFileName(res.data.originalName);
      setNotice({ type: 'success', text: `File diunggah: ${res.data.originalName}` });
    } catch (err) {
      setNotice({ type: 'danger', text: (err as Error).message });
    }
  }

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    if (!sendSessionId) {
      setNotice({ type: 'danger', text: 'Pilih device pengirim terlebih dahulu.' });
      return;
    }
    setSending(true);
    setNotice(null);

    try {
      const isoSchedule = scheduledAt ? new Date(scheduledAt).toISOString() : null;
      if (msgType === 'TEXT') {
        await apiFetch('/api/v1/messages/send-text', {
          method: 'POST',
          body: JSON.stringify({ sessionId: sendSessionId, to, text, scheduledAt: isoSchedule }),
        });
      } else if (msgType === 'IMAGE') {
        await apiFetch('/api/v1/messages/send-media', {
          method: 'POST',
          body: JSON.stringify({
            sessionId: sendSessionId,
            to,
            mediaType: 'IMAGE',
            mediaUrl,
            caption: text,
            scheduledAt: isoSchedule,
          }),
        });
      } else {
        await apiFetch('/api/v1/messages/send-document', {
          method: 'POST',
          body: JSON.stringify({
            sessionId: sendSessionId,
            to,
            mediaUrl,
            fileName: fileName || 'document.pdf',
            caption: text,
            scheduledAt: isoSchedule,
          }),
        });
      }

      setText('');
      setNotice({ type: 'success', text: 'Pesan masuk ke antrian BullMQ untuk dikirim.' });
      await loadMessages();
    } catch (err) {
      setNotice({ type: 'danger', text: (err as Error).message });
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="grid-split">
      <section className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">Message Tester</h2>
            <p className="card-desc">Uji kirim teks, gambar, dokumen, atau pesan terjadwal</p>
          </div>
        </div>

        {notice && (
          <div className={`alert alert-${notice.type}`} style={{ marginBottom: 14 }}>
            <span>{notice.text}</span>
          </div>
        )}

        <form className="form-stack" onSubmit={handleSend}>
          <div className="field">
            <label>Device Pengirim</label>
            <select
              required
              value={sendSessionId}
              onChange={(e) => setSendSessionId(e.target.value)}
            >
              <option value="">-- Pilih Device --</option>
              {sessions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.status})
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label>Tipe Pesan</label>
            <select
              value={msgType}
              onChange={(e) => setMsgType(e.target.value as 'TEXT' | 'IMAGE' | 'DOCUMENT')}
            >
              <option value="TEXT">Teks</option>
              <option value="IMAGE">Gambar + Caption</option>
              <option value="DOCUMENT">Dokumen (PDF/XLSX/DOCX)</option>
            </select>
          </div>

          <div className="field">
            <label>Nomor Tujuan atau Group JID</label>
            <input
              required
              placeholder="6281234567890 atau 1203630...@g.us"
              value={to}
              onChange={(e) => setTo(e.target.value)}
            />
          </div>

          {msgType !== 'TEXT' && (
            <>
              <div className="field">
                <label>URL Media atau Upload Lokal</label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input
                    required
                    type="url"
                    placeholder="https://..."
                    value={mediaUrl}
                    onChange={(e) => setMediaUrl(e.target.value)}
                  />
                  <label className="btn btn-secondary btn-sm" style={{ cursor: 'pointer' }}>
                    <Upload size={14} />
                    <input type="file" hidden onChange={handleFileUpload} />
                  </label>
                </div>
              </div>
              {msgType === 'DOCUMENT' && (
                <div className="field">
                  <label>Nama File Dokumen</label>
                  <input
                    required
                    placeholder="invoice-1024.pdf"
                    value={fileName}
                    onChange={(e) => setFileName(e.target.value)}
                  />
                </div>
              )}
            </>
          )}

          <div className="field">
            <label>{msgType === 'TEXT' ? 'Isi Pesan' : 'Caption (Opsional)'}</label>
            <textarea
              rows={4}
              required={msgType === 'TEXT'}
              placeholder="Tulis pesan WhatsApp di sini..."
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </div>

          <div className="field">
            <label>Jadwalkan Kirim (Opsional)</label>
            <input
              type="datetime-local"
              value={scheduledAt}
              onChange={(e) => setScheduledAt(e.target.value)}
            />
          </div>

          <button type="submit" className="btn btn-primary" disabled={sending}>
            <Send size={15} /> {sending ? 'Mengirim...' : 'Kirim Pesan'}
          </button>
        </form>
      </section>

      <section className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">Log Pesan Masuk & Keluar</h2>
            <p className="card-desc">Diperbarui otomatis saat pesan masuk atau status dibaca</p>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => loadMessages()}
          >
            <RefreshCw size={14} /> Refresh
          </button>
        </div>

        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 14 }}>
          <select
            style={{
              padding: '7px 10px',
              borderRadius: 8,
              border: '1px solid var(--border-strong)',
            }}
            value={filterSession}
            onChange={(e) => setFilterSession(e.target.value)}
          >
            <option value="">Semua Device</option>
            {sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>

          <select
            style={{
              padding: '7px 10px',
              borderRadius: 8,
              border: '1px solid var(--border-strong)',
            }}
            value={filterDirection}
            onChange={(e) => setFilterDirection(e.target.value)}
          >
            <option value="">Semua Arah</option>
            <option value="OUTBOUND">Keluar</option>
            <option value="INBOUND">Masuk</option>
          </select>

          <input
            style={{
              flex: 1,
              minWidth: 160,
              padding: '7px 10px',
              borderRadius: 8,
              border: '1px solid var(--border-strong)',
            }}
            placeholder="Cari nomor atau isi pesan..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') loadMessages();
            }}
          />
        </div>

        {messages.length === 0 ? (
          <div className="empty-state">Belum ada log pesan.</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Waktu</th>
                  <th>Arah</th>
                  <th>Kontak</th>
                  <th>Pesan</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {messages.map((m) => (
                  <tr key={m.id}>
                    <td style={{ whiteSpace: 'nowrap', fontSize: '0.78rem', color: 'var(--ink-muted)' }}>
                      {new Date(m.createdAt).toLocaleString('id-ID')}
                    </td>
                    <td>
                      <span
                        className={
                          m.direction === 'INBOUND' ? 'badge badge-info' : 'badge badge-neutral'
                        }
                      >
                        {m.direction === 'INBOUND' ? 'MASUK' : 'KELUAR'}
                      </span>
                    </td>
                    <td className="mono" style={{ fontSize: '0.8rem' }}>
                      {m.remoteJid.replace('@s.whatsapp.net', '')}
                      {m.pushName && (
                        <div style={{ fontFamily: 'var(--font-sans)', color: 'var(--ink-muted)' }}>
                          {m.pushName}
                        </div>
                      )}
                    </td>
                    <td style={{ maxWidth: 320, wordBreak: 'break-word' }}>
                      <span className="badge badge-neutral" style={{ marginRight: 6 }}>
                        {m.type}
                      </span>
                      {m.content || m.fileName || '(Media)'}
                      {m.errorMessage && (
                        <div style={{ color: 'var(--danger)', fontSize: '0.76rem', marginTop: 4 }}>
                          {m.errorMessage}
                        </div>
                      )}
                    </td>
                    <td>
                      <span className={statusClass(m.status)}>{m.status}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
