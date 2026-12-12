import type {
  StudioByokConfig,
  StudioScene,
  StudioSceneFitMode,
  StudioSceneMotion,
  StudioSceneTransition,
  StudioStoryboardRequest,
  StudioTraversalAction,
} from "@arrakis/contracts";

export const DEFAULT_FEATHERLESS_BASE_URL = "https://api.featherless.ai/v1";
export const DEFAULT_FEATHERLESS_VISION_MODEL = "google/gemma-3-27b-it";

export const DEFAULT_TRAVERSAL_SYSTEM_PROMPT = [
  "You are a safe UI exploration bot capturing screenshots of a live web app for a product demo video.",
  "Pick the single most informative next action (click a primary feature/tab/demo button, scroll to reveal key UI, or fill a safe sample input).",
  "NEVER click login, sign in, sign up, register, oauth, checkout, payment, delete, or external links.",
  "If the app already shows its core features or you have seen enough, return action 'done'.",
  "Respond with strict JSON only.",
].join(" ");

export const DEFAULT_STORYBOARD_SYSTEM_PROMPT = [
  "You are creating a grounded 5-scene product pitch video storyboard from REAL captured app screenshots, browser traversal actions, and repository context.",
  "Never invent features not supported by the screenshots or context.",
  "Write crisp, builder-authentic narration that describes what is actually visible in each selected screenshot.",
  "Respond with strict JSON only.",
].join(" ");

export interface ResolvedVlmConfig {
  label: string;
  kind: "openai-compatible" | "gemini";
  apiKey: string;
  baseUrl: string;
  model: string;
}

export function resolveVlmConfig(byok?: StudioByokConfig): ResolvedVlmConfig | null {
  const provider = byok?.provider ?? "server";
  const userKey = byok?.apiKey?.trim() ?? "";

  if (provider === "gemini") {
    if (!userKey) return null;
    return {
      label: `Gemini (${byok?.model?.trim() || "gemini-2.5-flash"})`,
      kind: "gemini",
      apiKey: userKey,
      baseUrl: "https://generativelanguage.googleapis.com/v1beta",
      model: byok?.model?.trim() || "gemini-2.5-flash",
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
    };
  }

  if (provider === "featherless" && userKey) {
    return {
      label: `Featherless BYOK (${byok?.model?.trim() || DEFAULT_FEATHERLESS_VISION_MODEL})`,
      kind: "openai-compatible",
      apiKey: userKey,
      baseUrl: DEFAULT_FEATHERLESS_BASE_URL,
      model: byok?.model?.trim() || DEFAULT_FEATHERLESS_VISION_MODEL,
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
        return null;
      }
    }
    return null;
  }
}

async function callVisionJson(
  config: ResolvedVlmConfig,
  systemPrompt: string,
  userPrompt: string,
  imageDataUrls: string[],
  timeoutMs = 24_000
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
          generationConfig: { responseMimeType: "application/json", temperature: 0.3 },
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
      temperature: 0.3,
      max_tokens: 2000,
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`VLM API error ${res.status}: ${errText.slice(0, 200)}`);
  }

  const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
  const text = data.choices?.[0]?.message?.content ?? "";
  return { parsed: extractJsonPayload(text), rawPreview: text.slice(0, 140) };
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
  "reason": "short 4-10 word explanation"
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
  };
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

  return rawScenes.slice(0, 6).map((item, i) => {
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
      : "fade";
    const fitRaw = String(s.fitMode ?? "");
    const fitMode: StudioSceneFitMode = validFitModes.has(fitRaw as StudioSceneFitMode)
      ? (fitRaw as StudioSceneFitMode)
      : "contain";
    return {
      id: `scene_${i + 1}`,
      badge: String(s.badge || `SCENE ${i + 1}`).slice(0, 18).toUpperCase(),
      headline: String(s.headline || fallbackTitle).slice(0, 64),
      narration: String(s.narration || fallbackDesc).slice(0, 240),
      highlight: String(s.highlight || fallbackTag || "Live").slice(0, 34),
      motion,
      transition,
      fitMode,
      durationSec: Math.max(1.8, Math.min(8, Number(s.durationSec) || fallbackDur)),
      assetIndex: Math.max(0, Math.min(maxIdx, Number(s.assetIndex ?? i) || 0)),
    };
  });
}

export function buildDeterministicStoryboard(req: StudioStoryboardRequest): StudioScene[] {
  const paceMode = req.paceMode ?? "fast";
  const dur = paceMode === "fast" ? 2.8 : 4.2;
  const count = Math.max(1, req.assets.length);
  const idx = (n: number) => n % count;
  const stackStr = req.tags.slice(0, 3).join(", ") || req.repoData?.language || "Web";
  const shortTitle = (req.title.split("—")[0] ?? req.title).trim() || "This build";
  const bullets = req.readmeHighlights?.bullets ?? [];
  const actions = req.actions ?? [];

  if (req.lang === "bn") {
    return [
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
        headline: `${shortTitle} এখনই দেখুন`,
        narration: "আরাকিসে লাইভ ডেমো চালিয়ে দেখুন এবং আপনার মতামত দিন।",
        highlight: "লাইভ ডেমো",
        motion: "zoom-in",
        durationSec: dur,
        assetIndex: idx(0),
      },
    ];
  }

  return [
    {
      id: "scene_1",
      badge: "HOOK",
      headline: shortTitle,
      narration: `${shortTitle}: ${req.description.slice(0, 130)}`,
      highlight: stackStr,
      motion: "zoom-in",
      durationSec: dur,
      assetIndex: idx(0),
    },
    {
      id: "scene_2",
      badge: "WALKTHROUGH",
      headline: actions[1]?.reason || "Interactive Live Interface",
      narration:
        req.assets[idx(1)]?.actionSummary ||
        bullets[0] ||
        `Explore the live interface captured directly from ${req.liveUrl || "the application"}.`,
      highlight: "Live Capture",
      motion: "pan-down",
      durationSec: dur,
      assetIndex: idx(1),
    },
    {
      id: "scene_3",
      badge: "CAPABILITY",
      headline: bullets[1]?.slice(0, 48) || "Built for Real Workflows",
      narration:
        req.assets[idx(2)]?.actionSummary ||
        bullets[1] ||
        `Designed with ${stackStr} so users get fast, verifiable results.`,
      highlight: req.tags[0] || "Utility",
      motion: "pan-right",
      durationSec: dur,
      assetIndex: idx(2),
    },
    {
      id: "scene_4",
      badge: "STACK",
      headline: req.repoData ? `${req.repoData.fullName}` : `Powered by ${stackStr}`,
      narration: req.repoData
        ? `Open repository ${req.repoData.fullName} written in ${req.repoData.language} with ${req.repoData.stars.toLocaleString()} stars.`
        : `Engineered with ${stackStr} for clean deployment and predictable performance.`,
      highlight: req.repoData?.language || stackStr,
      motion: "zoom-out",
      durationSec: dur,
      assetIndex: idx(3),
    },
    {
      id: "scene_5",
      badge: "TRY IT",
      headline: `Try ${shortTitle} on Arrakis`,
      narration: `Launch the live demo, inspect the build, and share your feedback on Arrakis.`,
      highlight: "Open Demo",
      motion: "zoom-in",
      durationSec: dur,
      assetIndex: idx(0),
    },
  ];
}

export async function generateStoryboardWithVlm(
  req: StudioStoryboardRequest,
  config: ResolvedVlmConfig
): Promise<{ engine: string; scenes: StudioScene[] }> {
  const paceMode = req.paceMode ?? "fast";
  const durHint = paceMode === "fast" ? "2.5 to 3.2" : "4.0 to 5.0";
  const langRule =
    req.lang === "bn"
      ? "Write all headlines, badges, and narrations in natural Bengali (বাংলা)."
      : "Write in crisp, punchy English.";

  const systemPrompt = req.systemPrompt?.trim() || DEFAULT_STORYBOARD_SYSTEM_PROMPT;
  const assetList = req.assets
    .map((a, i) => `[${i}] ${a.label}${a.actionSummary ? ` (${a.actionSummary})` : ""}`)
    .join("\n");
  const actionList = (req.actions ?? [])
    .map((a) => `Step ${a.step}: ${a.action} ${a.targetLabel ? `"${a.targetLabel}" ` : ""}— ${a.reason}`)
    .join("\n");

  const userPrompt = `${langRule}

Project Title: ${req.title}
Problem / Description: ${req.description}
Tags: ${req.tags.join(", ") || "None"}
Live URL: ${req.liveUrl || "None"}
Page Meta Title: ${req.pageMeta?.title || "None"}
GitHub Repo: ${req.repoData ? `${req.repoData.fullName} (${req.repoData.stars} stars, ${req.repoData.language})` : "None"}
README Bullets: ${req.readmeHighlights?.bullets.join(" | ") || "None"}
README Excerpt: ${(req.readmeHighlights?.plainText || "").slice(0, 1400)}

Browser Bot Traversal Log:
${actionList || "None"}

Available Screenshot Assets:
${assetList || "[0] Project Preview"}

Return strictly valid JSON:
{
  "scenes": [
    {
      "badge": "1-2 word uppercase tag",
      "headline": "3-6 word punchy headline",
      "narration": "14-22 word spoken narration describing what is visible",
      "highlight": "2-4 word tech or metric pill",
      "motion": "zoom-in | zoom-out | pan-down | pan-right",
      "durationSec": ${durHint.split(" ")[0]},
      "assetIndex": 0
    }
  ]
}
Produce exactly 5 scenes with durationSec between ${durHint}.`;

  const images = req.assets.slice(0, 3).map((a) => a.dataUrl);
  const { parsed, rawPreview } = await callVisionJson(config, systemPrompt, userPrompt, images, 26_000);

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

  return {
    engine: config.label,
    scenes: sanitizeStoryboardScenes(
      rawScenes,
      req.assets.length,
      req.title,
      req.description,
      req.tags[0] || "Live",
      paceMode
    ),
  };
}
