/**
 * HTTP API client for OpenWhispr browser mode.
 * Replaces window.electronAPI with HTTP calls to the backend.
 */

const API_BASE = import.meta.env.VITE_API_URL || "";
let authToken =
  import.meta.env.VITE_OPENWHISPR_TOKEN || sessionStorage.getItem("openwhispr_token") || "";

export function setToken(token) {
  authToken = token;
  if (token) {
    sessionStorage.setItem("openwhispr_token", token);
  } else {
    sessionStorage.removeItem("openwhispr_token");
  }
}

export function getToken() {
  return authToken;
}

export function disconnect() {
  setToken("");
  window.location.href = "/";
}

async function request(path, options = {}) {
  const url = `${API_BASE}${path}`;
  const headers = {
    ...(options.headers || {}),
  };
  if (authToken) {
    headers["Authorization"] = `Bearer ${authToken}`;
  }
  // Don't set Content-Type for FormData (let browser set it with boundary)
  if (!(options.body instanceof FormData)) {
    headers["Content-Type"] = "application/json";
  }
  const res = await fetch(url, {
    ...options,
    headers,
  });
  if (res.status === 401) {
    // Token expired or invalid
    setToken("");
    throw new Error("Authentication required. Please set your API token.");
  }
  if (!res.ok) {
    let errMsg;
    try {
      const err = await res.json();
      errMsg = err.error || `HTTP ${res.status}`;
    } catch {
      errMsg = `HTTP ${res.status}`;
    }
    throw new Error(errMsg);
  }
  const contentType = res.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    return res.json();
  }
  return res.text();
}

// ============================================================
// Health & System
// ============================================================
export async function checkHealth() {
  return request("/api/health");
}

export async function getSystemInfo() {
  return request("/api/system");
}

// ============================================================
// Auto-initialize token from query param
// ============================================================
const params = new URLSearchParams(window.location.search);
const urlToken = params.get("token");
if (urlToken) {
  setToken(urlToken);
  // Clean URL
  window.history.replaceState({}, "", window.location.pathname);
}

// ============================================================
// Transcription
// ============================================================
export async function transcribeLocal(audioBlob, opts = {}) {
  const formData = new FormData();
  formData.append("file", audioBlob, "audio.webm");
  const query = new URLSearchParams();
  if (opts.language) query.set("language", opts.language);
  if (opts.prompt) query.set("prompt", opts.prompt);
  const qs = query.toString();
  return request(`/api/transcribe/local${qs ? "?" + qs : ""}`, {
    method: "POST",
    body: formData,
  });
}

export async function transcribeCloud(audioBlob, opts = {}) {
  const formData = new FormData();
  formData.append("file", audioBlob, "audio.webm");
  const query = new URLSearchParams();
  if (opts.apiKey) query.set("apiKey", opts.apiKey);
  if (opts.model) query.set("model", opts.model);
  if (opts.language) query.set("language", opts.language);
  const qs = query.toString();
  return request(`/api/transcribe/cloud${qs ? "?" + qs : ""}`, {
    method: "POST",
    body: formData,
  });
}

export async function transcribeFile(file, opts = {}) {
  const formData = new FormData();
  formData.append("file", file);
  const query = new URLSearchParams();
  if (opts.language) query.set("language", opts.language);
  const qs = query.toString();
  return request(`/api/transcribe/file${qs ? "?" + qs : ""}`, {
    method: "POST",
    body: formData,
  });
}

// ============================================================
// Transcriptions CRUD
// ============================================================
export async function getTranscriptions(limit = 50, offset = 0) {
  return request(`/api/transcriptions?limit=${limit}&offset=${offset}`);
}

export async function getTranscription(id) {
  return request(`/api/transcriptions/${id}`);
}

export async function deleteTranscription(id) {
  return request(`/api/transcriptions/${id}`, { method: "DELETE" });
}

export async function clearTranscriptions() {
  return request("/api/transcriptions", { method: "DELETE" });
}

export async function updateTranscriptionText(id, text) {
  return request(`/api/transcriptions/${id}`, {
    method: "PUT",
    body: JSON.stringify({ text }),
  });
}

// ============================================================
// Notes CRUD
// ============================================================
export async function getNotes(limit = 50, offset = 0, folderId) {
  let path = `/api/notes?limit=${limit}&offset=${offset}`;
  if (folderId) path += `&folder_id=${folderId}`;
  return request(path);
}

export async function getNote(id) {
  return request(`/api/notes/${id}`);
}

export async function createNote(data) {
  return request("/api/notes", {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export async function updateNote(id, data) {
  return request(`/api/notes/${id}`, {
    method: "PUT",
    body: JSON.stringify(data),
  });
}

export async function deleteNote(id) {
  return request(`/api/notes/${id}`, { method: "DELETE" });
}

export async function searchNotes(query) {
  return request(`/api/notes/search?q=${encodeURIComponent(query)}`);
}

// ============================================================
// Folders CRUD
// ============================================================
export async function getFolders() {
  return request("/api/folders");
}

export async function createFolder(name) {
  return request("/api/folders", {
    method: "POST",
    body: JSON.stringify({ name }),
  });
}

export async function renameFolder(id, name) {
  return request(`/api/folders/${id}`, {
    method: "PUT",
    body: JSON.stringify({ name }),
  });
}

export async function deleteFolder(id) {
  return request(`/api/folders/${id}`, { method: "DELETE" });
}

// ============================================================
// Dictionary
// ============================================================
export async function getDictionary() {
  return request("/api/dictionary");
}

export async function addDictionaryWord(word, source = "manual") {
  return request("/api/dictionary", {
    method: "POST",
    body: JSON.stringify({ word, source }),
  });
}

export async function removeDictionaryWord(word) {
  return request(`/api/dictionary/${encodeURIComponent(word)}`, {
    method: "DELETE",
  });
}

// ============================================================
// Conversations (Agent)
// ============================================================
export async function getConversations() {
  return request("/api/conversations");
}

export async function createConversation(title) {
  return request("/api/conversations", {
    method: "POST",
    body: JSON.stringify({ title }),
  });
}

export async function getConversationMessages(id) {
  return request(`/api/conversations/${id}/messages`);
}

export async function addConversationMessage(id, role, content) {
  return request(`/api/conversations/${id}/messages`, {
    method: "POST",
    body: JSON.stringify({ role, content }),
  });
}

export async function deleteConversation(id) {
  return request(`/api/conversations/${id}`, { method: "DELETE" });
}

// ============================================================
// Whisper status
// ============================================================
export async function getWhisperStatus() {
  return request("/api/whisper/status");
}

export async function startWhisper() {
  return request("/api/whisper/start", { method: "POST" });
}

export async function stopWhisper() {
  return request("/api/whisper/stop", { method: "POST" });
}

// ============================================================
// Audio files
// ============================================================
export async function getAudioUrl(id) {
  return `${API_BASE}/api/audio/${id}`;
}

export async function uploadAudio(id, blob) {
  const formData = new FormData();
  formData.append("file", blob, `${id}.webm`);
  return request(`/api/audio/${id}`, {
    method: "POST",
    body: formData,
  });
}

export async function deleteAudio(id) {
  return request(`/api/audio/${id}`, { method: "DELETE" });
}

export async function getAudioStorage() {
  return request("/api/audio/storage");
}

// ============================================================
// Settings
// ============================================================
export async function getSettings() {
  return request("/api/settings");
}

export async function saveSettings(settings) {
  return request("/api/settings", {
    method: "PUT",
    body: JSON.stringify(settings),
  });
}

// ============================================================
// API Keys
// ============================================================
export async function getApiKey(name) {
  return request(`/api/keys/${encodeURIComponent(name)}`);
}

export async function saveApiKey(name, key) {
  return request(`/api/keys/${encodeURIComponent(name)}`, {
    method: "PUT",
    body: JSON.stringify({ key }),
  });
}

export async function deleteApiKey(name) {
  return request(`/api/keys/${encodeURIComponent(name)}`, {
    method: "DELETE",
  });
}

// ============================================================
// Streaming Transcription (WebSocket)
// ============================================================
export class StreamingClient {
  constructor(provider) {
    this.provider = provider;
    this.ws = null;
    this.sessionId = null;
    this.onPartial = null;
    this.onFinal = null;
    this.onError = null;
    this.onEnd = null;
  }

  async start(options = {}) {
    const token = getToken();
    if (!token) throw new Error("No auth token");

    const url = `${API_BASE}/api/stream/${this.provider}?token=${encodeURIComponent(token)}&key=${encodeURIComponent(options.apiKey || "")}`;
    this.ws = new WebSocket(url);

    return new Promise((resolve, reject) => {
      this.ws.onopen = () => {
        this.ws.send(JSON.stringify({ type: "start", options }));
      };
      this.ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === "ready") this.sessionId = msg.sessionId || Date.now().toString(36);
          if (msg.type === "partial" && this.onPartial) this.onPartial(msg.data);
          if (msg.type === "final" && this.onFinal) this.onFinal(msg.data);
          if (msg.type === "error" && this.onError) this.onError(msg.error);
          if (msg.type === "end" && this.onEnd) this.onEnd();
        } catch {}
      };
      this.ws.onerror = (e) => {
        if (this.onError) this.onError(e.message || "connection error");
        reject(e);
      };
      setTimeout(() => (this.ws?.readyState === WebSocket.OPEN ? resolve(true) : reject(new Error("timeout"))), 5000);
    });
  }

  sendAudio(buffer) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: "audio", buffer: buffer }));
    }
  }

  finalize() {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: "finalize" }));
    }
  }

  stop() {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: "stop" }));
      this.ws.close();
    }
  }

  get status() {
    return { connected: this.ws?.readyState === WebSocket.OPEN, provider: this.provider };
  }
}

export function createDeepgramStreaming() {
  return new StreamingClient("deepgram");
}
export function createAssemblyAiStreaming() {
  return new StreamingClient("assemblyai");
}
export function createCortiStreaming() {
  return new StreamingClient("corti");
}

// ============================================================
// Diarization
// ============================================================
export async function diarizeAudio(formData) {
  return request("/api/diarize", { method: "POST", body: formData });
}

export async function getDiarizeStatus() {
  return request("/api/diarize/status");
}

// ============================================================
// Google Calendar
// ============================================================
export async function gcalGetConnectionStatus() {
  return request("/api/calendar/connection-status");
}

export async function gcalStartOauth() {
  return request("/api/calendar/oauth-url");
}

export async function gcalDisconnect() {
  return request("/api/calendar/disconnect", { method: "POST" });
}

export async function gcalGetCalendars() {
  return request("/api/calendar/calendars");
}

export async function gcalSetCalendarSelection(calendarIds) {
  return request("/api/calendar/calendars", {
    method: "PUT",
    body: JSON.stringify({ calendarIds }),
  });
}

export async function gcalGetUpcomingEvents(maxResults = 10) {
  return request(`/api/calendar/events/upcoming?maxResults=${maxResults}`);
}

export async function gcalGetEvent(eventId) {
  return request(`/api/calendar/events/${encodeURIComponent(eventId)}`);
}

export async function gcalSyncEvents() {
  return request("/api/calendar/sync", { method: "POST" });
}

export async function gcalSetPrimaryOnly(primaryOnly) {
  return request("/api/calendar/primary-only", {
    method: "PUT",
    body: JSON.stringify({ primaryOnly }),
  });
}

// ============================================================
// Speaker Profiles
// ============================================================
export async function getSpeakerProfiles() {
  return request("/api/speakers/profiles");
}

export async function getSpeakerMappings(noteId) {
  return request(`/api/speakers/mappings/${noteId}`);
}

export async function setSpeakerMapping(noteId, speakerId, profileId) {
  return request("/api/speakers/mappings", {
    method: "POST",
    body: JSON.stringify({ noteId, speakerId, profileId }),
  });
}

export async function removeSpeakerMapping(noteId, speakerId) {
  return request(`/api/speakers/mappings/${noteId}/${encodeURIComponent(speakerId)}`, {
    method: "DELETE",
  });
}

export async function saveNoteSpeakerEmbeddings(noteId, embeddings) {
  return request("/api/speakers/embeddings", {
    method: "POST",
    body: JSON.stringify({ noteId, embeddings }),
  });
}

export async function attachSpeakerEmail(speakerId, email) {
  return request("/api/speakers/email", {
    method: "POST",
    body: JSON.stringify({ speakerId, email }),
  });
}

// ============================================================
// Parakeet
// ============================================================
export async function parakeetServerStart() {
  return request("/api/parakeet/start", { method: "POST" });
}

export async function parakeetServerStatus() {
  return request("/api/parakeet/status");
}

export async function parakeetServerStop() {
  return request("/api/parakeet/stop", { method: "POST" });
}

export async function parakeetListModels() {
  return request("/api/parakeet/models");
}

export async function parakeetDownloadModel(name) {
  return request("/api/parakeet/model/download", {
    method: "POST",
    body: JSON.stringify({ name }),
  });
}

export async function parakeetDeleteModel(name) {
  return request(`/api/parakeet/model/${encodeURIComponent(name)}`, {
    method: "DELETE",
  });
}

// ============================================================
// Model Management
// ============================================================
export async function listWhisperModels() {
  return request("/api/models/whisper");
}

export async function downloadWhisperModel(name) {
  return request("/api/models/whisper/download", {
    method: "POST",
    body: JSON.stringify({ name }),
  });
}

export async function deleteWhisperModel(name) {
  return request(`/api/models/whisper/${encodeURIComponent(name)}`, {
    method: "DELETE",
  });
}

export async function detectGpu() {
  return request("/api/models/gpu");
}

export async function getWhisperVadConfig() {
  return request("/api/whisper/vad-config");
}

export async function setWhisperVadConfig(config) {
  return request("/api/whisper/vad-config", {
    method: "PUT",
    body: JSON.stringify(config),
  });
}

// ============================================================
// Actions CRUD
// ============================================================
export async function getActions() {
  return request("/api/actions");
}

export async function getAction(id) {
  return request(`/api/actions/${id}`);
}

export async function createAction(name, description, prompt, icon) {
  return request("/api/actions", {
    method: "POST",
    body: JSON.stringify({ name, description, prompt, icon }),
  });
}

export async function updateAction(id, updates) {
  return request(`/api/actions/${id}`, {
    method: "PUT",
    body: JSON.stringify(updates),
  });
}

export async function deleteAction(id) {
  return request(`/api/actions/${id}`, { method: "DELETE" });
}

// ============================================================
// Export
// ============================================================
export async function exportNote(noteId, format = "markdown") {
  return request(`/api/export/note/${noteId}?format=${format}`);
}

export async function exportTranscript(noteId, format = "txt") {
  return request(`/api/export/transcript/${noteId}?format=${format}`);
}

export async function exportDictionary(words) {
  return request("/api/export/dictionary", {
    method: "POST",
    body: JSON.stringify({ words }),
  });
}
