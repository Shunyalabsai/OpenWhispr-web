import fs from "fs";
import fsp from "fs/promises";
import path from "path";
import { spawn } from "child_process";
import { fileURLToPath } from "url";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, "data");
const MODELS_DIR = process.env.DIARIZATION_MODELS_DIR ||
  path.join(ROOT, "..", ".cache", "openwhispr", "diarization-models");

const DIARIZATION_TIMEOUT_MS = 300000;

class DiarizationManager {
  constructor() {
    this._process = null;
    this.cachedBinaryPath = null;
  }

  getBinaryPath() {
    if (this.cachedBinaryPath) return this.cachedBinaryPath;
    const binDir = path.join(ROOT, "resources", "bin");
    const candidates = ["sherpa-onnx-diarize-linux-x64", "sherpa-onnx-diarize"];
    for (const name of candidates) {
      const p = path.join(binDir, name);
      if (fs.existsSync(p)) {
        this.cachedBinaryPath = p;
        return p;
      }
    }
    return null;
  }

  getModelsDir() {
    return MODELS_DIR;
  }

  isModelDownloaded() {
    const seg = path.join(MODELS_DIR, "sherpa-onnx-pyannote-segmentation-3-0", "model.onnx");
    const emb = path.join(MODELS_DIR, "3dspeaker_speech_campplus_sv_en_voxceleb_16k.onnx");
    return fs.existsSync(seg) && fs.existsSync(emb);
  }

  isVadModelDownloaded() {
    return fs.existsSync(path.join(MODELS_DIR, "silero_vad.onnx"));
  }

  async ensureModels() {
    if (this.isModelDownloaded() && this.isVadModelDownloaded()) {
      return { ready: true };
    }
    return { ready: false, reason: "models not downloaded" };
  }

  async diarize(wavPath, options = {}) {
    const { numSpeakers = -1, threshold = 0.55 } = options;

    const binaryPath = this.getBinaryPath();
    if (!binaryPath) {
      return { error: "Diarization binary not found" };
    }

    if (!this.isModelDownloaded()) {
      return { error: "Diarization models not downloaded" };
    }

    if (!fs.existsSync(wavPath)) {
      return { error: "Input file not found" };
    }

    const segPath = path.join(MODELS_DIR, "sherpa-onnx-pyannote-segmentation-3-0", "model.onnx");
    const embPath = path.join(MODELS_DIR, "3dspeaker_speech_campplus_sv_en_voxceleb_16k.onnx");

    const args = [
      `--segmentation.pyannote-model=${segPath}`,
      `--embedding.model=${embPath}`,
      `--clustering.num-clusters=${numSpeakers}`,
      `--clustering.cluster-threshold=${threshold}`,
      "--min-duration-on=0.2",
      "--min-duration-off=0.5",
      wavPath,
    ];

    return new Promise((resolve) => {
      let stdout = "";
      let stderr = "";

      const proc = spawn(binaryPath, args, {
        stdio: ["ignore", "pipe", "pipe"],
      });

      this._process = proc;

      const timeout = setTimeout(() => {
        try { proc.kill("SIGTERM"); } catch {}
        this._process = null;
        resolve({ error: "Diarization timed out" });
      }, DIARIZATION_TIMEOUT_MS);

      proc.stdout.on("data", (data) => {
        stdout += data.toString();
      });

      proc.stderr.on("data", (data) => {
        stderr += data.toString();
      });

      proc.on("close", (code) => {
        clearTimeout(timeout);
        this._process = null;

        if (code !== 0) {
          resolve({ error: `Process exited with code ${code}`, stderr: stderr.slice(-500).trim() });
          return;
        }

        const segments = this._parseOutput(stdout);
        resolve({ segments });
      });

      proc.on("error", (err) => {
        clearTimeout(timeout);
        this._process = null;
        resolve({ error: err.message });
      });
    });
  }

  _parseOutput(stdout) {
    const segments = [];
    const lineRegex = /^(\d+\.?\d*)\s+--\s+(\d+\.?\d*)\s+(speaker_\d+)$/;

    for (const line of stdout.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const match = trimmed.match(lineRegex);
      if (match) {
        segments.push({
          start: parseFloat(match[1]),
          end: parseFloat(match[2]),
          speaker: match[3],
        });
      }
    }

    return segments;
  }

  mergeWithTranscript(transcriptSegments, diarizationSegments) {
    if (!transcriptSegments || transcriptSegments.length === 0) return [];
    if (!diarizationSegments || diarizationSegments.length === 0) {
      return transcriptSegments.map((seg) => ({ ...seg }));
    }

    const speakerSet = new Set(diarizationSegments.map((d) => d.speaker));
    const speakerMap = new Map();
    let idx = 0;
    for (const sp of speakerSet) {
      speakerMap.set(sp, `speaker_${idx}`);
      idx++;
    }

    return transcriptSegments.map((seg, index) => {
      const enriched = { ...seg };

      if (seg.timestamp == null) return enriched;

      const segStart = seg.timestamp;
      const nextTs = index < transcriptSegments.length - 1
        ? transcriptSegments[index + 1]?.timestamp ?? segStart + 2.5
        : segStart + 2.5;
      const segEnd = nextTs;
      const midpoint = segStart + (segEnd - segStart) / 2;

      let bestSpeaker = null;
      let bestOverlap = 0;

      for (const dSeg of diarizationSegments) {
        const overlap = Math.min(segEnd, dSeg.end) - Math.max(segStart, dSeg.start);
        if (overlap > bestOverlap) {
          bestOverlap = overlap;
          bestSpeaker = dSeg.speaker;
        }
      }

      if (!bestSpeaker) {
        let bestDistance = Number.POSITIVE_INFINITY;
        for (const dSeg of diarizationSegments) {
          const distance =
            midpoint < dSeg.start
              ? dSeg.start - midpoint
              : midpoint > dSeg.end
                ? midpoint - dSeg.end
                : 0;
          if (distance < bestDistance) {
            bestDistance = distance;
            bestSpeaker = dSeg.speaker;
          }
        }
      }

      if (bestSpeaker) {
        enriched.speaker = speakerMap.get(bestSpeaker) || bestSpeaker;
        enriched.speakerIsPlaceholder = false;
      }

      return enriched;
    });
  }

  capSpeakerClusters(segments, cap) {
    if (!cap || !segments?.length) return segments;
    const totals = new Map();
    for (const s of segments) {
      totals.set(s.speaker, (totals.get(s.speaker) || 0) + (s.end - s.start));
    }
    if (totals.size <= cap) return segments;

    const ranked = [...totals.entries()].sort((a, b) => b[1] - a[1]);
    const keep = new Set(ranked.slice(0, cap).map(([sp]) => sp));
    const primary = ranked[0][0];
    return segments.map((s) => (keep.has(s.speaker) ? s : { ...s, speaker: primary }));
  }

  stop() {
    if (this._process) {
      try { this._process.kill("SIGTERM"); } catch {}
      this._process = null;
    }
  }
}

export default DiarizationManager;
