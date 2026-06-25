const MIN_MEANINGFUL_CHARS = 20;
const MIN_RELIABLE_CONFIDENCE = 0.25;

const LANG_NAME_MAP = {
  en: "English",
  zh: "Chinese",
  de: "German",
  es: "Spanish",
  ru: "Russian",
  ko: "Korean",
  fr: "French",
  ja: "Japanese",
  pt: "Portuguese",
  it: "Italian",
  nl: "Dutch",
  pl: "Polish",
  ar: "Arabic",
  hi: "Hindi",
  ta: "Tamil",
  tr: "Turkish",
  vi: "Vietnamese",
  th: "Thai",
  id: "Indonesian",
  sv: "Swedish",
  cs: "Czech",
  da: "Danish",
  fi: "Finnish",
  el: "Greek",
  he: "Hebrew",
  hu: "Hungarian",
  no: "Norwegian",
  ro: "Romanian",
  uk: "Ukrainian",
};

const ZH_VARIANTS = new Set(["zh-cn", "zh-CN", "zh_hans", "zh-Hans"]);
const TW_VARIANT_RE = /^zh-(tw|hk|mo|sg)\b/i;

export function languageNameFromCode(code) {
  if (!code) return null;
  const normalised = code.replace(/_/g, "-").toLowerCase();
  let lookup;
  if (normalised === "zh-tw" || TW_VARIANT_RE.test(normalised)) {
    return "Traditional Chinese";
  }
  if (ZH_VARIANTS.has(normalised)) {
    lookup = "zh";
  } else {
    lookup = normalised.split("-")[0] || normalised;
  }
  return LANG_NAME_MAP[lookup] || null;
}

function meaningfulCharCount(text) {
  let count = 0;
  for (const ch of text) {
    if (/[\p{L}]/u.test(ch)) count++;
  }
  return count;
}

function getScriptRanges() {
  return [
    { re: /[\u4e00-\u9fff\u3400-\u4dbf]/, lang: "zh" },
    { re: /[\u3040-\u309f\u30a0-\u30ff]/, lang: "ja" },
    { re: /[\uac00-\ud7af]/, lang: "ko" },
    { re: /[\u0600-\u06ff]/, lang: "ar" },
    { re: /[\u0400-\u04ff]/, lang: "ru" },
    { re: /[\u0e00-\u0e7f]/, lang: "th" },
    { re: /[\u0900-\u097f]/, lang: "hi" },
    { re: /[\u0b80-\u0bff]/, lang: "ta" },
    { re: /[\u0d00-\u0d7f]/, lang: "ml" },
    { re: /[\u0c00-\u0c7f]/, lang: "te" },
    { re: /[\u0a80-\u0aff]/, lang: "gu" },
    { re: /[\u0980-\u09ff]/, lang: "bn" },
    { re: /[\u0a00-\u0a7f]/, lang: "pa" },
    { re: /[\u0e80-\u0eff]/, lang: "lo" },
    { re: /[\u1000-\u109f]/, lang: "my" },
    { re: /[\u1780-\u17ff]/, lang: "km" },
    { re: /[\u1a00-\u1a1f]/, lang: "bug" },
    { re: /[\u0f00-\u0fff]/, lang: "bo" },
    { re: /[\u0750-\u077f]/, lang: "ar" },
  ];
}

const SCRIPT_RANGES = getScriptRanges();

function detectScript(text) {
  const counts = {};
  let total = 0;
  for (const ch of text) {
    for (const { re, lang } of SCRIPT_RANGES) {
      if (re.test(ch)) {
        counts[lang] = (counts[lang] || 0) + 1;
        total++;
        break;
      }
    }
  }
  if (total === 0) return null;
  let best = null;
  let bestCount = 0;
  for (const [lang, count] of Object.entries(counts)) {
    if (count > bestCount) {
      bestCount = count;
      best = lang;
    }
  }
  return best;
}

const COMMON_EN_WORDS = new Set([
  "the", "be", "to", "of", "and", "a", "in", "that", "have", "it",
  "for", "not", "on", "with", "he", "as", "you", "do", "at", "this",
  "but", "his", "by", "from", "they", "we", "say", "her", "she", "or",
  "an", "will", "my", "one", "all", "would", "there", "their", "what",
  "so", "up", "out", "if", "about", "who", "get", "which", "go", "me",
  "when", "make", "can", "like", "time", "no", "just", "him", "know",
  "take", "people", "into", "year", "your", "good", "some", "could",
  "them", "see", "other", "than", "then", "now", "look", "only", "come",
  "its", "over", "think", "also", "back", "after", "use", "two", "how",
  "our", "work", "first", "well", "way", "even", "new", "want", "because",
  "any", "these", "give", "day", "most", "us", "great", "really", "let",
  "thing", "should", "much", "right", "still", "also", "made", "say",
  "here", "very", "put", "something", "done", "doing", "talk", "actually",
  "thing", "things", "need", "well", "sure", "maybe", "okay", "yeah",
  "yes", "no", "hey", "hi", "hello", "thanks", "thank", "right",
]);

function detectEnglishByVocabulary(text) {
  const words = text.toLowerCase().match(/[a-z]+/g);
  if (!words || words.length < 5) return null;
  let commonCount = 0;
  for (const w of words) {
    if (COMMON_EN_WORDS.has(w)) commonCount++;
  }
  return commonCount / words.length;
}

export function detectSummaryLanguage(transcriptTexts) {
  const weights = {};
  let sawMeaningfulText = false;
  let sawLowConfidence = false;
  let sawUnsupported = false;

  for (const text of transcriptTexts) {
    const cleaned = text.trim();
    const mcc = meaningfulCharCount(cleaned);
    if (mcc < MIN_MEANINGFUL_CHARS) continue;
    sawMeaningfulText = true;

    let detected = detectScript(cleaned);

    if (!detected) {
      const enScore = detectEnglishByVocabulary(cleaned);
      if (enScore !== null && enScore >= MIN_RELIABLE_CONFIDENCE) {
        detected = "en";
      } else {
        sawLowConfidence = true;
        continue;
      }
    }

    if (!LANG_NAME_MAP[detected]) {
      sawUnsupported = true;
      continue;
    }

    weights[detected] = (weights[detected] || 0) + mcc;
  }

  if (Object.keys(weights).length === 0) {
    let reason;
    if (!sawMeaningfulText) reason = "empty";
    else if (sawLowConfidence) reason = "low_confidence";
    else if (sawUnsupported) reason = "unsupported";
    else reason = "low_confidence";
    return { language: null, reason };
  }

  return summarizeWeightedDetection(weights);
}

function summarizeWeightedDetection(weights) {
  let best = null;
  let bestWeight = 0;
  let tied = false;

  for (const [code, weight] of Object.entries(weights)) {
    if (best === null) {
      best = code;
      bestWeight = weight;
      tied = false;
    } else if (weight > bestWeight) {
      best = code;
      bestWeight = weight;
      tied = false;
    } else if (weight === bestWeight) {
      tied = true;
    }
  }

  if (tied) {
    return { language: null, reason: "tie" };
  }
  return { language: best, reason: "detected" };
}
