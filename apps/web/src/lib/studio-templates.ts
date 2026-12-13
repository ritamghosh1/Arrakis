import type { StudioScene, StudioSceneLayout, StudioTheme } from "@arrakis/contracts";

export const DEFAULT_STUDIO_THEME: StudioTheme = {
  aesthetic: "dark-glass",
  bg: "#0b0c0e",
  surface: "#14171f",
  accent: "#f59e0b",
  text: "#ffffff",
};

export function wrapCanvasLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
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

export interface TemplateRenderContext {
  ctx: CanvasRenderingContext2D;
  frameX: number;
  frameY: number;
  frameW: number;
  frameH: number;
  isPortrait: boolean;
  scene: StudioScene;
  sceneProgress: number;
  theme: StudioTheme;
  projectTitle: string;
  creatorHandle?: string;
  drawImageIntoBox: (
    sc: StudioScene,
    box: { x: number; y: number; w: number; h: number },
    prog: number,
    alpha: number,
    opts?: { focusX?: number; focusY?: number; extraZoom?: number }
  ) => void;
}

export type TemplateRenderFn = (rc: TemplateRenderContext) => void;

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

const renderKineticHook: TemplateRenderFn = ({
  ctx,
  frameX,
  frameY,
  frameW,
  frameH,
  isPortrait,
  scene,
  sceneProgress,
  theme,
  drawImageIntoBox,
}) => {
  drawImageIntoBox(scene, { x: frameX, y: frameY, w: frameW, h: frameH }, sceneProgress, 0.28);

  ctx.save();
  ctx.fillStyle = "rgba(8, 10, 14, 0.64)";
  ctx.fillRect(frameX, frameY, frameW, frameH);

  const words = (scene.headline || "").split(/\s+/).filter(Boolean);
  const visibleCount = Math.max(1, Math.ceil(words.length * Math.min(1, sceneProgress * 1.45)));
  const shownText = words.slice(0, visibleCount).join(" ");

  ctx.font = `800 ${isPortrait ? 40 : 48}px sans-serif`;
  ctx.textAlign = "center";
  const lines = wrapCanvasLines(ctx, shownText, frameW - 64).slice(0, 3);
  const lineH = isPortrait ? 48 : 56;
  let y = frameY + frameH / 2 - ((lines.length - 1) * lineH) / 2;

  for (const line of lines) {
    ctx.fillStyle = theme.text;
    ctx.fillText(line, frameX + frameW / 2, y);
    y += lineH;
  }

  // Animated accent underline
  const barW = Math.min(180, frameW * 0.32) * Math.min(1, sceneProgress * 1.6);
  ctx.fillStyle = theme.accent;
  ctx.fillRect(frameX + (frameW - barW) / 2, y - 16, barW, 5);
  ctx.restore();
};

const renderBrowserStage: TemplateRenderFn = ({
  ctx,
  frameX,
  frameY,
  frameW,
  frameH,
  scene,
  sceneProgress,
  theme,
  projectTitle,
  drawImageIntoBox,
}) => {
  const chromeH = 32;
  ctx.save();
  ctx.fillStyle = theme.surface;
  ctx.fillRect(frameX, frameY, frameW, chromeH);

  const dots = ["#ef4444", "#f59e0b", "#10b981"];
  dots.forEach((c, i) => {
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.arc(frameX + 18 + i * 16, frameY + chromeH / 2, 4.5, 0, Math.PI * 2);
    ctx.fill();
  });

  ctx.fillStyle = "rgba(255,255,255,0.55)";
  ctx.font = "600 12px monospace";
  ctx.fillText(projectTitle.slice(0, 40), frameX + 76, frameY + 20);
  ctx.restore();

  drawImageIntoBox(
    scene,
    { x: frameX, y: frameY + chromeH, w: frameW, h: frameH - chromeH },
    sceneProgress,
    1
  );
};

const renderSpotlightZoom: TemplateRenderFn = ({
  ctx,
  frameX,
  frameY,
  frameW,
  frameH,
  scene,
  sceneProgress,
  theme,
  drawImageIntoBox,
}) => {
  const focus = scene.focusRegion ?? { x: 0.5, y: 0.45, zoom: 1.55 };
  const eased = 1 - Math.pow(1 - Math.min(1, sceneProgress * 1.25), 3);
  const currentZoom = 1 + (focus.zoom - 1) * eased;

  drawImageIntoBox(scene, { x: frameX, y: frameY, w: frameW, h: frameH }, sceneProgress, 1, {
    focusX: focus.x,
    focusY: focus.y,
    extraZoom: currentZoom,
  });

  const cx = frameX + frameW * (scene.callout?.x ?? focus.x);
  const cy = frameY + frameH * (scene.callout?.y ?? focus.y);

  ctx.save();
  const pulseR = 16 + Math.sin(sceneProgress * Math.PI * 4) * 5;
  ctx.strokeStyle = theme.accent;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(cx, cy, pulseR, 0, Math.PI * 2);
  ctx.stroke();

  if (scene.callout?.label) {
    ctx.font = "700 13px sans-serif";
    const tw = Math.min(220, ctx.measureText(scene.callout.label).width + 24);
    const pillX = Math.max(frameX + 12, Math.min(frameX + frameW - tw - 12, cx - tw / 2));
    const pillY = Math.max(frameY + 12, cy - pulseR - 36);
    ctx.fillStyle = theme.accent;
    drawRoundedRect(ctx, pillX, pillY, tw, 28, 8);
    ctx.fill();
    ctx.fillStyle = "#0b0c0e";
    ctx.fillText(scene.callout.label.slice(0, 30), pillX + 12, pillY + 18);
  }
  ctx.restore();
};

const renderSplitCompare: TemplateRenderFn = ({
  ctx,
  frameX,
  frameY,
  frameW,
  frameH,
  isPortrait,
  scene,
  sceneProgress,
  theme,
  projectTitle,
  drawImageIntoBox,
}) => {
  drawImageIntoBox(scene, { x: frameX, y: frameY, w: frameW, h: frameH }, sceneProgress, 0.22);

  ctx.save();
  const gap = 14;
  const pad = 20;
  const leftText = scene.compareLeft || "Manual copy-paste & slow boilerplate";
  const rightText = scene.compareRight || `Instant results with ${projectTitle.split("—")[0]?.trim() || "this app"}`;

  if (isPortrait) {
    const cardW = frameW - pad * 2;
    const cardH = (frameH - pad * 2 - gap) / 2;
    drawCompareCard(ctx, frameX + pad, frameY + pad, cardW, cardH, "BEFORE", leftText, "#ef4444", theme);
    drawCompareCard(ctx, frameX + pad, frameY + pad + cardH + gap, cardW, cardH, "AFTER", rightText, theme.accent, theme);
  } else {
    const cardW = (frameW - pad * 2 - gap) / 2;
    const cardH = frameH - pad * 2;
    drawCompareCard(ctx, frameX + pad, frameY + pad, cardW, cardH, "BEFORE", leftText, "#ef4444", theme);
    drawCompareCard(ctx, frameX + pad + cardW + gap, frameY + pad, cardW, cardH, "AFTER", rightText, theme.accent, theme);
  }
  ctx.restore();
};

function drawCompareCard(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  label: string,
  body: string,
  borderColor: string,
  theme: StudioTheme
) {
  ctx.fillStyle = "rgba(17, 19, 24, 0.9)";
  drawRoundedRect(ctx, x, y, w, h, 14);
  ctx.fill();
  ctx.strokeStyle = borderColor;
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = borderColor;
  ctx.font = "700 12px monospace";
  ctx.fillText(label, x + 18, y + 32);

  ctx.fillStyle = theme.text;
  ctx.font = "700 20px sans-serif";
  const lines = wrapCanvasLines(ctx, body, w - 36).slice(0, 4);
  let ly = y + 66;
  for (const line of lines) {
    ctx.fillText(line, x + 18, ly);
    ly += 28;
  }
}

const renderTerminalCode: TemplateRenderFn = ({
  ctx,
  frameX,
  frameY,
  frameW,
  frameH,
  scene,
  sceneProgress,
  theme,
  drawImageIntoBox,
}) => {
  drawImageIntoBox(scene, { x: frameX, y: frameY, w: frameW, h: frameH }, sceneProgress, 0.25);

  ctx.save();
  const pad = 26;
  const boxX = frameX + pad;
  const boxY = frameY + pad;
  const boxW = frameW - pad * 2;
  const boxH = frameH - pad * 2;

  ctx.fillStyle = "rgba(9, 13, 16, 0.94)";
  drawRoundedRect(ctx, boxX, boxY, boxW, boxH, 14);
  ctx.fill();
  ctx.strokeStyle = theme.accent;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  const snippet = scene.codeSnippet || scene.headline || "$ npx arrakis-demo run";
  const chars = Math.max(1, Math.floor(snippet.length * Math.min(1, sceneProgress * 1.4)));
  const typed = snippet.slice(0, chars) + (sceneProgress < 0.9 ? "▋" : "");

  ctx.fillStyle = theme.accent;
  ctx.font = "700 12px monospace";
  ctx.fillText("TERMINAL", boxX + 20, boxY + 30);

  ctx.fillStyle = "#e5e7eb";
  ctx.font = "600 18px monospace";
  const lines = wrapCanvasLines(ctx, typed, boxW - 40).slice(0, 5);
  let ly = boxY + 70;
  for (const line of lines) {
    ctx.fillText(line, boxX + 20, ly);
    ly += 28;
  }
  ctx.restore();
};

const renderMetricCards: TemplateRenderFn = ({
  ctx,
  frameX,
  frameY,
  frameW,
  frameH,
  scene,
  sceneProgress,
  theme,
  drawImageIntoBox,
}) => {
  drawImageIntoBox(scene, { x: frameX, y: frameY, w: frameW, h: frameH }, sceneProgress, 0.85);

  const items = scene.metrics && scene.metrics.length > 0 ? scene.metrics : [scene.highlight || "Live Demo"];
  ctx.save();
  const pillY = frameY + frameH - 54;
  let px = frameX + 18;
  ctx.font = "700 14px monospace";
  for (let i = 0; i < items.length; i++) {
    const item = items[i] ?? "";
    const threshold = i * 0.16;
    if (sceneProgress < threshold) continue;
    const pw = Math.min(220, ctx.measureText(item).width + 28);
    if (px + pw > frameX + frameW - 12) break;
    ctx.fillStyle = "rgba(11, 12, 14, 0.9)";
    drawRoundedRect(ctx, px, pillY, pw, 36, 10);
    ctx.fill();
    ctx.strokeStyle = theme.accent;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = theme.accent;
    ctx.fillText(item.slice(0, 24), px + 14, pillY + 23);
    px += pw + 10;
  }
  ctx.restore();
};

const renderCtaEndcard: TemplateRenderFn = ({
  ctx,
  frameX,
  frameY,
  frameW,
  frameH,
  isPortrait,
  scene,
  sceneProgress,
  theme,
  projectTitle,
  creatorHandle,
  drawImageIntoBox,
}) => {
  drawImageIntoBox(scene, { x: frameX, y: frameY, w: frameW, h: frameH }, sceneProgress, 0.25);

  ctx.save();
  ctx.fillStyle = "rgba(8, 10, 14, 0.72)";
  ctx.fillRect(frameX, frameY, frameW, frameH);

  ctx.textAlign = "center";
  const cx = frameX + frameW / 2;
  const cy = frameY + frameH / 2;

  ctx.fillStyle = theme.text;
  ctx.font = `800 ${isPortrait ? 30 : 38}px sans-serif`;
  const lines = wrapCanvasLines(
    ctx,
    "What are you waiting for? Try live on Arrakis.",
    frameW - 60
  ).slice(0, 3);
  let y = cy - 34;
  for (const line of lines) {
    ctx.fillText(line, cx, y);
    y += isPortrait ? 38 : 46;
  }

  // CTA Pill
  const pulse = 1 + Math.sin(sceneProgress * Math.PI * 4) * 0.03;
  const btnW = 240 * pulse;
  const btnH = 42;
  ctx.fillStyle = theme.accent;
  drawRoundedRect(ctx, cx - btnW / 2, y + 6, btnW, btnH, 12);
  ctx.fill();
  ctx.fillStyle = "#0b0c0e";
  ctx.font = "800 15px sans-serif";
  ctx.fillText(`Try ${projectTitle.split("—")[0]?.trim().slice(0, 18) || "Build"} →`, cx, y + 32);

  if (creatorHandle) {
    ctx.fillStyle = "rgba(255,255,255,0.75)";
    ctx.font = "600 13px monospace";
    ctx.fillText(`Built by @${creatorHandle.replace(/^@/, "")}`, cx, y + 72);
  }
  ctx.restore();
};

/**
 * Extensible registry of scene layout renderers.
 * Add new layouts here without changing the compositor loop.
 */
export const SCENE_TEMPLATE_RENDERERS: Record<StudioSceneLayout, TemplateRenderFn> = {
  "kinetic-hook": renderKineticHook,
  "browser-stage": renderBrowserStage,
  "spotlight-zoom": renderSpotlightZoom,
  "split-compare": renderSplitCompare,
  "terminal-code": renderTerminalCode,
  "metric-cards": renderMetricCards,
  "cta-endcard": renderCtaEndcard,
};
