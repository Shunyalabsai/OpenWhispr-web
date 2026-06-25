# OpenWhispr Browser Refactor Plan

Transform the Electron desktop app into a two-tier web app: a Node.js backend server (replaces Electron main process) and a browser frontend (existing React app adapted).

---

## Architecture Overview

```
Browser (React) ←→ HTTP/WS → Backend Server (Node.js) ←→ Sidecars (whisper.cpp, Qdrant, sherpa-onnx)
                                        ↓
                                  SQLite + File system
```

---

## Phase 0: Architecture Decisions

| Decision | Choice | Rationale |
|----------|--------|-----------|
| Backend framework | Fastify (or Express) | Clean HTTP + WS support, familiar |
| Frontend routing | React Router v7+ | Replace URL-query-param routing |
| API client | Thin `fetch()` wrapper in `src/api/client.ts` | Mirrors existing `window.electronAPI` shape |
| Real-time events | WebSocket (`ws` library) | Replace IPC `send→on` events |
| Database | SQLite stays on backend | Frontend uses REST API, not local DB |
| Vector search | Qdrant stays on backend | Same — frontend queries via API |
| Models | Server-side cache at `~/.cache/openwhispr/` | No change needed |
| Build | Monorepo: `backend/` + frontend in `src/` | Shared types possible |

---

## Phase 1: Backend Server (~10 days)

### 1.1 Server Scaffold
- New `backend/` package with `package.json`
- Fastify + `@fastify/websocket` + `@fastify/cors` + `@fastify/multipart`
- Bearer token auth middleware (reuse CLI bridge pattern)
- Port 3456 (configurable via `PORT` env)

### 1.2 IPC → HTTP Route Mapping

**Direct mapping (180+ routes, ~49%):**

| Main Process Module | HTTP Route(s) |
|---|---|
| `database.js` (SQLite) | `GET/POST/PUT/DELETE /api/transcriptions`, `/api/notes`, `/api/folders`, `/api/conversations`, `/api/dictionary`, `/api/contacts`, `/api/speakers` |
| `vectorIndex.js` + `qdrantManager.js` | `GET /api/search/semantic`, `POST /api/search/reindex` |
| `environment.js` | `GET/PUT /api/settings/env`, `GET/POST /api/keys/*` |
| `whisper.js` + `whisperServer.js` | `POST /api/transcribe/local` (multipart), `GET /api/whisper/status`, `POST /api/whisper/model/download` |
| `parakeet.js` + `parakeetServer.js` | `POST /api/transcribe/parakeet`, `GET /api/parakeet/status` |
| `meetingDetectionEngine.js` | `GET/PUT /api/meeting/preferences` |
| `googleCalendarManager.js` | `GET /api/calendar/*` |
| `clipboard.js` | `GET /api/clipboard`, `POST /api/clipboard` |
| Model management | `GET/POST/DELETE /api/models/*` |
| GPU/CUDA detection | `GET /api/gpu` |
| Speech gate / VAD logic | Reuse directly (pure Node modules) |
| Diarization | `POST /api/diarization/process` |

**Needs adaptation (~25%):** Replace `net.fetch` with Node 24 global `fetch`:
- Cloud API proxy routes (transcribe, reason, health, billing)
- BYOK transcription proxy
- Anthropic/Enterprise reasoning

**Requires replacement (~15%):**

| Electron Dependency | Browser Equivalent | Implementation |
|---|---|---|
| `BrowserWindow` (25 channels) | React Router routing | `/panel`, `/agent`, `/dictation`, `/settings/*`, `/notes/*` |
| `globalShortcut` (6 channels) | In-page keyboard listeners | `useEffect` with `keydown` handler; documented limitation |
| `dialog.showOpenDialog` | `<input type="file">` | Standard HTML file picker |
| `dialog.showSaveDialog` | `<a download>` + Blob URL | Trigger browser download |
| `shell.openExternal` | `window.open(url, '_blank', 'noopener')` | Standard browser behavior |
| `shell.showItemInFolder` | Show download link in UI | Not applicable in browser |
| `systemPreferences` | `navigator.mediaDevices.getUserMedia()` | Already browser-native |
| `app.getVersion()` | `import.meta.env.VITE_APP_VERSION` | Build-time constant |
| `app.getPath("userData")` | `navigator.storage.getDirectory()` (OPFS) or IndexedDB | Only for client-side cache |
| `safeStorage` / `@napi-rs/keyring` | `crypto.subtle.encrypt()` + IndexedDB | Web Crypto API |
| `autoUpdater` | PWA Service Worker update flow | No auto-install; transparent updates |

### 1.3 Storage Architecture

```
Backend:
  SQLite  ── transcriptions, notes, folders, conversations, dictionary, contacts, speaker mappings
  Qdrant  ── vector embeddings for semantic search
  File system ── audio files, model files, secure key storage
  Cache   ── ~/.cache/openwhispr/ (whisper models, parakeet models, embedding model, Qdrant data)

Frontend (browser):
  localStorage ── UI preferences (theme, language, layout)
  sessionStorage ── session token
  Cache API ── (optional) downloaded assets for offline
```

SQLite and Qdrant stay on the backend. The frontend communicates via REST API only.

### 1.4 Audio Pipeline

**Live dictation:**
```
Browser: getUserMedia() → MediaRecorder → Blob → POST /api/transcribe/local
Server: receive audio → FFmpeg (16kHz mono WAV) → whisper-server HTTP → return text
```

**Streaming dictation:**
```
Browser: getUserMedia() → AudioWorklet PCM → WebSocket /api/stream
Server: forward to Deepgram/AssemblyAI/OpenAI Realtime WebSocket → stream partials back
```

**File upload:**
```
Browser: <input type="file"> → FormData → POST /api/transcribe/file
Server: read file → FFmpeg → whisper/parakeet/cloud → return text
```
Progress via WebSocket or SSE.

### 1.5 Real-time Events (WebSocket)

| IPC Event | WebSocket Event |
|---|---|
| `onTranscriptionAdded` | `ws:transcription:added` |
| `onModelDownloadProgress` | `ws:model:download-progress` |
| `onPartialTranscript` | `ws:streaming:partial` |
| `onMeetingEvent` | `ws:meeting:event` |
| `onToggleDictation` | `ws:dictation:toggle` |
| `onError` | `ws:error` |

### 1.6 Authentication

- API keys stored on server (encrypted at rest, same mechanism)
- Server generates session tokens (JWT or random bearer)
- Frontend stores token in `sessionStorage`
- Google Calendar OAuth via redirect URIs

---

## Phase 2: Frontend Adaptation (~5 days)

### 2.1 Replace `window.electronAPI` with HTTP Client

Create `src/api/client.ts`:
```typescript
// Before (Electron)
const text = await window.electronAPI.transcribeLocalWhisper(buffer, opts);

// After (Browser)
import api from "../api/client";
const text = await api.transcribeLocalWhisper(file, opts);  // POST /api/transcribe/local
```

### 2.2 Replace IPC Event Listeners with WebSocket

Create `src/hooks/useWebSocket.ts`:
```typescript
const [progress, setProgress] = useState(0);
useWebSocket("model:download-progress", (data) => setProgress(data.percent));
```

### 2.3 Routing: React Router

| Current (query param) | New (route) |
|---|---|
| `?panel=true` | `/panel` |
| `?agent=true` | `/agent` |
| `?meeting-notification=true` | `/meeting` |
| default (dictation overlay) | `/dictation` |
| — | `/settings/*` |
| — | `/notes/*` |
| — | `/history/*` |

### 2.4 Audio Capture
- `getUserMedia()` + `MediaRecorder` already used in frontend
- Change: Blob goes to `POST /api/transcribe/local` instead of IPC

### 2.5 File Dialogs
- Replace `dialog.showOpenDialog` with `<input type="file">`
- Replace `dialog.showSaveDialog` with `<a download>` + Blob URLs

### 2.6 Clipboard
- Read: `navigator.clipboard.readText()`
- Write: `navigator.clipboard.writeText()`
- Auto-paste into external apps: **not possible** — show transcript in UI instead

### 2.7 Permissions
| Electron API | Browser API |
|---|---|
| `systemPreferences.askForMediaAccess("microphone")` | `navigator.mediaDevices.getUserMedia({ audio: true })` |
| `systemPreferences.getMediaAccessStatus("microphone")` | `navigator.permissions.query({ name: "microphone" })` |
| Notification permission | `Notification.requestPermission()` |

### 2.8 Hotkeys
- System-wide global hotkeys: **not possible in browser**
- In-page shortcuts: `useEffect` + `keydown` listener
- Alternative UX: prominent "Record" button, keyboard shortcut when page focused

---

## Phase 3: Build & Deployment (~3 days)

### 3.1 Monorepo Structure

```
openwhispr/
├── backend/              # Node.js HTTP/WS server
│   ├── package.json
│   ├── src/
│   │   ├── server.js     # Entry point
│   │   ├── routes/       # One file per domain
│   │   ├── middleware/    # Auth, error handling
│   │   └── ws/           # WebSocket handlers
│   └── test/
├── src/                  # React frontend (mostly unchanged)
│   ├── api/              # HTTP client (new)
│   ├── hooks/            # Updated to use API client
│   ├── components/       # Mostly unchanged
│   └── main.jsx          # Updated entry
├── resources/bin/        # Sidecar binaries (unchanged)
└── package.json          # Root workspace
```

### 3.2 Build Pipeline
- **Frontend:** `vite build` → `frontend/dist/`
- **Backend:** `esbuild` bundle → `dist/server.js`
- **Dev:** `concurrently` runs Vite + backend watch
- **Server start:** `node dist/server.js`

### 3.3 Dependency Changes

**Add:** `fastify`, `@fastify/websocket`, `@fastify/cors`, `@fastify/multipart`, `react-router-dom`, `dexie` (optional offline cache)

**Remove:** `electron`, `electron-builder`, `electron-updater`, `ffmpeg-static`, `@napi-rs/keyring`, `@electron/get`

**Stays (on backend):** `better-sqlite3`, `kysely`, `onnxruntime-node`, `@qdrant/js-client-rest`, `ffmpeg-static`, `ws`, `dotenv`

### 3.4 Deployment

```
Nginx/Caddy (TLS termination) → localhost:3456 → Backend server
                                                      ├── Qdrant sidecar (:6333-6350)
                                                      ├── whisper-server (:8178-8199)
                                                      └── sherpa-onnx server (optional)
```

**Startup sequence:**
1. Backend starts
2. Spawns Qdrant sidecar (health poll)
3. Spawns whisper-server (if local mode, health poll)
4. Loads SQLite database
5. Starts listening on `:3456`

---

## Phase 4: Testing (~3 days)

### 4.1 Existing Unit Tests (unchanged)
```bash
node --test test/helpers/
```
All existing tests (`dictationRouting`, `clipboardRestore`, `dictionaryEchoFilter`, etc.) test pure logic with no Electron dependency — should pass unchanged.

### 4.2 Backend Integration Tests
Add under `backend/test/`:

| Area | Tests |
|---|---|
| Route existence | All 60+ routes return correct status codes |
| Auth middleware | Valid/expired/missing/malformed tokens |
| Audio transcription | Empty, short, long, unsupported format |
| File upload | Size limits, multipart parsing, concurrent |
| Database CRUD | All entities (notes, transcriptions, folders, etc.) |
| WebSocket | Connection, subscription, message routing, reconnect |
| Sidecar lifecycle | Qdrant spawn, health check, crash recovery |
| Error handling | Malformed JSON, missing fields, timeout |

Run: `node --test backend/test/`

### 4.3 Frontend Integration Tests
Add Vitest:

| Area | Strategy |
|---|---|
| `api/client.ts` | Mock `fetch()`, verify URL/method/body |
| `useWebSocket` | Mock WebSocket, verify events |
| Audio capture | Mock `getUserMedia` + `MediaRecorder` |
| File picker | Mock `<input type="file">` |
| Settings | Mock `localStorage` |
| Routing | Verify React Router renders correct component |

Run: `npx vitest run`

### 4.4 E2E Tests (Playwright, optional)
- Page load → WebSocket connected
- Upload audio → transcription result
- Record → mic prompt → recording state
- CRUD notes → search
- Settings → language change → UI updates
- Network loss → offline indicator → reconnect → catch-up

### 4.5 Manual Testing Checklist
- [ ] Local transcription (upload WAV/MP3 → text appears)
- [ ] Cloud transcription (OpenAI API key → transcribe)
- [ ] File upload drag-and-drop → progress → transcript
- [ ] Notes CRUD + full-text search
- [ ] Semantic search (create notes → reindex → search)
- [ ] Speaker diarization (multi-speaker audio → labels)
- [ ] Settings persistence (change → reload → verify)
- [ ] Error handling (invalid API key → error message)
- [ ] Long audio (50 min meeting file → complete)
- [ ] Concurrent requests (multiple files → no corruption)
- [ ] Server restart (kill → restart → sidecars recover)
- [ ] Security (no CORS on production, bearer token required)

---

## Phase 5: What Gets Dropped

| Feature | Reason |
|---|---|
| Auto-paste into external apps | Browser cannot paste into other apps |
| Global hotkeys (outside browser) | No browser equivalent for system-wide shortcuts |
| Auto-start on login | No browser equivalent |
| System audio capture (meeting recording) | No browser equivalent for capturing system audio |
| Native push-to-talk (keyboard hook) | No browser equivalent |
| Desktop notification (system tray) | Replaced by browser Notification API (limited) |
| Offline-first with no server | Browser cannot run whisper.cpp or SQLite |
| Auto-updater (quit-and-install) | PWA updates are transparent, no auto-install |

---

## Effort Summary

| Phase | What | Days |
|---|---|---|
| 0 | Architecture decisions, project structure | 1 |
| 1 | Backend server (HTTP, WS, storage integration) | 10 |
| 2 | Frontend adaptation (API client, routing, audio) | 5 |
| 3 | Build, deploy, Docker, systemd, CI | 3 |
| 4 | Testing (unit, integration, E2E, manual) | 3 |
| **Total** | | **~22 days** |

## Key Risk

whisper.cpp server integration via HTTP instead of Electron subprocess. The server already runs as an HTTP server on `127.0.0.1:8178` internally — the backend just proxies requests to it. Same mechanism, one more hop.
