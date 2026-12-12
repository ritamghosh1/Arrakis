export type StudioByokProvider =
  | "server"
  | "featherless"
  | "openai-compatible"
  | "gemini"
  | "openrouter";

export type StudioTtsProvider = "browser" | "gemini" | "openai" | "elevenlabs" | "silent";

export interface StudioByokConfig {
  provider: StudioByokProvider;
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  ttsProvider?: StudioTtsProvider;
  ttsApiKey?: string;
  ttsVoice?: string;
}

export type StudioWarningCode =
  | "auth_required"
  | "captcha_detected"
  | "ssrf_blocked"
  | "navigation_failed"
  | "timeout"
  | "vlm_unavailable"
  | "github_rate_limited";

export interface StudioWarning {
  code: StudioWarningCode;
  message: string;
  url?: string;
  step?: number;
}

export interface StudioCapturedAsset {
  id: string;
  label: string;
  mimeType: "image/png" | "image/jpeg" | "image/webp";
  dataUrl: string;
  sourceUrl: string;
  actionSummary?: string;
}

export interface StudioTraversalAction {
  step: number;
  action: "initial" | "click" | "scroll" | "fill" | "done";
  targetLabel?: string;
  reason: string;
  url: string;
}

export interface StudioRepoData {
  fullName: string;
  description: string;
  stars: number;
  forks: number;
  language: string;
  topics: string[];
}

export interface StudioReadmeHighlights {
  headings: string[];
  bullets: string[];
  plainText: string;
}

export interface StudioCaptureRequest {
  liveUrl?: string;
  githubUrl?: string;
  title?: string;
  description?: string;
  maxSteps?: number;
  traversalSystemPrompt?: string;
  byok?: StudioByokConfig;
}

export interface StudioCaptureResponse {
  ok: boolean;
  assets: StudioCapturedAsset[];
  actions: StudioTraversalAction[];
  warnings: StudioWarning[];
  logs: string[];
  pageMeta: {
    title: string;
    description: string;
    url: string;
  };
  repoData: StudioRepoData | null;
  readmeHighlights: StudioReadmeHighlights;
}

export type StudioSceneMotion = "zoom-in" | "zoom-out" | "pan-down" | "pan-right";
export type StudioSceneTransition = "fade" | "slide-left" | "slide-up" | "zoom-fade" | "none";
export type StudioSceneFitMode = "contain" | "cover";

export interface StudioScene {
  id: string;
  badge: string;
  headline: string;
  narration: string;
  highlight: string;
  motion: StudioSceneMotion;
  transition?: StudioSceneTransition;
  fitMode?: StudioSceneFitMode;
  durationSec: number;
  assetIndex: number;
}

export interface StudioStoryboardRequest {
  title: string;
  description: string;
  tags: string[];
  liveUrl?: string;
  pageMeta?: {
    title: string;
    description: string;
    url: string;
  };
  repoData?: StudioRepoData | null;
  readmeHighlights?: StudioReadmeHighlights;
  actions?: StudioTraversalAction[];
  assets: Array<{
    label: string;
    dataUrl: string;
    actionSummary?: string;
  }>;
  lang?: "en" | "bn";
  paceMode?: "fast" | "normal";
  systemPrompt?: string;
  byok?: StudioByokConfig;
}

export interface StudioStoryboardResponse {
  engine: string;
  scenes: StudioScene[];
  warnings: StudioWarning[];
}
