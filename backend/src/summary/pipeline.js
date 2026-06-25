import { generateSummary } from "./llmClient.js";
import {
  roughTokenCount,
  chunkText,
  cleanLlmMarkdownOutput,
  extractMeetingNameFromMarkdown,
} from "./chunker.js";

function buildChunkSummaryUserPrompt(chunk) {
  return `Summarize this transcript chunk in English. Capture all key points, decisions, action items, and people mentioned.\n\nTranscript:\n${chunk}\n\nSummary:`;
}

function buildCombineSummaryUserPrompt(combinedText) {
  return `Combine these meeting summaries into one coherent narrative. Keep all important details.\n\n${combinedText}\n\nCombined summary:`;
}

export async function generateMeetingSummary({
  llmParams,
  text,
  customPrompt = "",
  template,
  tokenThreshold = 3700,
  cachedEnglish,
  signal,
}) {
  if (signal?.aborted) {
    throw new Error("Summary generation was cancelled");
  }

  const totalTokens = roughTokenCount(text);

  let englishMarkdown;
  let successfulChunkCount;

  if (cachedEnglish) {
    englishMarkdown = cachedEnglish;
    successfulChunkCount = 1;
  } else {
    const isLocalProvider =
      !llmParams.baseUrl?.includes("openai") &&
      !llmParams.baseUrl?.includes("api.");
    const needsChunking = isLocalProvider && totalTokens >= tokenThreshold;

    let contentToSummarize;
    if (!needsChunking) {
      contentToSummarize = text;
      successfulChunkCount = 1;
    } else {
      const chunks = chunkText(text, tokenThreshold - 300, 100);
      const chunkSummaries = [];

      for (let i = 0; i < chunks.length; i++) {
        if (signal?.aborted) throw new Error("Summary generation was cancelled");
        try {
          const summary = await generateSummary({
            ...llmParams,
            systemPrompt: "",
            userPrompt: buildChunkSummaryUserPrompt(chunks[i]),
            signal,
          });
          chunkSummaries.push(summary);
        } catch (err) {
          if (err.message.includes("cancelled")) throw err;
        }
      }

      if (chunkSummaries.length === 0) {
        throw new Error("No chunks were processed successfully.");
      }

      successfulChunkCount = chunkSummaries.length;

      if (chunkSummaries.length > 1) {
        const combinedText = chunkSummaries.join("\n---\n");
        contentToSummarize = await generateSummary({
          ...llmParams,
          systemPrompt: "",
          userPrompt: buildCombineSummaryUserPrompt(combinedText),
          signal,
        });
      } else {
        contentToSummarize = chunkSummaries[0];
      }
    }

    if (signal?.aborted) throw new Error("Summary generation was cancelled");

    const sectionTitles = template.sections.map((s) => s.title).join(", ");
    const sectionInstructions = template.sections
      .map((s) => `- ${s.title}: ${s.instruction}`)
      .join("\n");

    const formatExample = template.sections
      .map((s) => `**${s.title}**\n(${s.format === "list" ? "- bullet items" : "one paragraph"})`)
      .join("\n\n");

    let finalPrompt =
      `Write a meeting report using ONLY these sections in exactly this format:\n\n` +
      `${formatExample}\n\n` +
      `Section instructions:\n${sectionInstructions}\n\n` +
      `Transcript:\n${contentToSummarize}\n\n` +
      `Report:\n`;

    if (customPrompt) {
      finalPrompt += `\n\nAdditional context: ${customPrompt}`;
    }

    if (signal?.aborted) throw new Error("Summary generation was cancelled");

    const rawMarkdown = await generateSummary({
      ...llmParams,
      systemPrompt: "",
      userPrompt: finalPrompt,
      signal,
    });

    englishMarkdown = cleanLlmMarkdownOutput(rawMarkdown);
  }

  const meetingName = extractMeetingNameFromMarkdown(englishMarkdown);

  return {
    finalMarkdown: englishMarkdown,
    englishMarkdown,
    successfulChunkCount,
    meetingName,
  };
}
