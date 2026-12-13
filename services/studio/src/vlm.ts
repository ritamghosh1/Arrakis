import type {
  StudioByokConfig,
  StudioRewriteSlideRequest,
  StudioScene,
  StudioSceneFitMode,
  StudioSceneLayout,
  StudioSceneMotion,
  StudioSceneTransition,
  StudioStoryboardRequest,
  StudioTheme,
  StudioThemeAesthetic,
  StudioTraversalAction,
} from "@arrakis/contracts";
import { withRetry } from "./retry.ts";

export const DEFAULT_THEME: StudioTheme = {
  aesthetic: "dark-glass",
  bg: "#0b0c0e",
  surface: "#14171f",
  accent: "#f59e0b",
  text: "#ffffff",
};

export const DEFAULT_FEATHERLESS_BASE_URL = "https://api.featherless.ai/v1";
export const DEFAULT_FEATHERLESS_VISION_MODEL = "Qwen/Qwen4-35B-A3B";
export const DEFAULT_FEATHERLESS_SCRIPT_MODEL = "PocketDoc/Dans-PersonalityEngine-V1.1.0-12b";
export const DEFAULT_FEATHERLESS_CRITIC_MODEL = "google/gemma-4-26B-A4B-it";
export const DEFAULT_FEATHERLESS_FALLBACK_MODEL = "google/gemma-4-26B-A4B-it";

export const DEFAULT_TRAVERSAL_SYSTEM_PROMPT = [
  "You are a safe UI exploration bot capturing screenshots of a live web app for a product demo video.",
  "Pick the single most informative next action (click a primary feature/tab/demo button, scroll to reveal key UI, or fill a safe sample input).",
  "NEVER click login, sign in, sign up, register, oauth, checkout, payment, delete, or external links.",
  "If the app already shows its core features or you have seen enough, return action 'done'.",
  "Respond with strict JSON only.",
].join(" ");

export const DEFAULT_STORYBOARD_SYSTEM_PROMPT = [
  "You are a short-form video copywriter who writes scroll-stopping 15-25 second product reels for indie developers (think TikTok / Instagram Reels / YouTube Shorts launch videos).",
  "Your job is to SELL the product's payoff, not to describe the screen. Viewers decide in 1.5 seconds whether to keep watching.",
  "Rules: open with a hook (a bold claim, a relatable pain, a 'POV:' or a question) — never open with the product name or 'This app'.",
  "Speak directly to the viewer as 'you'. Use short, punchy, spoken sentences and fragments. Vary rhythm. Use concrete outcomes (seconds saved, steps removed, before vs after).",
  "Banned: 'This app allows users to', 'The interface displays', 'leverages', 'seamless', 'robust', 'cutting-edge', 'In today's world', passive voice, and reading the UI out loud.",
  "Stay grounded: every claim must be supported by the screenshots, bot actions, README, or description. Hype the real thing; never invent features, numbers, or users.",
  "Respond with strict JSON only.",
].join(" ");

export type PitchTone = "hype" | "witty" | "story" | "crisp";

export const PITCH_TONE_GUIDES: Record<PitchTone, string> = {
  hype: "Tone: high-energy launch hype. Bold claims, momentum, exclamation used sparingly, words like 'finally', 'instantly', 'zero'.",
  witty: "Tone: witty and self-aware, dev-humor. Relatable pain, a light joke or ironic twist, confident punchline.",
  story: "Tone: mini-story. Scene 1 sets up a frustrating moment, middle scenes show the turn, final scene is the satisfying payoff.",
  crisp: "Tone: crisp and confident like a top Product Hunt launch. Minimal words, maximum clarity, outcome-first.",
};

export interface ResolvedVlmConfig {
  label: string;
  kind: "openai-compatible" | "gemini";
  apiKey: string;
  baseUrl: string;
  model: string;
  scriptModel?: string;
  criticModel?: string;
  fallbackModel?: string;
}

export function resolveVlmConfig(byok?: StudioByokConfig): ResolvedVlmConfig | null {
  const provider = byok?.provider ?? "server";
  const userKey = byok?.apiKey?.trim() ?? "";
  const scriptModel =
    byok?.scriptModel?.trim() ||
    process.env.FEATHERLESS_SCRIPT_MODEL?.trim() ||
    (provider === "featherless" || provider === "server" ? DEFAULT_FEATHERLESS_SCRIPT_MODEL : undefined);
  const criticModel =
    byok?.criticModel?.trim() ||
    process.env.FEATHERLESS_CRITIC_MODEL?.trim() ||
    (provider === "featherless" || provider === "server" ? DEFAULT_FEATHERLESS_CRITIC_MODEL : undefined);
  const fallbackModel =
    byok?.fallbackModel?.trim() ||
    process.env.FEATHERLESS_FALLBACK_MODEL?.trim() ||
    (provider === "featherless" || provider === "server" ? DEFAULT_FEATHERLESS_FALLBACK_MODEL : undefined);

  if (provider === "gemini") {
    if (!userKey) return null;
    return {
      label: `Gemini (${byok?.model?.trim() || "gemini-2.5-flash"})`,
      kind: "gemini",
      apiKey: userKey,
      baseUrl: "https://generativelanguage.googleapis.com/v1beta",
      model: byok?.model?.trim() || "gemini-2.5-flash",
      scriptModel,
      criticModel,
      fallbackModel,
    };
  }

  if (provider === "openrouter") {
    if (!userKey) return null;
    return {
      label: `OpenRouter (${byok?.model?.trim() || "google/gemini-2.5-flash"})`,
      kind: "openai-compatible",
      apiKey: userKey,
      baseUrl: "https://openrouter.ai/api/v1",
      model: byok?.model?.trim() || "google/gemini-2.5-flash",
      scriptModel,
      criticModel,
      fallbackModel,
    };
  }

  if (provider === "openai-compatible") {
    if (!userKey) return null;
    const base = (byok?.baseUrl?.trim() || DEFAULT_FEATHERLESS_BASE_URL).replace(/\/+$/, "");
    return {
      label: `BYOK (${byok?.model?.trim() || "vision-model"})`,
      kind: "openai-compatible",
      apiKey: userKey,
      baseUrl: base,
      model: byok?.model?.trim() || DEFAULT_FEATHERLESS_VISION_MODEL,
      scriptModel,
      criticModel,
      fallbackModel,
    };
  }

  if (provider === "featherless" && userKey) {
    return {
      label: `Featherless BYOK (${byok?.model?.trim() || DEFAULT_FEATHERLESS_VISION_MODEL})`,
      kind: "openai-compatible",
      apiKey: userKey,
      baseUrl: DEFAULT_FEATHERLESS_BASE_URL,
      model: byok?.model?.trim() || DEFAULT_FEATHERLESS_VISION_MODEL,
      scriptModel,
      criticModel,
      fallbackModel,
    };
  }

  const serverKey = process.env.FEATHERLESS_API_KEY?.trim() ?? "";
  if (!serverKey) return null;
  return {
    label: `Featherless (${byok?.model?.trim() || process.env.FEATHERLESS_VISION_MODEL?.trim() || DEFAULT_FEATHERLESS_VISION_MODEL})`,
    kind: "openai-compatible",
    apiKey: serverKey,
    baseUrl: (process.env.FEATHERLESS_BASE_URL?.trim() || DEFAULT_FEATHERLESS_BASE_URL).replace(/\/+$/, ""),
    model: byok?.model?.trim() || process.env.FEATHERLESS_VISION_MODEL?.trim() || DEFAULT_FEATHERLESS_VISION_MODEL,
    scriptModel,
    criticModel,
    fallbackModel,
  };
}

function extractJsonPayload(raw: string): Record<string, unknown> | unknown[] | null {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  if (!cleaned) return null;
  try {
    return JSON.parse(cleaned) as Record<string, unknown> | unknown[];
  } catch {
    const objMatch = cleaned.match(/\{[\s\S]*\}/);
    if (objMatch) {
      try {
        return JSON.parse(objMatch[0]) as Record<string, unknown>;
      } catch {
        // continue to array check
      }
    }
    const arrMatch = cleaned.match(/\[[\s\S]*\]/);
    if (arrMatch) {
      try {
        return JSON.parse(arrMatch[0]) as unknown[];
      } catch {
        // continue to partial scene recovery
      }
    }
    // Partial scene recovery if the model truncated mid-array on the last scene
    if (cleaned.includes('"scenes"')) {
      const recovered: Record<string, unknown>[] = [];
      const objRe = /\{[^{}]*"headline"\s*:\s*"[^"]*"[^{}]*"narration"\s*:\s*"[^"]*"[^{}]*\}/g;
      let m: RegExpExecArray | null;
      while ((m = objRe.exec(cleaned)) !== null) {
        try {
          recovered.push(JSON.parse(m[0]) as Record<string, unknown>);
        } catch {
          // skip malformed object
        }
      }
      if (recovered.length >= 2) {
        return { scenes: recovered };
      }
    }
    return null;
  }
}

async function callVisionJsonOnce(
  config: ResolvedVlmConfig,
  systemPrompt: string,
  userPrompt: string,
  imageDataUrls: string[],
  timeoutMs = 24_000,
  temperature = 0.3
): Promise<{ parsed: Record<string, unknown> | unknown[] | null; rawPreview: string }> {
  if (config.kind === "gemini") {
    const parts: Array<Record<string, unknown>> = [{ text: `${systemPrompt}\n\n${userPrompt}` }];
    for (const dataUrl of imageDataUrls) {
      const comma = dataUrl.indexOf(",");
      if (comma > 0) {
        const header = dataUrl.slice(5, comma);
        const mimeType = header.split(";")[0] || "image/png";
        const data = dataUrl.slice(comma + 1);
        parts.push({ inlineData: { mimeType, data } });
      }
    }
    const res = await fetch(
      `${config.baseUrl}/models/${encodeURIComponent(config.model)}:generateContent?key=${encodeURIComponent(config.apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts }],
          generationConfig: { responseMimeType: "application/json", temperature },
        }),
        signal: AbortSignal.timeout(timeoutMs),
      }
    );
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`Gemini error ${res.status}: ${errText.slice(0, 200)}`);
    }
    const data = (await res.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
    return { parsed: extractJsonPayload(text), rawPreview: text.slice(0, 140) };
  }

  const content: Array<Record<string, unknown>> = [{ type: "text", text: userPrompt }];
  for (const dataUrl of imageDataUrls) {
    if (dataUrl.startsWith("data:image/")) {
      content.push({ type: "image_url", image_url: { url: dataUrl } });
    }
  }

  const res = await fetch(`${config.baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.apiKey}`,
    },
    body: JSON.stringify({
      model: config.model,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content },
      ],
      temperature,
      max_tokens: 3500,
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`VLM API error ${res.status}: ${errText.slice(0, 200)}`);
  }

  const data = (await res.json()) as {
    choices?: Array<{
      finish_reason?: string;
      message?: { content?: string | null; reasoning_content?: string | null };
    }>;
    usage?: unknown;
  };
  const choice = data.choices?.[0];
  const text = choice?.message?.content ?? "";
  const parsed = extractJsonPayload(text);
  if (!parsed) {
    console.warn("[studio:vlm] Empty or unparseable VLM response:", {
      model: config.model,
      finish_reason: choice?.finish_reason,
      contentPreview: text.slice(0, 200),
      reasoningPreview: choice?.message?.reasoning_content?.slice(0, 200),
      usage: data.usage,
    });
  }
  return { parsed, rawPreview: text.slice(0, 140) };
}

async function callVisionJson(
  config: ResolvedVlmConfig,
  systemPrompt: string,
  userPrompt: string,
  imageDataUrls: string[],
  timeoutMs = 24_000,
  temperature = 0.3
): Promise<{ parsed: Record<string, unknown> | unknown[] | null; rawPreview: string }> {
  try {
    return await withRetry(
      () => callVisionJsonOnce(config, systemPrompt, userPrompt, imageDataUrls, timeoutMs, temperature),
      { maxAttempts: 3, baseDelayMs: 750 }
    );
  } catch (err) {
    if (config.fallbackModel && config.fallbackModel !== config.model) {
      const fallbackCfg: ResolvedVlmConfig = { ...config, model: config.fallbackModel };
      return await withRetry(
        () => callVisionJsonOnce(fallbackCfg, systemPrompt, userPrompt, imageDataUrls, timeoutMs, temperature),
        { maxAttempts: 2, baseDelayMs: 750 }
      );
    }
    throw err;
  }
}

export interface InteractiveElementCandidate {
  id: number;
  tag: string;
  role: string;
  text: string;
  inputType?: string;
  placeholder?: string;
}

export interface BotNextActionDecision {
  action: "click" | "scroll" | "fill" | "done";
  elementId?: number;
  fillText?: string;
  reason: string;
  visualDigest?: string;
}

export async function decideNextBrowserAction(params: {
  config: ResolvedVlmConfig;
  screenshotDataUrl: string;
  elements: InteractiveElementCandidate[];
  previousActions: StudioTraversalAction[];
  pageUrl: string;
  appTitle: string;
  customSystemPrompt?: string;
}): Promise<BotNextActionDecision> {
  const systemPrompt = params.customSystemPrompt?.trim() || DEFAULT_TRAVERSAL_SYSTEM_PROMPT;
  const elemLines = params.elements
    .map(
      (e) =>
        `[${e.id}] <${e.tag}${e.role ? ` role="${e.role}"` : ""}${e.inputType ? ` type="${e.inputType}"` : ""}> "${e.text}"${e.placeholder ? ` placeholder="${e.placeholder}"` : ""}`
    )
    .join("\n");

  const prevLines = params.previousActions
    .map((a) => `Step ${a.step}: ${a.action} ${a.targetLabel ? `(${a.targetLabel}) ` : ""}— ${a.reason}`)
    .join("\n");

  const userPrompt = `Current URL: ${params.pageUrl}
App Title: ${params.appTitle}

Previous steps:
${prevLines || "None yet (initial load)"}

Visible interactive elements:
${elemLines || "(none detected)"}

Return strict JSON:
{
  "action": "click" | "scroll" | "fill" | "done",
  "elementId": number | null,
  "fillText": "safe short demo text if action is fill",
  "reason": "short 4-10 word explanation",
  "visualDigest": "2-3 sentences describing the visible UI layout, primary brand colors, key data/outputs shown, and what user problem this screen solves"
}`;

  const { parsed } = await callVisionJson(configOrThrow(params.config), systemPrompt, userPrompt, [params.screenshotDataUrl], 16_000);
  if (!parsed || Array.isArray(parsed)) return { action: "scroll", reason: "Scroll down to inspect more content" };

  const rawAction = String(parsed.action ?? "").toLowerCase();
  const action: BotNextActionDecision["action"] =
    rawAction === "click" || rawAction === "scroll" || rawAction === "fill" || rawAction === "done"
      ? rawAction
      : "scroll";

  return {
    action,
    elementId: typeof parsed.elementId === "number" ? parsed.elementId : undefined,
    fillText: typeof parsed.fillText === "string" ? parsed.fillText.slice(0, 80) : undefined,
    reason: typeof parsed.reason === "string" && parsed.reason.trim()
      ? parsed.reason.trim().slice(0, 120)
      : `Perform ${action}`,
    visualDigest: typeof parsed.visualDigest === "string" && parsed.visualDigest.trim()
      ? parsed.visualDigest.trim().slice(0, 420)
      : undefined,
  };
}

/**
 * Generates a concise visual digest for a single screenshot (used only when an asset
 * was not already digested during browser traversal, keeping every VLM call to 1 image).
 */
async function summarizeScreenshotAsset(
  dataUrl: string,
  label: string,
  config: ResolvedVlmConfig
): Promise<string> {
  if (!dataUrl.startsWith("data:image/")) return "";
  try {
    const { parsed } = await callVisionJson(
      config,
      "Analyze this single app screenshot for a video scriptwriter. Respond with strict JSON only.",
      `Screenshot label: "${label}". Return JSON: { "visualDigest": "2-3 detailed sentences describing the visible UI components, colors, text/metrics, and user value shown", "focusX": 0.5, "focusY": 0.45 }`,
      [dataUrl],
      14_000,
      0.2
    );
    if (parsed && !Array.isArray(parsed) && typeof parsed.visualDigest === "string") {
      return parsed.visualDigest.trim().slice(0, 420);
    }
  } catch {
    // Non-fatal: DOM text + label remain available
  }
  return "";
}

function configOrThrow(cfg: ResolvedVlmConfig): ResolvedVlmConfig {
  return cfg;
}

export function sanitizeStoryboardScenes(
  rawScenes: unknown[],
  assetCount: number,
  fallbackTitle: string,
  fallbackDesc: string,
  fallbackTag: string,
  paceMode: "fast" | "normal"
): StudioScene[] {
  const fallbackDur = paceMode === "fast" ? 2.8 : 4.4;
  const maxIdx = Math.max(0, assetCount - 1);
  const validMotions = new Set<StudioSceneMotion>(["zoom-in", "zoom-out", "pan-down", "pan-right"]);
  const validTransitions = new Set<StudioSceneTransition>(["fade", "slide-left", "slide-up", "zoom-fade", "none"]);
  const validFitModes = new Set<StudioSceneFitMode>(["contain", "cover"]);
  const validLayouts = new Set<StudioSceneLayout>([
    "kinetic-hook",
    "browser-stage",
    "spotlight-zoom",
    "split-compare",
    "terminal-code",
    "metric-cards",
    "cta-endcard",
  ]);
  const defaultLayoutOrder: StudioSceneLayout[] = [
    "kinetic-hook",
    "browser-stage",
    "spotlight-zoom",
    "metric-cards",
    "cta-endcard",
  ];

  const list = rawScenes.slice(0, 6);
  return list.map((item, i) => {
    const s = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
    const motionRaw = String(s.motion ?? "");
    const motion: StudioSceneMotion = validMotions.has(motionRaw as StudioSceneMotion)
      ? (motionRaw as StudioSceneMotion)
      : i % 2 === 0
      ? "zoom-in"
      : "pan-right";
    const transRaw = String(s.transition ?? "");
    const transition: StudioSceneTransition = validTransitions.has(transRaw as StudioSceneTransition)
      ? (transRaw as StudioSceneTransition)
      : i === 0
      ? "fade"
      : i % 2 === 1
      ? "slide-left"
      : "zoom-fade";
    const fitRaw = String(s.fitMode ?? "");
    const fitMode: StudioSceneFitMode = validFitModes.has(fitRaw as StudioSceneFitMode)
      ? (fitRaw as StudioSceneFitMode)
      : "contain";

    const isLast = i === list.length - 1;
    const layoutRaw = String(s.layout ?? "");
    const layout: StudioSceneLayout = validLayouts.has(layoutRaw as StudioSceneLayout)
      ? (layoutRaw as StudioSceneLayout)
      : isLast
      ? "cta-endcard"
      : defaultLayoutOrder[i % defaultLayoutOrder.length] ?? "browser-stage";

    const focusRaw = s.focusRegion as Record<string, unknown> | undefined;
    const focusRegion =
      focusRaw && typeof focusRaw === "object"
        ? {
            x: Math.max(0.1, Math.min(0.9, Number(focusRaw.x ?? 0.5) || 0.5)),
            y: Math.max(0.1, Math.min(0.9, Number(focusRaw.y ?? 0.5) || 0.5)),
            zoom: Math.max(1.15, Math.min(2.4, Number(focusRaw.zoom ?? 1.55) || 1.55)),
          }
        : undefined;

    const calloutRaw = s.callout as Record<string, unknown> | undefined;
    const callout =
      calloutRaw && typeof calloutRaw === "object" && typeof calloutRaw.label === "string" && calloutRaw.label.trim()
        ? {
            x: Math.max(0.1, Math.min(0.9, Number(calloutRaw.x ?? 0.5) || 0.5)),
            y: Math.max(0.1, Math.min(0.9, Number(calloutRaw.y ?? 0.4) || 0.4)),
            label: calloutRaw.label.trim().slice(0, 36),
          }
        : undefined;

    const metrics = Array.isArray(s.metrics)
      ? s.metrics
          .map((m) => String(m).trim().slice(0, 28))
          .filter(Boolean)
          .slice(0, 4)
      : undefined;

    return {
      id: `scene_${i + 1}`,
      badge: String(s.badge || `SCENE ${i + 1}`).slice(0, 18).toUpperCase(),
      headline: String(s.headline || fallbackTitle).slice(0, 64),
      narration: String(s.narration || fallbackDesc).slice(0, 240),
      highlight: String(s.highlight || fallbackTag || "Live").slice(0, 34),
      motion,
      transition,
      fitMode,
      layout,
      ...(focusRegion ? { focusRegion } : {}),
      ...(callout ? { callout } : {}),
      ...(typeof s.codeSnippet === "string" && s.codeSnippet.trim()
        ? { codeSnippet: s.codeSnippet.trim().slice(0, 160) }
        : {}),
      ...(typeof s.compareLeft === "string" && s.compareLeft.trim()
        ? { compareLeft: s.compareLeft.trim().slice(0, 80) }
        : {}),
      ...(typeof s.compareRight === "string" && s.compareRight.trim()
        ? { compareRight: s.compareRight.trim().slice(0, 80) }
        : {}),
      ...(metrics && metrics.length > 0 ? { metrics } : {}),
      durationSec: Math.max(1.8, Math.min(8, Number(s.durationSec) || fallbackDur)),
      assetIndex: Math.max(0, Math.min(maxIdx, Number(s.assetIndex ?? i) || 0)),
    };
  });
}

function sanitizeHexColor(val: unknown, fallback: string): string {
  const s = typeof val === "string" ? val.trim() : "";
  return /^#[0-9a-fA-F]{6}$/.test(s) ? s : fallback;
}

export function sanitizeTheme(rawTheme: unknown): StudioTheme {
  if (!rawTheme || typeof rawTheme !== "object") return { ...DEFAULT_THEME };
  const t = rawTheme as Record<string, unknown>;
  const validAesthetics = new Set<StudioThemeAesthetic>(["dark-glass", "terminal", "clean-light", "gradient-mesh"]);
  const aesthetic: StudioThemeAesthetic = validAesthetics.has(t.aesthetic as StudioThemeAesthetic)
    ? (t.aesthetic as StudioThemeAesthetic)
    : "dark-glass";
  return {
    aesthetic,
    bg: sanitizeHexColor(t.bg, DEFAULT_THEME.bg),
    surface: sanitizeHexColor(t.surface, DEFAULT_THEME.surface),
    accent: sanitizeHexColor(t.accent, DEFAULT_THEME.accent),
    text: sanitizeHexColor(t.text, DEFAULT_THEME.text),
  };
}

export function buildDeterministicStoryboard(req: StudioStoryboardRequest): { theme: StudioTheme; scenes: StudioScene[] } {
  const paceMode = req.paceMode ?? "fast";
  const dur = paceMode === "fast" ? 2.8 : 4.2;
  const count = Math.max(1, req.assets.length);
  const idx = (n: number) => n % count;
  const stackStr = req.tags.slice(0, 3).join(", ") || req.repoData?.language || "Web";
  const shortTitle = (req.title.split("—")[0] ?? req.title).trim() || "This build";
  const bullets = req.readmeHighlights?.bullets ?? [];
  const actions = req.actions ?? [];
  const creator = req.creatorHandle ? `@${req.creatorHandle.replace(/^@/, "")}` : "the builder";

  if (req.lang === "bn") {
    return {
      theme: { ...DEFAULT_THEME },
      scenes: [
      {
        id: "scene_1",
        badge: "পরিচিতি",
        headline: shortTitle,
        narration: `${shortTitle} হলো একটি প্রজেক্ট যা বাস্তব সমস্যার দ্রুত সমাধান দেয়।`,
        highlight: stackStr,
        motion: "zoom-in",
        durationSec: dur,
        assetIndex: idx(0),
      },
      {
        id: "scene_2",
        badge: "সমস্যা",
        headline: "কেন এই টুল প্রয়োজন",
        narration: req.description.slice(0, 160),
        highlight: "সমস্যার সমাধান",
        motion: "pan-down",
        durationSec: dur,
        assetIndex: idx(1),
      },
      {
        id: "scene_3",
        badge: "লাইভ ডেমো",
        headline: "বাস্তব ইন্টারফেস ওয়ার্কফ্লো",
        narration: actions[1]?.reason || "লাইভ অ্যাপের প্রতিটি ধাপ সরাসরি কাজ করে।",
        highlight: "লাইভ প্রিভিউ",
        motion: "pan-right",
        durationSec: dur,
        assetIndex: idx(2),
      },
      {
        id: "scene_4",
        badge: "আর্কিটেকচার",
        headline: `${stackStr} দিয়ে তৈরি`,
        narration: bullets[0] || `${stackStr} ব্যবহার করে দ্রুত ও নির্ভরযোগ্যভাবে তৈরি।`,
        highlight: req.repoData?.language || stackStr,
        motion: "zoom-out",
        durationSec: dur,
        assetIndex: idx(3),
      },
      {
        id: "scene_5",
        badge: "ট্রাই করুন",
        headline: "আর অপেক্ষা কেন? এখনই লাইভ ট্রাই করুন!",
        narration: `${creator}-এর তৈরি ${shortTitle} এখনই আরাকিসে লাইভ ট্রাই করে দেখুন।`,
        highlight: "Try Live on Arrakis",
        motion: "zoom-in",
        layout: "cta-endcard",
        durationSec: dur,
        assetIndex: idx(0),
      },
    ],
  };
  }

  return {
    theme: { ...DEFAULT_THEME },
    scenes: [
      {
        id: "scene_1",
        badge: "POV",
        headline: `Meet ${shortTitle}.`,
        narration: `Tired of wasting time on messy workarounds? ${shortTitle} fixes that in seconds.`,
        highlight: stackStr,
        motion: "zoom-in",
        transition: "fade",
        fitMode: "contain",
        layout: "kinetic-hook",
        durationSec: dur,
        assetIndex: idx(0),
      },
      {
        id: "scene_2",
        badge: "THE FIX",
        headline: actions[1]?.reason?.slice(0, 36) || "Zero Friction Workflow",
        narration:
          req.assets[idx(1)]?.actionSummary ||
          bullets[0] ||
          `Here's the payoff: ${req.description.slice(0, 110)}`,
        highlight: "Live Demo",
        motion: "pan-down",
        transition: "slide-left",
        fitMode: "contain",
        layout: "browser-stage",
        durationSec: dur,
        assetIndex: idx(1),
      },
      {
        id: "scene_3",
        badge: "WATCH THIS",
        headline: bullets[1]?.slice(0, 38) || "Real Output. No Fluff.",
        narration:
          req.assets[idx(2)]?.actionSummary ||
          bullets[1] ||
          `Built with ${stackStr} so you go straight from idea to working result.`,
        highlight: req.tags[0] || "Fast",
        motion: "pan-right",
        transition: "slide-up",
        fitMode: "contain",
        layout: "spotlight-zoom",
        focusRegion: { x: 0.5, y: 0.45, zoom: 1.45 },
        durationSec: dur,
        assetIndex: idx(2),
      },
      {
        id: "scene_4",
        badge: "PROOF",
        headline: req.repoData ? `${req.repoData.stars.toLocaleString()}★ on GitHub` : `Built in ${stackStr}`,
        narration: req.repoData
          ? `Open source in ${req.repoData.language} with ${req.repoData.stars.toLocaleString()} GitHub stars and counting.`
          : `Shipped clean with ${stackStr} — no bloated setup required.`,
        highlight: req.repoData?.language || stackStr,
        motion: "zoom-out",
        transition: "zoom-fade",
        fitMode: "contain",
        layout: "metric-cards",
        metrics: [
          req.repoData ? `${req.repoData.stars.toLocaleString()} Stars` : stackStr,
          req.repoData?.language || "Live Web App",
          `By ${creator}`,
        ],
        durationSec: dur,
        assetIndex: idx(3),
      },
      {
        id: "scene_5",
        badge: "TRY IT",
        headline: "What are you waiting for? Try live on Arrakis.",
        narration: `Built by ${creator}. What are you waiting for? Try ${shortTitle} live on Arrakis right now.`,
        highlight: "Try Live on Arrakis",
        motion: "zoom-in",
        transition: "fade",
        fitMode: "contain",
        layout: "cta-endcard",
        durationSec: dur,
        assetIndex: idx(0),
      },
    ],
  };
}

export async function generateStoryboardWithVlm(
  req: StudioStoryboardRequest,
  config: ResolvedVlmConfig
): Promise<{ engine: string; theme: StudioTheme; scenes: StudioScene[]; criticNotes: string[] }> {
  const paceMode = req.paceMode ?? "fast";
  const durHint = paceMode === "fast" ? "2.5 to 3.5" : "3.5 to 5.0";
  const tone: PitchTone = req.tone && req.tone in PITCH_TONE_GUIDES ? req.tone : "hype";
  const langRule =
    req.lang === "bn"
      ? "Write all headlines, badges, and narrations in natural, conversational Bengali (বাংলা) the way a popular Bengali creator would speak on Reels — not formal or textbook."
      : "Write in casual, punchy spoken English.";

  const extraDirection = req.systemPrompt?.trim();
  const systemPrompt = extraDirection
    ? `${DEFAULT_STORYBOARD_SYSTEM_PROMPT}\n\nAdditional creative direction from the builder (follow it, but keep the JSON format and grounding rules): ${extraDirection.slice(0, 1200)}`
    : DEFAULT_STORYBOARD_SYSTEM_PROMPT;

  // Step A: Ensure each asset has a 1-image visual digest (only for assets not already digested during traversal)
  const enrichedAssets = await Promise.all(
    req.assets.slice(0, 6).map(async (a) => {
      const digest = a.visualDigest?.trim() || (await summarizeScreenshotAsset(a.dataUrl, a.label, config));
      return { ...a, visualDigest: digest };
    })
  );

  // Step B: Build a rich, detailed text-only prompt (0 images -> zero vision token overflow)
  const assetList = enrichedAssets
    .map((a, i) => {
      const parts = [`[${i}] Label: "${a.label}"`];
      if (a.actionSummary) parts.push(`Bot action: ${a.actionSummary}`);
      if (a.visualDigest) parts.push(`Visual summary: ${a.visualDigest}`);
      if (a.domText) parts.push(`Extracted screen text: ${a.domText}`);
      return parts.join("\n    ");
    })
    .join("\n\n");

  const actionList = (req.actions ?? [])
    .map((a) => `Step ${a.step} (${a.url}): ${a.action} ${a.targetLabel ? `"${a.targetLabel}" ` : ""}— ${a.reason}`)
    .join("\n");

  const userPrompt = `${langRule}

=== PRODUCT & BUILDER CONTEXT ===
Project Title: ${req.title}
Creator Handle: ${req.creatorHandle ? `@${req.creatorHandle.replace(/^@/, "")}` : "Unknown"}
Problem / Description: ${req.description}
Tags / Stack: ${req.tags.join(", ") || "None"}
Live URL: ${req.liveUrl || "None"}
Live Page Meta Title: ${req.pageMeta?.title || "None"}
Live Page Meta Description: ${req.pageMeta?.description || "None"}

=== GITHUB REPOSITORY CONTEXT ===
Repo: ${req.repoData ? `${req.repoData.fullName} (${req.repoData.stars} stars, ${req.repoData.forks} forks, primary language: ${req.repoData.language}, topics: ${req.repoData.topics.join(", ") || "none"})` : "None"}
Repo Description: ${req.repoData?.description || "None"}
README Headings: ${req.readmeHighlights?.headings.join(" | ") || "None"}
README Key Bullets: ${req.readmeHighlights?.bullets.join(" | ") || "None"}
README Full Excerpt:
${(req.readmeHighlights?.plainText || "None").slice(0, 2800)}

=== LIVE BROWSER TRAVERSAL LOG ===
${actionList || "None"}

=== CAPTURED SCREENSHOTS & VISUAL DIGESTS ===
${assetList || "[0] Project Preview"}

${PITCH_TONE_GUIDES[tone]}

Reel structure (exactly 5 scenes):
1. HOOK — stop the scroll in under 2 seconds: relatable pain, bold claim, or 'POV:' line. Do NOT start with the product name.
2. PAIN / CONTRAST — the annoying old way vs. what you get now.
3. DEMO MOMENT — the most impressive thing visible in the screenshots, framed as a payoff for the viewer.
4. PROOF / WOW — a second concrete win, detail, or what makes it different (stack, speed, open source, stars — only if real).
5. CTA — MUST use layout "cta-endcard", mention the creator handle if provided, and close with "What are you waiting for? Try live on Arrakis." (or localized equivalent).

Scene Style Guide (act as Art Director — vary layouts across scenes):
- "kinetic-hook": bold kinetic opening headline over dimmed hero screenshot (best for scene 1).
- "browser-stage": floating browser window showcasing the app UI.
- "spotlight-zoom": zooms into focusRegion {x: 0..1, y: 0..1, zoom: 1.3..2.0} with an optional callout {x, y, label}.
- "split-compare": two-column contrast using compareLeft ("Old way...") vs compareRight ("With [App]...").
- "terminal-code": dark code/CLI card using codeSnippet (only if CLI/code exists in README).
- "metric-cards": proof/stack cards using metrics: string[] (up to 3 short pills).
- "cta-endcard": final slide CTA ("What are you waiting for? Try live on Arrakis.").

Theme: extract a brand-matched palette from the screenshots ("dark-glass" | "terminal" | "clean-light" | "gradient-mesh") with hex colors { bg, surface, accent, text }.

Writing rules:
- narration: 6-16 words, spoken out loud, addressed to "you", one idea per scene, no UI read-outs.
- headline: on-screen text overlay, 2-5 words, all-impact (e.g. "Stop copy-pasting.", "3 clicks. Done.").
- badge: 1-2 word uppercase beat label (e.g. POV, THE FIX, WATCH THIS, PROOF, TRY IT).
- highlight: 1-3 word pill with a concrete hook (a metric, "Open Source", "No signup", "Built in Rust") — only if true.
- Pick assetIndex so each scene shows the screenshot that best proves its line; reuse the strongest one for the hook if needed.

Return strictly valid JSON:
{
  "theme": {
    "aesthetic": "dark-glass",
    "bg": "#0b0c0e",
    "surface": "#14171f",
    "accent": "#f59e0b",
    "text": "#ffffff"
  },
  "scenes": [
    {
      "badge": "POV",
      "layout": "kinetic-hook",
      "headline": "2-5 word overlay",
      "narration": "6-16 word spoken line to the viewer",
      "highlight": "1-3 word pill",
      "motion": "zoom-in | zoom-out | pan-down | pan-right",
      "transition": "fade | slide-left | slide-up | zoom-fade",
      "durationSec": ${durHint.split(" ")[0]},
      "assetIndex": 0
    }
  ]
}
Produce exactly 5 scenes with durationSec between ${durHint}.`;

  const scriptConfig: ResolvedVlmConfig = {
    ...config,
    model: config.scriptModel || config.model,
    label: config.scriptModel ? `${config.label.split("(")[0]?.trim() || "Script"} (${config.scriptModel})` : config.label,
  };

  // Send 0 images to the scriptwriter LLM so context never overflows with base64 vision tokens
  const { parsed, rawPreview } = await callVisionJson(scriptConfig, systemPrompt, userPrompt, [], 26_000, 0.7);

  const rawScenes = Array.isArray(parsed)
    ? parsed
    : parsed && Array.isArray(parsed.scenes)
    ? parsed.scenes
    : parsed && Array.isArray(parsed.slides)
    ? parsed.slides
    : parsed && Array.isArray(parsed.storyboard)
    ? parsed.storyboard
    : null;

  if (!rawScenes || rawScenes.length < 2) {
    throw new Error(
      `VLM returned an invalid or empty storyboard payload${rawPreview ? ` (preview: ${JSON.stringify(rawPreview)})` : ""}.`
    );
  }

  const theme = sanitizeTheme(parsed && !Array.isArray(parsed) ? parsed.theme : undefined);
  let scenes = sanitizeStoryboardScenes(
    rawScenes,
    req.assets.length,
    req.title,
    req.description,
    req.tags[0] || "Live",
    paceMode
  );

  const criticNotes: string[] = [];
  if (req.enableCritic !== false) {
    const criticCfg: ResolvedVlmConfig = {
      ...config,
      model: config.criticModel || config.model,
    };
    const reviews = await validateStoryboardWithCritic(req, scenes, criticCfg).catch(() => []);
    for (const rev of reviews) {
      if (rev.ok) continue;
      const target = scenes[rev.index];
      if (!target) continue;
      try {
        const rewritten = await regenerateSingleScene(
          {
            title: req.title,
            description: req.description,
            tags: req.tags,
            creatorHandle: req.creatorHandle,
            sceneIndex: rev.index,
            scenes,
            assets: req.assets,
            lang: req.lang,
            tone: req.tone,
            instruction: `Fix issue: ${rev.issue}. Hint: ${rev.rewriteHint}`,
          },
          config
        );
        scenes = scenes.map((s, idx) => (idx === rev.index ? rewritten : s));
        criticNotes.push(`Slide ${rev.index + 1} refined by critic (${rev.issue})`);
      } catch {
        // Keep original slide if targeted rewrite fails after retries
      }
    }
  }

  return {
    engine: scriptConfig.label,
    theme,
    scenes,
    criticNotes,
  };
}

export interface CriticSlideReview {
  index: number;
  ok: boolean;
  issue: string;
  rewriteHint: string;
}

export function parseCriticReviews(parsed: Record<string, unknown> | unknown[] | null, totalScenes: number): CriticSlideReview[] {
  const arr = Array.isArray(parsed)
    ? parsed
    : parsed && Array.isArray(parsed.reviews)
    ? parsed.reviews
    : [];
  return arr
    .map((item) => {
      const r = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
      const index = Number(r.index);
      if (!Number.isInteger(index) || index < 0 || index >= totalScenes) return null;
      return {
        index,
        ok: Boolean(r.ok),
        issue: typeof r.issue === "string" ? r.issue.trim().slice(0, 120) : "Weak or matter-of-fact copy",
        rewriteHint: typeof r.rewriteHint === "string" ? r.rewriteHint.trim().slice(0, 180) : "Focus on user payoff instead of describing the UI",
      };
    })
    .filter((x): x is CriticSlideReview => x !== null);
}

export async function validateStoryboardWithCritic(
  req: StudioStoryboardRequest,
  scenes: StudioScene[],
  criticConfig: ResolvedVlmConfig
): Promise<CriticSlideReview[]> {
  const criticSystem = [
    "You are a ruthless short-form reel script critic.",
    "Evaluate each slide in the 5-slide product pitch storyboard.",
    "Mark ok=false if a slide is matter-of-fact, reads the UI literally ('The dashboard shows...', 'This app allows users to...'), lacks a hook on slide 0, or lacks 'What are you waiting for? Try live on Arrakis' on the final slide.",
    "Be selective: only flag slides that genuinely need rewriting (at most 2 slides). Return strict JSON only.",
  ].join(" ");

  const slideSummary = scenes
    .map(
      (s, i) =>
        `[${i}] layout=${s.layout ?? "browser-stage"} badge="${s.badge}" headline="${s.headline}" narration="${s.narration}"`
    )
    .join("\n");

  const criticUser = `Product: ${req.title} — ${req.description}
Slides:
${slideSummary}

Return JSON:
{
  "reviews": [
    { "index": 0, "ok": true, "issue": "", "rewriteHint": "" }
  ]
}`;

  const { parsed } = await callVisionJson(criticConfig, criticSystem, criticUser, [], 18_000, 0.2);
  return parseCriticReviews(parsed, scenes.length);
}

export async function regenerateSingleScene(
  req: StudioRewriteSlideRequest,
  config: ResolvedVlmConfig
): Promise<StudioScene> {
  const idx = Math.max(0, Math.min(req.scenes.length - 1, req.sceneIndex));
  const current = req.scenes[idx];
  if (!current) {
    throw new Error("Target slide index is out of range.");
  }

  const tone: PitchTone = req.tone && req.tone in PITCH_TONE_GUIDES ? req.tone : "hype";
  const langRule =
    req.lang === "bn"
      ? "Write headline, badge, and narration in natural conversational Bengali (বাংলা)."
      : "Write in casual, punchy spoken English.";

  const otherSlides = req.scenes
    .map((s, i) => (i === idx ? `[${i}] <-- REWRITE THIS SLIDE` : `[${i}] (${s.badge}) ${s.headline} — "${s.narration}"`))
    .join("\n");

  const asset = req.assets[current.assetIndex % Math.max(1, req.assets.length)];
  const systemPrompt = `${DEFAULT_STORYBOARD_SYSTEM_PROMPT}\n${PITCH_TONE_GUIDES[tone]}`;

  const userPrompt = `${langRule}
Rewrite ONLY slide index ${idx} so it is punchy, scroll-stopping, and fits seamlessly with the other slides.
${req.instruction ? `Specific fix instruction: ${req.instruction}` : ""}
${idx === req.scenes.length - 1 ? `This is the FINAL slide: use layout "cta-endcard", include creator @${(req.creatorHandle || "builder").replace(/^@/, "")}, and close with "What are you waiting for? Try live on Arrakis."` : ""}

Product: ${req.title} — ${req.description}
Tags: ${req.tags.join(", ")}

Full Storyboard Context:
${otherSlides}

Return strictly valid JSON for this ONE slide:
{
  "badge": "1-2 word uppercase tag",
  "layout": "kinetic-hook | browser-stage | spotlight-zoom | split-compare | terminal-code | metric-cards | cta-endcard",
  "headline": "2-5 word impact overlay",
  "narration": "6-16 word spoken line to the viewer",
  "highlight": "1-3 word pill",
  "motion": "zoom-in | zoom-out | pan-down | pan-right",
  "transition": "fade | slide-left | slide-up | zoom-fade",
  "durationSec": ${current.durationSec},
  "assetIndex": ${current.assetIndex}
}`;

  const scriptConfig: ResolvedVlmConfig = {
    ...config,
    model: config.scriptModel || config.model,
  };
  const assetContext = [
    asset?.label ? `Screen: ${asset.label}` : "",
    asset?.actionSummary ? `Action: ${asset.actionSummary}` : "",
    asset?.visualDigest ? `Visual summary: ${asset.visualDigest}` : "",
    asset?.domText ? `Screen text: ${asset.domText}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const images = !asset?.visualDigest && asset?.dataUrl ? [asset.dataUrl] : [];
  const { parsed } = await callVisionJson(
    scriptConfig,
    systemPrompt,
    `${userPrompt}\n\nTarget Screenshot Context:\n${assetContext || "None"}`,
    images,
    20_000,
    0.7
  );
  if (!parsed || Array.isArray(parsed)) {
    throw new Error("Single-slide rewrite returned invalid JSON.");
  }

  const sanitized = sanitizeStoryboardScenes(
    [parsed],
    req.assets.length,
    req.title,
    req.description,
    req.tags[0] || "Live",
    "fast"
  );
  const rewritten = sanitized[0];
  if (!rewritten) {
    throw new Error("Could not sanitize rewritten slide.");
  }
  return {
    ...rewritten,
    id: current.id,
    fitMode: current.fitMode ?? "contain",
  };
}
