# OpenWhispr Reference for AI Assistants

## Project Plan
- **Browser refactor** at `Plan.md` (all features ported to backend)
- **Phase 1 (DONE):** Backend server — Fastify + WebSocket + SQLite + sidecars
- **Phase 2 (DONE):** Frontend adaptation — React Router + HTTP API client + electronAPI shim
- **Phase 3 (IN PROGRESS):** Testing — 52 integration tests, all passing

## Key Architecture Decisions
- Electron → two-tier web app: Node.js backend + browser React frontend
- Frontend served by backend (Fastify static + SPA fallback) on port 3456
- Dev mode: Vite dev server (port 5183) proxies `/api` to backend
- Auth: Bearer token (server prints token on start; overridable via `OPENWHISPR_TOKEN`)
- `window.electronAPI` shimmed in browser via `src/browser/electronShim.js` (HTTP calls + no-ops)

## What's Ported (52/52 Integration Tests Passing)
- **Core CRUD:** notes, folders, transcriptions, dictionary, conversations, API keys, settings, audio
- **Transcription:** local whisper, cloud (OpenAI), file upload, diarization (sherpa-onnx)
- **Streaming:** Deepgram, AssemblyAI, Corti WebSocket proxy routes
- **Google Calendar:** OAuth flow, event listing, calendar selection, sync
- **Speaker Profiles:** mappings, embeddings, diarization-enabled setting
- **Actions:** custom quick actions CRUD
- **Export:** notes (markdown/txt), transcripts (txt/srt), dictionary
- **Model Management:** whisper model list/delete, GPU detection, VAD config
- **Parakeet:** status/start/stop endpoints
- **System:** health, whisper status, GPU info, VAD config

## What's NOT Ported (Electron-Only / Out of Scope)
- Window management, global hotkeys, auto-start, system audio capture
- Cloud sync infrastructure, enterprise providers, Qdrant semantic search
- Llama.cpp server, auto-learn corrections

## Run Commands
- **Start server:** `cd backend && node src/server.js` (serves frontend + API on :3456)
- **Build frontend:** `npm run build:renderer` (from project root)
- **Run tests:** `cd backend && node --test test/server.test.js` (52 tests)
- **Dev (both):** start backend server + `cd src && vite` (proxies `/api` → :3456)
- Backend runs at `http://0.0.0.0:3456`; frontend at `http://127.0.0.1:5183` in dev

## Key Files
| File | Purpose |
|------|---------|
| `backend/src/server.js` | Fastify server (routes, auth, static, WS) |
| `backend/src/diarizationManager.js` | Sherpa-onnx diarization wrapper |
| `backend/src/streamingManager.js` | Streaming session manager |
| `src/api/client.js` | HTTP API client (all features) |
| `src/browser/electronShim.js` | Browser polyfill for `window.electronAPI` |
| `src/browser/TokenPage.jsx` | Token entry landing page |
| `src/main.jsx` | Entry point: token check → BrowserRouter |
| `src/AppRouter.jsx` | Routes: `/`, `/dictation`, `/panel/*`, `/agent` |
| `backend/test/server.test.js` | 52 integration tests
