// Client-side 4-stage AI Pitch Video Pipeline:
// 1. SSRF-safe URL + GitHub scraping + CORS-safe screenshot/card builder
// 2. Multimodal VLM storyboard (Gemini 2.5 Flash / OpenRouter / Zero-key Smart Synthesizer)
// 3. Web Audio procedural BGM + optional OpenAI/ElevenLabs TTS / Browser Speech / Mic mix
// 4. HTML5 Canvas Ken Burns compositor + MediaRecorder video export

export function validateSafeHttpUrl(raw) {
  if (!raw || !raw.trim()) return { ok: true, url: '' };
  let parsed;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return { ok: false, error: 'Invalid URL format.' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: 'Only http:// and https:// URLs are allowed.' };
  }
  const host = parsed.hostname.toLowerCase();
  const blocked =
    host === 'localhost' ||
    host === '::1' ||
    host === '0.0.0.0' ||
    host.endsWith('.local') ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host);
  if (blocked) {
    return { ok: false, error: `Blocked private/local host: ${host}` };
  }
  return { ok: true, url: parsed.toString() };
}

function decodeBase64Utf8(base64Str) {
  const clean = base64Str.replace(/\s+/g, '');
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new TextDecoder('utf-8').decode(bytes);
}

function parseGithubRepo(url) {
  if (!url) return null;
  try {
    const u = new URL(url.trim());
    if (!u.hostname.toLowerCase().includes('github.com')) return null;
    const parts = u.pathname.replace(/^\/+|\/+$/g, '').split('/');
    if (parts.length < 2) return null;
    return { owner: parts[0], repo: parts[1].replace(/\.git$/i, '') };
  } catch {
    return null;
  }
}

function stripMarkdown(md) {
  return md
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/^[#>*\-\s]+/gm, '')
    .replace(/[`*_~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractReadmeHighlights(md) {
  const lines = md.split('\n');
  const headings = [];
  const bullets = [];
  const images = [];
  const imgRegex = /!\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/g;
  let m;
  while ((m = imgRegex.exec(md)) !== null) {
    if (!m[1].includes('shields.io') && !m[1].includes('badge')) {
      images.push(m[1]);
    }
  }
  for (const raw of lines) {
    const line = raw.trim();
    if (/^#{1,3}\s+/.test(line)) {
      const h = line.replace(/^#{1,3}\s+/, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').trim();
      if (h.length > 2 && h.length < 70) headings.push(h);
    } else if (/^[-*+]\s+/.test(line)) {
      const b = stripMarkdown(line.replace(/^[-*+]\s+/, ''));
      if (b.length > 14 && b.length < 130) bullets.push(b);
    }
  }
  return {
    headings: headings.slice(0, 6),
    bullets: bullets.slice(0, 8),
    images: images.slice(0, 3),
    plainText: stripMarkdown(md).slice(0, 3200),
  };
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 10000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

// Fetch an image via CORS into an untainted ImageBitmap + JPEG dataUrl for VLM calls
async function loadCorsSafeAsset(url, label) {
  if (!url) return null;
  try {
    const res = await fetchWithTimeout(url, { mode: 'cors' }, 9000);
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!blob.type.startsWith('image/')) return null;

    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });

    const img = new Image();
    img.src = dataUrl;
    await new Promise((resLoad, rejLoad) => {
      img.onload = resLoad;
      img.onerror = rejLoad;
    });

    return { label, img, dataUrl, sourceUrl: url, isSynthetic: false };
  } catch {
    return null;
  }
}

export async function loadFileAsAsset(file, label) {
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
  const img = new Image();
  img.src = dataUrl;
  await new Promise((r, j) => {
    img.onload = r;
    img.onerror = j;
  });
  return { label: label || file.name, img, dataUrl, sourceUrl: file.name, isSynthetic: false };
}

function wrapLines(ctx, text, maxWidth) {
  const words = (text || '').split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  for (const w of words) {
    const test = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(test).width > maxWidth && cur) {
      lines.push(cur);
      cur = w;
    } else {
      cur = test;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

// Generates crisp, untainted fallback UI/Repo visual cards so rendering always works offline or across CORS blocks
export function synthesizeSceneCardAsset({
  variant = 'hero',
  title = 'Builder App',
  subtitle = '',
  url = '',
  tags = [],
  bullets = [],
  stats = null,
}) {
  const canvas = document.createElement('canvas');
  canvas.width = 1280;
  canvas.height = 720;
  const ctx = canvas.getContext('2d');

  // Card background
  ctx.fillStyle = '#0e1015';
  ctx.fillRect(0, 0, 1280, 720);

  // Subtle geometric blueprint lines
  ctx.strokeStyle = 'rgba(255,255,255,0.04)';
  ctx.lineWidth = 1;
  for (let x = 64; x < 1280; x += 80) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 720);
    ctx.stroke();
  }
  for (let y = 64; y < 720; y += 80) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(1280, y);
    ctx.stroke();
  }

  // Accent corner glow
  const grad = ctx.createRadialGradient(1080, 110, 20, 1080, 110, 480);
  grad.addColorStop(0, 'rgba(249, 115, 22, 0.20)');
  grad.addColorStop(1, 'rgba(249, 115, 22, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1280, 720);

  // Top browser chrome inside card
  ctx.fillStyle = '#171a22';
  ctx.fillRect(56, 48, 1168, 52);
  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.lineWidth = 2;
  ctx.strokeRect(56, 48, 1168, 624);

  ['#ef4444', '#f59e0b', '#10b981'].forEach((c, idx) => {
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.arc(88 + idx * 22, 74, 6, 0, Math.PI * 2);
    ctx.fill();
  });

  ctx.fillStyle = '#0b0c0e';
  ctx.fillRect(176, 60, 720, 28);
  ctx.fillStyle = '#9ca3af';
  ctx.font = '500 15px "JetBrains Mono", monospace';
  ctx.fillText((url || 'https://app.arrakis.dev').slice(0, 64), 192, 79);

  // Variant header tag
  ctx.fillStyle = 'rgba(249, 115, 22, 0.16)';
  ctx.fillRect(92, 138, 210, 32);
  ctx.fillStyle = '#f97316';
  ctx.font = '700 14px "JetBrains Mono", monospace';
  ctx.fillText(variant.toUpperCase(), 108, 159);

  // Main title
  ctx.fillStyle = '#f3f4f6';
  ctx.font = '800 44px "Plus Jakarta Sans", sans-serif';
  const titleLines = wrapLines(ctx, title, 1080).slice(0, 2);
  let y = 224;
  for (const tl of titleLines) {
    ctx.fillText(tl, 92, y);
    y += 54;
  }

  // Subtitle
  ctx.fillStyle = '#9ca3af';
  ctx.font = '500 23px "Plus Jakarta Sans", sans-serif';
  const subLines = wrapLines(ctx, subtitle, 1040).slice(0, 3);
  y += 10;
  for (const sl of subLines) {
    ctx.fillText(sl, 92, y);
    y += 34;
  }

  // Variant specific panels
  if (variant === 'github' && stats) {
    const boxes = [
      { k: 'STARS', v: String(stats.stars ?? 0) },
      { k: 'FORKS', v: String(stats.forks ?? 0) },
      { k: 'LANGUAGE', v: stats.language || 'TypeScript' },
    ];
    boxes.forEach((b, i) => {
      const bx = 92 + i * 260;
      ctx.fillStyle = '#151821';
      ctx.fillRect(bx, y + 22, 236, 98);
      ctx.strokeStyle = 'rgba(255,255,255,0.12)';
      ctx.strokeRect(bx, y + 22, 236, 98);
      ctx.fillStyle = '#9ca3af';
      ctx.font = '600 13px "JetBrains Mono", monospace';
      ctx.fillText(b.k, bx + 20, y + 54);
      ctx.fillStyle = '#f3f4f6';
      ctx.font = '700 28px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(b.v.slice(0, 14), bx + 20, y + 96);
    });
    y += 140;
  } else if (bullets.length > 0) {
    let by = y + 22;
    for (const b of bullets.slice(0, 3)) {
      ctx.fillStyle = '#151821';
      ctx.fillRect(92, by, 1096, 54);
      ctx.strokeStyle = 'rgba(255,255,255,0.09)';
      ctx.strokeRect(92, by, 1096, 54);
      ctx.fillStyle = '#f97316';
      ctx.fillRect(92, by, 5, 54);
      ctx.fillStyle = '#e5e7eb';
      ctx.font = '500 19px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(b.slice(0, 82), 116, by + 34);
      by += 66;
    }
  }

  // Bottom stack pills
  let px = 92;
  const py = 612;
  ctx.font = '600 15px "JetBrains Mono", monospace';
  for (const t of tags.slice(0, 5)) {
    const w = Math.min(220, ctx.measureText(t).width + 28);
    if (px + w > 1180) break;
    ctx.fillStyle = '#1d212b';
    ctx.fillRect(px, py, w, 34);
    ctx.strokeStyle = 'rgba(255,255,255,0.14)';
    ctx.strokeRect(px, py, w, 34);
    ctx.fillStyle = '#d1d5db';
    ctx.fillText(t, px + 14, py + 22);
    px += w + 12;
  }

  const dataUrl = canvas.toDataURL('image/png');
  const img = new Image();
  img.src = dataUrl;
  return { label: `${variant} card`, img, dataUrl, sourceUrl: url || 'generated', isSynthetic: true };
}

export async function captureProjectContext({ title, liveUrl, githubUrl, description, stack, customAssets = [], onProgress }) {
  const liveCheck = validateSafeHttpUrl(liveUrl);
  if (!liveCheck.ok) throw new Error(`Live URL error: ${liveCheck.error}`);
  const ghCheck = validateSafeHttpUrl(githubUrl);
  if (!ghCheck.ok) throw new Error(`GitHub URL error: ${ghCheck.error}`);

  const logs = [];
  const candidateUrls = [];
  let pageMeta = { title: '', description: '', url: liveCheck.url };
  let repoData = null;
  let readmeHighlights = { headings: [], bullets: [], images: [], plainText: '' };

  // 1. Live URL via Microlink
  if (liveCheck.url) {
    onProgress?.('Capturing live deployment screenshot via Microlink...');
    try {
      const api = `https://api.microlink.io/?url=${encodeURIComponent(liveCheck.url)}&screenshot=true&meta=true`;
      const res = await fetchWithTimeout(api, {}, 12000);
      if (res.ok) {
        const json = await res.json();
        if (json.status === 'success' && json.data) {
          pageMeta.title = json.data.title || '';
          pageMeta.description = json.data.description || '';
          if (json.data.screenshot?.url) candidateUrls.push({ url: json.data.screenshot.url, label: 'Live Desktop Capture' });
          logs.push(`Microlink captured metadata${json.data.screenshot?.url ? ' + screenshot' : ''}.`);
        }
      }
    } catch {
      logs.push('Microlink screenshot timed out or unavailable; falling back to synthesized UI card.');
    }
  }

  // 2. GitHub REST API (no browser needed)
  const gh = parseGithubRepo(ghCheck.url);
  if (gh) {
    onProgress?.(`Fetching GitHub repo ${gh.owner}/${gh.repo} & README.md...`);
    try {
      const [repoRes, readmeRes] = await Promise.all([
        fetchWithTimeout(`https://api.github.com/repos/${gh.owner}/${gh.repo}`, {}, 9000),
        fetchWithTimeout(`https://api.github.com/repos/${gh.owner}/${gh.repo}/readme`, {}, 9000),
      ]);

      if (repoRes.ok) {
        const r = await repoRes.json();
        repoData = {
          fullName: r.full_name,
          description: r.description || '',
          stars: r.stargazers_count || 0,
          forks: r.forks_count || 0,
          language: r.language || 'Code',
          topics: Array.isArray(r.topics) ? r.topics : [],
          defaultBranch: r.default_branch || 'main',
        };
        logs.push(`GitHub API: ${repoData.fullName} (${repoData.stars.toLocaleString()} stars, ${repoData.language}).`);
      }

      if (readmeRes.ok) {
        const rm = await readmeRes.json();
        if (rm.content) {
          const decoded = decodeBase64Utf8(rm.content);
          readmeHighlights = extractReadmeHighlights(decoded);
          for (const imgUrl of readmeHighlights.images) {
            if (imgUrl.includes('raw.githubusercontent.com') || imgUrl.includes('user-images.githubusercontent.com')) {
              candidateUrls.push({ url: imgUrl, label: 'README Visual' });
            }
          }
          logs.push(`Parsed README.md (${readmeHighlights.bullets.length} feature bullets, ${readmeHighlights.headings.length} sections).`);
        }
      }
    } catch {
      logs.push('GitHub API request rate-limited or unreachable; continuing with available context.');
    }
  }

  // 3. Load custom uploaded assets + CORS-safe fetched images
  onProgress?.('Loading CORS-safe frames into Canvas buffer...');
  const assets = [...customAssets];
  for (const cand of candidateUrls.slice(0, 4)) {
    const loaded = await loadCorsSafeAsset(cand.url, cand.label);
    if (loaded) assets.push(loaded);
  }

  // 4. Guarantee at least 3 high-craft visual assets by synthesizing clean cards from scraped truth
  const effectiveTitle = (title || '').trim() || pageMeta.title || repoData?.fullName || 'Builder Project';
  const effectiveSub =
    (description || '').trim() ||
    pageMeta.description ||
    repoData?.description ||
    'Live interactive web application with automated video demo.';
  const tags = (stack || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const mergedTags = tags.length > 0 ? tags : repoData?.topics?.slice(0, 4) || [repoData?.language || 'Web App'];

  if (assets.length === 0) {
    assets.push(
      synthesizeSceneCardAsset({
        variant: 'live-preview',
        title: effectiveTitle,
        subtitle: effectiveSub,
        url: liveCheck.url || ghCheck.url,
        tags: mergedTags,
        bullets: readmeHighlights.bullets,
      })
    );
  }

  if (repoData || ghCheck.url) {
    assets.push(
      synthesizeSceneCardAsset({
        variant: 'github',
        title: repoData?.fullName || effectiveTitle,
        subtitle: repoData?.description || effectiveSub,
        url: ghCheck.url || liveCheck.url,
        tags: mergedTags,
        stats: repoData || { stars: 0, forks: 0, language: mergedTags[0] || 'Code' },
      })
    );
  }

  while (assets.length < 3) {
    assets.push(
      synthesizeSceneCardAsset({
        variant: assets.length === 1 ? 'architecture' : 'features',
        title: effectiveTitle,
        subtitle: readmeHighlights.headings[assets.length] || effectiveSub,
        url: liveCheck.url || ghCheck.url,
        tags: mergedTags,
        bullets: readmeHighlights.bullets.length
          ? readmeHighlights.bullets
          : [effectiveSub.slice(0, 82), `Built with ${mergedTags.join(', ')}`, 'Verified end-to-end live workflow'],
      })
    );
  }

  // Ensure Image objects decoded
  await Promise.all(
    assets.map((a) =>
      a.img.decode ? a.img.decode().catch(() => {}) : Promise.resolve()
    )
  );

  return {
    title: effectiveTitle,
    description: effectiveSub,
    tags: mergedTags,
    liveUrl: liveCheck.url,
    githubUrl: ghCheck.url,
    pageMeta,
    repoData,
    readmeHighlights,
    assets,
    logs,
  };
}

// ── Wispr-style Voice Transcript Cleaner ───────────────────────────────────
export async function cleanTranscriptWithOptionalAi(rawText, keys) {
  const input = (rawText || '').trim();
  if (!input) return '';

  // Try Gemini or OpenRouter if configured
  if (keys?.gemini) {
    try {
      const res = await fetchWithTimeout(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(keys.gemini)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [
              {
                parts: [
                  {
                    text: `Clean and punctuate this raw voice dictation transcript into crisp product pitch notes. Remove filler words (um, uh, like, basically) while keeping the original meaning and language (English or Bengali). Return only the cleaned text:\n\n${input}`,
                  },
                ],
              },
            ],
          }),
        },
        10000
      );
      if (res.ok) {
        const data = await res.json();
        const out = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
        if (out) return out;
      }
    } catch {
      // fall through to deterministic cleaner
    }
  }

  // Deterministic filler-stripping + punctuation normalizer
  let cleaned = input
    .replace(/\b(um+|uh+|ah+|er+|you know|basically|literally|sort of|kind of)\b/gi, '')
    .replace(/\b(\w+)\s+\1\b/gi, '$1')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([,.!?])/g, '$1')
    .trim();

  if (cleaned.length > 0) {
    cleaned = cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
    if (!/[.!?।]$/.test(cleaned)) cleaned += '.';
  }
  return cleaned;
}

// ── Stage 2: VLM Storyboard Generation ─────────────────────────────────────
function buildZeroKeyStoryboard(context, { lang = 'en', paceMode = 'fast' }) {
  const perScene = paceMode === 'fast' ? 2.6 : 4.4;
  const totalAssets = context.assets.length;
  const idx = (n) => Math.min(n, totalAssets - 1);
  const stackStr = context.tags.slice(0, 3).join(', ');
  const bullets = context.readmeHighlights.bullets;

  if (lang === 'bn') {
    return {
      engine: 'Zero-Key Smart Synthesizer (বাংলা)',
      title: context.title,
      scenes: [
        {
          badge: 'হুক',
          headline: context.title,
          narration: `${context.title} হলো একটি আধুনিক বিল্ড: ${context.description.slice(0, 95)}।`,
          highlight: stackStr,
          motion: 'zoom-in',
          durationSec: perScene,
          assetIndex: idx(0),
        },
        {
          badge: 'লাইভ ইউআই',
          headline: 'রিয়েল ইন্টারফেস ও ওয়ার্কফ্লো',
          narration: context.liveUrl
            ? `লাইভ অ্যাপ ${new URL(context.liveUrl).hostname} থেকে সরাসরি ক্যাপচার করা বাস্তব ইন্টারফেস।`
            : 'ব্যবহারকারীর মূল কাজ দ্রুত শেষ করার জন্য পরিষ্কার এবং রেসপন্সিভ ইন্টারফেস।',
          highlight: context.liveUrl ? new URL(context.liveUrl).hostname : 'Live Web App',
          motion: 'pan-down',
          durationSec: perScene,
          assetIndex: idx(0),
        },
        {
          badge: 'মূল ফিচার',
          headline: context.readmeHighlights.headings[0] || 'মূল কার্যপ্রণালী',
          narration: bullets[0]
            ? `প্রজেক্টের গুরুত্বপূর্ণ ক্ষমতা: ${bullets[0].slice(0, 90)}।`
            : `${stackStr} ব্যবহার করে দ্রুত ও নির্ভরযোগ্য অভিজ্ঞতা নিশ্চিত করা হয়েছে।`,
          highlight: 'Core Engine',
          motion: 'zoom-out',
          durationSec: perScene,
          assetIndex: idx(1),
        },
        {
          badge: 'আর্কিটেকচার',
          headline: context.repoData ? `${context.repoData.stars}★ ওপেন সোর্স আর্কিটেকচার` : 'টেকনিক্যাল স্ট্যাক',
          narration: context.repoData
            ? `গিটহাব রিপো ${context.repoData.fullName}-এ ${context.repoData.language} দিয়ে তৈরি স্কেলেবল কোডবেস।`
            : `${stackStr} দিয়ে তৈরি প্রোডাকশন-রেডি কাঠামো।`,
          highlight: context.repoData?.language || stackStr,
          motion: 'pan-right',
          durationSec: perScene,
          assetIndex: idx(2),
        },
        {
          badge: 'ট্রাই করুন',
          headline: 'এখনই ডেমো দেখুন',
          narration: `${context.title} আজই ব্যবহার করে দেখুন এবং ফিডব্যাক দিন।`,
          highlight: 'Ready to Ship',
          motion: 'zoom-in',
          durationSec: perScene,
          assetIndex: idx(0),
        },
      ],
    };
  }

  return {
    engine: 'Zero-Key Smart Synthesizer',
    title: context.title,
    scenes: [
      {
        badge: 'HOOK',
        headline: context.title,
        narration: `${context.title}: ${context.description.slice(0, 115)}`,
        highlight: stackStr || 'Live Build',
        motion: 'zoom-in',
        durationSec: perScene,
        assetIndex: idx(0),
      },
      {
        badge: 'LIVE UI',
        headline: context.pageMeta.title ? context.pageMeta.title.slice(0, 42) : 'Real Product Interface',
        narration: context.liveUrl
          ? `Captured directly from ${new URL(context.liveUrl).hostname} — showing the real interface instead of synthetic mockups.`
          : 'Built around a clean, keyboard-friendly interface that gets builders from input to result fast.',
        highlight: context.liveUrl ? new URL(context.liveUrl).hostname : 'Interactive UI',
        motion: 'pan-down',
        durationSec: perScene,
        assetIndex: idx(0),
      },
      {
        badge: 'WORKFLOW',
        headline: context.readmeHighlights.headings[0]?.slice(0, 38) || 'Core Product Capability',
        narration: bullets[0]
          ? `${bullets[0]}.`
          : `Streamlines the core workflow end to end using ${stackStr}.`,
        highlight: bullets[1] ? bullets[1].slice(0, 32) : 'Verified Flow',
        motion: 'zoom-out',
        durationSec: perScene,
        assetIndex: idx(1),
      },
      {
        badge: 'STACK',
        headline: context.repoData
          ? `${context.repoData.language} · ${context.repoData.stars.toLocaleString()} GitHub Stars`
          : `Powered by ${stackStr}`,
        narration: context.repoData
          ? `Backed by ${context.repoData.fullName} with ${context.repoData.forks.toLocaleString()} forks and modular ${context.repoData.language} code.`
          : `Engineered with ${stackStr} for fast deployment and predictable performance.`,
        highlight: context.repoData?.language || stackStr,
        motion: 'pan-right',
        durationSec: perScene,
        assetIndex: idx(2),
      },
      {
        badge: 'SHIP IT',
        headline: `Try ${context.title.split('—')[0].trim()} Live`,
        narration: `Explore the live demo, inspect the repository, and share your peer review on Arrakis.`,
        highlight: 'Open Demo',
        motion: 'zoom-in',
        durationSec: perScene,
        assetIndex: idx(0),
      },
    ],
  };
}

function buildStoryboardPrompt(context, lang, paceMode) {
  const durHint = paceMode === 'fast' ? '2.5 to 3.0' : '4.0 to 5.0';
  const langRule = lang === 'bn' ? 'Write all headlines, badges, and narrations in natural Bengali (বাংলা).' : 'Write in crisp, punchy English.';
  return `You are creating a grounded 5-scene product pitch video storyboard from REAL captured app context.
Never invent features not supported by the context.
${langRule}

Project Title: ${context.title}
User Description: ${context.description}
Stack Tags: ${context.tags.join(', ')}
Live URL: ${context.liveUrl || 'None'}
Page Meta Title: ${context.pageMeta.title || 'None'}
GitHub Repo: ${context.repoData ? `${context.repoData.fullName} (${context.repoData.stars} stars, ${context.repoData.language})` : 'None'}
README Highlights: ${context.readmeHighlights.bullets.join(' | ') || 'None'}
README Excerpt: ${context.readmeHighlights.plainText.slice(0, 1400)}

Available visual asset indices: 0 to ${context.assets.length - 1}.
Return strictly valid JSON matching:
{
  "scenes": [
    {
      "badge": "1-2 word uppercase tag",
      "headline": "3-6 word punchy headline",
      "narration": "14-22 word spoken narration describing what is visible",
      "highlight": "2-4 word tech or metric pill",
      "motion": "zoom-in | zoom-out | pan-down | pan-right",
      "durationSec": ${durHint.split(' ')[0]},
      "assetIndex": 0
    }
  ]
}
Produce exactly 5 scenes with durationSec between ${durHint}.`;
}

function sanitizeStoryboardScenes(rawScenes, context, paceMode) {
  const fallbackDur = paceMode === 'fast' ? 2.6 : 4.4;
  const maxIdx = Math.max(0, context.assets.length - 1);
  const validMotions = new Set(['zoom-in', 'zoom-out', 'pan-down', 'pan-right']);
  return rawScenes.slice(0, 6).map((s, i) => ({
    badge: String(s.badge || `SCENE ${i + 1}`).slice(0, 18),
    headline: String(s.headline || context.title).slice(0, 60),
    narration: String(s.narration || context.description).slice(0, 220),
    highlight: String(s.highlight || context.tags[0] || 'Live').slice(0, 34),
    motion: validMotions.has(s.motion) ? s.motion : 'zoom-in',
    durationSec: Math.max(1.8, Math.min(8, Number(s.durationSec) || fallbackDur)),
    assetIndex: Math.max(0, Math.min(maxIdx, Number(s.assetIndex ?? i) || 0)),
  }));
}

export async function generateStoryboard(context, { keys, lang = 'en', paceMode = 'fast', onProgress }) {
  const prompt = buildStoryboardPrompt(context, lang, paceMode);

  // 1. Gemini 2.5 Flash Multimodal (sends real screenshots!)
  if (keys?.gemini) {
    onProgress?.('Calling Gemini 2.5 Flash VLM with captured screenshots...');
    try {
      const parts = [{ text: prompt }];
      for (const a of context.assets.slice(0, 3)) {
        const comma = a.dataUrl.indexOf(',');
        if (comma > 0) {
          const header = a.dataUrl.slice(5, comma);
          const mimeType = header.split(';')[0] || 'image/png';
          const data = a.dataUrl.slice(comma + 1);
          parts.push({ inlineData: { mimeType, data } });
        }
      }
      const res = await fetchWithTimeout(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(keys.gemini)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts }],
            generationConfig: { responseMimeType: 'application/json', temperature: 0.4 },
          }),
        },
        16000
      );
      if (res.ok) {
        const data = await res.json();
        const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
        const parsed = JSON.parse(rawText);
        if (Array.isArray(parsed?.scenes) && parsed.scenes.length >= 2) {
          return {
            engine: 'Gemini 2.5 Flash VLM',
            title: context.title,
            scenes: sanitizeStoryboardScenes(parsed.scenes, context, paceMode),
          };
        }
      }
    } catch {
      // Fallback below
    }
  }

  // 2. OpenRouter API
  if (keys?.openrouter) {
    onProgress?.(`Calling OpenRouter (${keys.openrouterModel || 'google/gemini-2.5-flash'})...`);
    try {
      const content = [{ type: 'text', text: prompt }];
      for (const a of context.assets.slice(0, 2)) {
        if (a.dataUrl.startsWith('data:image/')) {
          content.push({ type: 'image_url', image_url: { url: a.dataUrl } });
        }
      }
      const res = await fetchWithTimeout(
        'https://openrouter.ai/api/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${keys.openrouter}`,
          },
          body: JSON.stringify({
            model: keys.openrouterModel || 'google/gemini-2.5-flash',
            messages: [{ role: 'user', content }],
            response_format: { type: 'json_object' },
          }),
        },
        16000
      );
      if (res.ok) {
        const data = await res.json();
        const rawText = data?.choices?.[0]?.message?.content || '';
        const jsonMatch = rawText.match(/\{[\s\S]*\}/);
        const parsed = JSON.parse(jsonMatch ? jsonMatch[0] : rawText);
        if (Array.isArray(parsed?.scenes) && parsed.scenes.length >= 2) {
          return {
            engine: `OpenRouter (${keys.openrouterModel || 'VLM'})`,
            title: context.title,
            scenes: sanitizeStoryboardScenes(parsed.scenes, context, paceMode),
          };
        }
      }
    } catch {
      // Fallback below
    }
  }

  // 3. Built-in Zero-Key Smart Synthesizer
  onProgress?.('Synthesizing grounded storyboard locally...');
  return buildZeroKeyStoryboard(context, { lang, paceMode });
}

// ── Stage 3: Audio Synthesis & Optional API TTS ────────────────────────────
async function fetchSceneTtsBuffer(text, keys, audioCtx) {
  if (keys?.openaiTts) {
    try {
      const res = await fetchWithTimeout(
        'https://api.openai.com/v1/audio/speech',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${keys.openaiTts}`,
          },
          body: JSON.stringify({
            model: 'tts-1',
            voice: 'alloy',
            input: text,
            response_format: 'mp3',
          }),
        },
        12000
      );
      if (res.ok) {
        const arr = await res.arrayBuffer();
        return await audioCtx.decodeAudioData(arr);
      }
    } catch {
      return null;
    }
  }
  if (keys?.elevenLabs) {
    try {
      const voiceId = '21m00Tcm4TlvDq8ikWAM';
      const res = await fetchWithTimeout(
        `https://api.elevenlabs.io/v1/text-to-speech/${voiceId}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'xi-api-key': keys.elevenLabs,
          },
          body: JSON.stringify({
            text,
            model_id: 'eleven_multilingual_v2',
          }),
        },
        12000
      );
      if (res.ok) {
        const arr = await res.arrayBuffer();
        return await audioCtx.decodeAudioData(arr);
      }
    } catch {
      return null;
    }
  }
  return null;
}

function scheduleProceduralBgm(audioCtx, destNode, preset, totalSec, duckAtIntervals = false) {
  if (preset === 'silent') return () => {};
  const master = audioCtx.createGain();
  master.gain.value = duckAtIntervals ? 0.08 : 0.14;
  master.connect(destNode);

  const presets = {
    pulse: { notes: [220, 261.63, 329.63, 392, 329.63, 293.66], step: 0.45, type: 'triangle' },
    lofi: { notes: [196, 246.94, 293.66, 369.99], step: 0.9, type: 'sine' },
    minimal: { notes: [146.83, 220, 293.66], step: 1.4, type: 'sine' },
  };
  const cfg = presets[preset] || presets.pulse;
  const startTime = audioCtx.currentTime + 0.05;
  const oscs = [];

  let t = 0;
  let stepIdx = 0;
  while (t < totalSec) {
    const osc = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    osc.type = cfg.type;
    osc.frequency.value = cfg.notes[stepIdx % cfg.notes.length];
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
        // already stopped
      }
    }
    try {
      master.disconnect();
    } catch {
      // ignore
    }
  };
}

export function speakSceneLine(text, lang = 'en') {
  if (!('speechSynthesis' in window) || !text) return;
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = lang === 'bn' ? 'bn-IN' : 'en-US';
    utter.rate = 1.05;
    window.speechSynthesis.speak(utter);
  } catch {
    // ignore speech errors
  }
}

// ── Stage 4: Canvas Frame Compositor ───────────────────────────────────────
export function drawSceneFrame(ctx, width, height, { projectTitle, scene, sceneIndex, totalScenes, sceneProgress, assets, prevScene, transitionAlpha = 1 }) {
  const isPortrait = height > width;
  ctx.save();

  // Studio background
  ctx.fillStyle = '#090a0d';
  ctx.fillRect(0, 0, width, height);

  const glow = ctx.createRadialGradient(width * 0.5, height * 0.14, 20, width * 0.5, height * 0.14, width * 0.72);
  glow.addColorStop(0, 'rgba(249, 115, 22, 0.14)');
  glow.addColorStop(1, 'rgba(9, 10, 13, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);

  // Top Header Strip
  const padX = isPortrait ? 38 : 56;
  const topY = isPortrait ? 44 : 34;

  ctx.fillStyle = 'rgba(249, 115, 22, 0.18)';
  ctx.fillRect(padX, topY, 134, 30);
  ctx.fillStyle = '#f97316';
  ctx.font = '700 13px "JetBrains Mono", monospace';
  ctx.fillText(scene.badge.toUpperCase().slice(0, 14), padX + 12, topY + 20);

  ctx.fillStyle = '#9ca3af';
  ctx.font = '600 14px "JetBrains Mono", monospace';
  const counter = `${String(sceneIndex + 1).padStart(2, '0')} / ${String(totalScenes).padStart(2, '0')}`;
  const cw = ctx.measureText(counter).width;
  ctx.fillText(counter, width - padX - cw, topY + 21);

  ctx.fillStyle = '#e5e7eb';
  ctx.font = '700 18px "Plus Jakarta Sans", sans-serif';
  const maxTitleW = Math.max(80, width - padX * 2 - 150 - cw - 18);
  let fittedTitle = projectTitle;
  while (fittedTitle.length > 4 && ctx.measureText(fittedTitle).width > maxTitleW) {
    fittedTitle = fittedTitle.slice(0, -1);
  }
  if (fittedTitle !== projectTitle) fittedTitle = fittedTitle.trimEnd() + '…';
  ctx.fillText(fittedTitle, padX + 150, topY + 21);

  // Framed Browser/App Viewport
  const frameX = padX;
  const frameY = isPortrait ? 110 : 88;
  const frameW = width - padX * 2;
  const frameH = isPortrait ? 600 : 418;

  ctx.fillStyle = '#12141a';
  ctx.fillRect(frameX, frameY, frameW, frameH);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.lineWidth = 2;
  ctx.strokeRect(frameX, frameY, frameW, frameH);

  // Clip & draw asset with Ken Burns motion
  const drawAssetIntoFrame = (sc, prog, alpha) => {
    const asset = assets[Math.min(sc.assetIndex || 0, assets.length - 1)];
    if (!asset || !asset.img) return;
    const img = asset.img;
    const iw = img.naturalWidth || img.width || 1280;
    const ih = img.naturalHeight || img.height || 720;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.rect(frameX + 2, frameY + 2, frameW - 4, frameH - 4);
    ctx.clip();

    const baseScale = asset.isSynthetic
      ? Math.min(frameW / iw, frameH / ih)
      : Math.max(frameW / iw, frameH / ih);
    let scale = baseScale;
    let offsetX = 0;
    let offsetY = 0;

    if (asset.isSynthetic) {
      if (sc.motion === 'zoom-in') {
        scale = baseScale * (0.98 + 0.025 * prog);
      } else if (sc.motion === 'zoom-out') {
        scale = baseScale * (1.005 - 0.025 * prog);
      } else if (sc.motion === 'pan-down') {
        scale = baseScale * 0.99;
        offsetY = (0.5 - prog) * 8;
      } else {
        scale = baseScale * 0.99;
        offsetX = (0.5 - prog) * 10;
      }
    } else if (sc.motion === 'zoom-in') {
      scale = baseScale * (1 + 0.08 * prog);
    } else if (sc.motion === 'zoom-out') {
      scale = baseScale * (1.08 - 0.08 * prog);
    } else if (sc.motion === 'pan-down') {
      scale = baseScale * 1.07;
      offsetY = (0.5 - prog) * 28;
    } else {
      scale = baseScale * 1.07;
      offsetX = (0.5 - prog) * 32;
    }

    const dw = iw * scale;
    const dh = ih * scale;
    const dx = frameX + (frameW - dw) / 2 + offsetX;
    const dy = frameY + (frameH - dh) / 2 + offsetY;
    ctx.drawImage(img, dx, dy, dw, dh);
    ctx.restore();
  };

  if (prevScene && transitionAlpha < 1) {
    drawAssetIntoFrame(prevScene, 1, 1 - transitionAlpha);
  }
  drawAssetIntoFrame(scene, sceneProgress, transitionAlpha);

  // Headline + Highlight Pill
  const textY = frameY + frameH + (isPortrait ? 52 : 40);
  ctx.fillStyle = '#ffffff';
  ctx.font = `800 ${isPortrait ? 34 : 30}px "Plus Jakarta Sans", sans-serif`;
  const hLines = wrapLines(ctx, scene.headline, frameW - 220).slice(0, 2);
  let curY = textY;
  for (const hl of hLines) {
    ctx.fillText(hl, padX, curY);
    curY += isPortrait ? 42 : 36;
  }

  // Right Highlight Pill
  if (scene.highlight) {
    ctx.font = '600 13px "JetBrains Mono", monospace';
    const hw = Math.min(240, ctx.measureText(scene.highlight).width + 26);
    const hx = width - padX - hw;
    const hy = textY - 24;
    ctx.fillStyle = '#1b1f29';
    ctx.fillRect(hx, hy, hw, 32);
    ctx.strokeStyle = 'rgba(249, 115, 22, 0.45)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(hx, hy, hw, 32);
    ctx.fillStyle = '#f97316';
    ctx.fillText(scene.highlight.slice(0, 26), hx + 13, hy + 20);
  }

  // Karaoke-highlighted Subtitle Bar
  const subBoxY = height - (isPortrait ? 210 : 122);
  const subBoxH = isPortrait ? 142 : 82;
  ctx.fillStyle = 'rgba(19, 21, 25, 0.94)';
  ctx.fillRect(padX, subBoxY, frameW, subBoxH);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
  ctx.lineWidth = 1;
  ctx.strokeRect(padX, subBoxY, frameW, subBoxH);

  const words = (scene.narration || '').split(/\s+/).filter(Boolean);
  const activeWordIdx = Math.floor(sceneProgress * words.length);
  ctx.font = `600 ${isPortrait ? 22 : 18}px "Plus Jakarta Sans", sans-serif`;

  let wx = padX + 18;
  let wy = subBoxY + (isPortrait ? 38 : 31);
  const maxWx = padX + frameW - 18;
  for (let wi = 0; wi < words.length; wi++) {
    const word = words[wi] + ' ';
    const ww = ctx.measureText(word).width;
    if (wx + ww > maxWx) {
      wx = padX + 18;
      wy += isPortrait ? 30 : 25;
      if (wy > subBoxY + subBoxH - 12) break;
    }
    ctx.fillStyle = wi <= activeWordIdx ? '#ffffff' : '#6b7280';
    if (wi === activeWordIdx) ctx.fillStyle = '#f97316';
    ctx.fillText(word, wx, wy);
    wx += ww;
  }

  // Bottom Timeline Progress Bar
  const barY = height - 18;
  ctx.fillStyle = 'rgba(255, 255, 255, 0.1)';
  ctx.fillRect(padX, barY, frameW, 5);
  const overall = (sceneIndex + sceneProgress) / Math.max(1, totalScenes);
  ctx.fillStyle = '#f97316';
  ctx.fillRect(padX, barY, frameW * overall, 5);

  ctx.restore();
}

function getCandidateMimeTypes(hasAudio) {
  if (typeof MediaRecorder === 'undefined') return [''];
  const list = hasAudio
    ? [
        'video/webm;codecs=vp8,opus',
        'video/webm;codecs=vp9,opus',
        'video/webm',
        'video/mp4;codecs=avc1,mp4a.40.2',
      ]
    : [
        'video/webm;codecs=vp8',
        'video/webm;codecs=vp9',
        'video/webm',
        'video/mp4',
      ];
  const supported = list.filter((m) => MediaRecorder.isTypeSupported(m));
  return supported.length ? supported : [''];
}

async function runSingleRecordingPass({
  canvas,
  stream,
  mimeType,
  projectTitle,
  scenes,
  assets,
  windows,
  totalDurationSec,
  voiceMode,
  scriptLang,
  onProgress,
  onSceneStart,
}) {
  const ctx = canvas.getContext('2d');
  const chunks = [];
  const recorder = mimeType
    ? new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 2_500_000 })
    : new MediaRecorder(stream);

  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };

  let failRecorder = null;
  const stoppedPromise = new Promise((resolve, reject) => {
    failRecorder = reject;
    recorder.onstop = () => {
      const finalMime = recorder.mimeType || mimeType || 'video/webm';
      const blob = new Blob(chunks, { type: finalMime });
      if (!blob.size) {
        reject(new Error('Recorded video buffer was empty.'));
        return;
      }
      const ext = finalMime.includes('mp4') ? 'mp4' : 'webm';
      resolve({ blob, objectUrl: URL.createObjectURL(blob), mimeType: finalMime, ext, durationSec: totalDurationSec });
    };
    recorder.onerror = (e) => reject(e.error || new Error('MediaRecorder encoding failed'));
  });
  // Prevent unhandled rejection while loop runs
  stoppedPromise.catch(() => {});

  recorder.start(250);
  const t0 = performance.now();
  let lastSpokenIdx = -1;

  await Promise.race([
    stoppedPromise,
    new Promise((resolveLoop) => {
      let rafId = null;
      let fallbackTimer = null;
      let finished = false;

      const tick = () => {
        if (finished) return;
        if (recorder.state === 'inactive') {
          finished = true;
          if (rafId) cancelAnimationFrame(rafId);
          if (fallbackTimer) clearInterval(fallbackTimer);
          resolveLoop();
          return;
        }
        const elapsedSec = (performance.now() - t0) / 1000;
        const clamped = Math.min(elapsedSec, totalDurationSec);

        let sIdx = windows.findIndex((w) => clamped >= w.start && clamped < w.end);
        if (sIdx === -1) sIdx = windows.length - 1;
        const w = windows[sIdx];
        const sceneProg = Math.max(0, Math.min(1, (clamped - w.start) / w.dur));
        const transitionAlpha = Math.min(1, (clamped - w.start) / 0.35);

        if (sIdx !== lastSpokenIdx) {
          lastSpokenIdx = sIdx;
          onSceneStart?.(sIdx, w.scene);
          if (voiceMode === 'browser') {
            speakSceneLine(w.scene.narration, scriptLang);
          }
        }

        drawSceneFrame(ctx, canvas.width, canvas.height, {
          projectTitle,
          scene: w.scene,
          sceneIndex: sIdx,
          totalScenes: scenes.length,
          sceneProgress: sceneProg,
          assets,
          prevScene: sIdx > 0 ? windows[sIdx - 1].scene : null,
          transitionAlpha: sIdx > 0 ? transitionAlpha : 1,
        });

        const pct = Math.min(99, Math.round((clamped / totalDurationSec) * 100));
        onProgress?.(pct, `Rendering scene ${sIdx + 1}/${scenes.length}...`, clamped, totalDurationSec);

        if (elapsedSec >= totalDurationSec) {
          finished = true;
          if (rafId) cancelAnimationFrame(rafId);
          if (fallbackTimer) clearInterval(fallbackTimer);
          resolveLoop();
          return;
        }
        rafId = requestAnimationFrame(tick);
      };

      fallbackTimer = setInterval(tick, 45);
      rafId = requestAnimationFrame(tick);
    }),
  ]).catch((err) => {
    try {
      if (recorder.state !== 'inactive') recorder.stop();
    } catch {
      // ignore
    }
    throw err;
  });

  if (recorder.state !== 'inactive') {
    try {
      recorder.stop();
    } catch (err) {
      failRecorder?.(err);
    }
  }
  return await stoppedPromise;
}

export async function renderPitchVideo({
  canvas,
  projectTitle,
  scenes,
  assets,
  bgmPreset = 'pulse',
  voiceMode = 'browser',
  scriptLang = 'en',
  keys = {},
  onProgress,
  onSceneStart,
}) {
  if (!canvas || !scenes.length) throw new Error('Storyboard scenes are required before rendering.');
  if (typeof MediaRecorder === 'undefined' || typeof canvas.captureStream !== 'function') {
    throw new Error('This browser does not support MediaRecorder canvas capture.');
  }

  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  const audioCtx = AudioCtx ? new AudioCtx() : null;
  let audioDest = null;
  let micStream = null;
  let stopBgm = () => {};
  let keepAliveOsc = null;
  const ttsBuffers = [];

  if (audioCtx) {
    if (audioCtx.state === 'suspended') {
      await audioCtx.resume().catch(() => {});
    }
    audioDest = audioCtx.createMediaStreamDestination();

    // Keep-alive silent signal so audio track never starves encoder even in silent mode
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

    if (voiceMode === 'api' && (keys.openaiTts || keys.elevenLabs)) {
      onProgress?.(5, 'Synthesizing API neural voiceovers...');
      for (let i = 0; i < scenes.length; i++) {
        const buf = await fetchSceneTtsBuffer(scenes[i].narration, keys, audioCtx);
        ttsBuffers.push(buf);
        if (buf && buf.duration > scenes[i].durationSec - 0.3) {
          scenes[i].durationSec = Number((buf.duration + 0.35).toFixed(1));
        }
      }
    } else if (voiceMode === 'mic' && navigator.mediaDevices?.getUserMedia) {
      try {
        micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const micSource = audioCtx.createMediaStreamSource(micStream);
        micSource.connect(audioDest);
      } catch {
        // Proceed with BGM if mic denied
      }
    }
  }

  const totalDurationSec = scenes.reduce((sum, s) => sum + Number(s.durationSec || 2.6), 0);

  if (audioCtx && audioDest) {
    stopBgm = scheduleProceduralBgm(audioCtx, audioDest, bgmPreset, totalDurationSec, voiceMode === 'api');

    let offset = 0.08;
    for (let i = 0; i < scenes.length; i++) {
      if (ttsBuffers[i]) {
        const src = audioCtx.createBufferSource();
        src.buffer = ttsBuffers[i];
        src.connect(audioDest);
        src.connect(audioCtx.destination);
        src.start(audioCtx.currentTime + offset);
      }
      offset += Number(scenes[i].durationSec || 2.6);
    }
  }

  const windows = [];
  let acc = 0;
  for (const sc of scenes) {
    const d = Number(sc.durationSec || 2.6);
    windows.push({ start: acc, end: acc + d, dur: d, scene: sc });
    acc += d;
  }

  const canvasStream = canvas.captureStream(30);
  const audioTracks = audioDest ? audioDest.stream.getAudioTracks() : [];
  const attempts = [];

  if (audioTracks.length > 0) {
    const combined = new MediaStream([...canvasStream.getVideoTracks(), ...audioTracks]);
    for (const mime of getCandidateMimeTypes(true)) {
      attempts.push({ stream: combined, mimeType: mime, label: 'video+audio' });
    }
  }
  for (const mime of getCandidateMimeTypes(false)) {
    attempts.push({ stream: canvasStream, mimeType: mime, label: 'video-only' });
  }

  let result = null;
  let lastError = null;
  try {
    for (const attempt of attempts) {
      try {
        result = await runSingleRecordingPass({
          canvas,
          stream: attempt.stream,
          mimeType: attempt.mimeType,
          projectTitle,
          scenes,
          assets,
          windows,
          totalDurationSec,
          voiceMode,
          scriptLang,
          onProgress,
          onSceneStart,
        });
        break;
      } catch (err) {
        lastError = err;
      }
    }
  } finally {
    stopBgm();
    if (keepAliveOsc) {
      try {
        keepAliveOsc.stop();
      } catch {
        // ignore
      }
    }
    if (micStream) {
      for (const t of micStream.getTracks()) t.stop();
    }
    if ('speechSynthesis' in window) {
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

  if (!result) {
    throw lastError || new Error('MediaRecorder encoding failed across all codecs.');
  }

  onProgress?.(100, 'Pitch video ready for download & publishing.', totalDurationSec, totalDurationSec);
  return result;
}
