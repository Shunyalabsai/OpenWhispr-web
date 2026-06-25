const REQUEST_TIMEOUT = 300_000;

export async function generateSummary({
  provider = "openai",
  modelName = "diffusiongemma-26B-A4B-it",
  apiKey = "",
  systemPrompt,
  userPrompt,
  baseUrl,
  maxTokens,
  temperature,
  topP,
  signal,
}) {
  if (signal?.aborted) {
    throw new Error("Summary generation was cancelled");
  }

  const endpoint = baseUrl || "http://127.0.0.1:8000/v1";
  const apiUrl = `${endpoint.replace(/\/+$/, "")}/chat/completions`;

  const headers = {
    "Content-Type": "application/json",
  };
  if (apiKey) {
    headers["Authorization"] = `Bearer ${apiKey}`;
  }

  const body = {
    model: modelName,
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt },
    ],
  };
  if (maxTokens !== undefined && maxTokens !== null) body.max_tokens = maxTokens;
  if (temperature !== undefined && temperature !== null) body.temperature = temperature;
  if (topP !== undefined && topP !== null) body.top_p = topP;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT);

  const combinedSignal = signal
    ? combineAbortSignals(signal, controller.signal)
    : controller.signal;

  try {
    const response = await fetch(apiUrl, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: combinedSignal,
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => "Unknown error");
      throw new Error(`LLM API request failed (${response.status}): ${errorText}`);
    }

    const data = await response.json();
    const content = data.choices?.[0]?.message?.content?.trim();
    if (!content) {
      throw new Error("LLM returned empty response");
    }
    return content;
  } catch (err) {
    if (err.name === "AbortError") {
      throw new Error("Summary generation was cancelled");
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
}

function combineAbortSignals(...signals) {
  const controller = new AbortController();
  for (const signal of signals) {
    if (signal.aborted) {
      controller.abort();
      return controller.signal;
    }
    signal.addEventListener("abort", () => controller.abort(), { once: true });
  }
  return controller.signal;
}
