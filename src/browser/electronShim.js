/** 
 * electronAPI browser shim.
 * Replaces window.electronAPI with HTTP calls + no-ops for a browser environment.
 */
import * as API from "../api/client.js";

function noop() {}
function emptyArray() { return Promise.resolve([]); }
function emptyObject() { return Promise.resolve({}); }
function falseResolved() { return Promise.resolve(false); }
function nullResolved() { return Promise.resolve(null); }

function makeOnShim() {
  return (_cb) => noop;
}

// Track browser File objects keyed by display name
const _fileStore = new Map();

export function installElectronShim() {
  if (window.electronAPI) return;

  const explicit = {
    // Notes CRUD
    getNotes: (opts = {}) => API.getNotes(opts.limit, opts.offset, opts.folderId),
    getNote: (id) => API.getNote(id),
    saveNote: (data) => API.createNote(data),
    updateNote: API.updateNote,
    deleteNote: API.deleteNote,
    searchNotes: API.searchNotes,
    semanticSearchNotes: API.searchNotes,

    // Folders
    getFolders: API.getFolders,
    createFolder: (name) => API.createFolder(name),
    renameFolder: API.renameFolder,
    deleteFolder: API.deleteFolder,

    // Transcriptions
    getTranscriptions: (limit = 50, offset = 0) => API.getTranscriptions(limit, offset),
    getTranscriptionById: API.getTranscription,
    getTranscription: API.getTranscription,
    deleteTranscription: API.deleteTranscription,
    clearTranscriptions: API.clearTranscriptions,
    updateTranscriptionText: (id, text) => API.updateTranscriptionText(id, text),
    saveTranscription: (text, rawText, opts) => API.createNote({ title: "Transcription", content: text, transcript: rawText }),
    transcribeAudioFile: (path, opts) => {
      const file = _fileStore.get(path);
      return API.transcribeFile(file || path, opts);
    },
    transcribeAudioFileCloud: (file, opts) => API.transcribeFile(file, opts),
    transcribeAudioFileByok: (opts) => API.transcribeCloud(null, opts),
    transcribeLocalWhisper: (file, opts) => API.transcribeFile(file, opts),
    transcribeLocalParakeet: (file, opts) => API.transcribeFile(file, opts),
    retryTranscription: (id) => API.getTranscription(id),

    // Diarization
    transcribeWithDiarization: async (file, opts = {}) => {
      const formData = new FormData();
      formData.append("file", file);
      const query = new URLSearchParams();
      if (opts.numSpeakers) query.set("numSpeakers", String(opts.numSpeakers));
      if (opts.threshold) query.set("threshold", String(opts.threshold));
      const qs = query.toString();
      try {
        const res = await fetch(`/api/diarize${qs ? "?" + qs : ""}`, {
          method: "POST",
          headers: { Authorization: `Bearer ${API.getToken()}` },
          body: formData,
        });
        if (!res.ok) throw new Error((await res.json()).error || "diarization failed");
        return res.json();
      } catch (err) {
        return { error: err.message };
      }
    },

    // Dictionary
    getDictionary: API.getDictionary,
    setDictionary: (word) => API.addDictionaryWord(word, "manual"),
    clearDictionaryCloudId: noop,
    broadcastDictionaryUpdated: noop,

    // Conversations
    getAgentConversation: (id) => API.getConversationMessages(id),
    getAgentKey: API.getApiKey,
    getConversationByClientId: nullResolved,
    getFolderByClientId: nullResolved,
    getNoteByClientId: nullResolved,
    getTranscriptionByClientId: nullResolved,
    getDictionaryByClientId: nullResolved,
    getFolderIdMap: emptyObject,

    // Whisper / Models
    listWhisperModels: () => API.checkHealth().then((h) => ({ models: h.models || [], binary: h.binary })),
    listParakeetModels: emptyArray,
    modelGetAll: () => API.checkHealth().then((h) => ({ whisper: h.models || [] })),
    modelDownload: noop,
    modelDelete: noop,
    modelCheckRuntime: () => Promise.resolve({ installed: true }),
    checkWhisperInstallation: () => Promise.resolve({ installed: true }),

    // Audio
    saveTranscriptionAudio: (id, buffer) => API.uploadAudio(id, new Blob([buffer])),
    deleteAllAudio: API.deleteAudio,
    selectAudioFile: () => {
      return new Promise((resolve) => {
        const input = document.createElement("input");
        input.type = "file";
        input.accept = "audio/*,.mp3,.wav,.ogg,.m4a,.flac,.wma";
        input.onchange = () => {
          const file = input.files?.[0];
          if (file) {
            // Store by name (files from same page won't conflict within one session)
            _fileStore.set(file.name, file);
            resolve({ filePath: file.name, canceled: false, file });
          } else {
            resolve({ canceled: true });
          }
        };
        input.click();
      });
    },
    getFileSize: (_path) => {
      const file = _fileStore.get(_path);
      return Promise.resolve(file ? file.size : 0);
    },
    showAudioInFolder: noop,
    getNoteRecordingConfig: noop,

    // API Keys
    getApiKey: (name) => API.getApiKey(name),
    getOpenAIKey: () => API.getApiKey("openai"),
    getAnthropicKey: () => API.getApiKey("anthropic"),
    getGeminiKey: () => API.getApiKey("gemini"),
    getGroqKey: () => API.getApiKey("groq"),
    getMistralKey: () => API.getApiKey("mistral"),
    getXaiKey: () => API.getApiKey("xai"),
    getVertexApiKey: () => API.getApiKey("vertex"),
    getAzureApiKey: () => API.getApiKey("azure"),
    getBedrockAccessKeyId: () => API.getApiKey("bedrock-access-key-id"),
    getBedrockSecretAccessKey: () => API.getApiKey("bedrock-secret-access-key"),
    getBedrockSessionToken: () => API.getApiKey("bedrock-session-token"),
    getVoiceAgentKey: () => API.getApiKey("voice-agent"),
    getCustomTranscriptionKey: () => API.getApiKey("custom-transcription"),
    getCleanupCustomKey: () => API.getApiKey("cleanup-custom"),
    getCortiClientId: () => API.getApiKey("corti-client-id"),
    getCortiClientSecret: () => API.getApiKey("corti-client-secret"),
    getDictationKey: () => API.getApiKey("dictation"),
    getSttConfig: () => Promise.resolve({ success: false }),

    // Settings
    getUiLanguage: () => Promise.resolve(navigator.language || "en"),
    setUiLanguage: noop,
    getAutoStartEnabled: () => Promise.resolve(false),
    setAutoStartEnabled: noop,
    getDebugState: () => Promise.resolve(false),
    setDebugLogging: noop,
    getLogLevel: () => Promise.resolve("info"),
    setSpeakerDiarizationEnabled: noop,
    setWhisperVadConfig: noop,

    // Sync (not applicable in browser)
    syncStartupPreferences: noop,
    syncNotificationPreferences: noop,
    getPendingNotes: emptyArray,
    getPendingTranscriptions: emptyArray,
    getPendingFolders: emptyArray,
    getPendingDictionary: emptyArray,
    getPendingConversations: emptyArray,
    getPendingNoteDeletes: emptyArray,
    getPendingTranscriptionDeletes: emptyArray,
    getPendingFolderDeletes: emptyArray,
    getPendingDictionaryDeletes: emptyArray,
    getPendingConversationDeletes: emptyArray,
    markNoteSynced: noop,
    markNoteSyncError: noop,
    markTranscriptionSynced: noop,
    markFolderSynced: noop,
    markDictionarySynced: noop,
    markConversationSynced: noop,
    upsertNoteFromCloud: noop,
    upsertTranscriptionFromCloud: noop,
    upsertFolderFromCloud: noop,
    upsertDictionaryFromCloud: noop,
    upsertConversationFromCloud: noop,
    updateNoteCloudId: noop,

    // Cloud (not applicable without backend cloud)
    cloudTranscribe: () => Promise.resolve({ error: "Cloud not available in browser mode" }),
    cloudUsage: () => Promise.resolve({ used: 0, limit: 0 }),
    cloudStreamingUsage: () => Promise.resolve({ used: 0, limit: 0 }),
    cloudCheckout: noop,
    cloudBillingPortal: noop,
    cloudSwitchPlan: noop,
    cloudPreviewSwitch: noop,
    cloudReason: () => Promise.resolve({ error: "Cloud not available" }),

    // Calendar
    gcalGetConnectionStatus: API.gcalGetConnectionStatus,
    gcalStartOauth: API.gcalStartOauth,
    gcalDisconnect: API.gcalDisconnect,
    gcalGetCalendars: API.gcalGetCalendars,
    gcalSetCalendarSelection: API.gcalSetCalendarSelection,
    gcalGetEvent: async (id) => {
      try { return await API.gcalGetEvent(id); } catch { return null; }
    },
    gcalGetUpcomingEvents: async (maxResults = 10) => {
      try { return await API.gcalGetUpcomingEvents(maxResults); } catch { return []; }
    },
    gcalSyncEvents: API.gcalSyncEvents,
    gcalSetPrimaryOnly: API.gcalSetPrimaryOnly,
    meetingDetectionSetPreferences: noop,
    getActivationMode: () => Promise.resolve("always-on"),

    // Actions
    getActions: API.getActions,
    getAction: API.getAction,
    createAction: API.createAction,
    updateAction: API.updateAction,
    deleteAction: API.deleteAction,

    // Referrals
    getReferralStats: emptyObject,
    getReferralInvites: emptyArray,
    sendReferralInvite: () => Promise.resolve({ success: false }),

    // Speaker profiles
    getSpeakerProfiles: API.getSpeakerProfiles,
    getSpeakerMappings: API.getSpeakerMappings,
    setSpeakerMapping: API.setSpeakerMapping,
    removeSpeakerMapping: API.removeSpeakerMapping,
    saveNoteSpeakerEmbeddings: API.saveNoteSpeakerEmbeddings,
    attachSpeakerEmail: API.attachSpeakerEmail,

    // Enterprise connection
    testEnterpriseConnection: () => Promise.resolve({ success: false }),
    proxyCortiTranscription: () => Promise.resolve({ error: "Not available" }),
    proxyMistralTranscription: () => Promise.resolve({ error: "Not available" }),
    proxyXaiTranscription: () => Promise.resolve({ error: "Not available" }),
    processLocalReasoning: () => Promise.resolve({ error: "Not available" }),
    processAnthropicReasoning: () => Promise.resolve({ error: "Not available" }),
    processEnterpriseReasoning: () => Promise.resolve({ error: "Not available" }),

    // Clipboard
    pasteText: noop,
    writeClipboard: noop,
    readClipboard: () => Promise.resolve(""),

    // Window
    hideWindow: noop,
    showDictationPanel: noop,
    setMainWindowInteractivity: noop,
    resizeMainWindow: noop,
    resizeTranscriptionPreviewWindow: noop,
    windowIsMaximized: falseResolved,
    windowMinimize: noop,
    windowMaximize: noop,
    windowClose: noop,
    getPlatform: () => "web",
    startWindowDrag: noop,
    stopWindowDrag: noop,
    hideDictationPreview: noop,
    completeDictationPreview: noop,
    hideAgentOverlay: noop,
    setAgentWindowBounds: noop,
    getAgentWindowBounds: emptyObject,
    setNotificationInteractivity: noop,
    setIgnoreMouseEvents: noop,
    openExternal: () => Promise.resolve(),
    getPathForFile: (f) => {
      // Store browser File objects so we can upload them later
      if (f instanceof File) {
        _fileStore.set(f.name, f);
      }
      return f?.name || f?.path || "";
    },
    isMainWindowVisible: () => Promise.resolve(true),

    // Hotkeys
    onHotkeyFallbackUsed: makeOnShim(),
    onHotkeyRegistrationFailed: makeOnShim(),
    onCancelHotkeyPressed: makeOnShim(),
    registerCancelHotkey: noop,
    unregisterCancelHotkey: noop,
    onToggleDictation: makeOnShim(),
    onToggleVoiceAgent: makeOnShim(),
    onStartDictation: makeOnShim(),
    onStopDictation: makeOnShim(),
    onNoAudioDetected: makeOnShim(),

    // Events - listeners
    onFloatingIconAutoHideChanged: makeOnShim(),
    onCorrectionsLearned: makeOnShim(),
    onTranscriptionAdded: makeOnShim(),
    onTranscriptionUpdated: makeOnShim(),
    onTranscriptionDeleted: makeOnShim(),
    onTranscriptionsCleared: makeOnShim(),
    onNoteAdded: makeOnShim(),
    onNoteUpdated: makeOnShim(),
    onNoteDeleted: makeOnShim(),
    onDictionaryUpdated: makeOnShim(),
    onActionCreated: makeOnShim(),
    onActionUpdated: makeOnShim(),
    onActionDeleted: makeOnShim(),
    onUploadTranscriptionProgress: makeOnShim(),
    onMeetingDiarizationComplete: makeOnShim(),
    onMeetingNotificationData: makeOnShim(),
    onModelDownloadProgress: makeOnShim(),
    onUpdateAvailable: makeOnShim(),
    onUpdateNotAvailable: makeOnShim(),
    onUpdateDownloadProgress: makeOnShim(),
    onUpdateDownloaded: makeOnShim(),
    onUpdateError: makeOnShim(),
    onDeepgramPartialTranscript: makeOnShim(),
    onDeepgramFinalTranscript: makeOnShim(),
    onDeepgramError: makeOnShim(),
    onDeepgramSessionEnd: makeOnShim(),
    onAssemblyAiPartialTranscript: makeOnShim(),
    onAssemblyAiFinalTranscript: makeOnShim(),
    onAssemblyAiError: makeOnShim(),
    onAssemblyAiSessionEnd: makeOnShim(),
    onDictationRealtimePartial: makeOnShim(),
    onDictationRealtimeFinal: makeOnShim(),
    onDictationRealtimeError: makeOnShim(),
    onDictationRealtimeSessionEnd: makeOnShim(),
    onCortiPartialTranscript: makeOnShim(),
    onCortiFinalTranscript: makeOnShim(),
    onCortiError: makeOnShim(),
    onCortiSessionEnd: makeOnShim(),

// Streaming bridges
     deepgramStreamingWarmup: noop,
     deepgramStreamingStart: async (opts = {}) => {
       const streaming = API.createDeepgramStreaming();
       window._dgStreaming = streaming;
       return streaming.start(opts);
     },
     deepgramStreamingSend: (buf) => window._dgStreaming?.sendAudio(buf),
     deepgramStreamingFinalize: () => window._dgStreaming?.finalize(),
     deepgramStreamingStop: () => window._dgStreaming?.stop(),
     deepgramStreamingStatus: () => Promise.resolve(window._dgStreaming?.status || { connected: false }),

     assemblyAiStreamingWarmup: noop,
     assemblyAiStreamingStart: async (opts = {}) => {
       const streaming = API.createAssemblyAiStreaming();
       window._aaiStreaming = streaming;
       return streaming.start(opts);
     },
     assemblyAiStreamingSend: (buf) => window._aaiStreaming?.sendAudio(buf),
     assemblyAiStreamingForceEndpoint: () => window._aaiStreaming?.finalize(),
     assemblyAiStreamingStop: () => window._aaiStreaming?.stop(),
     assemblyAiStreamingStatus: () => Promise.resolve(window._aaiStreaming?.status || { connected: false }),

     cortiStreamingWarmup: noop,
     cortiStreamingStart: async (opts = {}) => {
       const streaming = API.createCortiStreaming();
       window._cortiStreaming = streaming;
       return streaming.start(opts);
     },
     cortiStreamingSend: (buf) => window._cortiStreaming?.sendAudio(buf),
     cortiStreamingFinalize: () => window._cortiStreaming?.finalize(),
     cortiStreamingStop: () => window._cortiStreaming?.stop(),
     cortiStreamingStatus: () => Promise.resolve(window._cortiStreaming?.status || { connected: false }),

     dictationRealtimeWarmup: noop,
     dictationRealtimeStart: async (opts = {}) => {
       const streaming = API.createDeepgramStreaming();
       window._dictStreaming = streaming;
       return streaming.start(opts);
     },
     dictationRealtimeSend: (buf) => window._dictStreaming?.sendAudio(buf),
     dictationRealtimeStop: () => window._dictStreaming?.stop(),

    // Misc
    undoLearnedCorrections: () => Promise.resolve({ success: false }),
    requestMicrophoneAccess: () => navigator.mediaDevices.getUserMedia({ audio: true }).then(() => true).catch(() => false),
    getAppVersion: () => Promise.resolve("1.7.3"),
    isDev: () => false,
    log: noop,
    openLogsFolder: noop,
    checkPasteTools: () => Promise.resolve({ hasLegacy: false, hasNew: false }),
    ensureOpenWhisprToken: () => Promise.resolve(API.getToken()),
    getOpenWhisprToken: () => Promise.resolve(API.getToken()),
    exportNote: API.exportNote,
    exportTranscript: API.exportTranscript,
    exportDictionary: API.exportDictionary,
    updateHotkey: noop,
    llamaServerStart: noop,
    listParakeetModels: API.parakeetListModels,
    parakeetServerStart: API.parakeetServerStart,
    parakeetServerStatus: API.parakeetServerStatus,
    parakeetServerStop: API.parakeetServerStop,
    listWhisperModels: API.listWhisperModels,
    downloadWhisperModel: API.downloadWhisperModel,
    deleteWhisperModel: API.deleteWhisperModel,
    detectGpu: API.detectGpu,
    getWhisperVadConfig: API.getWhisperVadConfig,
    setWhisperVadConfig: API.setWhisperVadConfig,
    downloadUpdate: noop,
    installUpdate: noop,
    getUpdateInfo: nullResolved,
    getUpdateStatus: () => Promise.resolve({ status: "idle" }),
    meetingNotificationReady: noop,
    getMeetingNotificationData: nullResolved,
    meetingNotificationRespond: noop,
    upsertContact: noop,
    searchContacts: emptyArray,
    getMD5Hash: (s) => {
      let hash = 0;
      for (let i = 0; i < s.length; i++) {
        const chr = s.charCodeAt(i);
        hash = (hash << 5) - hash + chr;
        hash |= 0;
      }
      return Promise.resolve(Math.abs(hash).toString(16));
    },
    markBundleMigrationDismissed: noop,
    authClearSession: noop,
    pauseMediaPlayback: noop,
    resumeMediaPlayback: noop,
    notifyLimitReached: noop,
  };

  window.electronAPI = new Proxy(explicit, {
    get(target, prop) {
      if (prop in target) return target[prop];
      // For unknown methods, return sensible defaults based on name convention
      if (typeof prop === "string" && prop.startsWith("on")) {
        return makeOnShim();
      }
      if (typeof prop === "string" && prop.startsWith("get")) {
        return nullResolved;
      }
      return noop;
    },
  });
}
