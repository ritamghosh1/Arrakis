import { loadStudioEnvFiles } from "./env.ts";
loadStudioEnvFiles();

import { type IncomingMessage, type ServerResponse, createServer } from "node:http";
import type {
  StudioCaptureRequest,
  StudioCaptureResponse,
  StudioStoryboardRequest,
  StudioStoryboardResponse,
  StudioTtsProvider,
  StudioWarning,
} from "@arrakis/contracts";
import { runBrowserTraversal } from "./bot.ts";
import { fetchGitHubContext } from "./github.ts";
import { synthesizeEdgeTtsMp3, synthesizeGeminiTtsWav } from "./tts.ts";
import {
  buildDeterministicStoryboard,
  generateStoryboardWithVlm,
  resolveVlmConfig,
} from "./vlm.ts";

const PORT = Number(process.env.STUDIO_PORT ?? 4004);
const MAX_BODY_BYTES = 16 * 1024 * 1024; // 16 MiB for base64 screenshots in storyboard requests

function sendJson(res: ServerResponse, status: number, payload: unknown) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(payload));
}

async function readJsonBody<T>(req: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.byteLength;
    if (total > MAX_BODY_BYTES) {
      throw new Error("Request body too large.");
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString("utf-8");
  return (raw ? JSON.parse(raw) : {}) as T;
}

const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  const url = new URL(req.url ?? "/", `http://localhost:${PORT}`);

  if (req.method === "GET" && url.pathname === "/healthz") {
    sendJson(res, 200, {
      status: "ok",
      service: "studio",
      serverVlmConfigured: Boolean(process.env.FEATHERLESS_API_KEY?.trim()),
    });
    return;
  }

  if (req.method === "POST" && url.pathname === "/capture") {
    try {
      const body = await readJsonBody<StudioCaptureRequest>(req);
      const liveUrl = body.liveUrl?.trim() ?? "";
      const githubUrl = body.githubUrl?.trim() ?? "";

      if (!liveUrl && !githubUrl) {
        sendJson(res, 400, { error: "Provide at least a Live App URL or GitHub URL." });
        return;
      }

      const [ghResult, botResult] = await Promise.all([
        fetchGitHubContext(githubUrl || undefined),
        liveUrl
          ? runBrowserTraversal({
              liveUrl,
              maxSteps: body.maxSteps,
              traversalSystemPrompt: body.traversalSystemPrompt,
              byok: body.byok,
            })
          : Promise.resolve({
              assets: [],
              actions: [],
              warnings: [] as StudioWarning[],
              logs: ["No Live URL provided; skipped browser traversal."],
              pageMeta: { title: "", description: "", url: "" },
            }),
      ]);

      const warnings = [...botResult.warnings, ...ghResult.warnings];
      const blocked = warnings.some(
        (w) => w.code === "auth_required" || w.code === "captcha_detected" || w.code === "ssrf_blocked"
      );

      const response: StudioCaptureResponse = {
        ok: !blocked,
        assets: botResult.assets,
        actions: botResult.actions,
        warnings,
        logs: [...botResult.logs, ...ghResult.logs],
        pageMeta: botResult.pageMeta,
        repoData: ghResult.repoData,
        readmeHighlights: ghResult.readmeHighlights,
      };
      sendJson(res, 200, response);
    } catch (err) {
      sendJson(res, 500, {
        error: err instanceof Error ? err.message : "Capture failed.",
      });
    }
    return;
  }

  if (req.method === "POST" && url.pathname === "/storyboard") {
    try {
      const body = await readJsonBody<StudioStoryboardRequest>(req);
      if (!body.title?.trim() && !body.description?.trim()) {
        sendJson(res, 400, { error: "Title or description is required to generate a storyboard." });
        return;
      }

      const warnings: StudioWarning[] = [];
      const vlmConfig = resolveVlmConfig(body.byok);
      if (vlmConfig) {
        try {
          const generated = await generateStoryboardWithVlm(body, vlmConfig);
          const response: StudioStoryboardResponse = {
            engine: generated.engine,
            scenes: generated.scenes,
            warnings,
          };
          sendJson(res, 200, response);
          return;
        } catch (err) {
          warnings.push({
            code: "vlm_unavailable",
            message: `VLM storyboard failed (${err instanceof Error ? err.message : "unknown error"}); generated deterministic draft instead.`,
          });
        }
      } else {
        warnings.push({
          code: "vlm_unavailable",
          message:
            "No VLM key configured (Featherless server key or BYOK). Generated deterministic draft script — you can edit every scene below.",
        });
      }

      const fallbackScenes = buildDeterministicStoryboard(body);
      const response: StudioStoryboardResponse = {
        engine: "Deterministic Draft (No VLM Key)",
        scenes: fallbackScenes,
        warnings,
      };
      sendJson(res, 200, response);
    } catch (err) {
      sendJson(res, 500, {
        error: err instanceof Error ? err.message : "Storyboard generation failed.",
      });
    }
    return;
  }

  if (req.method === "POST" && url.pathname === "/tts") {
    try {
      const body = await readJsonBody<{
        text: string;
        provider: StudioTtsProvider;
        apiKey?: string;
        lang?: "en" | "bn";
        voice?: string;
      }>(req);

      const text = (body.text ?? "").trim().slice(0, 800);
      const key = (body.apiKey ?? "").trim();
      const voice = (body.voice ?? "").trim() || "Kore";
      if (!text) {
        sendJson(res, 400, { error: "Text is required for TTS." });
        return;
      }

      if (body.provider === "gemini") {
        const geminiKey = key || process.env.GEMINI_TTS?.trim() || "";
        if (!geminiKey) {
          sendJson(res, 400, { error: "GEMINI_TTS key is not configured in .env.local or BYOK." });
          return;
        }
        const wav = await synthesizeGeminiTtsWav(text, geminiKey, voice);
        res.writeHead(200, { "Content-Type": "audio/wav" });
        res.end(wav);
        return;
      }

      if (body.provider === "browser") {
        const serverGeminiKey = process.env.GEMINI_TTS?.trim();
        if (serverGeminiKey) {
          try {
            const wav = await synthesizeGeminiTtsWav(text, serverGeminiKey, voice);
            res.writeHead(200, { "Content-Type": "audio/wav" });
            res.end(wav);
            return;
          } catch {
            // Fall back to Edge TTS if Gemini TTS quota/network fails
          }
        }
        const buf = await synthesizeEdgeTtsMp3(text, body.lang === "bn" ? "bn" : "en");
        res.writeHead(200, { "Content-Type": "audio/mpeg" });
        res.end(buf);
        return;
      }

      if (!key) {
        sendJson(res, 400, { error: "TTS API key is required for this provider." });
        return;
      }

      if (body.provider === "openai") {
        const ttsRes = await fetch("https://api.openai.com/v1/audio/speech", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${key}`,
          },
          body: JSON.stringify({
            model: "tts-1",
            voice: "alloy",
            input: text,
            response_format: "mp3",
          }),
          signal: AbortSignal.timeout(15_000),
        });
        if (!ttsRes.ok) {
          sendJson(res, 502, { error: `OpenAI TTS rejected request (${ttsRes.status}).` });
          return;
        }
        const buf = Buffer.from(await ttsRes.arrayBuffer());
        res.writeHead(200, { "Content-Type": "audio/mpeg" });
        res.end(buf);
        return;
      }

      if (body.provider === "elevenlabs") {
        const voiceId = "21m00Tcm4TlvDq8ikWAM";
        const ttsRes = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voiceId}`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "xi-api-key": key,
          },
          body: JSON.stringify({
            text,
            model_id: "eleven_multilingual_v2",
          }),
          signal: AbortSignal.timeout(15_000),
        });
        if (!ttsRes.ok) {
          sendJson(res, 502, { error: `ElevenLabs TTS rejected request (${ttsRes.status}).` });
          return;
        }
        const buf = Buffer.from(await ttsRes.arrayBuffer());
        res.writeHead(200, { "Content-Type": "audio/mpeg" });
        res.end(buf);
        return;
      }

      sendJson(res, 400, { error: "Unsupported TTS provider." });
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : "TTS proxy failed." });
    }
    return;
  }

  sendJson(res, 404, { error: "Not found" });
});

if (process.env.NODE_ENV !== "test") {
  server.listen(PORT, () => {
    console.log(`[arrakis:studio] Listening on http://localhost:${PORT}`);
  });
}
