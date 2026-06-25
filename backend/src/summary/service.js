import { generateMeetingSummary } from "./pipeline.js";
import {
  buildCacheSource,
  templateCacheFingerprint,
  extractCachedEnglish,
} from "./cache.js";
import { getBuiltinTemplate } from "./templates.js";

const cancellationRegistry = new Map();

export function registerCancellationToken(id) {
  const controller = new AbortController();
  cancellationRegistry.set(id, controller);
  return controller;
}

export function cancelSummary(id) {
  const controller = cancellationRegistry.get(id);
  if (controller) {
    controller.abort();
    return true;
  }
  return false;
}

export function cleanupCancellationToken(id) {
  cancellationRegistry.delete(id);
}

export async function runSummaryPipeline({
  db,
  processId,
  text,
  customPrompt = "",
  templateId = "standard_meeting",
  tokenThreshold = 3700,
  baseUrl,
  modelName = "diffusiongemma-26B-A4B-it",
  modelProvider = "openai",
  signal,
  onProgress,
}) {
  const template = getBuiltinTemplate(templateId);
  if (!template) {
    throw new Error(`Template '${templateId}' not found`);
  }

  const tcf = templateCacheFingerprint(template);

  const cacheSource = buildCacheSource({
    text,
    customPrompt,
    templateId,
    templateFingerprint: tcf,
    tokenThreshold,
    modelProvider,
    modelName,
    baseUrl,
  });

  let cachedEnglish = null;
  if (db && processId) {
    try {
      const row = db
        .prepare("SELECT result FROM summary_cache WHERE process_id = ?")
        .get(processId);
      if (row?.result) {
        cachedEnglish = extractCachedEnglish(JSON.parse(row.result), cacheSource);
      }
    } catch {
      // Cache lookup failure is non-fatal
    }
  }

  const llmParams = {
    baseUrl,
    modelName,
    apiKey: "",
  };

  if (onProgress) onProgress({ stage: "generating", message: "Running summary pipeline..." });

  const result = await generateMeetingSummary({
    llmParams,
    text,
    customPrompt,
    template,
    tokenThreshold,
    cachedEnglish,
    signal,
  });

  const resultJson = JSON.stringify({
    markdown: stripTitleIfPresent(result.finalMarkdown),
    english_cache: {
      markdown: result.englishMarkdown,
      source: cacheSource,
    },
  });

  if (db && processId) {
    const stmt = db.prepare(`
      INSERT OR REPLACE INTO summary_cache (process_id, result, chunk_count, created_at)
      VALUES (?, ?, ?, datetime('now'))
    `);
    stmt.run(processId, resultJson, result.successfulChunkCount);
  }

  return {
    markdown: result.finalMarkdown,
    englishMarkdown: result.englishMarkdown,
    chunkCount: result.successfulChunkCount,
    meetingName: result.meetingName,
  };
}

function stripTitleIfPresent(markdown) {
  const trimmed = markdown.trimStart();
  if (trimmed.startsWith("# ")) {
    const firstNewline = trimmed.indexOf("\n");
    if (firstNewline === -1) return "";
    return trimmed.slice(firstNewline).trimStart();
  }
  return markdown;
}
