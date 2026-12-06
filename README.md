# WhatsApp Gateway (Self-Hosted Multi-Device)

WhatsApp Gateway siap produksi berbasis **TypeScript + Node.js (Fastify)**, **Baileys Multi-Device**, **PostgreSQL (Prisma ORM)**, **Redis (BullMQ)**, **Socket.IO**, dan **Web Dashboard (React + Vite)** — dirancang untuk skala 1–10 nomor di VPS menggunakan **Docker Compose**.

## Fitur Utama

- **Multi-Device / Multi-Session**: Kelola 1–10 nomor WhatsApp secara bersamaan dengan auth state terenkripsi **AES-256-GCM** di PostgreSQL.
- **Scan QR & 8-Digit Pairing Code**: Hubungkan nomor langsung dari Web Dashboard secara real-time via Socket.IO.
- **REST API & Swagger UI (`/docs`)**: Kirim pesan teks, gambar, video, audio, dokumen, cek nomor WhatsApp, daftar grup, serta penjadwalan pesan dengan autentikasi `X-API-Key` (global maupun scoped per device).
- **Antrian Anti-Ban (BullMQ)**:
  - Per-session mutex lock (1 pesan per waktu per nomor)
  - Random jitter delay yang bisa diatur per nomor
  - Simulasi mengetik (`composing` presence)
  - Kuota harian (warm-up guard) & cache pengecekan nomor (`onWhatsApp`) di Redis
- **Webhook Andal**: Event `message.received`, `message.status`, dan `session.status` ditandatangani dengan `HMAC-SHA256` (`X-Webhook-Signature`), retry otomatis hingga 5x, dan tombol retry manual di dashboard.
- **Broadcast Massal**: Template variabel (`{{nama}}`, `{{info}}`), jadwal kirim, progress tracking, Pause/Resume/Cancel.
- **Auto-Reply & AI Chatbot**: Aturan `EXACT` / `CONTAINS` / `REGEX` berprioritas + integrasi AI (**Google Gemini**, **OpenAI**, **Ollama**) dengan memori percakapan Redis dan **Human Handoff** otomatis saat admin membalas manual.

## Quick Start (Docker Compose — Direkomendasikan untuk VPS)

1. Salin file environment dan ubah nilai rahasia (`JWT_SECRET`, `ENCRYPTION_KEY`, `ADMIN_PASSWORD`):
   ```bash
   cp .env.example .env
   ```
2. Jalankan seluruh stack (PostgreSQL, Redis, API, dan Web Dashboard + Nginx):
   ```bash
   docker compose up -d --build
   ```
3. Akses:
   - **Web Dashboard**: `http://localhost:8080`
   - **Swagger API Docs**: `http://localhost:8080/docs`
   - **Healthcheck**: `http://localhost:8080/health`

## Pengembangan Lokal (Tanpa Docker untuk App)

Pastikan PostgreSQL dan Redis sudah berjalan, lalu:

```bash
cp .env.example .env
npm install
npm run db:generate
npm run db:push

# Terminal 1: Backend API (port 3001)
npm run dev:api

# Terminal 2: Web Dashboard (port 5173)
npm run dev:web
```

## Contoh Pemakaian REST API

### Kirim Pesan Teks
```bash
curl -X POST http://localhost:8080/api/v1/messages/send-text \
  -H "Content-Type: application/json" \
  -H "X-API-Key: wagw_live_xxxxxxxx" \
  -d '{
    "sessionId": "550e8400-e29b-41d4-a716-446655440000",
    "to": "081234567890",
    "text": "Halo! Pesanan Anda sedang diproses."
  }'
```

### Verifikasi Signature Webhook (Node.js)
```ts
import crypto from 'node:crypto';

function verifyWebhook(secret: string, timestamp: string, rawBody: string, headerSig: string) {
  const expected = 'sha256=' + crypto
    .createHmac('sha256', secret)
    .update(`${timestamp}.${rawBody}`)
    .digest('hex');
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(headerSig));
}
```

## Testing & Verifikasi

```bash
npm run typecheck
npm run test
npm run build
```
