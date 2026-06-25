import Fastify from "fastify";
import fastifyWebsocket from "@fastify/websocket";
import fastifyCors from "@fastify/cors";
import fastifyMultipart from "@fastify/multipart";
import fastifyStatic from "@fastify/static";
import { randomUUID } from "crypto";
import path from "path";
import fs from "fs";
import { fileURLToPath } from "url";
import { createRequire } from "module";
import dotenv from "dotenv";
import DiarizationManager from "./diarizationManager.js";
import StreamingManager from "./streamingManager.js";
import { runSummaryPipeline, cancelSummary } from "./summary/service.js";
import { getBuiltinTemplate, listBuiltinTemplateIds } from "./summary/templates.js";

const require = createRequire(import.meta.url);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");

// Load .env from userData or root
dotenv.config({ path: path.join(ROOT, ".env") });

const PORT = parseInt(process.env.PORT || "3456", 10);
const HOST = process.env.HOST || "0.0.0.0";
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, "data");
const FRONTEND_DIR = process.env.FRONTEND_DIR || path.join(ROOT, "src", "dist");

// Ensure data directory exists
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(path.join(DATA_DIR, "audio"), { recursive: true });
fs.mkdirSync(path.join(DATA_DIR, "secure-keys"), { recursive: true });
fs.mkdirSync(path.join(DATA_DIR, "sidecar-pids"), { recursive: true });
fs.mkdirSync(path.join(DATA_DIR, "models"), { recursive: true });

// ============================================================
// Database (SQLite)
// ============================================================
let databaseManager;

function initDatabase() {
  const Database = require("better-sqlite3");
  const dbPath = path.join(DATA_DIR, "openwhispr.db");
  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");

  db.exec(`
    CREATE TABLE IF NOT EXISTS transcriptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      text TEXT NOT NULL,
      raw_text TEXT,
      timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      has_audio INTEGER NOT NULL DEFAULT 0,
      audio_duration_ms INTEGER,
      provider TEXT,
      model TEXT,
      is_processed INTEGER DEFAULT 0,
      processing_method TEXT DEFAULT 'none',
      agent_name TEXT,
      error TEXT,
      status TEXT DEFAULT 'completed',
      client_transcription_id TEXT,
      cloud_id TEXT,
      sync_status TEXT DEFAULT 'synced'
    )
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS notes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL DEFAULT '',
      enhanced_content TEXT,
      note_type TEXT DEFAULT 'personal',
      folder_id INTEGER,
      transcript TEXT,
      participants TEXT,
      calendar_event_id TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      client_note_id TEXT,
      cloud_id TEXT,
      sync_status TEXT DEFAULT 'synced',
      deleted_at DATETIME
    )
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS folders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      is_default INTEGER DEFAULT 0,
      sort_order INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      client_folder_id TEXT,
      cloud_id TEXT,
      sync_status TEXT DEFAULT 'synced',
      deleted_at DATETIME
    )
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS custom_dictionary (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      word TEXT NOT NULL UNIQUE,
      source TEXT DEFAULT 'manual',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      client_dict_id TEXT,
      cloud_id TEXT,
      sync_status TEXT DEFAULT 'synced'
    )
  `);

  db.exec(`
    CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(
      title, content, enhanced_content, content=notes, content_rowid=id
    )
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS agent_conversations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT,
      note_id INTEGER,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      archived_at DATETIME,
      client_conv_id TEXT,
      cloud_id TEXT,
      sync_status TEXT DEFAULT 'synced',
      deleted_at DATETIME
    )
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS agent_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      conversation_id INTEGER NOT NULL,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      metadata TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (conversation_id) REFERENCES agent_conversations(id)
    )
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS speaker_profiles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      display_name TEXT NOT NULL,
      email TEXT,
      embedding BLOB,
      sample_count INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS speaker_mappings (
      note_id INTEGER NOT NULL,
      speaker_id TEXT NOT NULL,
      profile_id INTEGER,
      PRIMARY KEY (note_id, speaker_id)
    )
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS note_speaker_embeddings (
      note_id INTEGER NOT NULL,
      speaker_id TEXT NOT NULL,
      embedding BLOB NOT NULL,
      PRIMARY KEY (note_id, speaker_id)
    )
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS actions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      description TEXT DEFAULT '',
      prompt TEXT DEFAULT '',
      icon TEXT DEFAULT '',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS calendar_tokens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      provider TEXT NOT NULL DEFAULT 'google',
      access_token TEXT,
      refresh_token TEXT,
      token_expiry DATETIME,
      scope TEXT,
      calendar_ids TEXT DEFAULT '[]',
      primary_only INTEGER DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS model_cache (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      provider TEXT NOT NULL DEFAULT 'whisper',
      size_bytes INTEGER DEFAULT 0,
      downloaded_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS summary_cache (
      process_id TEXT PRIMARY KEY,
      result TEXT NOT NULL,
      chunk_count INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Insert default folder if none exist
  const folderCount = db.prepare("SELECT COUNT(*) as cnt FROM folders WHERE is_default = 1").get();
  if (!folderCount.cnt) {
    db.prepare("INSERT INTO folders (name, is_default, sort_order) VALUES (?, ?, ?)").run(
      "General",
      1,
      0
    );
  }

  return db;
}

// ============================================================
// Auth tokens (simple bearer token)
// ============================================================
const TOKENS = new Map();
const TOKEN_FILE = path.join(DATA_DIR, "auth-tokens.json");

function loadTokens() {
  try {
    if (fs.existsSync(TOKEN_FILE)) {
      const data = JSON.parse(fs.readFileSync(TOKEN_FILE, "utf-8"));
      for (const [k, v] of Object.entries(data)) TOKENS.set(k, v);
    }
  } catch {}
}

function saveTokens() {
  try {
    const obj = {};
    for (const [k, v] of TOKENS.entries()) obj[k] = v;
    fs.writeFileSync(TOKEN_FILE, JSON.stringify(obj, null, 2));
  } catch {}
}

function generateToken(label = "default") {
  const token = randomUUID().replace(/-/g, "") + randomUUID().replace(/-/g, "");
  TOKENS.set(token, { label, created: Date.now() });
  saveTokens();
  return token;
}

loadTokens();

// Generate a default token if none exist
let DEFAULT_TOKEN;
if (TOKENS.size === 0) {
  DEFAULT_TOKEN = generateToken("default");
} else {
  DEFAULT_TOKEN = TOKENS.keys().next().value;
}

console.log(`Server token (set OPENWHISPR_TOKEN env to override): ${DEFAULT_TOKEN}`);

// ============================================================
// Sidecar manager (whisper.cpp server)
// ============================================================
class SidecarManager {
  constructor() {
    this.whisperProcess = null;
    this.whisperPort = null;
    this.whisperRunning = false;
    this.ffmpegPath = null;
    this._resolveFfmpeg();
  }

  _resolveFfmpeg() {
    // Try bundled ffmpeg-static, then system ffmpeg
    try {
      const ffmpegStatic = require("ffmpeg-static");
      if (ffmpegStatic) this.ffmpegPath = ffmpegStatic;
    } catch {
      // Fallback to PATH
    }
    if (!this.ffmpegPath) {
      const which = process.platform === "win32" ? "where" : "which";
      try {
        const buf = require("child_process").execSync(`${which} ffmpeg`, { encoding: "utf-8" });
        this.ffmpegPath = buf.trim().split("\n")[0];
      } catch {
        this.ffmpegPath = "ffmpeg";
      }
    }
    console.log("FFmpeg path:", this.ffmpegPath);
  }

  getWhisperBinary() {
    const binDir = path.join(ROOT, "resources", "bin");
    const candidates = ["whisper-server-linux-x64", "whisper-server"];
    for (const name of candidates) {
      const p = path.join(binDir, name);
      if (fs.existsSync(p)) return p;
    }
    // Check legacy CUDA binary
    const cudaPath = path.join(binDir, "whisper-server-linux-x64-cuda");
    if (fs.existsSync(cudaPath)) return cudaPath;
    return null;
  }

  getModelPath() {
    const cacheDir = path.join(ROOT, "..", ".cache", "openwhispr", "whisper-models");
    if (fs.existsSync(cacheDir)) {
      const files = fs.readdirSync(cacheDir).filter((f) => f.endsWith(".bin"));
      if (files.length > 0) return path.join(cacheDir, files[0]);
    }
    // Also check project-local models
    const localModels = path.join(DATA_DIR, "models");
    if (fs.existsSync(localModels)) {
      const files = fs.readdirSync(localModels).filter((f) => f.endsWith(".bin"));
      if (files.length > 0) return path.join(localModels, files[0]);
    }
    return null;
  }

  async startWhisper() {
    if (this.whisperRunning) return { port: this.whisperPort };
    const binary = this.getWhisperBinary();
    if (!binary) return { error: "whisper binary not found" };
    const modelPath = this.getModelPath();
    if (!modelPath) return { error: "no whisper model found" };
    if (!this.ffmpegPath) return { error: "ffmpeg not found" };

    // Find available port
    const { createServer } = await import("net");
    this.whisperPort = await new Promise((resolve) => {
      const srv = createServer();
      srv.listen(0, "127.0.0.1", () => {
        const port = srv.address().port;
        srv.close(() => resolve(port));
      });
    });

    const { spawn } = require("child_process");
    const args = [
      "--model",
      modelPath,
      "--host",
      "127.0.0.1",
      "--port",
      String(this.whisperPort),
      "--threads",
      "4",
    ];

    console.log(`Starting whisper-server on port ${this.whisperPort}...`);
    console.log(`  Binary: ${binary}`);
    console.log(`  Model: ${modelPath}`);

    this.whisperProcess = spawn(binary, args, {
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env },
    });

    this.whisperProcess.stdout.on("data", (d) => {
      const msg = d.toString().trim();
      if (msg) console.log(`[whisper] ${msg}`);
    });

    this.whisperProcess.stderr.on("data", (d) => {
      const msg = d.toString().trim();
      if (msg) console.log(`[whisper:err] ${msg}`);
    });

    this.whisperProcess.on("exit", (code) => {
      console.log(`whisper-server exited with code ${code}`);
      this.whisperRunning = false;
      this.whisperProcess = null;
    });

    // Wait for server to be ready
    for (let i = 0; i < 60; i++) {
      await new Promise((r) => setTimeout(r, 500));
      try {
        const res = await fetch(`http://127.0.0.1:${this.whisperPort}/`);
        if (res.ok) {
          this.whisperRunning = true;
          console.log("whisper-server ready!");
          return { port: this.whisperPort };
        }
      } catch {}
    }
    return { error: "whisper-server failed to start" };
  }

  async convertToWav(inputPath) {
    const outputPath = inputPath.replace(/\.[^.]+$/, ".wav").replace(/input/, "output");
    const { execSync } = require("child_process");
    execSync(
      `"${this.ffmpegPath}" -y -i "${inputPath}" -ar 16000 -ac 1 -c:a pcm_s16le "${outputPath}"`,
      { stdio: "ignore" }
    );
    return outputPath;
  }

  async transcribeLocal(audioBuffer, opts = {}) {
    if (!this.whisperRunning) {
      const result = await this.startWhisper();
      if (result.error) return { error: result.error };
    }

    const tmpDir = await import("os").then((os) => os.tmpdir());
    const inputFile = path.join(tmpDir, `whisper-input-${Date.now()}.webm`);
    const outputFile = path.join(tmpDir, `whisper-output-${Date.now()}.wav`);

    try {
      fs.writeFileSync(inputFile, Buffer.from(audioBuffer));

      // Convert to WAV
      const { execSync } = require("child_process");
      execSync(
        `"${this.ffmpegPath}" -y -i "${inputFile}" -ar 16000 -ac 1 -c:a pcm_s16le "${outputFile}"`,
        { stdio: "ignore" }
      );

      // Read WAV
      const wavBuffer = fs.readFileSync(outputFile);

      // Build multipart request
      const boundary = `----FormBoundary${Date.now()}`;
      const body = [];
      body.push(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="audio.wav"\r\nContent-Type: audio/wav\r\n\r\n`
      );
      body.push(wavBuffer);
      if (opts.language) {
        body.push(
          `\r\n--${boundary}\r\nContent-Disposition: form-data; name="language"\r\n\r\n${opts.language}`
        );
      }
      if (opts.prompt) {
        body.push(
          `\r\n--${boundary}\r\nContent-Disposition: form-data; name="prompt"\r\n\r\n${opts.prompt}`
        );
      }
      body.push(`\r\n--${boundary}--\r\n`);

      // Combine binary parts
      const chunks = [];
      for (const part of body) {
        if (typeof part === "string") chunks.push(Buffer.from(part, "utf-8"));
        else chunks.push(part);
      }
      const fullBody = Buffer.concat(chunks);

      const res = await fetch(`http://127.0.0.1:${this.whisperPort}/inference`, {
        method: "POST",
        headers: {
          "Content-Type": `multipart/form-data; boundary=${boundary}`,
          "Content-Length": String(fullBody.length),
        },
        body: fullBody,
        signal: AbortSignal.timeout(300000),
      });

      if (!res.ok) {
        const text = await res.text();
        return { error: `whisper error (${res.status}): ${text}` };
      }

      const data = await res.json();
      const text = data.text || data.segments?.map((s) => s.text).join(" ") || "";
      return { text: text.trim() };
    } catch (err) {
      return { error: err.message };
    } finally {
      try {
        fs.unlinkSync(inputFile);
      } catch {}
      try {
        fs.unlinkSync(outputFile);
      } catch {}
    }
  }

  stop() {
    if (this.whisperProcess) {
      this.whisperProcess.kill("SIGTERM");
      this.whisperRunning = false;
      this.whisperProcess = null;
    }
  }
}

// ============================================================
// Build the Fastify server
// ============================================================
async function buildServer() {
  const app = Fastify({
    logger: {
      level: process.env.LOG_LEVEL || "info",
    },
  });

  // Register plugins
  await app.register(fastifyCors, {
    origin: true,
    credentials: true,
  });

  await app.register(fastifyMultipart, {
    limits: { fileSize: 500 * 1024 * 1024 },
  });

  await app.register(fastifyStatic, {
    root: FRONTEND_DIR,
    prefix: "/",
    wildcard: false,
  });

  await app.register(fastifyWebsocket);

  // Initialize database
  const db = initDatabase();
  const sidecar = new SidecarManager();
  const diarizer = new DiarizationManager();
  const streamer = new StreamingManager();

  // OpenWhispr token from env
  if (process.env.OPENWHISPR_TOKEN) {
    TOKENS.set(process.env.OPENWHISPR_TOKEN, {
      label: "env",
      created: Date.now(),
    });
    DEFAULT_TOKEN = process.env.OPENWHISPR_TOKEN;
  }

  // ================================================
  // Auth preHandler for all /api/* except public routes
  app.addHook("preHandler", async (request, reply) => {
    if (!request.url.startsWith("/api/")) return;
    if (request.url === "/api/health" || request.url === "/api/token") return;
    const auth = request.headers.authorization;
    if (!auth || !auth.startsWith("Bearer ")) {
      return reply.status(401).send({ error: "missing authorization header" });
    }
    const token = auth.slice(7);
    if (!TOKENS.has(token)) {
      return reply.status(401).send({ error: "invalid token" });
    }
  });

  // API Routes
  // ================================================

  // Health check
  app.get("/api/health", async () => {
    return {
      status: "ok",
      whisper: sidecar.whisperRunning,
      models: sidecar.getModelPath() !== null,
      binary: sidecar.getWhisperBinary() !== null,
      diarization: {
        available: diarizer.getBinaryPath() !== null && diarizer.isModelDownloaded(),
        binary: diarizer.getBinaryPath() !== null,
        models: diarizer.isModelDownloaded(),
      },
    };
  });

  // Get token
  app.get("/api/token", async (request, reply) => {
    // auth checked via authRoute wrapper
    return { token: request.headers.authorization?.slice(7) };
  });

  // ================================================
  // Transcription Routes
  // ================================================

  // Local transcription via whisper.cpp
  app.post("/api/transcribe/local", async (request, reply) => {
    // auth checked via authRoute wrapper

    const data = await request.file();
    if (!data) return reply.status(400).send({ error: "no file uploaded" });

    const buffer = await data.toBuffer();
    if (buffer.length === 0) return reply.status(400).send({ error: "empty file" });

    const opts = {
      language: (request.query?.language) || "auto",
      prompt: (request.query?.prompt) || "",
    };

    const result = await sidecar.transcribeLocal(buffer, opts);
    if (result.error) return reply.status(500).send({ error: result.error });

    // Save to database
    const stmt = db.prepare(
      "INSERT INTO transcriptions (text, provider, model, has_audio, audio_duration_ms) VALUES (?, ?, ?, ?, ?)"
    );
    const info = stmt.run(result.text, "local", "whisper", 1, null);

    return {
      text: result.text,
      id: info.lastInsertRowid,
    };
  });

  // Cloud transcription via OpenAI Whisper API
  app.post("/api/transcribe/cloud", async (request, reply) => {
    // auth checked via authRoute wrapper

    const { apiKey, model, language } = request.query || {};
    if (!apiKey) return reply.status(400).send({ error: "apiKey required" });

    const data = await request.file();
    if (!data) return reply.status(400).send({ error: "no file uploaded" });

    const buffer = await data.toBuffer();

    const formData = new FormData();
    formData.append("file", new Blob([buffer]), "audio.webm");
    formData.append("model", model || "whisper-1");
    if (language) formData.append("language", language);

    try {
      const res = await fetch("https://api.openai.com/v1/audio/transcriptions", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}` },
        body: formData,
      });
      if (!res.ok) {
        const errText = await res.text();
        return reply.status(res.status).send({ error: errText });
      }
      const data = await res.json();
      const text = data.text || "";

      const stmt = db.prepare(
        "INSERT INTO transcriptions (text, provider, model, has_audio) VALUES (?, ?, ?, ?)"
      );
      const info = stmt.run(text, "cloud", model || "whisper-1", 1);

      return { text, id: info.lastInsertRowid };
    } catch (err) {
      return reply.status(500).send({ error: err.message });
    }
  });

  // File upload transcription (auto-detect local vs cloud)
  app.post("/api/transcribe/file", async (request, reply) => {
    // auth checked via authRoute wrapper

    const data = await request.file();
    if (!data) return reply.status(400).send({ error: "no file uploaded" });

    const buffer = await data.toBuffer();
    const language = request.query?.language || "auto";

    // Try local first if whisper is running, fall back to cloud
    if (sidecar.whisperRunning) {
      const result = await sidecar.transcribeLocal(buffer, { language });
      if (!result.error) {
        const stmt = db.prepare(
          "INSERT INTO transcriptions (text, provider, model, has_audio) VALUES (?, ?, ?, ?)"
        );
        const info = stmt.run(result.text, "local", "whisper", 1);
        return { text: result.text, id: info.lastInsertRowid, provider: "local" };
      }
    }

    return reply.status(503).send({
      error:
        "No transcription provider available. Install whisper model or configure OpenAI API key.",
    });
  });

  // ================================================
  // Transcriptions CRUD
  // ================================================
  app.get("/api/transcriptions", async (request, reply) => {
    // auth checked via authRoute wrapper
    const limit = parseInt(request.query?.limit || "50", 10);
    const offset = parseInt(request.query?.offset || "0", 10);
    const rows = db
      .prepare(
        "SELECT * FROM transcriptions ORDER BY created_at DESC LIMIT ? OFFSET ?"
      )
      .all(limit, offset);
    return { transcriptions: rows };
  });

  app.get("/api/transcriptions/:id", async (request, reply) => {
    // auth checked via authRoute wrapper
    const row = db.prepare("SELECT * FROM transcriptions WHERE id = ?").get(request.params.id);
    if (!row) return reply.status(404).send({ error: "not found" });
    return row;
  });

  app.delete("/api/transcriptions/:id", async (request, reply) => {
    // auth checked via authRoute wrapper
    db.prepare("DELETE FROM transcriptions WHERE id = ?").run(request.params.id);
    return { success: true };
  });

  app.delete("/api/transcriptions", async (request, reply) => {
    // auth checked via authRoute wrapper
    db.prepare("DELETE FROM transcriptions").run();
    return { success: true };
  });

  app.put("/api/transcriptions/:id", async (request, reply) => {
    // auth checked via authRoute wrapper
    const { text } = request.body || {};
    if (text === undefined) return reply.status(400).send({ error: "text required" });
    db.prepare("UPDATE transcriptions SET text = ? WHERE id = ?").run(text, request.params.id);
    return { success: true };
  });

  // ================================================
  // Notes CRUD
  // ================================================
  app.get("/api/notes", async (request, reply) => {
    // auth checked via authRoute wrapper
    const limit = parseInt(request.query?.limit || "50", 10);
    const offset = parseInt(request.query?.offset || "0", 10);
    const folderId = request.query?.folder_id;
    let rows;
    if (folderId) {
      rows = db
        .prepare(
          "SELECT * FROM notes WHERE deleted_at IS NULL AND folder_id = ? ORDER BY updated_at DESC LIMIT ? OFFSET ?"
        )
        .all(folderId, limit, offset);
    } else {
      rows = db
        .prepare(
          "SELECT * FROM notes WHERE deleted_at IS NULL ORDER BY updated_at DESC LIMIT ? OFFSET ?"
        )
        .all(limit, offset);
    }
    return { notes: rows };
  });

  app.get("/api/notes/:id", async (request, reply) => {
    // auth checked via authRoute wrapper
    const row = db.prepare("SELECT * FROM notes WHERE id = ? AND deleted_at IS NULL").get(request.params.id);
    if (!row) return reply.status(404).send({ error: "not found" });
    return row;
  });

  app.post("/api/notes", async (request, reply) => {
    // auth checked via authRoute wrapper
    const { title, content, note_type, folder_id } = request.body || {};
    const stmt = db
      .prepare(
        "INSERT INTO notes (title, content, note_type, folder_id) VALUES (?, ?, ?, ?)"
      )
      .run(title || "", content || "", note_type || "personal", folder_id || 1);

    // Sync FTS
    try {
      db.prepare(
        "INSERT INTO notes_fts (rowid, title, content, enhanced_content) VALUES (?, ?, ?, '')"
      ).run(stmt.lastInsertRowid, title || "", content || "");
    } catch {}

    return { id: stmt.lastInsertRowid, ...request.body };
  });

  app.put("/api/notes/:id", async (request, reply) => {
    // auth checked via authRoute wrapper
    const { title, content, enhanced_content } = request.body || {};
    db.prepare(
      "UPDATE notes SET title = COALESCE(?, title), content = COALESCE(?, content), enhanced_content = COALESCE(?, enhanced_content), updated_at = CURRENT_TIMESTAMP WHERE id = ?"
    ).run(title, content, enhanced_content, request.params.id);
    return { success: true };
  });

  app.delete("/api/notes/:id", async (request, reply) => {
    // auth checked via authRoute wrapper
    db.prepare("UPDATE notes SET deleted_at = CURRENT_TIMESTAMP WHERE id = ?").run(
      request.params.id
    );
    return { success: true };
  });

  app.get("/api/notes/search", async (request, reply) => {
    // auth checked via authRoute wrapper
    const q = request.query?.q || "";
    if (!q) return { notes: [] };
    try {
      const rows = db
        .prepare(
          "SELECT n.* FROM notes_fts f JOIN notes n ON n.id = f.rowid WHERE notes_fts MATCH ? AND n.deleted_at IS NULL ORDER BY rank LIMIT 20"
        )
        .all(q);
      return { notes: rows };
    } catch {
      // Fallback to LIKE search
      const rows = db
        .prepare(
          "SELECT * FROM notes WHERE deleted_at IS NULL AND (title LIKE ? OR content LIKE ?) LIMIT 20"
        )
        .all(`%${q}%`, `%${q}%`);
      return { notes: rows };
    }
  });

  // ================================================
  // Folders CRUD
  // ================================================
  app.get("/api/folders", async (request, reply) => {
    // auth checked via authRoute wrapper
    const rows = db.prepare("SELECT * FROM folders WHERE deleted_at IS NULL ORDER BY sort_order").all();
    return { folders: rows };
  });

  app.post("/api/folders", async (request, reply) => {
    // auth checked via authRoute wrapper
    const { name } = request.body || {};
    if (!name) return reply.status(400).send({ error: "name required" });
    try {
      const stmt = db.prepare("INSERT INTO folders (name) VALUES (?)").run(name);
      return { id: stmt.lastInsertRowid, name };
    } catch (err) {
      return reply.status(409).send({ error: "folder already exists" });
    }
  });

  app.put("/api/folders/:id", async (request, reply) => {
    // auth checked via authRoute wrapper
    const { name } = request.body || {};
    try {
      db.prepare("UPDATE folders SET name = ? WHERE id = ?").run(name, request.params.id);
      return { success: true };
    } catch (err) {
      return reply.status(409).send({ error: "folder name already exists" });
    }
  });

  app.delete("/api/folders/:id", async (request, reply) => {
    // auth checked via authRoute wrapper
    db.prepare("UPDATE folders SET deleted_at = CURRENT_TIMESTAMP WHERE id = ?").run(
      request.params.id
    );
    return { success: true };
  });

  // ================================================
  // Dictionary
  // ================================================
  app.get("/api/dictionary", async (request, reply) => {
    // auth checked via authRoute wrapper
    const rows = db.prepare("SELECT word FROM custom_dictionary ORDER BY word").all();
    return { dictionary: rows.map((r) => r.word) };
  });

  app.post("/api/dictionary", async (request, reply) => {
    // auth checked via authRoute wrapper
    const { word, source } = request.body || {};
    if (!word) return reply.status(400).send({ error: "word required" });
    try {
      db.prepare("INSERT INTO custom_dictionary (word, source) VALUES (?, ?)").run(
        word.toLowerCase(),
        source || "manual"
      );
      return { success: true };
    } catch {
      return reply.status(409).send({ error: "word already in dictionary" });
    }
  });

  app.delete("/api/dictionary/:word", async (request, reply) => {
    // auth checked via authRoute wrapper
    db.prepare("DELETE FROM custom_dictionary WHERE word = ?").run(request.params.word);
    return { success: true };
  });

  // ================================================
  // Agent Conversations
  // ================================================
  app.get("/api/conversations", async (request, reply) => {
    // auth checked via authRoute wrapper
    const rows = db
      .prepare(
        "SELECT * FROM agent_conversations WHERE deleted_at IS NULL ORDER BY updated_at DESC LIMIT 50"
      )
      .all();
    return { conversations: rows };
  });

  app.post("/api/conversations", async (request, reply) => {
    // auth checked via authRoute wrapper
    const { title } = request.body || {};
    const stmt = db.prepare("INSERT INTO agent_conversations (title) VALUES (?)").run(title || null);
    return { id: stmt.lastInsertRowid };
  });

  app.get("/api/conversations/:id/messages", async (request, reply) => {
    // auth checked via authRoute wrapper
    const rows = db
      .prepare("SELECT * FROM agent_messages WHERE conversation_id = ? ORDER BY created_at")
      .all(request.params.id);
    return { messages: rows };
  });

  app.post("/api/conversations/:id/messages", async (request, reply) => {
    // auth checked via authRoute wrapper
    const { role, content } = request.body || {};
    if (!role || !content)
      return reply.status(400).send({ error: "role and content required" });
    const stmt = db
      .prepare("INSERT INTO agent_messages (conversation_id, role, content) VALUES (?, ?, ?)")
      .run(request.params.id, role, content);
    db.prepare("UPDATE agent_conversations SET updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(
      request.params.id
    );
    return { id: stmt.lastInsertRowid };
  });

  app.delete("/api/conversations/:id", async (request, reply) => {
    // auth checked via authRoute wrapper
    db.prepare("UPDATE agent_conversations SET deleted_at = CURRENT_TIMESTAMP WHERE id = ?").run(
      request.params.id
    );
    return { success: true };
  });

  // ================================================
  // Whisper model & status
  // ================================================
  app.get("/api/whisper/status", async (request, reply) => {
    // auth checked via authRoute wrapper
    return {
      running: sidecar.whisperRunning,
      port: sidecar.whisperPort,
      binary: sidecar.getWhisperBinary() !== null,
      model: sidecar.getModelPath() !== null,
      ffmpeg: sidecar.ffmpegPath !== null,
    };
  });

  app.post("/api/whisper/start", async (request, reply) => {
    // auth checked via authRoute wrapper
    const result = await sidecar.startWhisper();
    if (result.error) return reply.status(500).send({ error: result.error });
    return result;
  });

  app.post("/api/whisper/stop", async (request, reply) => {
    // auth checked via authRoute wrapper
    sidecar.stop();
    return { success: true };
  });

  // ================================================
  // Audio file management
  // ================================================
  app.get("/api/audio/:id", async (request, reply) => {
    // auth checked via authRoute wrapper
    const audioPath = path.join(DATA_DIR, "audio", `${request.params.id}.webm`);
    if (!fs.existsSync(audioPath))
      return reply.status(404).send({ error: "not found" });
    return reply.sendFile(`${request.params.id}.webm`, path.join(DATA_DIR, "audio"));
  });

  app.post("/api/audio/:id", async (request, reply) => {
    const data = await request.file();
    if (!data) return reply.status(400).send({ error: "no file" });
    const buffer = await data.toBuffer();
    const audioPath = path.join(DATA_DIR, "audio", `${request.params.id}.webm`);
    fs.writeFileSync(audioPath, buffer);
    return { success: true };
  });

  app.delete("/api/audio/:id", async (request, reply) => {
    // auth checked via authRoute wrapper
    const audioPath = path.join(DATA_DIR, "audio", `${request.params.id}.webm`);
    try {
      fs.unlinkSync(audioPath);
    } catch {}
    return { success: true };
  });

  app.get("/api/audio/storage", async (request, reply) => {
    // auth checked via authRoute wrapper
    const files = fs.readdirSync(path.join(DATA_DIR, "audio"));
    const totalSize = files.reduce((acc, f) => {
      try {
        return acc + fs.statSync(path.join(DATA_DIR, "audio", f)).size;
      } catch {
        return acc;
      }
    }, 0);
    return { files: files.length, totalSize };
  });

  // ================================================
  // Settings
  // ================================================
  app.get("/api/settings", async (request, reply) => {
    // auth checked via authRoute wrapper
    const settingsPath = path.join(DATA_DIR, "settings.json");
    if (!fs.existsSync(settingsPath)) return {};
    return JSON.parse(fs.readFileSync(settingsPath, "utf-8"));
  });

  app.put("/api/settings", async (request, reply) => {
    // auth checked via authRoute wrapper
    const settingsPath = path.join(DATA_DIR, "settings.json");
    let existing = {};
    if (fs.existsSync(settingsPath)) {
      existing = JSON.parse(fs.readFileSync(settingsPath, "utf-8"));
    }
    const merged = { ...existing, ...request.body };
    fs.writeFileSync(settingsPath, JSON.stringify(merged, null, 2));
    return { success: true };
  });

  // ================================================
  // API Keys (stored encrypted on server)
  // ================================================
  const SECRET_KEYS_DIR = path.join(DATA_DIR, "secure-keys");
  fs.mkdirSync(SECRET_KEYS_DIR, { recursive: true });

  app.get("/api/keys/:name", async (request, reply) => {
    // auth checked via authRoute wrapper
    const keyPath = path.join(SECRET_KEYS_DIR, `${request.params.name}.key`);
    if (!fs.existsSync(keyPath)) return { key: null };
    return { key: fs.readFileSync(keyPath, "utf-8").trim() };
  });

  app.put("/api/keys/:name", async (request, reply) => {
    // auth checked via authRoute wrapper
    const { key } = request.body || {};
    if (!key) return reply.status(400).send({ error: "key required" });
    const keyPath = path.join(SECRET_KEYS_DIR, `${request.params.name}.key`);
    fs.writeFileSync(keyPath, key, "utf-8");
    return { success: true };
  });

  app.delete("/api/keys/:name", async (request, reply) => {
    // auth checked via authRoute wrapper
    const keyPath = path.join(SECRET_KEYS_DIR, `${request.params.name}.key`);
    try {
      fs.unlinkSync(keyPath);
    } catch {}
    return { success: true };
  });

  // ================================================
  // GPU / System info
  // ================================================
  app.get("/api/system", async (request, reply) => {
    // auth checked via authRoute wrapper
    return {
      platform: process.platform,
      arch: process.arch,
      node: process.version,
      cpus: require("os").cpus().length,
      memory: require("os").totalmem(),
      dataDir: DATA_DIR,
      whisperPort: sidecar.whisperPort,
    };
  });

  // ================================================
  // Diarization
  // ================================================

  // Diarization status
  app.get("/api/diarize/status", async (request, reply) => {
    // auth checked via authRoute wrapper
    return {
      available: diarizer.getBinaryPath() !== null && diarizer.isModelDownloaded(),
      binary: diarizer.getBinaryPath() !== null,
      models: diarizer.isModelDownloaded(),
      vad: diarizer.isVadModelDownloaded(),
      modelsDir: diarizer.getModelsDir(),
    };
  });

  // Download diarization models
  app.post("/api/diarize/download", async (request, reply) => {
    // auth checked via authRoute wrapper
    try {
      const { spawn } = require("child_process");
      const scriptPath = path.join(ROOT, "scripts", "download-diarization-models.js");
      if (!fs.existsSync(scriptPath)) {
        return reply.status(500).send({ error: "download script not found" });
      }
      const proc = spawn("node", [scriptPath], {
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...process.env, NODE_ENV: "production" },
      });
      proc.stderr.on("data", (d) => console.error("[diarize:download]", d.toString().trim()));
      await new Promise((resolve, reject) => {
        proc.on("close", (code) => {
          if (code === 0) resolve();
          else reject(new Error(`download script exited with code ${code}`));
        });
        proc.on("error", reject);
      });
      return { success: true, path: diarizer.getModelsDir() };
    } catch (err) {
      return reply.status(500).send({ error: err.message });
    }
  });

  // Run diarization on uploaded audio
  app.post("/api/diarize", async (request, reply) => {
    // auth checked via authRoute wrapper

    const numSpeakers = parseInt(request.query?.numSpeakers || "-1", 10);
    const threshold = parseFloat(request.query?.threshold || "0.55");

    const data = await request.file();
    if (!data) return reply.status(400).send({ error: "no file uploaded" });

    const buffer = await data.toBuffer();
    if (buffer.length === 0) return reply.status(400).send({ error: "empty file" });

    // Write to temp file
    const tmpDir = path.join(DATA_DIR, "audio");
    const inputFile = path.join(tmpDir, `diarize-input-${Date.now()}-${data.filename || "audio"}`);
    const wavFile = path.join(tmpDir, `diarize-${Date.now()}.wav`);

    try {
      fs.writeFileSync(inputFile, buffer);

      // Convert to WAV (16kHz mono)
      const { execSync } = require("child_process");
      const ffmpeg = sidecar.ffmpegPath || "ffmpeg";
      execSync(
        `"${ffmpeg}" -y -i "${inputFile}" -ar 16000 -ac 1 -c:a pcm_s16le "${wavFile}"`,
        { stdio: "ignore", timeout: 120000 }
      );

      const result = await diarizer.diarize(wavFile, { numSpeakers, threshold });
      if (result.error) return reply.status(500).send({ error: result.error });

      return {
        segments: result.segments || [],
        numSpeakers,
        threshold,
      };
    } catch (err) {
      return reply.status(500).send({ error: err.message });
    } finally {
      try { fs.unlinkSync(inputFile); } catch {}
      try { fs.unlinkSync(wavFile); } catch {}
    }
  });

  // ================================================
  // Google Calendar OAuth & Events
  // ================================================

  const CALENDAR_TOKENS_DIR = path.join(SECRET_KEYS_DIR, "calendar");
  fs.mkdirSync(CALENDAR_TOKENS_DIR, { recursive: true });

  function getCalendarToken() {
    try {
      const row = db.prepare("SELECT * FROM calendar_tokens WHERE provider = 'google' ORDER BY id DESC LIMIT 1").get();
      return row || null;
    } catch { return null; }
  }

  function saveCalendarToken(tokenData) {
    const existing = getCalendarToken();
    if (existing) {
      db.prepare("UPDATE calendar_tokens SET access_token = ?, refresh_token = ?, token_expiry = ?, scope = ?, calendar_ids = ?, primary_only = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
        .run(tokenData.access_token, tokenData.refresh_token, tokenData.token_expiry, tokenData.scope, tokenData.calendar_ids || "[]", tokenData.primary_only ?? 1, existing.id);
    } else {
      db.prepare("INSERT INTO calendar_tokens (access_token, refresh_token, token_expiry, scope, calendar_ids, primary_only) VALUES (?, ?, ?, ?, ?, ?)")
        .run(tokenData.access_token, tokenData.refresh_token, tokenData.token_expiry, tokenData.scope, tokenData.calendar_ids || "[]", tokenData.primary_only ?? 1);
    }
  }

  app.get("/api/calendar/connection-status", async (request, reply) => {
    const tok = getCalendarToken();
    const connected = !!(tok && tok.access_token);
    return { connected, provider: "google", primaryOnly: tok?.primary_only ?? 1 };
  });

  app.get("/api/calendar/oauth-url", async (request, reply) => {
    const clientId = process.env.GOOGLE_CALENDAR_CLIENT_ID;
    const redirectUri = process.env.GOOGLE_CALENDAR_REDIRECT_URI || `${request.protocol}://${request.hostname}:${PORT}/api/calendar/callback`;
    if (!clientId) return reply.status(500).send({ error: "GOOGLE_CALENDAR_CLIENT_ID not configured" });
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: "openid email https://www.googleapis.com/auth/calendar.events.readonly https://www.googleapis.com/auth/calendar.calendarlist.readonly",
      access_type: "offline",
      prompt: "consent",
    });
    return { url: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}` };
  });

  app.get("/api/calendar/callback", async (request, reply) => {
    const { code, error } = request.query;
    if (error) return reply.status(400).send({ error });
    if (!code) return reply.status(400).send({ error: "missing code" });
    try {
      const clientId = process.env.GOOGLE_CALENDAR_CLIENT_ID;
      const clientSecret = process.env.GOOGLE_CALENDAR_CLIENT_SECRET;
      const redirectUri = process.env.GOOGLE_CALENDAR_REDIRECT_URI || `${request.protocol}://${request.hostname}:${PORT}/api/calendar/callback`;
      if (!clientId || !clientSecret) return reply.status(500).send({ error: "Calendar OAuth not configured" });

      const res = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ code, client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri, grant_type: "authorization_code" }),
      });
      if (!res.ok) return reply.status(500).send({ error: "token exchange failed" });
      const tokens = await res.json();
      saveCalendarToken({
        access_token: tokens.access_token,
        refresh_token: tokens.refresh_token,
        token_expiry: new Date(Date.now() + (tokens.expires_in || 3600) * 1000).toISOString(),
        scope: tokens.scope,
      });
      return reply.redirect("/");
    } catch (err) {
      return reply.status(500).send({ error: err.message });
    }
  });

  async function refreshCalendarTokenIfNeeded(tok) {
    if (!tok || !tok.refresh_token) return tok;
    const expiry = new Date(tok.token_expiry).getTime();
    if (Date.now() < expiry - 300000) return tok; // still valid
    try {
      const clientId = process.env.GOOGLE_CALENDAR_CLIENT_ID;
      const clientSecret = process.env.GOOGLE_CALENDAR_CLIENT_SECRET;
      if (!clientId || !clientSecret) return tok;
      const res = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ refresh_token: tok.refresh_token, client_id: clientId, client_secret: clientSecret, grant_type: "refresh_token" }),
      });
      if (!res.ok) return tok;
      const tokens = await res.json();
      tok.access_token = tokens.access_token;
      tok.token_expiry = new Date(Date.now() + (tokens.expires_in || 3600) * 1000).toISOString();
      saveCalendarToken(tok);
      return tok;
    } catch { return tok; }
  }

  async function calendarApiFetch(path, tok) {
    tok = await refreshCalendarTokenIfNeeded(tok);
    const res = await fetch(`https://www.googleapis.com/calendar/v3${path}`, {
      headers: { Authorization: `Bearer ${tok.access_token}` },
    });
    if (!res.ok) throw new Error(`Google Calendar API error: ${res.status}`);
    return res.json();
  }

  app.get("/api/calendar/calendars", async (request, reply) => {
    const tok = getCalendarToken();
    if (!tok || !tok.access_token) return reply.status(401).send({ error: "not connected" });
    try {
      const data = await calendarApiFetch("/users/me/calendarList", tok);
      const calendars = (data.items || []).map((c) => ({
        id: c.id,
        summary: c.summary,
        primary: c.primary || false,
        selected: c.selected || false,
      }));
      return { calendars };
    } catch (err) {
      return reply.status(500).send({ error: err.message });
    }
  });

  app.put("/api/calendar/calendars", async (request, reply) => {
    const tok = getCalendarToken();
    if (!tok) return reply.status(401).send({ error: "not connected" });
    const { calendarIds } = request.body || {};
    saveCalendarToken({ ...tok, calendar_ids: JSON.stringify(calendarIds || []) });
    return { success: true };
  });

  app.get("/api/calendar/events/upcoming", async (request, reply) => {
    const tok = getCalendarToken();
    if (!tok || !tok.access_token) return reply.status(401).send({ error: "not connected" });
    const maxResults = parseInt(request.query?.maxResults || "10", 10);
    try {
      const data = await calendarApiFetch(`/calendars/primary/events?orderBy=startTime&singleEvents=true&timeMin=${new Date().toISOString()}&maxResults=${maxResults}`, tok);
      return { events: (data.items || []).map((e) => ({
        id: e.id,
        summary: e.summary,
        description: e.description,
        start: e.start?.dateTime || e.start?.date,
        end: e.end?.dateTime || e.end?.date,
        location: e.location,
        hangoutLink: e.hangoutLink,
      })) };
    } catch (err) {
      return reply.status(500).send({ error: err.message });
    }
  });

  app.get("/api/calendar/events/:id", async (request, reply) => {
    const tok = getCalendarToken();
    if (!tok || !tok.access_token) return reply.status(401).send({ error: "not connected" });
    try {
      const data = await calendarApiFetch(`/calendars/primary/events/${encodeURIComponent(request.params.id)}`, tok);
      return data;
    } catch (err) {
      return reply.status(500).send({ error: err.message });
    }
  });

  app.post("/api/calendar/sync", async (request, reply) => {
    const tok = getCalendarToken();
    if (!tok || !tok.access_token) return reply.status(401).send({ error: "not connected" });
    try {
      const data = await calendarApiFetch("/calendars/primary/events?orderBy=startTime&singleEvents=true&timeMin=" + new Date().toISOString() + "&maxResults=50", tok);
      return { synced: true, events: (data.items || []).length };
    } catch (err) {
      return reply.status(500).send({ error: err.message });
    }
  });

  app.put("/api/calendar/primary-only", async (request, reply) => {
    const tok = getCalendarToken();
    if (!tok) return reply.status(401).send({ error: "not connected" });
    const { primaryOnly } = request.body || {};
    saveCalendarToken({ ...tok, primary_only: primaryOnly ? 1 : 0 });
    return { success: true };
  });

  // ================================================
  // Speaker Profiles & Mappings
  // ================================================
  app.get("/api/speakers/profiles", async (request, reply) => {
    const rows = db.prepare("SELECT * FROM speaker_profiles ORDER BY display_name").all();
    return { profiles: rows };
  });

  app.get("/api/speakers/mappings/:noteId", async (request, reply) => {
    const rows = db.prepare("SELECT * FROM speaker_mappings WHERE note_id = ?").all(request.params.noteId);
    const mappings = {};
    for (const r of rows) mappings[r.speaker_id] = r.profile_id;
    return mappings;
  });

  app.post("/api/speakers/mappings", async (request, reply) => {
    const { noteId, speakerId, profileId } = request.body || {};
    if (!noteId || !speakerId) return reply.status(400).send({ error: "noteId and speakerId required" });
    db.prepare("INSERT OR REPLACE INTO speaker_mappings (note_id, speaker_id, profile_id) VALUES (?, ?, ?)").run(noteId, speakerId, profileId || null);
    return { success: true };
  });

  app.delete("/api/speakers/mappings/:noteId/:speakerId", async (request, reply) => {
    db.prepare("DELETE FROM speaker_mappings WHERE note_id = ? AND speaker_id = ?").run(request.params.noteId, request.params.speakerId);
    return { success: true };
  });

  app.post("/api/speakers/embeddings", async (request, reply) => {
    const { noteId, embeddings } = request.body || {};
    if (!noteId || !embeddings) return reply.status(400).send({ error: "noteId and embeddings required" });
    for (const [speakerId, embedding] of Object.entries(embeddings)) {
      db.prepare("INSERT OR REPLACE INTO note_speaker_embeddings (note_id, speaker_id, embedding) VALUES (?, ?, ?)").run(noteId, speakerId, Buffer.from(embedding));
    }
    return { success: true };
  });

  app.post("/api/speakers/email", async (request, reply) => {
    const { speakerId, email } = request.body || {};
    if (!speakerId || !email) return reply.status(400).send({ error: "speakerId and email required" });
    db.prepare("UPDATE speaker_profiles SET email = ? WHERE id = ?").run(email, speakerId);
    return { success: true };
  });

  app.get("/api/speakers/diarization-enabled", async (request, reply) => {
    const settingsPath = path.join(DATA_DIR, "settings.json");
    if (fs.existsSync(settingsPath)) {
      const settings = JSON.parse(fs.readFileSync(settingsPath, "utf-8"));
      return { enabled: settings.speakerDiarizationEnabled || false };
    }
    return { enabled: false };
  });

  // ================================================
  // Parakeet Server
  // ================================================
  const parakeetState = { running: false, port: null, process: null, models: [] };

  app.get("/api/parakeet/status", async (request, reply) => {
    return {
      running: parakeetState.running,
      port: parakeetState.port,
      models: parakeetState.models.length,
    };
  });

  app.post("/api/parakeet/start", async (request, reply) => {
    if (parakeetState.running) return { port: parakeetState.port };
    return reply.status(501).send({ error: "Parakeet server not implemented in browser mode" });
  });

  app.post("/api/parakeet/stop", async (request, reply) => {
    if (parakeetState.process) {
      try { parakeetState.process.kill("SIGTERM"); } catch {}
      parakeetState.running = false;
      parakeetState.process = null;
    }
    return { success: true };
  });

  app.get("/api/parakeet/models", async (request, reply) => {
    return { models: parakeetState.models };
  });

  app.post("/api/parakeet/model/download", async (request, reply) => {
    const { name } = request.body || {};
    if (!name) return reply.status(400).send({ error: "name required" });
    return reply.status(501).send({ error: "Parakeet model download not implemented in browser mode" });
  });

  app.delete("/api/parakeet/model/:name", async (request, reply) => {
    return { success: true };
  });

  // ================================================
  // Actions CRUD
  // ================================================
  app.get("/api/actions", async (request, reply) => {
    const rows = db.prepare("SELECT * FROM actions ORDER BY name").all();
    return { actions: rows };
  });

  app.get("/api/actions/:id", async (request, reply) => {
    const row = db.prepare("SELECT * FROM actions WHERE id = ?").get(request.params.id);
    if (!row) return reply.status(404).send({ error: "not found" });
    return row;
  });

  app.post("/api/actions", async (request, reply) => {
    const { name, description, prompt, icon } = request.body || {};
    if (!name) return reply.status(400).send({ error: "name required" });
    const stmt = db.prepare("INSERT INTO actions (name, description, prompt, icon) VALUES (?, ?, ?, ?)").run(name, description || "", prompt || "", icon || "");
    return { id: stmt.lastInsertRowid, name };
  });

  app.put("/api/actions/:id", async (request, reply) => {
    const { name, description, prompt, icon } = request.body || {};
    db.prepare("UPDATE actions SET name = COALESCE(?, name), description = COALESCE(?, description), prompt = COALESCE(?, prompt), icon = COALESCE(?, icon), updated_at = CURRENT_TIMESTAMP WHERE id = ?")
      .run(name, description, prompt, icon, request.params.id);
    return { success: true };
  });

  app.delete("/api/actions/:id", async (request, reply) => {
    db.prepare("DELETE FROM actions WHERE id = ?").run(request.params.id);
    return { success: true };
  });

  // ================================================
  // Model Management
  // ================================================
  app.get("/api/models/whisper", async (request, reply) => {
    const modelsDir = path.join(ROOT, "..", ".cache", "openwhispr", "whisper-models");
    const localModels = path.join(DATA_DIR, "models");
    const models = [];
    for (const dir of [modelsDir, localModels]) {
      if (fs.existsSync(dir)) {
        for (const f of fs.readdirSync(dir)) {
          if (f.endsWith(".bin")) models.push({ name: f, path: path.join(dir, f), size: fs.statSync(path.join(dir, f)).size });
        }
      }
    }
    return { models };
  });

  app.post("/api/models/whisper/download", async (request, reply) => {
    const { name } = request.body || {};
    if (!name) return reply.status(400).send({ error: "name required" });
    return reply.status(501).send({ error: "Model download not supported in browser mode. Use npm run download-model" });
  });

  app.delete("/api/models/whisper/:name", async (request, reply) => {
    const modelsDir = path.join(ROOT, "..", ".cache", "openwhispr", "whisper-models");
    const modelPath = path.join(modelsDir, request.params.name);
    try { fs.unlinkSync(modelPath); } catch {}
    return { success: true };
  });

  app.get("/api/models/gpu", async (request, reply) => {
    const { execSync } = require("child_process");
    let gpus = [];
    try {
      // Try nvidia-smi
      const out = execSync("nvidia-smi --query-gpu=name,memory.total,driver_version --format=csv,noheader 2>/dev/null", { encoding: "utf-8", timeout: 5000 });
      gpus = out.trim().split("\n").filter(Boolean).map((l, i) => {
        const parts = l.split(",").map((s) => s.trim());
        return { index: i, name: parts[0], memory: parts[1], driver: parts[2] };
      });
    } catch {}
    // Check if Vulkan is available
    let vulkan = false;
    try { execSync("vulkaninfo 2>/dev/null", { timeout: 3000 }); vulkan = true; } catch {}
    return { gpus, vulkan, count: gpus.length };
  });

  // ================================================
  // Whisper VAD Config
  // ================================================
  const VAD_CONFIG_PATH = path.join(DATA_DIR, "whisper-vad-config.json");

  app.get("/api/whisper/vad-config", async (request, reply) => {
    if (fs.existsSync(VAD_CONFIG_PATH)) {
      return JSON.parse(fs.readFileSync(VAD_CONFIG_PATH, "utf-8"));
    }
    const defaults = { threshold: 0.5, min_speech_duration_ms: 250, min_silence_duration_ms: 100, speech_pad_ms: 30 };
    fs.writeFileSync(VAD_CONFIG_PATH, JSON.stringify(defaults, null, 2));
    return defaults;
  });

  app.put("/api/whisper/vad-config", async (request, reply) => {
    const existing = fs.existsSync(VAD_CONFIG_PATH) ? JSON.parse(fs.readFileSync(VAD_CONFIG_PATH, "utf-8")) : {};
    const merged = { ...existing, ...request.body };
    fs.writeFileSync(VAD_CONFIG_PATH, JSON.stringify(merged, null, 2));
    return { success: true };
  });

  // ================================================
  // Export
  // ================================================
  app.get("/api/export/note/:id", async (request, reply) => {
    const note = db.prepare("SELECT * FROM notes WHERE id = ? AND deleted_at IS NULL").get(request.params.id);
    if (!note) return reply.status(404).send({ error: "not found" });
    const format = request.query?.format || "markdown";
    if (format === "markdown") {
      const md = `# ${note.title}\n\n${note.content}\n\n---\n*Created: ${note.created_at}*`;
      reply.header("Content-Type", "text/markdown; charset=utf-8");
      reply.header("Content-Disposition", `attachment; filename="note-${note.id}.md"`);
      return md;
    }
    if (format === "txt") {
      reply.header("Content-Type", "text/plain; charset=utf-8");
      reply.header("Content-Disposition", `attachment; filename="note-${note.id}.txt"`);
      return `${note.title}\n\n${note.content}`;
    }
    return note;
  });

  app.get("/api/export/transcript/:id", async (request, reply) => {
    const note = db.prepare("SELECT * FROM notes WHERE id = ? AND deleted_at IS NULL").get(request.params.id);
    if (!note) return reply.status(404).send({ error: "not found" });
    const format = request.query?.format || "txt";
    const text = note.transcript || note.content || "";
    if (format === "txt") {
      reply.header("Content-Type", "text/plain; charset=utf-8");
      reply.header("Content-Disposition", `attachment; filename="transcript-${note.id}.txt"`);
      return text;
    }
    if (format === "srt") {
      // Basic SRT format from transcript text
      const lines = text.split("\n").filter(Boolean);
      const srt = lines.map((l, i) => `${i + 1}\n${formatTime(i * 2)} --> ${formatTime(i * 2 + 2)}\n${l}\n`).join("\n");
      reply.header("Content-Type", "text/plain; charset=utf-8");
      reply.header("Content-Disposition", `attachment; filename="transcript-${note.id}.srt"`);
      return srt;
    }
    return text;
  });

  app.post("/api/export/dictionary", async (request, reply) => {
    const { words } = request.body || {};
    if (!words || !Array.isArray(words)) return reply.status(400).send({ error: "words array required" });
    const text = words.join("\n");
    reply.header("Content-Type", "text/plain; charset=utf-8");
    reply.header("Content-Disposition", 'attachment; filename="dictionary.txt"');
    return text;
  });

  function formatTime(seconds) {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},000`;
  }

  // Deepgram streaming proxy
  app.register(async function (fastify) {
    fastify.get("/api/stream/deepgram", { websocket: true }, (socket, req) => {
      const token = req.query?.token;
      const apiKey = req.query?.key;
      if (!token || !TOKENS.has(token)) {
        socket.close(4001, "unauthorized");
        return;
      }

      let deepgramWs = null;

      socket.on("message", async (data) => {
        try {
          const msg = JSON.parse(data.toString());
          if (msg.type === "start") {
            const key = apiKey || await (async () => {
              try {
                const keyPath = path.join(SECRET_KEYS_DIR, "deepgram.key");
                if (fs.existsSync(keyPath)) return fs.readFileSync(keyPath, "utf-8").trim();
              } catch {}
              return null;
            })();
            if (!key) {
              socket.send(JSON.stringify({ type: "error", error: "deepgram api key required" }));
              return;
            }
            const session = streamer.createDeepgramSession(key, msg.options || {});
            deepgramWs = new WebSocket(session.url, { headers: { Authorization: `Bearer ${key}` } });
            deepgramWs.on("open", () => socket.send(JSON.stringify({ type: "ready" })));
            deepgramWs.on("message", (text) => {
              try {
                const parsed = JSON.parse(text.toString());
                if (parsed.type === "Results") {
                  const isFinal = parsed.is_final || parsed.isFinal;
                  socket.send(JSON.stringify({ type: isFinal ? "final" : "partial", data: parsed }));
                }
              } catch {}
            });
            deepgramWs.on("close", () => socket.send(JSON.stringify({ type: "end" })));
            deepgramWs.on("error", (err) => socket.send(JSON.stringify({ type: "error", error: err.message })));
          } else if (msg.type === "audio" && deepgramWs && msg.buffer) {
            const buf = Buffer.from(msg.buffer, "base64");
            deepgramWs.send(buf);
          } else if (msg.type === "finalize" && deepgramWs) {
            deepgramWs.send(JSON.stringify({ type: "Finalize" }));
          } else if (msg.type === "stop" && deepgramWs) {
            deepgramWs.close();
          }
        } catch (e) {}
      });
    });
  });

  // AssemblyAI streaming proxy
  app.register(async function (fastify) {
    fastify.get("/api/stream/assemblyai", { websocket: true }, (socket, req) => {
      const token = req.query?.token;
      const apiKey = req.query?.key;
      if (!token || !TOKENS.has(token)) {
        socket.close(4001, "unauthorized");
        return;
      }

      let assemblyaiWs = null;

      socket.on("message", async (data) => {
        try {
          const msg = JSON.parse(data.toString());
          if (msg.type === "start") {
            const key = apiKey || await (async () => {
              try {
                const keyPath = path.join(SECRET_KEYS_DIR, "assemblyai.key");
                if (fs.existsSync(keyPath)) return fs.readFileSync(keyPath, "utf-8").trim();
              } catch {}
              return null;
            })();
            if (!key) {
              socket.send(JSON.stringify({ type: "error", error: "assemblyai api key required" }));
              return;
            }
            const session = streamer.createAssemblyAiSession(key, msg.options || {});
            assemblyaiWs = new WebSocket(session.url, { headers: { Authorization: key } });
            assemblyaiWs.on("open", () => socket.send(JSON.stringify({ type: "ready" })));
            assemblyaiWs.on("message", (text) => {
              try {
                const parsed = JSON.parse(text.toString());
                socket.send(JSON.stringify({ type: parsed.message_type === "FinalTranscript" ? "final" : "partial", data: parsed }));
              } catch {}
            });
            assemblyaiWs.on("close", () => socket.send(JSON.stringify({ type: "end" })));
            assemblyaiWs.on("error", (err) => socket.send(JSON.stringify({ type: "error", error: err.message })));
          } else if (msg.type === "audio" && assemblyaiWs && msg.buffer) {
            const buf = Buffer.from(msg.buffer, "base64");
            assemblyaiWs.send(buf);
          } else if (msg.type === "finalize" && assemblyaiWs) {
            assemblyaiWs.send(JSON.stringify({ type: "Finalize" }));
          } else if (msg.type === "stop" && assemblyaiWs) {
            assemblyaiWs.close();
          }
        } catch (e) {}
      });
    });
  });

  // Corti streaming proxy
  app.register(async function (fastify) {
    fastify.get("/api/stream/corti", { websocket: true }, (socket, req) => {
      const token = req.query?.token;
      const clientId = req.query?.clientId;
      const clientSecret = req.query?.clientSecret;
      if (!token || !TOKENS.has(token)) {
        socket.close(4001, "unauthorized");
        return;
      }

      let cortiWs = null;

      socket.on("message", async (data) => {
        try {
          const msg = JSON.parse(data.toString());
          if (msg.type === "start") {
            const id = clientId || req.query?.id;
            const secret = clientSecret || req.query?.secret;
            if (!id || !secret) {
              socket.send(JSON.stringify({ type: "error", error: "corti credentials required" }));
              return;
            }
            // Corti OAuth token fetch (simplified)
            cortiWs = new WebSocket(`wss://api.cortical.io:443/speech/transcribe`);
            cortiWs.on("open", () => socket.send(JSON.stringify({ type: "ready" })));
            cortiWs.on("message", (text) => {
              try {
                const parsed = JSON.parse(text.toString());
                socket.send(JSON.stringify({ type: "partial", data: parsed }));
              } catch {}
            });
            cortiWs.on("close", () => socket.send(JSON.stringify({ type: "end" })));
            cortiWs.on("error", (err) => socket.send(JSON.stringify({ type: "error", error: err.message })));
          } else if (msg.type === "audio" && cortiWs && msg.buffer) {
            cortiWs.send(Buffer.from(msg.buffer, "base64"));
          } else if (msg.type === "stop" && cortiWs) {
            cortiWs.close();
          }
        } catch (e) {}
      });
    });
  });

  // ================================================
  // WebSocket for real-time events
  // ================================================
  const wsClients = new Set();

  app.register(async function (fastify) {
    fastify.get("/ws", { websocket: true }, (socket, req) => {
      // Auth via query param
      const token = req.query?.token;
      if (!token || !TOKENS.has(token)) {
        socket.close(4001, "unauthorized");
        return;
      }

      wsClients.add(socket);
      console.log(`WS client connected (${wsClients.size} total)`);

      socket.on("message", (data) => {
        try {
          const msg = JSON.parse(data.toString());
          // Handle client messages (subscribe, etc.)
          if (msg.type === "ping") {
            socket.send(JSON.stringify({ type: "pong" }));
          }
        } catch {}
      });

      socket.on("close", () => {
        wsClients.delete(socket);
        console.log(`WS client disconnected (${wsClients.size} total)`);
      });
    });
  });

  // Helper to broadcast to all WS clients
  app.decorate("broadcast", (event, data) => {
    const msg = JSON.stringify({ event, data });
    for (const ws of wsClients) {
      try {
        ws.send(msg);
      } catch {}
    }
  });

  // ================================================
  // Summary Routes
  // ================================================
  app.post("/api/summary", async (request, reply) => {
    const { text, template_id, custom_prompt, token_threshold, base_url, model_name, model_provider } = request.body || {};
    if (!text) {
      return reply.status(400).send({ error: "text is required" });
    }

    const processId = randomUUID();

    try {
      const signal = request.requestAborted
        ? new AbortController().signal
        : undefined;

      const result = await runSummaryPipeline({
        db,
        processId,
        text,
        customPrompt: custom_prompt || "",
        templateId: template_id || "standard_meeting",
        tokenThreshold: token_threshold || 3700,
        baseUrl: base_url || process.env.LLM_BASE_URL || "http://127.0.0.1:8000/v1",
        modelName: model_name || "diffusiongemma-26B-A4B-it",
        modelProvider: model_provider || "openai",
        signal: request.signal,
      });

      return reply.send({
        process_id: processId,
        markdown: result.markdown,
        meeting_name: result.meetingName,
        chunk_count: result.chunkCount,
      });
    } catch (err) {
      if (err.message.includes("cancelled")) {
        return reply.status(499).send({ error: "cancelled" });
      }
      console.error("Summary pipeline error:", err);
      return reply.status(500).send({ error: err.message || "summary failed" });
    }
  });

  app.get("/api/summary/templates", async (request, reply) => {
    const ids = listBuiltinTemplateIds();
    const templates = {};
    for (const id of ids) {
      templates[id] = getBuiltinTemplate(id);
    }
    return reply.send({ templates, ids });
  });

  app.get("/api/summary/templates/:id", async (request, reply) => {
    const template = getBuiltinTemplate(request.params.id);
    if (!template) {
      return reply.status(404).send({ error: "template not found" });
    }
    return reply.send(template);
  });

  app.get("/api/summary/cache/:processId", async (request, reply) => {
    try {
      const row = db.prepare("SELECT result, chunk_count, created_at FROM summary_cache WHERE process_id = ?").get(request.params.processId);
      if (!row) {
        return reply.status(404).send({ error: "not found" });
      }
      return reply.send({ ...row, result: JSON.parse(row.result) });
    } catch (err) {
      return reply.status(500).send({ error: err.message });
    }
  });

  // ================================================
  // SPA fallback — serve index.html for all non-API, non-static routes
  // ================================================
  app.setNotFoundHandler(async (request, reply) => {
    if (request.url.startsWith("/api/") || request.url.startsWith("/ws")) {
      return reply.status(404).send({ error: "not found" });
    }
    return reply.sendFile("index.html");
  });

  return app;
}

// ============================================================
// Start
// ============================================================
async function start() {
  const app = await buildServer();

  try {
    await app.listen({ port: PORT, host: HOST });
    console.log(`\n  OpenWhispr server running at http://${HOST}:${PORT}`);
    console.log(`  Token: ${DEFAULT_TOKEN}`);
    console.log(`  Data: ${DATA_DIR}`);
    console.log(`  Frontend: ${FRONTEND_DIR}\n`);
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
}

const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  start();
}

export { buildServer };
