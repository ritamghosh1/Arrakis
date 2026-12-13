import assert from "node:assert/strict";
import test from "node:test";
import { classifyPageGate } from "./gate.ts";
import { extractReadmeHighlights, parseGithubRepo } from "./github.ts";
import { isTransientError, withRetry } from "./retry.ts";
import { isBlockedIpAddress, validateSafeHttpUrl } from "./ssrf.ts";
import {
  DEFAULT_FEATHERLESS_BASE_URL,
  parseCriticReviews,
  resolveVlmConfig,
  sanitizeStoryboardScenes,
} from "./vlm.ts";

test("SSRF guard blocks private IPs, localhost, and non-http schemes", () => {
  assert.equal(validateSafeHttpUrl("http://localhost:3000").ok, false);
  assert.equal(validateSafeHttpUrl("http://127.0.0.1/admin").ok, false);
  assert.equal(validateSafeHttpUrl("http://169.254.169.254/latest/meta-data").ok, false);
  assert.equal(validateSafeHttpUrl("http://192.168.1.5").ok, false);
  assert.equal(validateSafeHttpUrl("http://10.0.0.1").ok, false);
  assert.equal(validateSafeHttpUrl("file:///etc/passwd").ok, false);
  assert.equal(validateSafeHttpUrl("https://user:pass@example.com").ok, false);
  assert.equal(validateSafeHttpUrl("https://example.com/demo").ok, true);

  assert.equal(isBlockedIpAddress("::1"), true);
  assert.equal(isBlockedIpAddress("::ffff:127.0.0.1"), true);
  assert.equal(isBlockedIpAddress("8.8.8.8"), false);
});

test("classifyPageGate detects CAPTCHA and auth walls without bypassing", () => {
  const captcha = classifyPageGate({
    url: "https://example.com/",
    bodyText: "Please verify you are human to continue",
    hasCaptchaIframe: false,
    hasVisiblePasswordInput: false,
    hasVisibleLoginHeading: false,
  });
  assert.equal(captcha.blocked, true);
  if (captcha.blocked) assert.equal(captcha.code, "captcha_detected");

  const authUrl = classifyPageGate({
    url: "https://example.com/login?next=/dashboard",
    bodyText: "Welcome",
    hasCaptchaIframe: false,
    hasVisiblePasswordInput: false,
    hasVisibleLoginHeading: false,
  });
  assert.equal(authUrl.blocked, true);
  if (authUrl.blocked) assert.equal(authUrl.code, "auth_required");

  const authForm = classifyPageGate({
    url: "https://example.com/app",
    bodyText: "Sign in to continue",
    hasCaptchaIframe: false,
    hasVisiblePasswordInput: true,
    hasVisibleLoginHeading: true,
  });
  assert.equal(authForm.blocked, true);
  if (authForm.blocked) assert.equal(authForm.code, "auth_required");

  const ok = classifyPageGate({
    url: "https://example.com/app",
    bodyText: "Interactive JSON formatter",
    hasCaptchaIframe: false,
    hasVisiblePasswordInput: false,
    hasVisibleLoginHeading: false,
  });
  assert.equal(ok.blocked, false);
});

test("parseGithubRepo and extractReadmeHighlights extract repo and bullets", () => {
  assert.deepEqual(parseGithubRepo("https://github.com/ritamghosh1/Arrakis.git"), {
    owner: "ritamghosh1",
    repo: "Arrakis",
  });
  assert.equal(parseGithubRepo("https://example.com/not-github"), null);

  const md = `# Arrakis
## Features
- Fast SSRF-safe screenshot capture for web apps
- Automated VLM storyboard and voiceover pipeline
`;
  const h = extractReadmeHighlights(md);
  assert.equal(h.headings.includes("Arrakis"), true);
  assert.equal(h.headings.includes("Features"), true);
  assert.equal(h.bullets.length, 2);
});

test("resolveVlmConfig supports BYOK providers and server Featherless fallback", () => {
  const prevKey = process.env.FEATHERLESS_API_KEY;
  process.env.FEATHERLESS_API_KEY = "srv_test_key";
  try {
    const srv = resolveVlmConfig({ provider: "server" });
    assert.ok(srv);
    assert.equal(srv.baseUrl, DEFAULT_FEATHERLESS_BASE_URL);
    assert.equal(srv.apiKey, "srv_test_key");

    const byok = resolveVlmConfig({
      provider: "openai-compatible",
      apiKey: "user_key",
      baseUrl: "https://custom.example/v1/",
      model: "qwen-vl",
    });
    assert.ok(byok);
    assert.equal(byok.baseUrl, "https://custom.example/v1");
    assert.equal(byok.model, "qwen-vl");

    const gem = resolveVlmConfig({ provider: "gemini", apiKey: "gem_key" });
    assert.ok(gem);
    assert.equal(gem.kind, "gemini");
  } finally {
    if (prevKey === undefined) delete process.env.FEATHERLESS_API_KEY;
    else process.env.FEATHERLESS_API_KEY = prevKey;
  }
});

test("sanitizeStoryboardScenes clamps assetIndex, duration, and motion", () => {
  const scenes = sanitizeStoryboardScenes(
    [
      {
        badge: "hook",
        headline: "Test Headline",
        narration: "Test narration",
        highlight: "Fast",
        motion: "invalid-motion",
        durationSec: 99,
        assetIndex: 10,
      },
    ],
    3,
    "Fallback",
    "Desc",
    "Tag",
    "fast"
  );
  assert.equal(scenes.length, 1);
  const first = scenes[0];
  assert.ok(first);
  assert.equal(first.badge, "HOOK");
  assert.equal(first.assetIndex, 2);
  assert.equal(first.durationSec, 8);
  assert.equal(first.motion, "zoom-in");
});

test("withRetry retries transient errors up to 3 times and stops immediately on 401/SSRF", async () => {
  let transientAttempts = 0;
  const result = await withRetry(
    async (attempt) => {
      transientAttempts = attempt;
      if (attempt < 3) throw new Error("VLM API error 503: model unavailable");
      return "ok";
    },
    { maxAttempts: 3, baseDelayMs: 50 }
  );
  assert.equal(result, "ok");
  assert.equal(transientAttempts, 3);

  let authAttempts = 0;
  await assert.rejects(
    () =>
      withRetry(
        async () => {
          authAttempts++;
          throw new Error("VLM API error 401: Unauthorized");
        },
        { maxAttempts: 3, baseDelayMs: 50 }
      ),
    /401/
  );
  assert.equal(authAttempts, 1);
  assert.equal(isTransientError(new Error("ssrf_blocked")), false);
  assert.equal(isTransientError(new Error("HTTP 502 Bad Gateway")), true);
});

test("parseCriticReviews filters valid indices and extracts rewrite hints", () => {
  const reviews = parseCriticReviews(
    {
      reviews: [
        { index: 0, ok: true },
        { index: 2, ok: false, issue: "Too dry", rewriteHint: "Focus on speed" },
        { index: 99, ok: false, issue: "Out of bounds" },
      ],
    },
    5
  );
  assert.equal(reviews.length, 2);
  assert.equal(reviews[1]?.index, 2);
  assert.equal(reviews[1]?.ok, false);
  assert.equal(reviews[1]?.rewriteHint, "Focus on speed");
});
