import { Activity, AlertTriangle, ArrowDownLeft, ArrowUpRight, Smartphone } from 'lucide-react';
import type { OverviewStats, SessionItem } from '../lib/types';

interface Props {
  stats: OverviewStats | null;
  sessions: SessionItem[];
  onNavigateDevices: () => void;
}

function statusBadgeClass(status: string): string {
  if (status === 'CONNECTED') return 'badge badge-success';
  if (status === 'QR' || status === 'CONNECTING') return 'badge badge-warning';
  return 'badge badge-neutral';
}

export function OverviewPage({ stats, sessions, onNavigateDevices }: Props) {
  const daily = stats?.dailyVolume ?? [];
  const maxVal = Math.max(1, ...daily.flatMap((d) => [d.outbound, d.inbound]));
  const queuedCount =
    (stats?.queues.messages.waiting ?? 0) +
    (stats?.queues.messages.delayed ?? 0) +
    (stats?.queues.messages.active ?? 0);

  return (
    <>
      <section className="kpi-grid" aria-label="Ringkasan statistik">
        <div className="kpi-card">
          <div className="kpi-label">
            <span>Device Terhubung</span>
            <Smartphone size={16} />
          </div>
          <div className="kpi-value">
            {stats?.sessions.connected ?? 0} / {stats?.sessions.total ?? 0}
          </div>
          <div className="kpi-meta">Sesi aktif Baileys Multi-Device</div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">
            <span>Pesan Keluar Hari Ini</span>
            <ArrowUpRight size={16} />
          </div>
          <div className="kpi-value">{stats?.today.outbound ?? 0}</div>
          <div className="kpi-meta">Antrian BullMQ aktif: {queuedCount}</div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">
            <span>Pesan Masuk Hari Ini</span>
            <ArrowDownLeft size={16} />
          </div>
          <div className="kpi-value">{stats?.today.inbound ?? 0}</div>
          <div className="kpi-meta">Diteruskan ke Webhook & Bot AI</div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">
            <span>Gagal Hari Ini</span>
            <AlertTriangle size={16} />
          </div>
          <div className="kpi-value">{stats?.today.failed ?? 0}</div>
          <div className="kpi-meta">
            Webhook gagal: {stats?.queues.webhooks.failed ?? 0}
          </div>
        </div>
      </section>

      <div className="grid-2">
        <section className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">Volume Pesan 7 Hari Terakhir</h2>
              <p className="card-desc">Hijau: pesan keluar · Abu-abu: pesan masuk</p>
            </div>
            <Activity size={18} color="#059669" />
          </div>

          <div className="bar-chart">
            {daily.map((d) => (
              <div className="bar-col" key={d.date}>
                <div className="bar-pair" title={`${d.date}: ${d.outbound} keluar, ${d.inbound} masuk`}>
                  <div
                    className="bar-item bar-out"
                    style={{ height: `${Math.max(4, Math.round((d.outbound / maxVal) * 100))}%` }}
                  />
                  <div
                    className="bar-item bar-in"
                    style={{ height: `${Math.max(4, Math.round((d.inbound / maxVal) * 100))}%` }}
                  />
                </div>
                <span className="bar-label">{d.date.slice(5)}</span>
              </div>
            ))}
          </div>
        </section>

        <section className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">Status Device WhatsApp</h2>
              <p className="card-desc">Pantau koneksi setiap nomor secara real-time</p>
            </div>
            <button type="button" className="btn btn-secondary btn-sm" onClick={onNavigateDevices}>
              Kelola Device
            </button>
          </div>

          {sessions.length === 0 ? (
            <div className="empty-state">
              Belum ada nomor WhatsApp. Klik <strong>Kelola Device</strong> untuk menambahkan nomor pertama Anda.
            </div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Device</th>
                    <th>Nomor</th>
                    <th>Status</th>
                    <th>AI Bot</th>
                  </tr>
                </thead>
                <tbody>
                  {sessions.map((s) => (
                    <tr key={s.id}>
                      <td>
                        <strong>{s.name}</strong>
                      </td>
                      <td className="mono">{s.phoneNumber || '—'}</td>
                      <td>
                        <span className={statusBadgeClass(s.status)}>{s.status}</span>
                      </td>
                      <td>
                        <span className={s.aiConfig.enabled ? 'badge badge-info' : 'badge badge-neutral'}>
                          {s.aiConfig.enabled ? s.aiConfig.provider.toUpperCase() : 'OFF'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </>
  );
}
