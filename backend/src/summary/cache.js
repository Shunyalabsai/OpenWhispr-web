const FNV_OFFSET = 0xcbf29ce484222325n;
const FNV_PRIME = 0x100000001b3n;

export function stableTextFingerprint(text) {
  let hash = FNV_OFFSET;
  const bytes = new TextEncoder().encode(text);
  for (const byte of bytes) {
    hash ^= BigInt(byte);
    hash = (hash * FNV_PRIME) & 0xffffffffffffffffn;
  }
  return `${hash.toString(16).padStart(16, "0")}:${text.length}`;
}

export function buildCacheSource({
  text,
  customPrompt,
  templateId,
  templateFingerprint,
  tokenThreshold,
  modelProvider,
  modelName,
  baseUrl,
}) {
  return {
    transcriptFingerprint: stableTextFingerprint(text),
    customPromptFingerprint: stableTextFingerprint(customPrompt || ""),
    templateId,
    templateFingerprint,
    tokenThreshold,
    modelProvider,
    modelName,
    baseUrl: baseUrl || null,
  };
}

export function templateCacheFingerprint(template) {
  const rendered =
    (template.toMarkdownStructure ? template.toMarkdownStructure() : "") +
    "\n---SECTION-INSTRUCTIONS---\n" +
    (template.toSectionInstructions ? template.toSectionInstructions() : "");
  return stableTextFingerprint(rendered);
}

export function areCacheSourcesEqual(a, b) {
  return (
    a.transcriptFingerprint === b.transcriptFingerprint &&
    a.customPromptFingerprint === b.customPromptFingerprint &&
    a.templateId === b.templateId &&
    a.templateFingerprint === b.templateFingerprint &&
    a.tokenThreshold === b.tokenThreshold &&
    a.modelProvider === b.modelProvider &&
    a.modelName === b.modelName &&
    a.baseUrl === b.baseUrl
  );
}

export function extractCachedEnglish(cachedResult, expectedSource) {
  if (!cachedResult || !cachedResult.english_cache) return null;
  const cache = cachedResult.english_cache;
  if (!areCacheSourcesEqual(cache.source, expectedSource)) return null;
  const markdown = cache.markdown?.trim();
  if (!markdown) return null;
  return cache.markdown;
}
