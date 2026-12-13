import type {
  StudioByokConfig,
  StudioCapturedAsset,
  StudioTraversalAction,
  StudioWarning,
} from "@arrakis/contracts";
import { chromium, type Browser, type Page } from "playwright";
import { assertPublicHostname, validateSafeHttpUrl } from "./ssrf.ts";
import {
  decideNextBrowserAction,
  resolveVlmConfig,
  type InteractiveElementCandidate,
} from "./vlm.ts";

const UNSAFE_ELEMENT_RE =
  /\b(log\s*in|sign\s*in|sign\s*up|register|log\s*out|sign\s*out|delete|remove|destroy|checkout|billing|payment|pay\s+now|subscribe|oauth|authorize)\b/i;

import { classifyPageGate, type PageGateBlockedResult, type PageGateCheckResult } from "./gate.ts";
import { withRetry } from "./retry.ts";

async function checkGateOnPage(page: Page): Promise<PageGateCheckResult | PageGateBlockedResult> {
  const url = page.url();
  const snapshot = await page
    .evaluate(() => {
      const bodyText = (document.body?.innerText ?? "").slice(0, 3000);
      const hasCaptchaIframe = Boolean(
        document.querySelector(
          'iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="challenges.cloudflare.com"], .cf-turnstile, .g-recaptcha, .h-captcha'
        )
      );
      const pw = document.querySelector('input[type="password"]');
      const hasVisiblePasswordInput = Boolean(
        pw && (pw as HTMLElement).offsetParent !== null
      );
      const headings = Array.from(document.querySelectorAll("h1, h2, h3, button[type='submit']"))
        .map((el) => (el.textContent ?? "").trim())
        .join(" ");
      const hasVisibleLoginHeading = /\b(sign\s*in|log\s*in|welcome back|authenticate)\b/i.test(headings);
      return { bodyText, hasCaptchaIframe, hasVisiblePasswordInput, hasVisibleLoginHeading };
    })
    .catch(() => ({
      bodyText: "",
      hasCaptchaIframe: false,
      hasVisiblePasswordInput: false,
      hasVisibleLoginHeading: false,
    }));

  return classifyPageGate({ url, ...snapshot });
}

interface RawDomCandidate extends InteractiveElementCandidate {
  selectorAttr: string;
}

async function extractSafeInteractiveElements(
  page: Page,
  origin: string
): Promise<RawDomCandidate[]> {
  return await page.evaluate(
    ({ allowedOrigin, unsafeSource }: { allowedOrigin: string; unsafeSource: string }) => {
      const unsafeRe = new RegExp(unsafeSource, "i");
      const nodes = Array.from(
        document.querySelectorAll(
          'button, a[href], [role="tab"], [role="button"], input:not([type="password"]):not([type="hidden"])'
        )
      );
      const results: Array<{
        id: number;
        tag: string;
        role: string;
        text: string;
        inputType?: string;
        placeholder?: string;
        selectorAttr: string;
      }> = [];

      let nextId = 1;
      for (const el of nodes) {
        if (results.length >= 25) break;
        const htmlEl = el as HTMLElement;
        const rect = htmlEl.getBoundingClientRect();
        if (rect.width < 12 || rect.height < 12) continue;
        if (rect.bottom < 0 || rect.top > window.innerHeight + 200) continue;

        const style = window.getComputedStyle(htmlEl);
        if (style.visibility === "hidden" || style.display === "none" || style.opacity === "0") {
          continue;
        }

        const tag = htmlEl.tagName.toLowerCase();
        if (tag === "a") {
          const href = (htmlEl as HTMLAnchorElement).href;
          try {
            const parsed = new URL(href, window.location.href);
            if (parsed.origin !== allowedOrigin) continue;
          } catch {
            continue;
          }
        }

        const rawText = (
          htmlEl.innerText ||
          htmlEl.getAttribute("aria-label") ||
          htmlEl.getAttribute("title") ||
          ""
        )
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 60);

        const placeholder = htmlEl.getAttribute("placeholder")?.slice(0, 40) ?? undefined;
        const labelForCheck = `${rawText} ${placeholder ?? ""}`;
        if (!labelForCheck.trim() || unsafeRe.test(labelForCheck)) continue;

        const marker = String(nextId);
        htmlEl.setAttribute("data-arrakis-bot-id", marker);
        results.push({
          id: nextId,
          tag,
          role: htmlEl.getAttribute("role") ?? "",
          text: rawText || placeholder || tag,
          inputType: tag === "input" ? (htmlEl as HTMLInputElement).type : undefined,
          placeholder,
          selectorAttr: marker,
        });
        nextId++;
      }
      return results;
    },
    { allowedOrigin: origin, unsafeSource: UNSAFE_ELEMENT_RE.source }
  );
}

async function dismissCommonOverlays(page: Page): Promise<void> {
  await page
    .evaluate(() => {
      const buttons = Array.from(document.querySelectorAll("button, [role='button']"));
      for (const btn of buttons) {
        const txt = (btn.textContent ?? "").trim().toLowerCase();
        if (
          txt === "accept all" ||
          txt === "accept cookies" ||
          txt === "got it" ||
          txt === "dismiss" ||
          txt === "close"
        ) {
          const rect = (btn as HTMLElement).getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) {
            (btn as HTMLElement).click();
            break;
          }
        }
      }
    })
    .catch(() => {});
}

export interface BrowserCaptureOutput {
  assets: StudioCapturedAsset[];
  actions: StudioTraversalAction[];
  warnings: StudioWarning[];
  logs: string[];
  pageMeta: { title: string; description: string; url: string };
}

export async function runBrowserTraversal(params: {
  liveUrl: string;
  maxSteps?: number;
  traversalSystemPrompt?: string;
  byok?: StudioByokConfig;
}): Promise<BrowserCaptureOutput> {
  const warnings: StudioWarning[] = [];
  const logs: string[] = [];
  const assets: StudioCapturedAsset[] = [];
  const actions: StudioTraversalAction[] = [];

  const ssrf = await assertPublicHostname(params.liveUrl);
  if (!ssrf.ok || !ssrf.url) {
    warnings.push({
      code: "ssrf_blocked",
      message: ssrf.error || "URL blocked by SSRF security policy.",
      url: params.liveUrl,
    });
    return {
      assets,
      actions,
      warnings,
      logs: [`SSRF check blocked URL: ${ssrf.error}`],
      pageMeta: { title: "", description: "", url: params.liveUrl },
    };
  }

  const targetUrl = ssrf.url;
  const maxSteps = Math.max(1, Math.min(5, params.maxSteps ?? 4));
  const vlmConfig = resolveVlmConfig(params.byok);
  if (!vlmConfig) {
    warnings.push({
      code: "vlm_unavailable",
      message:
        "No VLM API key configured (Featherless server key or BYOK). Captured initial and scrolled views without VLM-guided clicks.",
    });
  }

  let browser: Browser | null = null;
  try {
    const cdpUrl = process.env.BROWSERLESS_CDP_URL?.trim();
    browser = cdpUrl
      ? await chromium.connectOverCDP(cdpUrl)
      : await chromium.launch({ headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });

    const context = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      acceptDownloads: false,
      userAgent:
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 ArrakisStudioBot/1.0",
    });

    const page = await context.newPage();
    page.setDefaultTimeout(12_000);

    // Enforce SSRF & scheme checks on redirects/subrequests
    await page.route("**/*", async (route) => {
      const reqUrl = route.request().url();
      if (reqUrl.startsWith("data:") || reqUrl.startsWith("blob:")) {
        return route.continue();
      }
      const check = validateSafeHttpUrl(reqUrl);
      if (!check.ok) {
        return route.abort("blockedbyclient");
      }
      return route.continue();
    });

    try {
      await withRetry(
        async () => {
          const resp = await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: 15_000 });
          if (resp && resp.status() >= 500) {
            throw new Error(`HTTP ${resp.status()} from target page`);
          }
        },
        {
          maxAttempts: 3,
          baseDelayMs: 800,
          shouldRetry: (err) => {
            const msg = err instanceof Error ? err.message : String(err);
            return !/\b(401|403|blockedbyclient|ssrf)\b/i.test(msg);
          },
          onRetry: (err, attempt, delayMs) => {
            logs.push(
              `Navigation attempt ${attempt}/3 failed (${err instanceof Error ? err.message : "error"}); retrying in ${delayMs}ms...`
            );
          },
        }
      );
      await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
      await page.waitForTimeout(700);
    } catch (err) {
      warnings.push({
        code: "navigation_failed",
        message: `Could not load ${targetUrl} after 3 attempts: ${err instanceof Error ? err.message : "navigation error"}`,
        url: targetUrl,
      });
      return {
        assets,
        actions,
        warnings,
        logs: [...logs, `Navigation failed for ${targetUrl} after 3 attempts`],
        pageMeta: { title: "", description: "", url: targetUrl },
      };
    }

    // Verify final redirected URL is still public
    const finalUrl = page.url();
    const postRedirectCheck = await assertPublicHostname(finalUrl);
    if (!postRedirectCheck.ok) {
      warnings.push({
        code: "ssrf_blocked",
        message: postRedirectCheck.error || "Redirected to a blocked private host.",
        url: finalUrl,
      });
      return {
        assets,
        actions,
        warnings,
        logs: [`Blocked redirect to ${finalUrl}`],
        pageMeta: { title: "", description: "", url: finalUrl },
      };
    }

    await dismissCommonOverlays(page);

    const gate0 = await checkGateOnPage(page);
    if (gate0.blocked) {
      warnings.push({
        code: gate0.code,
        message: gate0.message,
        url: finalUrl,
        step: 0,
      });
      logs.push(`Stopped at Step 0: ${gate0.code} on ${finalUrl}`);
      return {
        assets,
        actions,
        warnings,
        logs,
        pageMeta: { title: await page.title().catch(() => ""), description: "", url: finalUrl },
      };
    }

    const pageMeta = await page.evaluate(() => {
      const title = document.title || "";
      const desc =
        document.querySelector('meta[name="description"]')?.getAttribute("content") ||
        document.querySelector('meta[property="og:description"]')?.getAttribute("content") ||
        "";
      return { title, description: desc, url: window.location.href };
    });

    const captureScreenshot = async (label: string, actionSummary: string) => {
      const [buf, domText] = await Promise.all([
        page.screenshot({ type: "jpeg", quality: 82 }),
        page
          .evaluate(() => {
            const headings = Array.from(document.querySelectorAll("h1, h2, h3"))
              .map((el) => (el.textContent ?? "").replace(/\s+/g, " ").trim())
              .filter(Boolean)
              .slice(0, 6);
            const body = (document.body?.innerText ?? "").replace(/\s+/g, " ").trim().slice(0, 600);
            return `${headings.length ? `Headings: ${headings.join(" | ")}. ` : ""}Visible text: ${body}`;
          })
          .catch(() => ""),
      ]);
      const dataUrl = `data:image/jpeg;base64,${buf.toString("base64")}`;
      assets.push({
        id: `cap_${assets.length + 1}`,
        label,
        mimeType: "image/jpeg",
        dataUrl,
        sourceUrl: page.url(),
        actionSummary,
        ...(domText ? { domText } : {}),
      });
      return dataUrl;
    };

    let latestDataUrl = await captureScreenshot("Initial Landing View", "Loaded live app hero state");
    actions.push({
      step: 0,
      action: "initial",
      reason: "Captured initial landing view",
      url: page.url(),
    });
    logs.push(`Step 0: Captured ${page.url()} (${pageMeta.title || "untitled"})`);

    const allowedOrigin = new URL(finalUrl).origin;

    for (let step = 1; step < maxSteps; step++) {
      if (!vlmConfig) {
        // Deterministic scroll fallback when no VLM key is configured
        await page.evaluate(() => window.scrollBy({ top: 620, behavior: "instant" }));
        await page.waitForTimeout(550);
        const scrollLabel = `Scroll View ${step}`;
        latestDataUrl = await captureScreenshot(scrollLabel, `Scrolled down 620px (step ${step})`);
        actions.push({
          step,
          action: "scroll",
          reason: `Scrolled down to section ${step + 1}`,
          url: page.url(),
        });
        logs.push(`Step ${step}: Deterministic scroll capture`);
        continue;
      }

      const candidates = await extractSafeInteractiveElements(page, allowedOrigin);
      let decision;
      try {
        decision = await decideNextBrowserAction({
          config: vlmConfig,
          screenshotDataUrl: latestDataUrl,
          elements: candidates,
          previousActions: actions,
          pageUrl: page.url(),
          appTitle: pageMeta.title,
          customSystemPrompt: params.traversalSystemPrompt,
        });
      } catch (err) {
        warnings.push({
          code: "vlm_unavailable",
          message: `VLM decision failed at step ${step}: ${err instanceof Error ? err.message : "error"}`,
          step,
        });
        break;
      }

      const prevAsset = assets[assets.length - 1];
      if (prevAsset && decision.visualDigest && !prevAsset.visualDigest) {
        prevAsset.visualDigest = decision.visualDigest;
      }

      if (decision.action === "done") {
        actions.push({
          step,
          action: "done",
          reason: decision.reason,
          url: page.url(),
        });
        logs.push(`Step ${step}: VLM signaled done (${decision.reason})`);
        break;
      }

      let targetLabel: string | undefined;
      if (decision.action === "click" && decision.elementId) {
        const match = candidates.find((c) => c.id === decision.elementId);
        if (match) {
          targetLabel = match.text;
          await page
            .locator(`[data-arrakis-bot-id="${match.selectorAttr}"]`)
            .first()
            .click({ timeout: 4_000 })
            .catch(() => {});
        } else {
          await page.evaluate(() => window.scrollBy({ top: 560, behavior: "instant" }));
        }
      } else if (decision.action === "fill" && decision.elementId) {
        const match = candidates.find((c) => c.id === decision.elementId);
        if (match) {
          targetLabel = match.text;
          await page
            .locator(`[data-arrakis-bot-id="${match.selectorAttr}"]`)
            .first()
            .fill(decision.fillText || "Arrakis demo", { timeout: 4_000 })
            .catch(() => {});
        }
      } else {
        await page.evaluate(() => window.scrollBy({ top: 580, behavior: "instant" }));
      }

      await page.waitForTimeout(850);

      // Re-check origin & auth/captcha gate after action
      const currentOrigin = new URL(page.url()).origin;
      if (currentOrigin !== allowedOrigin) {
        const postActionCheck = await assertPublicHostname(page.url());
        if (!postActionCheck.ok) {
          warnings.push({
            code: "ssrf_blocked",
            message: postActionCheck.error || "Action navigated to blocked host.",
            url: page.url(),
            step,
          });
          break;
        }
      }

      const gate = await checkGateOnPage(page);
      if (gate.blocked) {
        warnings.push({
          code: gate.code,
          message: gate.message,
          url: page.url(),
          step,
        });
        logs.push(`Stopped at Step ${step}: ${gate.code}`);
        break;
      }

      const summary = targetLabel
        ? `${decision.action} "${targetLabel}" — ${decision.reason}`
        : decision.reason;
      latestDataUrl = await captureScreenshot(
        targetLabel ? `View: ${targetLabel.slice(0, 28)}` : `Section ${step + 1}`,
        summary
      );
      actions.push({
        step,
        action: decision.action,
        targetLabel,
        reason: decision.reason,
        url: page.url(),
      });
      logs.push(`Step ${step}: ${summary}`);
    }

    await context.close();
    return { assets, actions, warnings, logs, pageMeta };
  } finally {
    if (browser) {
      await browser.close().catch(() => {});
    }
  }
}
