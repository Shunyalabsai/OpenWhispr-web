# OpenWhispr Browser Refactor - Complete Implementation Plan

## Current Status

**✅ DONE (52/52 integration tests passing):**
- Backend server scaffold (Fastify, WebSocket, Auth)
- Core CRUD: notes, folders, transcriptions, dictionary, conversations, API keys, settings, audio
- Local whisper transcription (whisper-server sidecar)
- Cloud transcription (OpenAI Whisper API)
- Diarization (sherpa-onnx sidecar)
- Agent AI streaming proxy (Deepgram, AssemblyAI, Corti WebSocket routes)
- Google Calendar OAuth + event sync
- Speaker profiles & mappings
- Actions CRUD
- Export (notes as markdown/txt, transcripts, dictionary)
- Model management (whisper models list/delete, GPU detection)
- Parakeet server status
- Whisper VAD config
- Frontend shim wired for all above features

---

## What Was Ported

| Feature | Backend Route(s) | Frontend Shim | Tests |
|---|---|---|---|
| Notes CRUD | `GET/POST/PUT/DELETE /api/notes`, `GET /api/notes/search` | ✅ Wired | ✅ |
| Folders CRUD | `GET/POST/PUT/DELETE /api/folders` | ✅ Wired | ✅ |
| Transcriptions CRUD | `GET/POST/DELETE /api/transcriptions`, `/api/transcriptions/:id` | ✅ Wired | ✅ |
| Dictionary | `GET/POST/DELETE /api/dictionary` | ✅ Wired | ✅ |
| Conversations | `GET/POST/DELETE /api/conversations`, `/api/conversations/:id/messages` | ✅ Wired | ✅ |
| API Keys | `GET/PUT/DELETE /api/keys/:name` | ✅ Wired | ✅ |
| Settings | `GET/PUT /api/settings` | ✅ Wired | ✅ |
| Audio | `GET/POST/DELETE /api/audio/:id`, `GET /api/audio/storage` | ✅ Wired | ✅ |
| Local Transcription | `POST /api/transcribe/local` | ✅ Wired | ✅ |
| Cloud Transcription | `POST /api/transcribe/cloud` | ✅ Wired | ✅ |
| File Transcription | `POST /api/transcribe/file` | ✅ Wired | ✅ |
| Diarization | `POST /api/diarize`, `GET /api/diarize/status`, `POST /api/diarize/download` | ✅ Wired | ✅ |
| Whisper Status | `GET /api/whisper/status`, `POST /api/whisper/start`, `POST /api/whisper/stop` | ✅ Wired | ✅ |
| System Info | `GET /api/system` | ✅ Wired | ✅ |
| Health | `GET /api/health` | ✅ Wired | ✅ |
| **Streaming Proxies** | `GET /api/stream/deepgram` (WS), `GET /api/stream/assemblyai` (WS), `GET /api/stream/corti` (WS) | ✅ Wired | ⛔ (WS test) |
| **Google Calendar** | `GET /api/calendar/*` (oauth-url, callback, connection-status, disconnect, calendars, events, sync, primary-only) | ✅ Wired | ✅ (basic) |
| **Speaker Profiles** | `GET/POST/DELETE /api/speakers/*` (profiles, mappings, embeddings, email, diarization-enabled) | ✅ Wired | ✅ |
| **Actions** | `GET/POST/PUT/DELETE /api/actions` | ✅ Wired | ✅ |
| **Export** | `GET /api/export/note/:id`, `GET /api/export/transcript/:id`, `POST /api/export/dictionary` | ✅ Wired | ✅ |
| **Model Management** | `GET /api/models/whisper`, `DELETE /api/models/whisper/:name`, `GET /api/models/gpu` | ✅ Wired | ✅ |
| **VAD Config** | `GET/PUT /api/whisper/vad-config` | ✅ Wired | ✅ |
| **Parakeet** | `GET /api/parakeet/status`, `POST /api/parakeet/start`, `POST /api/parakeet/stop` | ✅ Wired | ✅ |

---

## What Remains (Electron-Only, Not Ported)

| Feature | Reason |
|---|---|
| Window management | Browser can't control native windows |
| Global hotkeys | No browser equivalent for system-wide shortcuts |
| Auto-start on login | Not applicable in browser |
| System audio capture (meeting loopback) | No browser equivalent |
| Native push-to-talk | No OS-level keyboard hook |
| Desktop notifications (tray) | Limited to browser Notification API |
| Auto-updater (quit-install) | PWA updates are transparent |
| Clipboard auto-paste | Browser `navigator.clipboard` available but can't paste to other apps |
| Cloud sync infrastructure | Requires cloud backend (out of scope for local mode) |
| Enterprise providers (Corti full, custom) | Requires specific server-side API configurations |
| Semantic search (Qdrant) | Needs vector DB sidecar (can be added later) |
| Llama.cpp server | Needs model download + GPU compilation |
| Auto-learn corrections | Depends on clipboard integration |

---

## Test Results

```bash
cd /home/vjviv/openwhispr/backend && node --test test/server.test.js
# 52 tests, 21 suites, 52 pass, 0 fail
```

---

## Key Architecture

```
Browser (React) ←→ HTTP/WS → Backend Server (Fastify, port 3456)
                                ├── SQLite (notes, folders, transcriptions, etc.)
                                ├── File system (audio, secure keys)
                                ├── whisper-server sidecar (local transcription)
                                └── sherpa-onnx sidecar (diarization)
```

**Frontend:** React + React Router + `window.electronAPI` shim (HTTP + WebSocket)
**Backend:** Fastify + better-sqlite3 + child_process sidecars