const THINKING_TAG_RE = /<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/g;

export function roughTokenCount(str) {
  const charCount = [...str].length;
  return Math.ceil(charCount * 0.35);
}

export function chunkText(text, chunkSizeTokens, overlapTokens) {
  if (!text || chunkSizeTokens === 0) return [];

  const charsPerToken = 1 / 0.35;
  const chunkSizeChars = Math.ceil(chunkSizeTokens * charsPerToken);
  const overlapChars = Math.ceil(overlapTokens * charsPerToken);

  const chars = [...text];
  const totalChars = chars.length;

  if (totalChars <= chunkSizeChars) {
    return [text];
  }

  const chunks = [];
  let startChar = 0;
  const step = Math.max(1, chunkSizeChars - overlapChars);

  while (startChar < totalChars) {
    let endChar = Math.min(startChar + chunkSizeChars, totalChars);

    let startByte = 0;
    for (let i = 0; i < startChar; i++) startByte += chars[i].length;

    let endByte = 0;
    for (let i = 0; i < endChar; i++) endByte += chars[i].length;

    if (endChar < totalChars) {
      const slice = text.slice(startByte, endByte);
      const lastPeriod = slice.lastIndexOf(". ");
      if (lastPeriod !== -1) {
        endByte = startByte + lastPeriod + 2;
      } else {
        const lastSpace = slice.lastIndexOf(" ");
        if (lastSpace !== -1) {
          endByte = startByte + lastSpace + 1;
        }
      }
    }

    chunks.push(text.slice(startByte, endByte));

    if (endChar >= totalChars) break;

    startChar += step;
  }

  return chunks;
}

export function cleanLlmMarkdownOutput(markdown) {
  let cleaned = markdown.replace(THINKING_TAG_RE, "").trim();

  // Remove code fence wrapping
  const fences = [["```markdown\n", "```"], ["```\n", "```"], ["```", "```"]];
  for (const [open, close] of fences) {
    if (cleaned.startsWith(open) && cleaned.endsWith(close)) {
      cleaned = cleaned.slice(open.length, cleaned.length - close.length).trim();
      break;
    }
  }

  // Strip meta-cognition sections from diffusion models
  const segments = cleaned.split(/\n\n+/);
  const contentSegments = segments.filter((seg) => {
    const lines = seg.trim().split("\n").map((l) => l.trim()).filter(Boolean);
    if (lines.length === 0) return false;

    // Lines that are just restating input: "* Name: action" pattern
    const restateLines = lines.filter((l) => {
      return /^\*\s+[A-Z][a-z]+:/.test(l);
    });

    // Lines that are meta-cognition markers
    const metaLines = lines.filter((l) => {
      return /^\*\s+(Task|Role|Roles?|Timeline|Financials?|Constraints?|Input|Draft|Goal|Note|Key|Resource|Budget|Status|Step|Reasoning|Think|Analysis|Approach|Plan|Output|Format|Requirement|Deadline|Owner|Version|Attempt|Option|Choice|Priority|Severity|Impact|Risk|Phase|Section|Heading|Heading)s?:?\s/i.test(l);
    });

    // If more than 40% of lines are meta/restate, filter out
    const badLines = [...new Set([...restateLines, ...metaLines])];
    return badLines.length <= lines.length * 0.4;
  });

  if (contentSegments.length > 0) {
    cleaned = contentSegments.join("\n\n").trim();
  }

  // Normalize diffusion model bold formatting: "* *Section*:" -> "**Section**:"
  cleaned = cleaned.replace(/^\*\s+\*([^*]+)\*/gm, "**$1**");
  cleaned = cleaned.replace(/^\*\s+/gm, "");

  return cleaned;
}

export function extractMeetingNameFromMarkdown(markdown) {
  for (const line of markdown.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.startsWith("# ")) {
      return trimmed.slice(2).trim();
    }
  }
  return null;
}
