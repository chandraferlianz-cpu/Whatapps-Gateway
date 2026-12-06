import { Bot, Plus, Save, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { apiFetch } from '../lib/api';
import type { AutoReplyRuleItem, SessionItem } from '../lib/types';

interface Props {
  sessions: SessionItem[];
  onRefreshSessions: () => void;
}

export function AutomationPage({ sessions, onRefreshSessions }: Props) {
  const [selectedSessionId, setSelectedSessionId] = useState(sessions[0]?.id ?? '');
  const [rules, setRules] = useState<AutoReplyRuleItem[]>([]);

  // New rule state
  const [ruleName, setRuleName] = useState('');
  const [triggerType, setTriggerType] = useState<'EXACT' | 'CONTAINS' | 'REGEX'>('CONTAINS');
  const [keyword, setKeyword] = useState('');
  const [responseText, setResponseText] = useState('');
  const [priority, setPriority] = useState(10);

  // AI config state
  const [aiEnabled, setAiEnabled] = useState(false);
  const [aiProvider, setAiProvider] = useState<'gemini' | 'openai' | 'ollama'>('gemini');
  const [aiModel, setAiModel] = useState('gemini-2.0-flash');
  const [aiApiKey, setAiApiKey] = useState('');
  const [aiBaseUrl, setAiBaseUrl] = useState('');
  const [aiPrompt, setAiPrompt] = useState('');
  const [handoffMinutes, setHandoffMinutes] = useState(30);

  const [notice, setNotice] = useState<{ type: 'success' | 'danger'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!selectedSessionId && sessions.length > 0) {
      setSelectedSessionId(sessions[0].id);
    }
  }, [sessions, selectedSessionId]);

  const currentSession = sessions.find((s) => s.id === selectedSessionId) ?? null;

  useEffect(() => {
    if (!currentSession) return;
    setAiEnabled(currentSession.aiConfig.enabled);
    setAiProvider(currentSession.aiConfig.provider);
    setAiModel(currentSession.aiConfig.model);
    setAiBaseUrl(currentSession.aiConfig.baseUrl || '');
    setAiPrompt(currentSession.aiConfig.systemPrompt);
    setHandoffMinutes(currentSession.aiConfig.handoffMinutes);
    setAiApiKey('');

    apiFetch<{ data: AutoReplyRuleItem[] }>(`/api/v1/sessions/${currentSession.id}/rules`)
      .then((res) => setRules(res.data))
      .catch(() => setRules([]));
  }, [currentSession?.id]);

  async function handleAddRule(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedSessionId) return;
    setBusy(true);
    setNotice(null);
    try {
      await apiFetch(`/api/v1/sessions/${selectedSessionId}/rules`, {
        method: 'POST',
        body: JSON.stringify({
          name: ruleName,
          triggerType,
          keyword,
          responseText,
          priority: Number(priority),
        }),
      });
      setRuleName('');
      setKeyword('');
      setResponseText('');
      const res = await apiFetch<{ data: AutoReplyRuleItem[] }>(
        `/api/v1/sessions/${selectedSessionId}/rules`
      );
      setRules(res.data);
      setNotice({ type: 'success', text: 'Aturan auto-reply berhasil ditambahkan.' });
    } catch (err) {
      setNotice({ type: 'danger', text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleRule(rule: AutoReplyRuleItem) {
    await apiFetch(`/api/v1/rules/${rule.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ isActive: !rule.isActive }),
    });
    const res = await apiFetch<{ data: AutoReplyRuleItem[] }>(
      `/api/v1/sessions/${selectedSessionId}/rules`
    );
    setRules(res.data);
  }

  async function handleDeleteRule(ruleId: string) {
    await apiFetch(`/api/v1/rules/${ruleId}`, { method: 'DELETE' });
    setRules((prev) => prev.filter((r) => r.id !== ruleId));
  }

  async function handleSaveAi(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedSessionId) return;
    setBusy(true);
    setNotice(null);
    try {
      await apiFetch(`/api/v1/sessions/${selectedSessionId}/ai-config`, {
        method: 'PATCH',
        body: JSON.stringify({
          enabled: aiEnabled,
          provider: aiProvider,
          model: aiModel,
          baseUrl: aiBaseUrl || undefined,
          systemPrompt: aiPrompt,
          handoffMinutes: Number(handoffMinutes),
          ...(aiApiKey.trim() ? { apiKey: aiApiKey.trim() } : {}),
        }),
      });
      setAiApiKey('');
      setNotice({ type: 'success', text: 'Konfigurasi AI Chatbot & Human Handoff disimpan.' });
      onRefreshSessions();
    } catch (err) {
      setNotice({ type: 'danger', text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="card" style={{ padding: '14px 20px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
          <strong style={{ fontSize: '0.88rem' }}>Pilih Device untuk Dikonfigurasi:</strong>
          <select
            style={{
              padding: '8px 12px',
              borderRadius: 8,
              border: '1px solid var(--border-strong)',
              minWidth: 240,
            }}
            value={selectedSessionId}
            onChange={(e) => setSelectedSessionId(e.target.value)}
          >
            {sessions.length === 0 && <option value="">Belum ada device</option>}
            {sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.phoneNumber || s.status})
              </option>
            ))}
          </select>
        </div>
      </div>

      {notice && (
        <div className={`alert alert-${notice.type}`}>
          <span>{notice.text}</span>
          <button
            type="button"
            className="btn btn-sm btn-secondary"
            onClick={() => setNotice(null)}
          >
            Tutup
          </button>
        </div>
      )}

      <div className="grid-2">
        <section className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">Aturan Auto-Reply (Keyword & Regex)</h2>
              <p className="card-desc">
                Dievaluasi sebelum AI berdasarkan prioritas tertinggi. Mendukung {'{{nama}}'}.
              </p>
            </div>
          </div>

          <form className="form-stack" onSubmit={handleAddRule} style={{ marginBottom: 20 }}>
            <div className="field-row">
              <div className="field">
                <label>Nama Rule</label>
                <input
                  required
                  placeholder="Info Jam Operasional"
                  value={ruleName}
                  onChange={(e) => setRuleName(e.target.value)}
                />
              </div>
              <div className="field">
                <label>Tipe Pencocokan</label>
                <select
                  value={triggerType}
                  onChange={(e) =>
                    setTriggerType(e.target.value as 'EXACT' | 'CONTAINS' | 'REGEX')
                  }
                >
                  <option value="CONTAINS">CONTAINS (Mengandung)</option>
                  <option value="EXACT">EXACT (Persis sama)</option>
                  <option value="REGEX">REGEX (Pola ekspresi)</option>
                </select>
              </div>
            </div>

            <div className="field-row">
              <div className="field">
                <label>Kata Kunci / Pola</label>
                <input
                  required
                  className="mono"
                  placeholder="jam buka"
                  value={keyword}
                  onChange={(e) => setKeyword(e.target.value)}
                />
              </div>
              <div className="field">
                <label>Prioritas (Angka lebih tinggi dicek dulu)</label>
                <input
                  type="number"
                  value={priority}
                  onChange={(e) => setPriority(Number(e.target.value))}
                />
              </div>
            </div>

            <div className="field">
              <label>Teks Balasan</label>
              <textarea
                rows={3}
                required
                placeholder="Halo {{nama}}, jam operasional kami Senin–Sabtu 08.00–17.00 WIB."
                value={responseText}
                onChange={(e) => setResponseText(e.target.value)}
              />
            </div>

            <button
              type="submit"
              className="btn btn-primary"
              disabled={busy || !selectedSessionId}
            >
              <Plus size={15} /> Tambah Rule
            </button>
          </form>

          {rules.length === 0 ? (
            <div className="empty-state">Belum ada aturan auto-reply di device ini.</div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Rule</th>
                    <th>Trigger</th>
                    <th>Status</th>
                    <th>Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {rules.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <strong>{r.name}</strong>
                        <div style={{ fontSize: '0.78rem', color: 'var(--ink-muted)' }}>
                          {r.responseText.slice(0, 80)}
                        </div>
                      </td>
                      <td>
                        <span className="badge badge-neutral">{r.triggerType}</span>{' '}
                        <span className="mono" style={{ fontSize: '0.78rem' }}>
                          {r.keyword}
                        </span>
                      </td>
                      <td>
                        <button
                          type="button"
                          className={`btn btn-sm ${r.isActive ? 'btn-primary' : 'btn-secondary'}`}
                          onClick={() => handleToggleRule(r)}
                        >
                          {r.isActive ? 'Aktif' : 'Nonaktif'}
                        </button>
                      </td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          onClick={() => handleDeleteRule(r.id)}
                        >
                          <Trash2 size={14} />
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
              <h2 className="card-title">AI Chatbot Studio & Human Handoff</h2>
              <p className="card-desc">
                Aktifkan asisten AI dengan memori percakapan (Redis) dan jeda otomatis saat admin membalas manual.
              </p>
            </div>
            <Bot size={20} color="#059669" />
          </div>

          <form className="form-stack" onSubmit={handleSaveAi}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={aiEnabled}
                onChange={(e) => setAiEnabled(e.target.checked)}
              />
              <strong>Aktifkan AI Chatbot pada device ini</strong>
            </label>

            <div className="field-row">
              <div className="field">
                <label>AI Provider</label>
                <select
                  value={aiProvider}
                  onChange={(e) => {
                    const p = e.target.value as 'gemini' | 'openai' | 'ollama';
                    setAiProvider(p);
                    if (p === 'gemini') setAiModel('gemini-2.0-flash');
                    if (p === 'openai') setAiModel('gpt-4o-mini');
                    if (p === 'ollama') setAiModel('llama3.2');
                  }}
                >
                  <option value="gemini">Google Gemini</option>
                  <option value="openai">OpenAI / Compatible</option>
                  <option value="ollama">Ollama (Self-Hosted LLM)</option>
                </select>
              </div>
              <div className="field">
                <label>Model</label>
                <input
                  required
                  className="mono"
                  value={aiModel}
                  onChange={(e) => setAiModel(e.target.value)}
                />
              </div>
            </div>

            {aiProvider !== 'ollama' ? (
              <div className="field">
                <label>
                  API Key ({currentSession?.aiConfig.hasApiKey ? 'Tersimpan terenkripsi' : 'Opsional jika sudah di .env'})
                </label>
                <input
                  type="password"
                  placeholder="Kosongkan jika tetap pakai key sebelumnya / .env"
                  value={aiApiKey}
                  onChange={(e) => setAiApiKey(e.target.value)}
                />
              </div>
            ) : (
              <div className="field">
                <label>Ollama Base URL</label>
                <input
                  placeholder="http://localhost:11434"
                  value={aiBaseUrl}
                  onChange={(e) => setAiBaseUrl(e.target.value)}
                />
              </div>
            )}

            <div className="field">
              <label>Human Handoff Pause (Menit)</label>
              <input
                type="number"
                min={0}
                max={1440}
                value={handoffMinutes}
                onChange={(e) => setHandoffMinutes(Number(e.target.value))}
              />
            </div>

            <div className="field">
              <label>System Prompt / Instruksi Persona AI</label>
              <textarea
                rows={5}
                value={aiPrompt}
                onChange={(e) => setAiPrompt(e.target.value)}
              />
            </div>

            <button
              type="submit"
              className="btn btn-primary"
              disabled={busy || !selectedSessionId}
            >
              <Save size={15} /> Simpan Konfigurasi AI
            </button>
          </form>
        </section>
      </div>
    </>
  );
}
