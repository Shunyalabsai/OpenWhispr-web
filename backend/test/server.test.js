import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { buildServer } from "../src/server.js";

const TEST_TOKEN = "test-integration-token-12345";

describe("OpenWhispr Backend", () => {
  let app;
  let baseUrl;

  before(async () => {
    process.env.OPENWHISPR_TOKEN = TEST_TOKEN;
    // Use unique data dir per run to avoid stale state
    const testDir = `/tmp/openwhispr-test-${Date.now()}`;
    process.env.DATA_DIR = testDir;
    process.env.FRONTEND_DIR = "/tmp/openwhispr-test-frontend";
    process.env.PORT = "0";

    app = await buildServer();
    await app.ready();
    await app.listen({ port: 0, host: "127.0.0.1" });
    const addr = app.addresses()[0];
    baseUrl = `http://${addr.address}:${addr.port}`;
  });

  after(async () => {
    await app.close();
  });

  function auth() {
    return { Authorization: `Bearer ${TEST_TOKEN}` };
  }

  // ============================================
  // Health
  // ============================================
  describe("GET /api/health", () => {
    it("returns status ok", async () => {
      const res = await fetch(`${baseUrl}/api/health`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.status, "ok");
      assert("whisper" in body);
      assert("models" in body);
      assert("binary" in body);
    });
  });

  // ============================================
  // Auth
  // ============================================
  describe("Authentication", () => {
    it("returns 401 without token", async () => {
      const res = await fetch(`${baseUrl}/api/notes`);
      assert.equal(res.status, 401);
    });

    it("returns 401 with invalid token", async () => {
      const res = await fetch(`${baseUrl}/api/notes`, {
        headers: { Authorization: "Bearer invalid" },
      });
      assert.equal(res.status, 401);
    });

    it("returns 200 with valid token", async () => {
      const res = await fetch(`${baseUrl}/api/notes`, { headers: auth() });
      assert.equal(res.status, 200);
    });

    it("allows health without token", async () => {
      const res = await fetch(`${baseUrl}/api/health`);
      assert.equal(res.status, 200);
    });
  });

  // ============================================
  // Notes CRUD
  // ============================================
  describe("Notes", () => {
    let noteId;

    it("creates a note", async () => {
      const uid = Math.random().toString(36).slice(2, 8);
      const res = await fetch(`${baseUrl}/api/notes`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...auth() },
        body: JSON.stringify({ title: `Test Note ${uid}`, content: "Hello" }),
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert(body.id);
      assert.equal(body.content, "Hello");
      noteId = body.id;
    });

    it("lists notes", async () => {
      const res = await fetch(`${baseUrl}/api/notes`, { headers: auth() });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert(Array.isArray(body.notes));
      assert(body.notes.length >= 1);
    });

    it("gets a note by id", async () => {
      const res = await fetch(`${baseUrl}/api/notes/${noteId}`, { headers: auth() });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.id, noteId);
    });

    it("updates a note", async () => {
      const res = await fetch(`${baseUrl}/api/notes/${noteId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...auth() },
        body: JSON.stringify({ content: "After" }),
      });
      assert.equal(res.status, 200);
      // PUT returns { success: true }, verify via GET
      const getRes = await fetch(`${baseUrl}/api/notes/${noteId}`, { headers: auth() });
      const getBody = await getRes.json();
      assert.equal(getBody.content, "After");
    });

    it("deletes a note", async () => {
      const delRes = await fetch(`${baseUrl}/api/notes/${noteId}`, {
        method: "DELETE",
        headers: auth(),
      });
      assert.equal(delRes.status, 200);
      const getRes = await fetch(`${baseUrl}/api/notes/${noteId}`, { headers: auth() });
      assert.equal(getRes.status, 404);
    });

    it("searches notes", async () => {
      const res = await fetch(`${baseUrl}/api/notes/search?q=Hello`, { headers: auth() });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert(Array.isArray(body.notes));
    });
  });

  // ============================================
  // Folders CRUD
  // ============================================
  describe("Folders", () => {
    let folderId;
    const uid = Math.random().toString(36).slice(2, 8);
    const folderName = `Test Folder ${uid}`;

    it("creates a folder", async () => {
      const res = await fetch(`${baseUrl}/api/folders`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...auth() },
        body: JSON.stringify({ name: folderName }),
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert(body.id);
      assert.equal(body.name, folderName);
      folderId = body.id;
    });

    it("lists folders", async () => {
      const res = await fetch(`${baseUrl}/api/folders`, { headers: auth() });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert(Array.isArray(body.folders));
    });

    it("renames a folder", async () => {
      const newName = `Renamed-${Math.random().toString(36).slice(2, 8)}`;
      const res = await fetch(`${baseUrl}/api/folders/${folderId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...auth() },
        body: JSON.stringify({ name: newName }),
      });
      assert.equal(res.status, 200);
    });

    it("deletes a folder", async () => {
      const delRes = await fetch(`${baseUrl}/api/folders/${folderId}`, {
        method: "DELETE",
        headers: auth(),
      });
      assert.equal(delRes.status, 200);
    });
  });

  // ============================================
  // Transcriptions
  // ============================================
  describe("Transcriptions", () => {
    it("lists transcriptions", async () => {
      const res = await fetch(`${baseUrl}/api/transcriptions`, { headers: auth() });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert(Array.isArray(body.transcriptions));
    });
  });

  // ============================================
  // Dictionary
  // ============================================
  describe("Dictionary", () => {
    it("gets dictionary", async () => {
      const res = await fetch(`${baseUrl}/api/dictionary`, { headers: auth() });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert(Array.isArray(body.dictionary));
    });

    it("adds a word", async () => {
      const res = await fetch(`${baseUrl}/api/dictionary`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...auth() },
        body: JSON.stringify({ word: "testword123", source: "manual" }),
      });
      assert.equal(res.status, 200);
    });

    it("removes a word", async () => {
      const res = await fetch(`${baseUrl}/api/dictionary/testword123`, {
        method: "DELETE",
        headers: auth(),
      });
      assert.equal(res.status, 200);
    });
  });

  // ============================================
  // Settings
  // ============================================
  describe("Settings", () => {
    it("gets settings", async () => {
      const res = await fetch(`${baseUrl}/api/settings`, { headers: auth() });
      assert.equal(res.status, 200);
    });

    it("saves settings", async () => {
      const res = await fetch(`${baseUrl}/api/settings`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...auth() },
        body: JSON.stringify({ theme: "dark" }),
      });
      assert.equal(res.status, 200);
    });
  });

  // ============================================
  // API Keys
  // ============================================
  describe("API Keys", () => {
    it("saves and retrieves an API key", async () => {
      const saveRes = await fetch(`${baseUrl}/api/keys/test-key`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...auth() },
        body: JSON.stringify({ key: "sk-test-123" }),
      });
      assert.equal(saveRes.status, 200);

      const getRes = await fetch(`${baseUrl}/api/keys/test-key`, { headers: auth() });
      assert.equal(getRes.status, 200);
      const body = await getRes.json();
      assert.equal(body.key, "sk-test-123");
    });

    it("deletes an API key", async () => {
      const delRes = await fetch(`${baseUrl}/api/keys/test-key`, {
        method: "DELETE",
        headers: auth(),
      });
      assert.equal(delRes.status, 200);

      // After delete, key returns { key: null } (not 404)
      const getRes = await fetch(`${baseUrl}/api/keys/test-key`, { headers: auth() });
      const body = await getRes.json();
      assert.equal(body.key, null);
    });
  });

  // ============================================
  // Actions CRUD
  // ============================================
  describe("Actions", () => {
    let actionId;
    const uid = Math.random().toString(36).slice(2, 8);

    it("creates an action", async () => {
      const res = await fetch(`${baseUrl}/api/actions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...auth() },
        body: JSON.stringify({ name: `Test Action ${uid}`, description: "desc", prompt: "prompt" }),
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert(body.id);
      actionId = body.id;
    });

    it("lists actions", async () => {
      const res = await fetch(`${baseUrl}/api/actions`, { headers: auth() });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert(Array.isArray(body.actions));
      assert(body.actions.length >= 1);
    });

    it("gets an action by id", async () => {
      const res = await fetch(`${baseUrl}/api/actions/${actionId}`, { headers: auth() });
      assert.equal(res.status, 200);
      assert.equal(res.ok, true);
    });

    it("updates an action", async () => {
      const res = await fetch(`${baseUrl}/api/actions/${actionId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...auth() },
        body: JSON.stringify({ description: "updated" }),
      });
      assert.equal(res.status, 200);
    });

    it("deletes an action", async () => {
      const res = await fetch(`${baseUrl}/api/actions/${actionId}`, {
        method: "DELETE",
        headers: auth(),
      });
      assert.equal(res.status, 200);
    });
  });

  // ============================================
  // Speaker Profiles
  // ============================================
  describe("Speaker Profiles", () => {
    it("lists profiles", async () => {
      const res = await fetch(`${baseUrl}/api/speakers/profiles`, { headers: auth() });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert(Array.isArray(body.profiles));
    });

    it("returns diarization-enabled setting", async () => {
      const res = await fetch(`${baseUrl}/api/speakers/diarization-enabled`, { headers: auth() });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert("enabled" in body);
    });
  });

  // ============================================
  // Diarization
  // ============================================
  describe("Diarization", () => {
    it("returns status", async () => {
      const res = await fetch(`${baseUrl}/api/diarize/status`, { headers: auth() });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert("available" in body);
      assert("binary" in body);
      assert("models" in body);
    });
  });

  // ============================================
  // Calendar
  // ============================================
  describe("Calendar", () => {
    it("returns connection status (not connected)", async () => {
      const res = await fetch(`${baseUrl}/api/calendar/connection-status`, { headers: auth() });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.connected, false);
    });

    it("returns oauth url", async () => {
      process.env.GOOGLE_CALENDAR_CLIENT_ID = "test-client-id";
      process.env.GOOGLE_CALENDAR_CLIENT_SECRET = "test-client-secret";
      const res = await fetch(`${baseUrl}/api/calendar/oauth-url`, { headers: auth() });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert(body.url);
      assert(body.url.includes("accounts.google.com"));
    });

    it("returns error for calendar events when not connected", async () => {
      const res = await fetch(`${baseUrl}/api/calendar/events/upcoming`, { headers: auth() });
      assert.equal(res.status, 401);
    });
  });

  // ============================================
  // Parakeet Status
  // ============================================
  describe("Parakeet", () => {
    it("returns status", async () => {
      const res = await fetch(`${baseUrl}/api/parakeet/status`, { headers: auth() });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert("running" in body);
    });
  });

  // ============================================
  // Model Management
  // ============================================
  describe("Model Management", () => {
    it("lists whisper models", async () => {
      const res = await fetch(`${baseUrl}/api/models/whisper`, { headers: auth() });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert(Array.isArray(body.models));
    });

    it("detects GPU", async () => {
      const res = await fetch(`${baseUrl}/api/models/gpu`, { headers: auth() });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert("gpus" in body);
      assert("vulkan" in body);
    });
  });

  // ============================================
  // VAD Config
  // ============================================
  describe("VAD Config", () => {
    it("gets VAD config", async () => {
      const res = await fetch(`${baseUrl}/api/whisper/vad-config`, { headers: auth() });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert("threshold" in body);
    });

    it("sets VAD config", async () => {
      const res = await fetch(`${baseUrl}/api/whisper/vad-config`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...auth() },
        body: JSON.stringify({ threshold: 0.7 }),
      });
      assert.equal(res.status, 200);
    });
  });

  // ============================================
  // Conversations
  // ============================================
  describe("Conversations", () => {
    let convId;

    it("creates a conversation", async () => {
      const res = await fetch(`${baseUrl}/api/conversations`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...auth() },
        body: JSON.stringify({ title: "Test Conversation" }),
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert(body.id);
      convId = body.id;
    });

    it("adds a message to a conversation", async () => {
      const res = await fetch(`${baseUrl}/api/conversations/${convId}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...auth() },
        body: JSON.stringify({ role: "user", content: "Hello" }),
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert(body.id);
    });

    it("lists messages", async () => {
      const res = await fetch(`${baseUrl}/api/conversations/${convId}/messages`, { headers: auth() });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert(Array.isArray(body.messages));
      assert(body.messages.length >= 1);
    });

    it("deletes a conversation", async () => {
      const res = await fetch(`${baseUrl}/api/conversations/${convId}`, {
        method: "DELETE",
        headers: auth(),
      });
      assert.equal(res.status, 200);
    });
  });

  // ============================================
  // Audio Upload
  // ============================================
  describe("Audio", () => {
    const audioId = "test-audio-123";

    it("uploads audio", async () => {
      const formData = new FormData();
      const blob = new Blob(["fake audio data"], { type: "audio/webm" });
      formData.append("file", blob, "test.webm");
      const res = await fetch(`${baseUrl}/api/audio/${audioId}`, {
        method: "POST",
        headers: auth(),
        body: formData,
      });
      assert.equal(res.status, 200);
    });

    it("gets audio storage info", async () => {
      const res = await fetch(`${baseUrl}/api/audio/storage`, { headers: auth() });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert("files" in body);
      assert("totalSize" in body);
    });

    it("deletes audio", async () => {
      const res = await fetch(`${baseUrl}/api/audio/${audioId}`, {
        method: "DELETE",
        headers: auth(),
      });
      assert.equal(res.status, 200);
    });
  });

  // ============================================
  // System
  // ============================================
  describe("System", () => {
    it("returns system info", async () => {
      const res = await fetch(`${baseUrl}/api/system`, { headers: auth() });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert(body.platform);
      assert(body.node);
    });
  });

  // ============================================
  // Whisper Status
  // ============================================
  describe("Whisper", () => {
    it("returns status", async () => {
      const res = await fetch(`${baseUrl}/api/whisper/status`, { headers: auth() });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert("running" in body);
    });
  });

  // ============================================
  // Export
  // ============================================
  describe("Export", () => {
    let noteId;

    before(async () => {
      const res = await fetch(`${baseUrl}/api/notes`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...auth() },
        body: JSON.stringify({ title: "Export Test", content: "Hello World" }),
      });
      const body = await res.json();
      noteId = body.id;
    });

    it("exports note as markdown", async () => {
      const res = await fetch(`${baseUrl}/api/export/note/${noteId}?format=markdown`, { headers: auth() });
      assert.equal(res.status, 200);
      const text = await res.text();
      assert(text.includes("Export Test"));
      assert(text.includes("Hello World"));
    });

    it("exports note as txt", async () => {
      const res = await fetch(`${baseUrl}/api/export/note/${noteId}?format=txt`, { headers: auth() });
      assert.equal(res.status, 200);
    });

    it("exports transcript", async () => {
      const res = await fetch(`${baseUrl}/api/export/transcript/${noteId}?format=txt`, { headers: auth() });
      assert.equal(res.status, 200);
    });

    it("exports dictionary", async () => {
      const res = await fetch(`${baseUrl}/api/export/dictionary`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...auth() },
        body: JSON.stringify({ words: ["hello", "world"] }),
      });
      assert.equal(res.status, 200);
    });
  });
});
