import { WebSocket } from "ws";

const SAMPLE_RATE = 16000;
const NOVA3_LANGUAGES = new Set([
  "ar", "be", "bn", "bs", "bg", "ca", "hr", "cs", "da", "nl", "en", "et", "fi", "fr", "de", "el",
  "he", "hi", "hu", "id", "it", "ja", "kn", "ko", "lv", "lt", "mk", "ms", "mr", "no", "fa", "pl",
  "pt", "ro", "ru", "sr", "sk", "sl", "es", "sv", "tl", "ta", "te", "tr", "uk", "ur", "vi", "multi",
]);

export class StreamingSession {
  constructor(provider, apiKey, options = {}) {
    this.provider = provider;
    this.apiKey = apiKey;
    this.options = options;
    this.ws = null;
    this.isConnected = false;
    this.sessionId = null;
    this.onPartial = null;
    this.onFinal = null;
    this.onError = null;
    this.onEnd = null;
    this.cachedToken = apiKey;
    this.tokenFetchedAt = Date.now();
  }
}

export class StreamingManager {
  constructor() {
    this.sessions = new Map();
  }

  createDeepgramSession(apiKey, options = {}) {
    const urlParams = new URLSearchParams({
      encoding: "linear16",
      sample_rate: String(options.sampleRate || SAMPLE_RATE),
      channels: "1",
      model: this._getDeepgramModel(options.language),
      punctuate: "true",
      interim_results: "true",
    });
    if (options.language && options.language !== "auto") {
      urlParams.set("language", options.language);
    }
    if (Array.isArray(options.keyterms)) {
      const model = this._getDeepgramModel(options.language);
      const paramName = model === "nova-3" ? "keyterm" : "keywords";
      for (const term of options.keyterms) {
        if (term) urlParams.append(paramName, term);
      }
    }

    return {
      sessionId: Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
      url: `wss://api.deepgram.com/v1/listen?${urlParams.toString()}`,
      apiKey,
    };
  }

  createAssemblyAiSession(apiKey, options = {}) {
    const urlParams = new URLSearchParams({
      sample_rate: String(options.sampleRate || SAMPLE_RATE),
      channels: "1",
    });
    if (options.language && options.language !== "auto") {
      urlParams.set("language", options.language);
    }

    return {
      sessionId: Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
      url: `wss://api.assemblyai.com/v2/realtime/ws?${urlParams.toString()}`,
      apiKey,
    };
  }

  createCortiSession(clientId, clientSecret, options = {}) {
    // Corti uses HTTP for auth + WebSocket for streaming
    return {
      sessionId: Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
      clientId,
      clientSecret,
    };
  }

  createOpenAiRealtimeSession(apiKey, options = {}) {
    const urlParams = new URLSearchParams({
      instructions: options.prompt || "",
      model: options.model || "gpt-4o-realtime-preview-2024-12",
    });
    if (options.voice) urlParams.set("voice", options.voice);
    if (options.modalities) urlParams.set("modalities", options.modalities);

    return {
      sessionId: Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
      url: `wss://api.openai.com/v1/realtime?${urlParams.toString()}`,
      apiKey,
    };
  }

  _getDeepgramModel(language) {
    if (!language || language === "auto") return "nova-3";
    const baseLang = language.split("-")[0].toLowerCase();
    return NOVA3_LANGUAGES.has(baseLang) ? "nova-3" : "nova-2";
  }

  getSession(sessionId) {
    return this.sessions.get(sessionId);
  }

  hasSession(sessionId) {
    return this.sessions.has(sessionId);
  }

  deleteSession(sessionId) {
    this.sessions.delete(sessionId);
  }
}

export default StreamingManager;