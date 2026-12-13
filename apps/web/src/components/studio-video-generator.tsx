"use client";

import type {
  StudioByokConfig,
  StudioByokProvider,
  StudioCaptureResponse,
  StudioScene,
  StudioSceneFitMode,
  StudioSceneLayout,
  StudioSceneMotion,
  StudioSceneTransition,
  StudioStoryboardResponse,
  StudioTheme,
  StudioTraversalAction,
  StudioTtsProvider,
  StudioWarning,
} from "@arrakis/contracts";
import { useEffect, useRef, useState } from "react";
import { IMAGE_TYPES, MAX_IMAGE_BYTES, MAX_SCREENSHOTS } from "@/lib/project-media";
import {
  type BgmPreset,
  type StudioVisualAsset,
  dataUrlToFile,
  fileToDataUrl,
  renderSingleSlidePreview,
  renderStoryboardToVideoFile,
} from "@/lib/studio-renderer";
import { SparklesIcon } from "./icons";
import { SESSION_EXPIRED } from "./viewer";

const BYOK_STORAGE_KEY = "arrakis_studio_byok_v1";

const DEFAULT_TRAVERSAL_PROMPT =
  "Explore the main interactive features, tabs, and outputs of this web app for a product demo video. Avoid login, sign up, pricing, or external links.";

const STORYBOARD_DIRECTION_PLACEHOLDER =
  "Optional. e.g. 'Target backend devs who hate YAML', 'Make the hook a POV joke', 'Mention it is open source and free'.";

const PITCH_TONES = [
  { value: "hype", label: "Hype Launch" },
  { value: "witty", label: "Witty / Dev Humor" },
  { value: "story", label: "Mini Story" },
  { value: "crisp", label: "Crisp & Confident" },
] as const;
type PitchTone = (typeof PITCH_TONES)[number]["value"];

const MOTION_OPTIONS: Array<{ value: StudioSceneMotion; label: string }> = [
  { value: "zoom-in", label: "Zoom In" },
  { value: "zoom-out", label: "Zoom Out" },
  { value: "pan-down", label: "Pan Down" },
  { value: "pan-right", label: "Pan Right" },
];

const TRANSITION_OPTIONS: Array<{ value: StudioSceneTransition; label: string }> = [
  { value: "fade", label: "Crossfade" },
  { value: "slide-left", label: "Slide Left" },
  { value: "slide-up", label: "Slide Up" },
  { value: "zoom-fade", label: "Zoom Fade" },
  { value: "none", label: "Hard Cut" },
];

const GEMINI_VOICES = [
  { value: "Kore", label: "Kore (Clear, Warm)" },
  { value: "Puck", label: "Puck (Upbeat, Friendly)" },
  { value: "Aoede", label: "Aoede (Breezy, Expressive)" },
  { value: "Charon", label: "Charon (Informative, Deep)" },
  { value: "Fenrir", label: "Fenrir (Excitable, Bold)" },
  { value: "Leda", label: "Leda (Youthful)" },
  { value: "Orus", label: "Orus (Firm)" },
  { value: "Zephyr", label: "Zephyr (Bright)" },
];

const LAYOUT_OPTIONS: Array<{ value: StudioSceneLayout; label: string }> = [
  { value: "kinetic-hook", label: "Kinetic Hook" },
  { value: "browser-stage", label: "Browser Window" },
  { value: "spotlight-zoom", label: "Spotlight Zoom" },
  { value: "split-compare", label: "Before / After Split" },
  { value: "terminal-code", label: "Terminal / Code" },
  { value: "metric-cards", label: "Metric Pills" },
  { value: "cta-endcard", label: "CTA Endcard" },
];

const FIT_OPTIONS: Array<{ value: StudioSceneFitMode; label: string }> = [
  { value: "contain", label: "Contain (Full UI)" },
  { value: "cover", label: "Cover (Fill Frame)" },
];

export interface StudioVideoGeneratorProps {
  title: string;
  problemStatement: string;
  liveUrl: string;
  repoUrl: string;
  tagsInput: string;
  creatorHandle: string;
  onSyncContext: (patch: {
    title?: string;
    problemStatement?: string;
    liveUrl?: string;
    repoUrl?: string;
  }) => void;
  onVideoRendered: (payload: {
    videoFile: File;
    durationSec: number;
    thumbnailFile: File | null;
    screenshotFiles: File[];
  }) => void;
}

function loadByok(): StudioByokConfig {
  if (typeof window === "undefined") return { provider: "server", ttsProvider: "browser" };
  try {
    const raw = localStorage.getItem(BYOK_STORAGE_KEY);
    if (!raw) return { provider: "server", ttsProvider: "browser" };
    const parsed = JSON.parse(raw) as Partial<StudioByokConfig>;
    return {
      provider: parsed.provider ?? "server",
      apiKey: parsed.apiKey ?? "",
      baseUrl: parsed.baseUrl ?? "",
      model: parsed.model ?? "",
      scriptModel: parsed.scriptModel ?? "",
      criticModel: parsed.criticModel ?? "",
      fallbackModel: parsed.fallbackModel ?? "",
      ttsProvider: parsed.ttsProvider ?? "browser",
      ttsApiKey: parsed.ttsApiKey ?? "",
      ttsVoice: parsed.ttsVoice ?? "Kore",
    };
  } catch {
    return { provider: "server", ttsProvider: "browser", ttsVoice: "Kore" };
  }
}

export function StudioVideoGenerator({
  title,
  problemStatement,
  liveUrl,
  repoUrl,
  tagsInput,
  creatorHandle,
  onSyncContext,
  onVideoRendered,
}: StudioVideoGeneratorProps) {
  const [byok, setByok] = useState<StudioByokConfig>({ provider: "server", ttsProvider: "browser" });
  const [traversalPrompt, setTraversalPrompt] = useState(DEFAULT_TRAVERSAL_PROMPT);
  const [storyboardPrompt, setStoryboardPrompt] = useState("");
  const [tone, setTone] = useState<PitchTone>("hype");
  const [lang, setLang] = useState<"en" | "bn">("en");
  const [paceMode, setPaceMode] = useState<"fast" | "normal">("fast");
  const [bgmPreset, setBgmPreset] = useState<BgmPreset>("pulse");
  const [bgmUrl, setBgmUrl] = useState("");
  const [bgmQuery, setBgmQuery] = useState("");
  const [bgmFile, setBgmFile] = useState<File | null>(null);
  const [aspect, setAspect] = useState<"16:9" | "9:16">("16:9");

  const [capturing, setCapturing] = useState(false);
  const [rendering, setRendering] = useState(false);
  const [rewritingIdx, setRewritingIdx] = useState<number | null>(null);
  const [enableCritic, setEnableCritic] = useState(true);
  const [criticNotes, setCriticNotes] = useState<string[]>([]);
  const [renderPct, setRenderPct] = useState(0);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<StudioWarning[]>([]);
  const [actions, setActions] = useState<StudioTraversalAction[]>([]);
  const [assets, setAssets] = useState<StudioVisualAsset[]>([]);
  const [theme, setTheme] = useState<StudioTheme | undefined>(undefined);
  const [scenes, setScenes] = useState<StudioScene[]>([]);
  const [selectedSceneIdx, setSelectedSceneIdx] = useState(0);
  const [engineLabel, setEngineLabel] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const slidePreviewCanvasRef = useRef<HTMLCanvasElement>(null);
  const addScreenshotInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setByok(loadByok());
  }, []);

  useEffect(() => {
    const canvas = slidePreviewCanvasRef.current;
    const sc = scenes[selectedSceneIdx];
    if (!canvas || !sc || assets.length === 0) return;
    void renderSingleSlidePreview({
      canvas,
      projectTitle: title.trim() || "Arrakis Build",
      creatorHandle,
      theme,
      scene: sc,
      sceneIndex: selectedSceneIdx,
      totalScenes: scenes.length,
      assets,
      prevScene: selectedSceneIdx > 0 ? (scenes[selectedSceneIdx - 1] ?? null) : null,
      progress: 0.65,
    });
  }, [scenes, selectedSceneIdx, assets, title, aspect, creatorHandle, theme]);

  function updateByok(patch: Partial<StudioByokConfig>) {
    setByok((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem(BYOK_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
  }

  async function handleAddScreenshots(files: FileList | null) {
    if (!files?.length) return;
    const incoming = Array.from(files);
    const valid = incoming.filter(
      (f) =>
        IMAGE_TYPES.some((t) => t === f.type) &&
        f.size > 0 &&
        f.size <= MAX_IMAGE_BYTES
    );
    if (valid.length !== incoming.length) {
      setErrorMsg("Some files were skipped. Only JPEG, PNG, or WebP up to 5 MiB are supported.");
    } else {
      setErrorMsg(null);
    }

    const added: StudioVisualAsset[] = [];
    for (const file of valid) {
      if (assets.length + added.length >= MAX_SCREENSHOTS) break;
      const dataUrl = await fileToDataUrl(file);
      added.push({
        id: `user_${crypto.randomUUID()}`,
        label: file.name.replace(/\.[^.]+$/, "").slice(0, 28),
        dataUrl,
        actionSummary: "User-uploaded screenshot",
        file,
      });
    }
    if (added.length > 0) {
      setAssets((prev) => [...prev, ...added]);
    }
    if (addScreenshotInputRef.current) addScreenshotInputRef.current.value = "";
  }

  function removeAsset(index: number) {
    setAssets((prev) => prev.filter((_, i) => i !== index));
    setScenes((prev) =>
      prev.map((sc) => ({
        ...sc,
        assetIndex:
          sc.assetIndex === index
            ? 0
            : sc.assetIndex > index
            ? sc.assetIndex - 1
            : sc.assetIndex,
      }))
    );
  }

  async function handleCaptureAndGenerate() {
    if (capturing || rendering) return;
    const trimmedLive = liveUrl.trim();
    const trimmedRepo = repoUrl.trim();
    if (!trimmedLive && !trimmedRepo && assets.length === 0) {
      setErrorMsg("Enter a Live App URL, a GitHub Repo URL, or add at least one screenshot first.");
      return;
    }

    setCapturing(true);
    setErrorMsg(null);
    setWarnings([]);
    setStatusMessage("Running browser bot & collecting context...");

    try {
      let nextAssets = [...assets];
      let nextActions: StudioTraversalAction[] = [];
      let captureData: StudioCaptureResponse | null = null;

      if (trimmedLive || trimmedRepo) {
        const capRes = await fetch("/api/studio/capture", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            liveUrl: trimmedLive || undefined,
            githubUrl: trimmedRepo || undefined,
            title: title.trim() || undefined,
            description: problemStatement.trim() || undefined,
            maxSteps: 4,
            traversalSystemPrompt: traversalPrompt.trim() || undefined,
            byok,
          }),
        });

        const capJson = await capRes.json().catch(() => null);
        if (!capRes.ok) {
          throw new Error(
            capRes.status === 401
              ? SESSION_EXPIRED
              : capJson?.error ?? "Browser capture request failed."
          );
        }

        captureData = capJson as StudioCaptureResponse;
        setWarnings(captureData.warnings ?? []);
        nextActions = captureData.actions ?? [];
        setActions(nextActions);

        // Merge newly captured screenshots with any user-added screenshots
        const userOnly = assets.filter((a) => Boolean(a.file));
        const captured: StudioVisualAsset[] = (captureData.assets ?? []).map((a) => ({
          id: a.id,
          label: a.label,
          dataUrl: a.dataUrl,
          sourceUrl: a.sourceUrl,
          actionSummary: a.actionSummary,
          visualDigest: a.visualDigest,
          domText: a.domText,
        }));
        nextAssets = [...captured, ...userOnly].slice(0, MAX_SCREENSHOTS);
        setAssets(nextAssets);

        // Auto-fill title / problem statement if empty
        if (!title.trim() && (captureData.pageMeta?.title || captureData.repoData?.fullName)) {
          onSyncContext({
            title: captureData.pageMeta?.title || captureData.repoData?.fullName || "",
          });
        }
        if (
          !problemStatement.trim() &&
          (captureData.pageMeta?.description || captureData.repoData?.description)
        ) {
          onSyncContext({
            problemStatement:
              captureData.pageMeta?.description || captureData.repoData?.description || "",
          });
        }

        if (!captureData.ok) {
          setStatusMessage("Traversal stopped early — review the warnings above.");
          return;
        }
      }

      if (nextAssets.length === 0) {
        setStatusMessage("No screenshots were captured. Add screenshots manually below to continue.");
        return;
      }

      setStatusMessage("Generating grounded storyboard & narration script...");
      const effectiveTitle =
        title.trim() ||
        captureData?.pageMeta?.title ||
        captureData?.repoData?.fullName ||
        "Untitled Build";
      const effectiveDesc =
        problemStatement.trim() ||
        captureData?.pageMeta?.description ||
        captureData?.repoData?.description ||
        "Interactive web application.";

      const tags = tagsInput
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);

      const sbRes = await fetch("/api/studio/storyboard", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: effectiveTitle,
          description: effectiveDesc,
          tags,
          creatorHandle,
          liveUrl: trimmedLive || undefined,
          pageMeta: captureData?.pageMeta,
          repoData: captureData?.repoData,
          readmeHighlights: captureData?.readmeHighlights,
          actions: nextActions,
          assets: nextAssets.map((a) => ({
            label: a.label,
            dataUrl: a.dataUrl,
            actionSummary: a.actionSummary,
            visualDigest: a.visualDigest,
            domText: a.domText,
          })),
          lang,
          paceMode,
          tone,
          enableCritic,
          systemPrompt: storyboardPrompt.trim() || undefined,
          byok,
        }),
      });

      const sbJson = await sbRes.json().catch(() => null);
      if (!sbRes.ok) {
        throw new Error(
          sbRes.status === 401
            ? SESSION_EXPIRED
            : sbJson?.error ?? "Storyboard generation failed."
        );
      }

      const sbData = sbJson as StudioStoryboardResponse;
      setEngineLabel(sbData.engine);
      setTheme(sbData.theme);
      setScenes(sbData.scenes);
      setCriticNotes(sbData.criticNotes ?? []);
      setSelectedSceneIdx(0);
      if (sbData.warnings?.length) {
        setWarnings((prev) => [...prev, ...sbData.warnings]);
      }
      setStatusMessage("Storyboard ready! Edit scenes or screenshots below, then render your video.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not generate storyboard.");
      setStatusMessage(null);
    } finally {
      setCapturing(false);
    }
  }

  function updateScene(index: number, patch: Partial<StudioScene>) {
    setScenes((prev) => prev.map((sc, i) => (i === index ? { ...sc, ...patch } : sc)));
  }

  function addBlankScene() {
    setScenes((prev) => {
      const next: StudioScene[] = [
        ...prev,
        {
          id: `scene_${Date.now()}`,
          badge: "FEATURE",
          headline: title.trim() || "Key Feature",
          narration: "Describe what this screen demonstrates.",
          highlight: "Live UI",
          motion: "zoom-in",
          transition: "fade",
          fitMode: "contain",
          layout: "browser-stage",
          durationSec: 3,
          assetIndex: 0,
        },
      ];
      setSelectedSceneIdx(next.length - 1);
      return next;
    });
  }

  function moveScene(index: number, delta: -1 | 1) {
    setScenes((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const current = copy[index];
      const swap = copy[target];
      if (!current || !swap) return prev;
      copy[index] = swap;
      copy[target] = current;
      setSelectedSceneIdx(target);
      return copy;
    });
  }

  function removeScene(index: number) {
    setScenes((prev) => prev.filter((_, i) => i !== index));
    setSelectedSceneIdx((prevIdx) => Math.max(0, prevIdx >= index ? prevIdx - 1 : prevIdx));
  }

  async function handleRewriteSlide(index: number) {
    if (rewritingIdx !== null || capturing || rendering) return;
    setRewritingIdx(index);
    setErrorMsg(null);
    try {
      const tags = tagsInput
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);
      const res = await fetch("/api/studio/rewrite-slide", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim() || "Untitled Build",
          description: problemStatement.trim() || "Interactive web application.",
          tags,
          creatorHandle,
          sceneIndex: index,
          scenes,
          assets: assets.map((a) => ({
            label: a.label,
            dataUrl: a.dataUrl,
            actionSummary: a.actionSummary,
            visualDigest: a.visualDigest,
            domText: a.domText,
          })),
          lang,
          tone,
          instruction: storyboardPrompt.trim() || undefined,
          byok,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.scene) {
        throw new Error(json?.error ?? "Could not rewrite this slide.");
      }
      setScenes((prev) => prev.map((s, i) => (i === index ? json.scene : s)));
      setSelectedSceneIdx(index);
      setStatusMessage(`Slide ${index + 1} rewritten by ${json.engine ?? "VLM"}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Slide rewrite failed.");
    } finally {
      setRewritingIdx(null);
    }
  }

  async function handleRenderVideo() {
    if (rendering || capturing || !canvasRef.current) return;
    setErrorMsg(null);
    setRendering(true);
    setRenderPct(0);

    try {
      canvasRef.current.width = canvasW;
      canvasRef.current.height = canvasH;
      const { file, durationSec } = await renderStoryboardToVideoFile({
        canvas: canvasRef.current,
        projectTitle: title.trim() || "Arrakis Build",
        creatorHandle,
        theme,
        scenes,
        assets,
        bgmPreset,
        bgmUrl,
        bgmQuery,
        bgmFile,
        voiceMode: byok.ttsProvider ?? "browser",
        scriptLang: lang,
        byok,
        onProgress: (pct, txt) => {
          setRenderPct(pct);
          setStatusMessage(txt);
        },
      });

      const firstAsset = assets[scenes[0]?.assetIndex ?? 0] ?? assets[0];
      const thumbnailFile = firstAsset
        ? await dataUrlToFile(firstAsset.dataUrl, "pitch-thumbnail.jpg", "image/jpeg")
        : null;

      const screenshotFiles: File[] = [];
      for (let i = 0; i < Math.min(assets.length, MAX_SCREENSHOTS); i++) {
        const a = assets[i];
        if (!a) continue;
        if (a.file) {
          screenshotFiles.push(a.file);
        } else {
          screenshotFiles.push(
            await dataUrlToFile(a.dataUrl, `captured-${i + 1}.jpg`, "image/jpeg")
          );
        }
      }

      onVideoRendered({
        videoFile: file,
        durationSec,
        thumbnailFile,
        screenshotFiles,
      });
      setStatusMessage("Video rendered and attached to your build! Check the Live Player Preview.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not render pitch video.");
    } finally {
      setRendering(false);
    }
  }

  const canvasW = aspect === "16:9" ? 1280 : 720;
  const canvasH = aspect === "16:9" ? 720 : 1280;

  return (
    <div className="rounded-2xl border border-border bg-dune/40 p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-ink flex items-center gap-1.5">
            <SparklesIcon className="size-4 text-accent" />
            <span>Automated Pitch Video Studio</span>
          </h3>
          <p className="text-xs text-muted mt-0.5">
            Playwright bot captures live app states, Featherless VLM writes the script, and your browser renders the MP4/WebM.
          </p>
        </div>
      </div>

      {/* Source URLs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="space-y-1">
          <label htmlFor="studio-live-url" className="block text-xs font-bold text-ink">
            Live App URL (for Bot Capture)
          </label>
          <input
            id="studio-live-url"
            type="url"
            placeholder="https://your-app.vercel.app"
            value={liveUrl}
            onChange={(e) => onSyncContext({ liveUrl: e.target.value })}
            className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-xs text-ink focus:border-accent focus:outline-none"
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="studio-repo-url" className="block text-xs font-bold text-ink">
            GitHub Repo URL (optional README context)
          </label>
          <input
            id="studio-repo-url"
            type="url"
            placeholder="https://github.com/user/repo"
            value={repoUrl}
            onChange={(e) => onSyncContext({ repoUrl: e.target.value })}
            className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-xs text-ink focus:border-accent focus:outline-none"
          />
        </div>
      </div>

      {/* Render & Voice Options */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
        <div className="space-y-1">
          <label htmlFor="studio-lang" className="block text-[11px] font-bold text-muted">
            Language
          </label>
          <select
            id="studio-lang"
            value={lang}
            onChange={(e) => setLang(e.target.value as "en" | "bn")}
            className="w-full rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs text-ink"
          >
            <option value="en">English</option>
            <option value="bn">Bengali (বাংলা)</option>
          </select>
        </div>
        <div className="space-y-1">
          <label htmlFor="studio-tone" className="block text-[11px] font-bold text-muted">
            Pitch Tone
          </label>
          <select
            id="studio-tone"
            value={tone}
            onChange={(e) => setTone(e.target.value as PitchTone)}
            className="w-full rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs text-ink"
          >
            {PITCH_TONES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <label htmlFor="studio-pace" className="block text-[11px] font-bold text-muted">
            Pace
          </label>
          <select
            id="studio-pace"
            value={paceMode}
            onChange={(e) => setPaceMode(e.target.value as "fast" | "normal")}
            className="w-full rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs text-ink"
          >
            <option value="fast">Fast (~15s)</option>
            <option value="normal">Detailed (~22s)</option>
          </select>
        </div>
        <div className="space-y-1">
          <label htmlFor="studio-bgm" className="block text-[11px] font-bold text-muted">
            Background Music
          </label>
          <select
            id="studio-bgm"
            value={bgmPreset}
            onChange={(e) => setBgmPreset(e.target.value as BgmPreset)}
            className="w-full rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs text-ink"
          >
            <option value="pulse">Synth Pulse</option>
            <option value="lofi">Lo-Fi Ambient</option>
            <option value="minimal">Minimal</option>
            <option value="online">Online Audio URL / Freesound</option>
            <option value="custom">Upload MP3 / WAV</option>
            <option value="silent">Silent</option>
          </select>
        </div>
        <div className="space-y-1">
          <label htmlFor="studio-aspect" className="block text-[11px] font-bold text-muted">
            Aspect Ratio
          </label>
          <select
            id="studio-aspect"
            value={aspect}
            onChange={(e) => setAspect(e.target.value as "16:9" | "9:16")}
            className="w-full rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs text-ink"
          >
            <option value="16:9">16:9 Landscape</option>
            <option value="9:16">9:16 Vertical Reel</option>
          </select>
        </div>
        {(byok.ttsProvider === "browser" || byok.ttsProvider === "gemini" || !byok.ttsProvider) && (
          <div className="space-y-1">
            <label htmlFor="studio-voice" className="block text-[11px] font-bold text-muted">
              Gemini TTS Voice
            </label>
            <select
              id="studio-voice"
              value={byok.ttsVoice ?? "Kore"}
              onChange={(e) => updateByok({ ttsVoice: e.target.value })}
              className="w-full rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs text-ink"
            >
              {GEMINI_VOICES.map((v) => (
                <option key={v.value} value={v.value}>
                  {v.label}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {bgmPreset === "online" && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 rounded-xl border border-border bg-surface p-3">
          <div className="space-y-1">
            <label htmlFor="studio-bgm-url" className="block text-[11px] font-bold text-muted">
              Direct Royalty-Free MP3 / WAV URL
            </label>
            <input
              id="studio-bgm-url"
              type="url"
              placeholder="https://example.com/track.mp3"
              value={bgmUrl}
              onChange={(e) => setBgmUrl(e.target.value)}
              className="w-full rounded-lg border border-border bg-dune/30 px-2.5 py-1.5 text-xs text-ink"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="studio-bgm-query" className="block text-[11px] font-bold text-muted">
              Or Freesound CC0 Mood Search (requires FREESOUND_API_KEY)
            </label>
            <input
              id="studio-bgm-query"
              type="text"
              placeholder="e.g. upbeat electronic background"
              value={bgmQuery}
              onChange={(e) => setBgmQuery(e.target.value)}
              className="w-full rounded-lg border border-border bg-dune/30 px-2.5 py-1.5 text-xs text-ink"
            />
          </div>
        </div>
      )}

      {bgmPreset === "custom" && (
        <div className="rounded-xl border border-border bg-surface p-3 space-y-1">
          <label htmlFor="studio-bgm-file" className="block text-[11px] font-bold text-muted">
            Upload Local Background Music (MP3 / WAV / OGG)
          </label>
          <input
            id="studio-bgm-file"
            type="file"
            accept="audio/*"
            onChange={(e) => setBgmFile(e.currentTarget.files?.[0] ?? null)}
            className="text-xs text-ink"
          />
        </div>
      )}

      {/* Collapsible VLM System Prompts */}
      <details className="rounded-xl border border-border bg-surface px-3.5 py-2.5">
        <summary className="cursor-pointer text-xs font-bold text-ink select-none">
          Customize VLM System Prompts (Traversal &amp; Script)
        </summary>
        <div className="mt-3 space-y-3">
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <label htmlFor="studio-traversal-prompt" className="text-[11px] font-bold text-muted">
                Browser Bot System Prompt
              </label>
              <button
                type="button"
                onClick={() => setTraversalPrompt(DEFAULT_TRAVERSAL_PROMPT)}
                className="text-[11px] font-semibold text-accent underline"
              >
                Reset
              </button>
            </div>
            <textarea
              id="studio-traversal-prompt"
              rows={2}
              value={traversalPrompt}
              onChange={(e) => setTraversalPrompt(e.target.value)}
              className="w-full rounded-lg border border-border bg-dune/30 px-2.5 py-1.5 text-xs text-ink"
            />
          </div>
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <label htmlFor="studio-storyboard-prompt" className="text-[11px] font-bold text-muted">
                Script Creative Direction (added to the reel copywriter prompt)
              </label>
              <button
                type="button"
                onClick={() => setStoryboardPrompt("")}
                className="text-[11px] font-semibold text-accent underline"
              >
                Clear
              </button>
            </div>
            <textarea
              id="studio-storyboard-prompt"
              rows={2}
              value={storyboardPrompt}
              placeholder={STORYBOARD_DIRECTION_PLACEHOLDER}
              onChange={(e) => setStoryboardPrompt(e.target.value)}
              className="w-full rounded-lg border border-border bg-dune/30 px-2.5 py-1.5 text-xs text-ink"
            />
          </div>
        </div>
      </details>

      {/* Collapsible BYOK Settings */}
      <details className="rounded-xl border border-border bg-surface px-3.5 py-2.5">
        <summary className="cursor-pointer text-xs font-bold text-ink select-none">
          BYOK (Bring Your Own AI / TTS Keys — Browser Local Only)
        </summary>
        <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1">
            <label htmlFor="byok-provider" className="block text-[11px] font-bold text-muted">
              VLM Provider
            </label>
            <select
              id="byok-provider"
              value={byok.provider}
              onChange={(e) => updateByok({ provider: e.target.value as StudioByokProvider })}
              className="w-full rounded-lg border border-border bg-dune/30 px-2.5 py-1.5 text-xs text-ink"
            >
              <option value="server">Server Default (Featherless)</option>
              <option value="featherless">Featherless.ai (BYOK)</option>
              <option value="openai-compatible">OpenAI-Compatible (BYOK)</option>
              <option value="gemini">Google Gemini (BYOK)</option>
              <option value="openrouter">OpenRouter (BYOK)</option>
            </select>
          </div>

          <div className="space-y-1">
            <label htmlFor="byok-model" className="block text-[11px] font-bold text-muted">
              Vision Model ID (optional)
            </label>
            <input
              id="byok-model"
              type="text"
              placeholder="Qwen/Qwen4-35B-A3B"
              value={byok.model ?? ""}
              onChange={(e) => updateByok({ model: e.target.value })}
              className="w-full rounded-lg border border-border bg-dune/30 px-2.5 py-1.5 text-xs text-ink"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="byok-script-model" className="block text-[11px] font-bold text-muted">
              Script Writer Model ID (optional, text LLM)
            </label>
            <input
              id="byok-script-model"
              type="text"
              placeholder="PocketDoc/Dans-PersonalityEngine-V1.1.0-12b"
              value={byok.scriptModel ?? ""}
              onChange={(e) => updateByok({ scriptModel: e.target.value })}
              className="w-full rounded-lg border border-border bg-dune/30 px-2.5 py-1.5 text-xs text-ink"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="byok-critic-model" className="block text-[11px] font-bold text-muted">
              Critic Validator Model (optional)
            </label>
            <input
              id="byok-critic-model"
              type="text"
              placeholder="google/gemma-4-26B-A4B-it"
              value={byok.criticModel ?? ""}
              onChange={(e) => updateByok({ criticModel: e.target.value })}
              className="w-full rounded-lg border border-border bg-dune/30 px-2.5 py-1.5 text-xs text-ink"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="byok-fallback-model" className="block text-[11px] font-bold text-muted">
              Fallback Model ID (optional)
            </label>
            <input
              id="byok-fallback-model"
              type="text"
              placeholder="google/gemma-4-26B-A4B-it"
              value={byok.fallbackModel ?? ""}
              onChange={(e) => updateByok({ fallbackModel: e.target.value })}
              className="w-full rounded-lg border border-border bg-dune/30 px-2.5 py-1.5 text-xs text-ink"
            />
          </div>

          <label className="sm:col-span-2 flex items-center gap-2 text-xs font-medium text-ink pt-1">
            <input
              type="checkbox"
              checked={enableCritic}
              onChange={(e) => setEnableCritic(e.target.checked)}
              className="size-4 accent-accent"
            />
            <span>Auto-validate &amp; rewrite weak slides with Critic model</span>
          </label>

          {byok.provider !== "server" && (
            <div className="space-y-1">
              <label htmlFor="byok-key" className="block text-[11px] font-bold text-muted">
                VLM API Key
              </label>
              <input
                id="byok-key"
                type="password"
                autoComplete="off"
                placeholder="Paste your API key"
                value={byok.apiKey ?? ""}
                onChange={(e) => updateByok({ apiKey: e.target.value })}
                className="w-full rounded-lg border border-border bg-dune/30 px-2.5 py-1.5 text-xs text-ink"
              />
            </div>
          )}

          {byok.provider === "openai-compatible" && (
            <div className="space-y-1">
              <label htmlFor="byok-baseurl" className="block text-[11px] font-bold text-muted">
                OpenAI-Compatible Base URL
              </label>
              <input
                id="byok-baseurl"
                type="url"
                placeholder="https://api.featherless.ai/v1"
                value={byok.baseUrl ?? ""}
                onChange={(e) => updateByok({ baseUrl: e.target.value })}
                className="w-full rounded-lg border border-border bg-dune/30 px-2.5 py-1.5 text-xs text-ink"
              />
            </div>
          )}

          <div className="space-y-1">
            <label htmlFor="byok-tts-provider" className="block text-[11px] font-bold text-muted">
              Voiceover Mode
            </label>
            <select
              id="byok-tts-provider"
              value={byok.ttsProvider ?? "browser"}
              onChange={(e) => updateByok({ ttsProvider: e.target.value as StudioTtsProvider })}
              className="w-full rounded-lg border border-border bg-dune/30 px-2.5 py-1.5 text-xs text-ink"
            >
              <option value="browser">Server Default (Gemini TTS / Edge TTS)</option>
              <option value="gemini">Gemini 3.8 Flash TTS (BYOK / Server)</option>
              <option value="openai">OpenAI TTS (BYOK)</option>
              <option value="elevenlabs">ElevenLabs TTS (BYOK)</option>
              <option value="silent">No Voiceover</option>
            </select>
          </div>

          {(byok.ttsProvider === "gemini" || byok.ttsProvider === "openai" || byok.ttsProvider === "elevenlabs") && (
            <div className="space-y-1">
              <label htmlFor="byok-tts-key" className="block text-[11px] font-bold text-muted">
                TTS API Key {byok.ttsProvider === "gemini" ? "(optional if GEMINI_TTS is in .env.local)" : ""}
              </label>
              <input
                id="byok-tts-key"
                type="password"
                autoComplete="off"
                placeholder="Paste TTS API key"
                value={byok.ttsApiKey ?? ""}
                onChange={(e) => updateByok({ ttsApiKey: e.target.value })}
                className="w-full rounded-lg border border-border bg-dune/30 px-2.5 py-1.5 text-xs text-ink"
              />
            </div>
          )}
        </div>
      </details>

      {/* Primary Capture & Generate Button */}
      <div className="flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          onClick={handleCaptureAndGenerate}
          disabled={capturing || rendering}
          aria-busy={capturing}
          className="inline-flex items-center gap-2 rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-white hover:bg-accent-hover disabled:opacity-60 transition-colors"
        >
          <SparklesIcon className="size-3.5" />
          <span>{capturing ? "Capturing & Writing Script..." : "1. Capture App & Generate Script"}</span>
        </button>

        <label
          htmlFor="studio-add-screenshots"
          className="cursor-pointer inline-flex items-center gap-1.5 rounded-xl border border-border bg-surface px-3 py-2 text-xs font-semibold text-ink hover:bg-dune transition-colors"
        >
          <span>+ Add Screenshots</span>
          <input
            ref={addScreenshotInputRef}
            id="studio-add-screenshots"
            type="file"
            multiple
            accept={IMAGE_TYPES.join(",")}
            onChange={(e) => void handleAddScreenshots(e.currentTarget.files)}
            className="sr-only"
          />
        </label>
      </div>

      {/* Warnings & Errors */}
      {warnings.length > 0 && (
        <div role="alert" className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 space-y-1">
          <p className="text-xs font-bold text-ink">Bot &amp; Pipeline Warnings</p>
          <ul className="list-disc pl-4 space-y-0.5 text-xs text-ink">
            {warnings.map((w, idx) => (
              <li key={`${w.code}-${idx}`}>
                <span className="font-mono text-[11px] font-semibold">[{w.code}]</span> {w.message}
              </li>
            ))}
          </ul>
        </div>
      )}

      {errorMsg && (
        <p role="alert" className="rounded-xl bg-crimson/10 border border-crimson/30 px-3 py-2 text-xs font-semibold text-crimson">
          {errorMsg}
        </p>
      )}

      {statusMessage && (
        <p aria-live="polite" className="text-xs font-medium text-muted">
          {statusMessage} {rendering ? `(${renderPct}%)` : ""}
        </p>
      )}

      {/* Bot Action Log */}
      {actions.length > 0 && (
        <details className="rounded-xl border border-border bg-surface px-3 py-2">
          <summary className="cursor-pointer text-xs font-bold text-ink">
            Bot Traversal Log ({actions.length} steps)
          </summary>
          <ol className="mt-2 space-y-1 text-[11px] text-muted list-decimal pl-4">
            {actions.map((a) => (
              <li key={a.step}>
                <span className="font-semibold text-ink">{a.action}</span>
                {a.targetLabel ? ` "${a.targetLabel}"` : ""} — {a.reason}
              </li>
            ))}
          </ol>
        </details>
      )}

      {/* Captured & Added Screenshots Strip */}
      {assets.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs font-bold text-ink">
            Screenshots ({assets.length}/{MAX_SCREENSHOTS})
          </p>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {assets.map((asset, idx) => (
              <div
                key={asset.id}
                className="group relative rounded-xl border border-border bg-surface overflow-hidden"
              >
                <img
                  src={asset.dataUrl}
                  alt={asset.label}
                  className="aspect-video w-full object-cover"
                />
                <div className="flex items-center justify-between gap-1 px-2 py-1">
                  <span className="truncate text-[10px] font-semibold text-ink">
                    #{idx + 1} {asset.label}
                  </span>
                  <button
                    type="button"
                    onClick={() => removeAsset(idx)}
                    aria-label={`Remove screenshot ${asset.label}`}
                    className="text-[10px] font-bold text-crimson hover:underline shrink-0"
                  >
                    Remove
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Editable Scene & Script Editor */}
      {scenes.length > 0 && (
        <div className="space-y-3 pt-2 border-t border-border">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-xs font-bold text-ink">
                Editable Storyboard &amp; Script ({scenes.length} scenes)
              </h4>
              {engineLabel && (
                <p className="text-[11px] text-muted">Generated by: {engineLabel}</p>
              )}
              {criticNotes.length > 0 && (
                <p className="text-[11px] text-accent font-medium">
                  Critic refined: {criticNotes.join(" · ")}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={addBlankScene}
              className="rounded-lg border border-border bg-surface px-2.5 py-1 text-[11px] font-semibold text-ink hover:bg-dune"
            >
              + Add Scene
            </button>
          </div>

          {/* Live Slide Frame Preview */}
          {assets.length > 0 && scenes[selectedSceneIdx] && (
            <div className="rounded-xl border border-border bg-surface p-2.5 space-y-1.5">
              <div className="flex items-center justify-between text-[11px] font-bold text-muted">
                <span>Slide {selectedSceneIdx + 1} Live Frame Preview</span>
                <span>{aspect} · {(scenes[selectedSceneIdx]?.fitMode ?? "contain").toUpperCase()}</span>
              </div>
              <canvas
                ref={slidePreviewCanvasRef}
                width={canvasW}
                height={canvasH}
                className={aspect === "16:9" ? "w-full rounded-lg border border-border bg-ink aspect-video" : "mx-auto max-h-[260px] rounded-lg border border-border bg-ink aspect-[9/16]"}
              />
            </div>
          )}

          <div className="space-y-2.5 max-h-[420px] overflow-y-auto pr-1">
            {scenes.map((sc, idx) => (
              <div
                key={sc.id}
                onClick={() => setSelectedSceneIdx(idx)}
                className={`rounded-xl border p-3 space-y-2 transition-colors ${
                  selectedSceneIdx === idx
                    ? "border-accent bg-surface ring-1 ring-accent/30"
                    : "border-border bg-surface"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedSceneIdx(idx)}
                    className="text-[11px] font-bold text-accent hover:underline"
                  >
                    Slide {idx + 1} {selectedSceneIdx === idx ? "(Previewing)" : "(Preview)"}
                  </button>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); void handleRewriteSlide(idx); }}
                      disabled={rewritingIdx !== null}
                      aria-label={`AI rewrite slide ${idx + 1}`}
                      className="rounded-md border border-border bg-dune/50 px-2 py-0.5 text-[10px] font-semibold text-ink hover:bg-dune disabled:opacity-50"
                    >
                      {rewritingIdx === idx ? "Rewriting..." : "AI Rewrite"}
                    </button>
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); moveScene(idx, -1); }}
                      disabled={idx === 0}
                      aria-label={`Move slide ${idx + 1} up`}
                      className="text-[11px] font-semibold text-muted hover:text-ink disabled:opacity-40"
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); moveScene(idx, 1); }}
                      disabled={idx === scenes.length - 1}
                      aria-label={`Move slide ${idx + 1} down`}
                      className="text-[11px] font-semibold text-muted hover:text-ink disabled:opacity-40"
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); removeScene(idx); }}
                      aria-label={`Remove scene ${idx + 1}`}
                      className="text-[11px] font-semibold text-crimson hover:underline"
                    >
                      Delete
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  <label className="space-y-0.5 text-[10px] font-bold text-muted">
                    <span>Badge</span>
                    <input
                      type="text"
                      value={sc.badge}
                      onChange={(e) => updateScene(idx, { badge: e.target.value })}
                      className="w-full rounded-lg border border-border bg-dune/30 px-2 py-1 text-xs text-ink"
                    />
                  </label>
                  <label className="space-y-0.5 text-[10px] font-bold text-muted">
                    <span>Highlight Pill</span>
                    <input
                      type="text"
                      value={sc.highlight}
                      onChange={(e) => updateScene(idx, { highlight: e.target.value })}
                      className="w-full rounded-lg border border-border bg-dune/30 px-2 py-1 text-xs text-ink"
                    />
                  </label>
                  <label className="space-y-0.5 text-[10px] font-bold text-muted">
                    <span>Duration (s)</span>
                    <input
                      type="number"
                      min={1.8}
                      max={10}
                      step={0.2}
                      value={sc.durationSec}
                      onChange={(e) =>
                        updateScene(idx, { durationSec: Math.max(1.8, Number(e.target.value) || 2.8) })
                      }
                      className="w-full rounded-lg border border-border bg-dune/30 px-2 py-1 text-xs text-ink"
                    />
                  </label>
                  <label className="space-y-0.5 text-[10px] font-bold text-muted">
                    <span>Motion</span>
                    <select
                      value={sc.motion}
                      onChange={(e) => updateScene(idx, { motion: e.target.value as StudioSceneMotion })}
                      className="w-full rounded-lg border border-border bg-dune/30 px-2 py-1 text-xs text-ink"
                    >
                      {MOTION_OPTIONS.map((m) => (
                        <option key={m.value} value={m.value}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-0.5 text-[10px] font-bold text-muted">
                    <span>Transition In</span>
                    <select
                      value={sc.transition ?? "fade"}
                      onChange={(e) => updateScene(idx, { transition: e.target.value as StudioSceneTransition })}
                      className="w-full rounded-lg border border-border bg-dune/30 px-2 py-1 text-xs text-ink"
                    >
                      {TRANSITION_OPTIONS.map((t) => (
                        <option key={t.value} value={t.value}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-0.5 text-[10px] font-bold text-muted">
                    <span>Template Layout</span>
                    <select
                      value={sc.layout ?? "browser-stage"}
                      onChange={(e) => updateScene(idx, { layout: e.target.value as StudioSceneLayout })}
                      className="w-full rounded-lg border border-border bg-dune/30 px-2 py-1 text-xs text-ink"
                    >
                      {LAYOUT_OPTIONS.map((l) => (
                        <option key={l.value} value={l.value}>
                          {l.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-0.5 text-[10px] font-bold text-muted">
                    <span>Frame Fit</span>
                    <select
                      value={sc.fitMode ?? "contain"}
                      onChange={(e) => updateScene(idx, { fitMode: e.target.value as StudioSceneFitMode })}
                      className="w-full rounded-lg border border-border bg-dune/30 px-2 py-1 text-xs text-ink"
                    >
                      {FIT_OPTIONS.map((f) => (
                        <option key={f.value} value={f.value}>
                          {f.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                {sc.layout === "terminal-code" && (
                  <label className="block space-y-0.5 text-[10px] font-bold text-muted">
                    <span>Terminal / Code Snippet</span>
                    <input
                      type="text"
                      value={sc.codeSnippet ?? ""}
                      placeholder="npx your-cli --flag"
                      onChange={(e) => updateScene(idx, { codeSnippet: e.target.value })}
                      className="w-full rounded-lg border border-border bg-dune/30 px-2 py-1 font-mono text-xs text-ink"
                    />
                  </label>
                )}

                {sc.layout === "split-compare" && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <label className="space-y-0.5 text-[10px] font-bold text-muted">
                      <span>Before (Left)</span>
                      <input
                        type="text"
                        value={sc.compareLeft ?? ""}
                        placeholder="Manual slow workflow"
                        onChange={(e) => updateScene(idx, { compareLeft: e.target.value })}
                        className="w-full rounded-lg border border-border bg-dune/30 px-2 py-1 text-xs text-ink"
                      />
                    </label>
                    <label className="space-y-0.5 text-[10px] font-bold text-muted">
                      <span>After (Right)</span>
                      <input
                        type="text"
                        value={sc.compareRight ?? ""}
                        placeholder="Instant 1-click output"
                        onChange={(e) => updateScene(idx, { compareRight: e.target.value })}
                        className="w-full rounded-lg border border-border bg-dune/30 px-2 py-1 text-xs text-ink"
                      />
                    </label>
                  </div>
                )}

                {sc.layout === "spotlight-zoom" && (
                  <div className="grid grid-cols-3 gap-2">
                    <label className="space-y-0.5 text-[10px] font-bold text-muted">
                      <span>Focus X (0-1)</span>
                      <input
                        type="number"
                        min={0.1}
                        max={0.9}
                        step={0.05}
                        value={sc.focusRegion?.x ?? 0.5}
                        onChange={(e) =>
                          updateScene(idx, {
                            focusRegion: {
                              x: Number(e.target.value) || 0.5,
                              y: sc.focusRegion?.y ?? 0.45,
                              zoom: sc.focusRegion?.zoom ?? 1.55,
                            },
                          })
                        }
                        className="w-full rounded-lg border border-border bg-dune/30 px-2 py-1 text-xs text-ink"
                      />
                    </label>
                    <label className="space-y-0.5 text-[10px] font-bold text-muted">
                      <span>Focus Y (0-1)</span>
                      <input
                        type="number"
                        min={0.1}
                        max={0.9}
                        step={0.05}
                        value={sc.focusRegion?.y ?? 0.45}
                        onChange={(e) =>
                          updateScene(idx, {
                            focusRegion: {
                              x: sc.focusRegion?.x ?? 0.5,
                              y: Number(e.target.value) || 0.45,
                              zoom: sc.focusRegion?.zoom ?? 1.55,
                            },
                          })
                        }
                        className="w-full rounded-lg border border-border bg-dune/30 px-2 py-1 text-xs text-ink"
                      />
                    </label>
                    <label className="space-y-0.5 text-[10px] font-bold text-muted">
                      <span>Callout Label</span>
                      <input
                        type="text"
                        value={sc.callout?.label ?? ""}
                        placeholder="Click here"
                        onChange={(e) =>
                          updateScene(idx, {
                            callout: e.target.value
                              ? {
                                  x: sc.focusRegion?.x ?? 0.5,
                                  y: sc.focusRegion?.y ?? 0.45,
                                  label: e.target.value,
                                }
                              : undefined,
                          })
                        }
                        className="w-full rounded-lg border border-border bg-dune/30 px-2 py-1 text-xs text-ink"
                      />
                    </label>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <label className="sm:col-span-2 space-y-0.5 text-[10px] font-bold text-muted">
                    <span>Headline</span>
                    <input
                      type="text"
                      value={sc.headline}
                      onChange={(e) => updateScene(idx, { headline: e.target.value })}
                      className="w-full rounded-lg border border-border bg-dune/30 px-2 py-1 text-xs text-ink"
                    />
                  </label>
                  <label className="space-y-0.5 text-[10px] font-bold text-muted">
                    <span>Screenshot</span>
                    <select
                      value={sc.assetIndex}
                      onChange={(e) => updateScene(idx, { assetIndex: Number(e.target.value) || 0 })}
                      className="w-full rounded-lg border border-border bg-dune/30 px-2 py-1 text-xs text-ink"
                    >
                      {assets.map((a, aIdx) => (
                        <option key={a.id} value={aIdx}>
                          #{aIdx + 1} {a.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <label className="block space-y-0.5 text-[10px] font-bold text-muted">
                  <span>Narration &amp; Caption Script</span>
                  <textarea
                    rows={2}
                    value={sc.narration}
                    onChange={(e) => updateScene(idx, { narration: e.target.value })}
                    className="w-full rounded-lg border border-border bg-dune/30 px-2 py-1 text-xs text-ink"
                  />
                </label>
              </div>
            ))}
          </div>

          <button
            type="button"
            onClick={handleRenderVideo}
            disabled={rendering || capturing || assets.length === 0}
            aria-busy={rendering}
            className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-ink px-4 py-2.5 text-xs font-semibold text-dune hover:bg-ink/90 disabled:opacity-60 transition-colors"
          >
            <span>
              {rendering
                ? `Rendering Pitch Video (${renderPct}%)...`
                : "2. Render Pitch Video & Attach to Build"}
            </span>
          </button>
        </div>
      )}

      {/* Offscreen compositor canvas */}
      <canvas
        ref={canvasRef}
        width={canvasW}
        height={canvasH}
        className="hidden"
        aria-hidden="true"
      />
    </div>
  );
}
