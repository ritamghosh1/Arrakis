import type { StudioByokConfig, StudioScene, StudioTheme, StudioTtsProvider } from "@arrakis/contracts";
import {
  DEFAULT_STUDIO_THEME,
  SCENE_TEMPLATE_RENDERERS,
  wrapCanvasLines,
} from "./studio-templates";

export type BgmPreset = "pulse" | "lofi" | "minimal" | "online" | "custom" | "silent";

export interface StudioVisualAsset {
  id: string;
  label: string;
  dataUrl: string;
  sourceUrl?: string;
  actionSummary?: string;
  visualDigest?: string;
  domText?: string;
  file?: File;
}

interface DecodedAsset extends StudioVisualAsset {
  img: HTMLImageElement;
}

export async function fileToDataUrl(file: File): Promise<string> {
  return await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error ?? new Error("Could not read file."));
    reader.readAsDataURL(file);
  });
}

export async function dataUrlToFile(dataUrl: string, filename: string, mimeType: string): Promise<File> {
  const res = await fetch(dataUrl);
  const blob = await res.blob();
  return new File([blob], filename, { type: mimeType });
}

async function decodeImage(dataUrl: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.src = dataUrl;
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error("Could not decode image asset."));
  });
  return img;
}

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = (text || "").split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    const candidate = line ? `${line} ${w}` : w;
    if (ctx.measureText(candidate).width > maxWidth && line) {
      lines.push(line);
      line = w;
    } else {
      line = candidate;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function drawSceneFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  params: {
    projectTitle: string;
    creatorHandle?: string;
    theme?: StudioTheme;
    scene: StudioScene;
    sceneIndex: number;
    totalScenes: number;
    sceneProgress: number;
    assets: DecodedAsset[];
    prevScene: StudioScene | null;
    transitionAlpha: number;
  }
) {
  const {
    projectTitle,
    creatorHandle,
    theme: rawTheme,
    scene,
    sceneIndex,
    totalScenes,
    sceneProgress,
    assets,
    prevScene,
    transitionAlpha,
  } = params;
  const theme = rawTheme ?? DEFAULT_STUDIO_THEME;
  const isPortrait = height > width;
  const padX = isPortrait ? 38 : 64;

  ctx.save();
  ctx.fillStyle = theme.bg;
  ctx.fillRect(0, 0, width, height);

  // Subtle ambient glow using theme.accent
  const grad = ctx.createRadialGradient(width * 0.25, height * 0.2, 40, width * 0.5, height * 0.5, width * 0.9);
  grad.addColorStop(0, `${theme.accent}24`);
  grad.addColorStop(1, "rgba(11, 12, 14, 0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // Top Header Bar (Badge + Project Title + Creator @handle)
  ctx.fillStyle = `${theme.accent}2e`;
  ctx.fillRect(padX, isPortrait ? 38 : 26, 140, 30);
  ctx.fillStyle = theme.accent;
  ctx.font = "700 13px monospace";
  ctx.fillText(scene.badge.slice(0, 14), padX + 12, isPortrait ? 58 : 46);

  ctx.fillStyle = "#9ca3af";
  ctx.font = "600 15px sans-serif";
  ctx.fillText(projectTitle.slice(0, isPortrait ? 24 : 36), padX + 154, isPortrait ? 58 : 46);

  if (creatorHandle) {
    const cleanHandle = `@${creatorHandle.replace(/^@/, "")}`;
    ctx.save();
    ctx.textAlign = "right";
    ctx.fillStyle = theme.accent;
    ctx.font = "600 13px monospace";
    ctx.fillText(cleanHandle.slice(0, 24), width - padX, isPortrait ? 58 : 46);
    ctx.restore();
  }

  // Main Frame
  const frameX = padX;
  const frameY = isPortrait ? 92 : 74;
  const frameW = width - padX * 2;
  const frameH = isPortrait ? Math.round(frameW * 0.68) : Math.round(height * 0.56);

  ctx.fillStyle = theme.surface;
  ctx.fillRect(frameX, frameY, frameW, frameH);
  ctx.strokeStyle = "rgba(255, 255, 255, 0.14)";
  ctx.lineWidth = 2;
  ctx.strokeRect(frameX, frameY, frameW, frameH);

  const drawImageIntoBox = (
    sc: StudioScene,
    box: { x: number; y: number; w: number; h: number },
    prog: number,
    alpha: number,
    opts?: { focusX?: number; focusY?: number; extraZoom?: number }
  ) => {
    const asset = assets[sc.assetIndex % assets.length];
    if (!asset?.img) return;
    const img = asset.img;
    const iw = img.naturalWidth || 1280;
    const ih = img.naturalHeight || 720;
    const fitMode = sc.fitMode ?? "contain";

    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
    ctx.beginPath();
    ctx.rect(box.x + 1, box.y + 1, box.w - 2, box.h - 2);
    ctx.clip();

    const baseScale =
      fitMode === "cover"
        ? Math.max(box.w / iw, box.h / ih)
        : Math.min((box.w - 16) / iw, (box.h - 16) / ih);

    let scale = baseScale * (opts?.extraZoom ?? 1);
    let offsetX = 0;
    let offsetY = 0;

    if (fitMode === "contain" && !opts?.extraZoom) {
      if (sc.motion === "zoom-in") scale *= 0.96 + 0.04 * prog;
      else if (sc.motion === "zoom-out") scale *= 1.0 - 0.04 * prog;
      else if (sc.motion === "pan-down") {
        scale *= 0.98;
        offsetY += (0.5 - prog) * 10;
      } else {
        scale *= 0.98;
        offsetX += (0.5 - prog) * 12;
      }
    } else if (!opts?.extraZoom) {
      if (sc.motion === "zoom-in") scale *= 1 + 0.08 * prog;
      else if (sc.motion === "zoom-out") scale *= 1.08 - 0.08 * prog;
      else if (sc.motion === "pan-down") {
        scale *= 1.07;
        offsetY += (0.5 - prog) * 28;
      } else {
        scale *= 1.07;
        offsetX += (0.5 - prog) * 32;
      }
    }

    const dw = iw * scale;
    const dh = ih * scale;
    const focusX = opts?.focusX ?? 0.5;
    const focusY = opts?.focusY ?? 0.5;
    const dx = box.x + box.w / 2 - dw * focusX + offsetX;
    const dy = box.y + box.h / 2 - dh * focusY + offsetY;
    ctx.drawImage(img, dx, dy, dw, dh);
    ctx.restore();
  };

  const renderSceneWithLayout = (
    sc: StudioScene,
    prog: number,
    boxX: number,
    boxY: number,
    alpha: number,
    extraScale = 1
  ) => {
    const layout = sc.layout ?? "browser-stage";
    const renderer = SCENE_TEMPLATE_RENDERERS[layout] ?? SCENE_TEMPLATE_RENDERERS["browser-stage"];
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
    ctx.beginPath();
    ctx.rect(frameX, frameY, frameW, frameH);
    ctx.clip();
    if (extraScale !== 1) {
      const cx = boxX + frameW / 2;
      const cy = boxY + frameH / 2;
      ctx.translate(cx, cy);
      ctx.scale(extraScale, extraScale);
      ctx.translate(-cx, -cy);
    }
    renderer({
      ctx,
      frameX: boxX,
      frameY: boxY,
      frameW,
      frameH,
      isPortrait,
      scene: sc,
      sceneProgress: prog,
      theme,
      projectTitle,
      creatorHandle,
      drawImageIntoBox,
    });
    ctx.restore();
  };

  const tRaw = Math.max(0, Math.min(1, transitionAlpha));
  const eased = 1 - Math.pow(1 - tRaw, 3);
  const transition = scene.transition ?? "fade";

  if (prevScene && tRaw < 1 && transition !== "none") {
    if (transition === "slide-left") {
      renderSceneWithLayout(prevScene, 1, frameX - frameW * eased, frameY, 1);
      renderSceneWithLayout(scene, sceneProgress, frameX + frameW * (1 - eased), frameY, 1);
    } else if (transition === "slide-up") {
      renderSceneWithLayout(prevScene, 1, frameX, frameY - frameH * eased, 1);
      renderSceneWithLayout(scene, sceneProgress, frameX, frameY + frameH * (1 - eased), 1);
    } else if (transition === "zoom-fade") {
      renderSceneWithLayout(prevScene, 1, frameX, frameY, 1 - eased, 1 + 0.08 * eased);
      renderSceneWithLayout(scene, sceneProgress, frameX, frameY, eased, 0.94 + 0.06 * eased);
    } else {
      renderSceneWithLayout(prevScene, 1, frameX, frameY, 1 - eased);
      renderSceneWithLayout(scene, sceneProgress, frameX, frameY, eased);
    }
  } else {
    renderSceneWithLayout(scene, sceneProgress, frameX, frameY, 1);
  }

  // Headline + Highlight Pill
  const textY = frameY + frameH + (isPortrait ? 52 : 40);
  ctx.fillStyle = theme.text;
  ctx.font = `800 ${isPortrait ? 34 : 30}px sans-serif`;
  const hLines = wrapCanvasLines(ctx, scene.headline, frameW - 220).slice(0, 2);
  let curY = textY;
  for (const hl of hLines) {
    ctx.fillText(hl, padX, curY);
    curY += isPortrait ? 42 : 36;
  }

  if (scene.highlight) {
    ctx.font = "600 13px monospace";
    const hw = Math.min(240, ctx.measureText(scene.highlight).width + 26);
    const hx = width - padX - hw;
    const hy = textY - 24;
    ctx.fillStyle = theme.surface;
    ctx.fillRect(hx, hy, hw, 32);
    ctx.strokeStyle = `${theme.accent}80`;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(hx, hy, hw, 32);
    ctx.fillStyle = theme.accent;
    ctx.fillText(scene.highlight.slice(0, 26), hx + 13, hy + 20);
  }

  // Karaoke Subtitle Bar
  const subBoxY = height - (isPortrait ? 210 : 122);
  const subBoxH = isPortrait ? 142 : 82;
  ctx.fillStyle = "rgba(19, 21, 25, 0.94)";
  ctx.fillRect(padX, subBoxY, frameW, subBoxH);
  ctx.strokeStyle = "rgba(255, 255, 255, 0.1)";
  ctx.lineWidth = 1;
  ctx.strokeRect(padX, subBoxY, frameW, subBoxH);

  const words = (scene.narration || "").split(/\s+/).filter(Boolean);
  const activeWordIdx = Math.floor(sceneProgress * words.length);
  ctx.font = `600 ${isPortrait ? 22 : 18}px sans-serif`;

  let wx = padX + 18;
  let wy = subBoxY + (isPortrait ? 38 : 31);
  const maxWx = padX + frameW - 18;
  for (let wi = 0; wi < words.length; wi++) {
    const word = `${words[wi]} `;
    const ww = ctx.measureText(word).width;
    if (wx + ww > maxWx) {
      wx = padX + 18;
      wy += isPortrait ? 30 : 25;
      if (wy > subBoxY + subBoxH - 12) break;
    }
    ctx.fillStyle = wi === activeWordIdx ? theme.accent : wi < activeWordIdx ? "#ffffff" : "#6b7280";
    ctx.fillText(word, wx, wy);
    wx += ww;
  }

  // Bottom Timeline Progress Bar
  const barY = height - 18;
  ctx.fillStyle = "rgba(255, 255, 255, 0.1)";
  ctx.fillRect(padX, barY, frameW, 5);
  const overall = (sceneIndex + sceneProgress) / Math.max(1, totalScenes);
  ctx.fillStyle = theme.accent;
  ctx.fillRect(padX, barY, frameW * overall, 5);

  ctx.restore();
}

function scheduleProceduralBgm(
  audioCtx: AudioContext,
  destNode: MediaStreamAudioDestinationNode,
  preset: BgmPreset,
  totalSec: number,
  duck: boolean
): () => void {
  if (preset === "silent" || preset === "online" || preset === "custom") return () => {};
  const master = audioCtx.createGain();
  master.gain.value = duck ? 0.08 : 0.14;
  master.connect(destNode);

  const presets = {
    pulse: { notes: [220, 261.63, 329.63, 392, 329.63, 293.66], step: 0.45, type: "triangle" as OscillatorType },
    lofi: { notes: [196, 246.94, 293.66, 369.99], step: 0.9, type: "sine" as OscillatorType },
    minimal: { notes: [146.83, 220, 293.66], step: 1.4, type: "sine" as OscillatorType },
  };
  const cfg = presets[preset];
  const startTime = audioCtx.currentTime + 0.05;
  const oscs: OscillatorNode[] = [];

  let t = 0;
  let stepIdx = 0;
  while (t < totalSec) {
    const osc = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    osc.type = cfg.type;
    osc.frequency.value = cfg.notes[stepIdx % cfg.notes.length] ?? 220;
    const noteStart = startTime + t;
    const dur = Math.min(cfg.step * 0.92, totalSec - t + 0.05);
    g.gain.setValueAtTime(0.0001, noteStart);
    g.gain.exponentialRampToValueAtTime(0.32, noteStart + 0.04);
    g.gain.exponentialRampToValueAtTime(0.0001, noteStart + Math.max(0.08, dur));
    osc.connect(g);
    g.connect(master);
    osc.start(noteStart);
    osc.stop(noteStart + Math.max(0.1, dur) + 0.02);
    oscs.push(osc);
    t += cfg.step;
    stepIdx++;
  }

  return () => {
    for (const o of oscs) {
      try {
        o.stop();
      } catch {
        // ignore
      }
    }
  };
}

async function fetchTtsAudioBuffer(
  text: string,
  provider: StudioTtsProvider,
  apiKey: string | undefined,
  voice: string | undefined,
  lang: "en" | "bn",
  audioCtx: AudioContext
): Promise<AudioBuffer | null> {
  if (provider === "silent") return null;
  if ((provider === "openai" || provider === "elevenlabs") && !apiKey) return null;
  try {
    const res = await fetch("/api/studio/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, provider, apiKey, voice, lang }),
    });
    if (!res.ok) return null;
    const arr = await res.arrayBuffer();
    return await audioCtx.decodeAudioData(arr);
  } catch {
    return null;
  }
}

export async function renderSingleSlidePreview(params: {
  canvas: HTMLCanvasElement;
  projectTitle: string;
  creatorHandle?: string;
  theme?: StudioTheme;
  scene: StudioScene;
  sceneIndex: number;
  totalScenes: number;
  assets: StudioVisualAsset[];
  prevScene?: StudioScene | null;
  progress?: number;
}): Promise<void> {
  const {
    canvas,
    projectTitle,
    creatorHandle,
    theme,
    scene,
    sceneIndex,
    totalScenes,
    assets,
    prevScene = null,
    progress = 0.65,
  } = params;
  const ctx = canvas.getContext("2d");
  if (!ctx || !assets.length) return;

  const decodedAssets: DecodedAsset[] = [];
  for (const asset of assets) {
    decodedAssets.push({ ...asset, img: await decodeImage(asset.dataUrl) });
  }

  drawSceneFrame(ctx, canvas.width, canvas.height, {
    projectTitle,
    creatorHandle,
    theme,
    scene,
    sceneIndex,
    totalScenes,
    sceneProgress: progress,
    assets: decodedAssets,
    prevScene,
    transitionAlpha: 1,
  });
}

async function loadExternalBgmBuffer(
  bgmPreset: BgmPreset,
  bgmUrl: string | undefined,
  bgmQuery: string | undefined,
  bgmFile: File | null | undefined,
  audioCtx: AudioContext
): Promise<AudioBuffer | null> {
  try {
    if (bgmPreset === "custom" && bgmFile) {
      const arr = await bgmFile.arrayBuffer();
      return await audioCtx.decodeAudioData(arr);
    }
    if (bgmPreset === "online" && (bgmUrl?.trim() || bgmQuery?.trim())) {
      const res = await fetch("/api/studio/bgm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: bgmUrl?.trim() || undefined,
          query: bgmQuery?.trim() || undefined,
        }),
      });
      if (!res.ok) return null;
      const arr = await res.arrayBuffer();
      return await audioCtx.decodeAudioData(arr);
    }
  } catch {
    return null;
  }
  return null;
}

function getCandidateMimeTypes(hasAudio: boolean): string[] {
  if (typeof MediaRecorder === "undefined") return [""];
  const list = hasAudio
    ? [
        "video/webm;codecs=vp8,opus",
        "video/webm;codecs=vp9,opus",
        "video/webm",
        "video/mp4;codecs=avc1,mp4a.40.2",
      ]
    : ["video/webm;codecs=vp8", "video/webm;codecs=vp9", "video/webm", "video/mp4"];
  const supported = list.filter((m) => MediaRecorder.isTypeSupported(m));
  return supported.length ? supported : [""];
}

export async function renderStoryboardToVideoFile(params: {
  canvas: HTMLCanvasElement;
  projectTitle: string;
  creatorHandle?: string;
  theme?: StudioTheme;
  scenes: StudioScene[];
  assets: StudioVisualAsset[];
  bgmPreset: BgmPreset;
  bgmUrl?: string;
  bgmQuery?: string;
  bgmFile?: File | null;
  voiceMode: StudioTtsProvider;
  scriptLang: "en" | "bn";
  byok?: StudioByokConfig;
  onProgress?: (pct: number, statusText: string) => void;
}): Promise<{ file: File; durationSec: number }> {
  const {
    canvas,
    projectTitle,
    creatorHandle,
    theme,
    scenes,
    assets,
    bgmPreset,
    bgmUrl,
    bgmQuery,
    bgmFile,
    voiceMode,
    scriptLang,
    byok,
    onProgress,
  } = params;
  if (!scenes.length) throw new Error("Add at least one storyboard scene before rendering.");
  if (!assets.length) throw new Error("Add at least one screenshot before rendering.");
  if (typeof MediaRecorder === "undefined" || typeof canvas.captureStream !== "function") {
    throw new Error("This browser does not support MediaRecorder canvas capture.");
  }

  onProgress?.(2, "Decoding screenshot frames...");
  const decodedAssets: DecodedAsset[] = [];
  for (const asset of assets) {
    decodedAssets.push({ ...asset, img: await decodeImage(asset.dataUrl) });
  }

  const workingScenes = scenes.map((s) => ({ ...s }));
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  const audioCtx = AudioCtx ? new AudioCtx() : null;
  let audioDest: MediaStreamAudioDestinationNode | null = null;
  let keepAliveOsc: OscillatorNode | null = null;
  let stopBgm = () => {};
  let externalBgmBuffer: AudioBuffer | null = null;
  const ttsBuffers: Array<AudioBuffer | null> = [];

  if (audioCtx) {
    if (audioCtx.state === "suspended") {
      await audioCtx.resume().catch(() => {});
    }
    audioDest = audioCtx.createMediaStreamDestination();
    try {
      keepAliveOsc = audioCtx.createOscillator();
      const silentGain = audioCtx.createGain();
      silentGain.gain.value = 0.00001;
      keepAliveOsc.connect(silentGain);
      silentGain.connect(audioDest);
      keepAliveOsc.start();
    } catch {
      keepAliveOsc = null;
    }

    if (bgmPreset === "online" || bgmPreset === "custom") {
      onProgress?.(4, "Loading background music track...");
      externalBgmBuffer = await loadExternalBgmBuffer(bgmPreset, bgmUrl, bgmQuery, bgmFile, audioCtx);
    }

    if (voiceMode !== "silent") {
      onProgress?.(6, "Synthesizing neural voiceovers...");
      for (let i = 0; i < workingScenes.length; i++) {
        const sc = workingScenes[i];
        if (!sc) {
          ttsBuffers.push(null);
          continue;
        }
        const buf = await fetchTtsAudioBuffer(
          sc.narration,
          voiceMode,
          byok?.ttsApiKey?.trim(),
          byok?.ttsVoice?.trim(),
          scriptLang,
          audioCtx
        );
        ttsBuffers.push(buf);
        if (buf && buf.duration > sc.durationSec - 0.3) {
          sc.durationSec = Number((buf.duration + 0.35).toFixed(1));
        }
      }
    }
  }

  const totalDurationSec = workingScenes.reduce((sum, s) => sum + Number(s.durationSec || 2.8), 0);
  const hasVoiceAudio = ttsBuffers.some(Boolean);

  if (audioCtx && audioDest) {
    if (externalBgmBuffer) {
      const bgmSrc = audioCtx.createBufferSource();
      bgmSrc.buffer = externalBgmBuffer;
      bgmSrc.loop = true;
      const bgmGain = audioCtx.createGain();
      bgmGain.gain.value = hasVoiceAudio ? 0.12 : 0.28;
      bgmSrc.connect(bgmGain);
      bgmGain.connect(audioDest);
      bgmSrc.start(audioCtx.currentTime + 0.04);
      bgmSrc.stop(audioCtx.currentTime + totalDurationSec + 0.1);
      stopBgm = () => {
        try {
          bgmSrc.stop();
        } catch {
          // ignore
        }
      };
    } else {
      stopBgm = scheduleProceduralBgm(
        audioCtx,
        audioDest,
        bgmPreset,
        totalDurationSec,
        hasVoiceAudio
      );
    }

    let offset = 0.08;
    for (let i = 0; i < workingScenes.length; i++) {
      const sc = workingScenes[i];
      const buf = ttsBuffers[i];
      if (buf) {
        const src = audioCtx.createBufferSource();
        src.buffer = buf;
        const voiceGain = audioCtx.createGain();
        voiceGain.gain.value = 1.15;
        src.connect(voiceGain);
        voiceGain.connect(audioDest);
        src.start(audioCtx.currentTime + offset);
      }
      offset += Number(sc?.durationSec || 2.8);
    }
  }

  const windows: Array<{ start: number; end: number; dur: number; scene: StudioScene }> = [];
  let acc = 0;
  for (const sc of workingScenes) {
    const d = Number(sc.durationSec || 2.8);
    windows.push({ start: acc, end: acc + d, dur: d, scene: sc });
    acc += d;
  }

  const canvasStream = canvas.captureStream(30);
  const audioTracks = audioDest ? audioDest.stream.getAudioTracks() : [];
  const mimeCandidates = audioTracks.length > 0 ? getCandidateMimeTypes(true) : getCandidateMimeTypes(false);
  const stream =
    audioTracks.length > 0
      ? new MediaStream([...canvasStream.getVideoTracks(), ...audioTracks])
      : canvasStream;

  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Could not acquire 2D canvas context.");

  const mimeType = mimeCandidates[0];
  const chunks: BlobPart[] = [];
  const recorder = mimeType
    ? new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 2_500_000 })
    : new MediaRecorder(stream);

  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };

  const stoppedPromise = new Promise<File>((resolve, reject) => {
    recorder.onstop = () => {
      const finalMime = recorder.mimeType || mimeType || "video/webm";
      const normalizedMime = finalMime.includes("mp4") ? "video/mp4" : "video/webm";
      const ext = normalizedMime === "video/mp4" ? "mp4" : "webm";
      const blob = new Blob(chunks, { type: normalizedMime });
      if (!blob.size) {
        reject(new Error("Recorded video buffer was empty."));
        return;
      }
      resolve(new File([blob], `arrakis-pitch.${ext}`, { type: normalizedMime }));
    };
    recorder.onerror = () => reject(new Error("MediaRecorder encoding failed."));
  });

  try {
    recorder.start(250);
    const t0 = performance.now();

    await new Promise<void>((resolveLoop) => {
      let rafId = 0;
      let timerId = 0;
      let finished = false;

      const tick = () => {
        if (finished) return;
        const elapsedSec = (performance.now() - t0) / 1000;
        const clamped = Math.min(elapsedSec, totalDurationSec);

        let sIdx = windows.findIndex((win) => clamped >= win.start && clamped < win.end);
        if (sIdx === -1) sIdx = windows.length - 1;
        const w = windows[sIdx];
        if (!w) return;
        const sceneProg = Math.max(0, Math.min(1, (clamped - w.start) / w.dur));
        const transitionAlpha = Math.min(1, (clamped - w.start) / 0.35);

        drawSceneFrame(ctx, canvas.width, canvas.height, {
          projectTitle,
          creatorHandle,
          theme,
          scene: w.scene,
          sceneIndex: sIdx,
          totalScenes: workingScenes.length,
          sceneProgress: sceneProg,
          assets: decodedAssets,
          prevScene: sIdx > 0 ? (windows[sIdx - 1]?.scene ?? null) : null,
          transitionAlpha: sIdx > 0 ? transitionAlpha : 1,
        });

        const pct = Math.min(99, Math.round((clamped / totalDurationSec) * 100));
        onProgress?.(pct, `Rendering scene ${sIdx + 1}/${workingScenes.length}...`);

        if (elapsedSec >= totalDurationSec || recorder.state === "inactive") {
          finished = true;
          cancelAnimationFrame(rafId);
          window.clearInterval(timerId);
          resolveLoop();
          return;
        }
        rafId = requestAnimationFrame(tick);
      };

      timerId = window.setInterval(tick, 45);
      rafId = requestAnimationFrame(tick);
    });

    if (recorder.state !== "inactive") {
      recorder.stop();
    }
    const file = await stoppedPromise;
    onProgress?.(100, "Pitch video ready!");
    return { file, durationSec: Math.ceil(totalDurationSec) };
  } finally {
    stopBgm();
    if (keepAliveOsc) {
      try {
        keepAliveOsc.stop();
      } catch {
        // ignore
      }
    }
    if ("speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    if (audioCtx) {
      audioCtx.close().catch(() => {});
    }
  }
}
