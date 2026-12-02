/** Explicit-image protection, run entirely on the phone (no internet, nothing uploaded).
 *  Classifier: NSFWJS MobileNetV2, bundled in the app. It is a statistical model and makes mistakes in both
 *  directions, so the rule is "hidden until checked, and hidden if unsure". */
export type Scores = Record<string, number>;
export type Verdict = { state: "safe" | "flagged" | "unknown"; explicit: number; sexy: number };
export interface Classifier { classify(dataUrl: string): Promise<Scores> }

/** Deliberately cautious thresholds. They have not been tuned on real data. */
export const EXPLICIT_THRESHOLD = 0.25; // Porn + Hentai
export const SEXY_THRESHOLD = 0.55;

export function decide(scores: Scores): Verdict {
  const explicit = (scores.Porn ?? 0) + (scores.Hentai ?? 0);
  const sexy = scores.Sexy ?? 0;
  return { state: explicit >= EXPLICIT_THRESHOLD || sexy >= SEXY_THRESHOLD ? "flagged" : "safe", explicit, sexy };
}

export class ImageGuard {
  private cls: Promise<Classifier> | null = null;
  private cache = new Map<string, Verdict>();
  constructor(private loader: () => Promise<Classifier>) {}

  /** Loads the model in the background so the first photo does not wait for it. Safe to call any time. */
  async warmUp(): Promise<void> {
    try { this.cls ??= this.loader(); await this.cls; } catch { this.cls = null; }
  }

  /** Never throws. If the model cannot load or run, the verdict is "unknown" and callers must keep the photo hidden. */
  async check(dataUrl: string): Promise<Verdict> {
    const key = dataUrl.length + ":" + dataUrl.slice(-64);
    const hit = this.cache.get(key);
    if (hit) return hit;
    try {
      this.cls ??= this.loader();
      const v = decide(await (await this.cls).classify(dataUrl));
      this.cache.set(key, v);
      return v;
    } catch {
      this.cls = null; // allow a retry later
      return { state: "unknown", explicit: 0, sexy: 0 };
    }
  }
}

async function loadNsfwjs(): Promise<Classifier> {
  // Loaded on demand, so the app starts fast and the ~5 MB model is only parsed when a photo shows up.
  const tf = await import("@tensorflow/tfjs");
  try { if (!(await tf.setBackend("webgl"))) await tf.setBackend("cpu"); } catch { await tf.setBackend("cpu"); }
  await tf.ready();
  const { load } = await import("nsfwjs/core");
  const { MobileNetV2Model } = await import("nsfwjs/models/mobilenet_v2");
  const model = await load("MobileNetV2", { modelDefinitions: [MobileNetV2Model] });
  return {
    async classify(dataUrl: string) {
      const img = new Image();
      img.src = dataUrl;
      await img.decode();
      const preds = await model.classify(img);
      return Object.fromEntries(preds.map((p: { className: string; probability: number }) => [p.className, p.probability]));
    },
  };
}

export const imageGuard = new ImageGuard(loadNsfwjs);
