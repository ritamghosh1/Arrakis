import {
  DEFAULT_WEIGHTS,
  computeProjectScore,
  computeReviewerMetrics,
  getAverageRubric,
  getMediaBlob,
  loadAiKeys,
  loadState,
  saveAiKeys,
  saveMediaBlob,
  saveState,
} from './store.js';
import {
  captureProjectContext,
  cleanTranscriptWithOptionalAi,
  drawSceneFrame,
  generateStoryboard,
  loadFileAsAsset,
  renderPitchVideo,
  speakSceneLine,
  synthesizeSceneCardAsset,
  validateSafeHttpUrl,
} from './pipeline.js';

// ── App State ──────────────────────────────────────────────────────────────
let state = loadState();
let aiKeys = loadAiKeys();
let activeView = 'discover';
let currentReviewPostId = null;

// Studio runtime state
const studio = {
  context: null,
  scenes: [],
  customAssets: [],
  rendered: null, // { blob, objectUrl, mimeType, ext, durationSec }
  previewTimer: null,
  isBusy: false,
};

// Cache for IndexedDB object URLs & procedural feed players
const mediaUrlCache = new Map();
const feedCanvasLoops = new Map();

const PRESETS = {
  excalidraw: {
    title: 'Excalidraw — Virtual Whiteboard',
    liveUrl: 'https://excalidraw.com',
    githubUrl: 'https://github.com/excalidraw/excalidraw',
    stack: 'TypeScript, React, HTML5 Canvas, Collaboration',
    desc: 'Open-source virtual hand-drawn style whiteboard for sketching system diagrams, wireframes, and live multiplayer sessions right in the browser.',
  },
  vite: {
    title: 'Vite — Next-Gen Frontend Tooling',
    liveUrl: 'https://vitejs.dev',
    githubUrl: 'https://github.com/vitejs/vite',
    stack: 'TypeScript, ESM, Rollup, HMR',
    desc: 'Instant server start and lightning-fast hot module replacement powered by native ES modules and optimized production bundling.',
  },
  supabase: {
    title: 'Supabase — Open Source Postgres Platform',
    liveUrl: 'https://supabase.com',
    githubUrl: 'https://github.com/supabase/supabase',
    stack: 'PostgreSQL, Auth, Edge Functions, Realtime Storage',
    desc: 'Build production backends in minutes with managed Postgres, row-level authentication, object storage buckets, and realtime subscriptions.',
  },
  arrakis: {
    title: 'Arrakis — Pitch Video Engine',
    liveUrl: '',
    githubUrl: 'https://github.com/vercel/next.js',
    stack: 'Playwright, Gemini VLM, Web Audio, Canvas',
    desc: 'Transforms deployed builder projects and GitHub READMEs into zero-GPU narrated demo videos with automated screenshots, karaoke captions, and peer-review scoring.',
  },
};

// ── Utilities ──────────────────────────────────────────────────────────────
function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showToast(msg, type = 'info') {
  const stack = document.getElementById('toastStack');
  const el = document.createElement('div');
  el.className = `toast ${type === 'success' ? 'is-success' : type === 'error' ? 'is-error' : ''}`;
  el.textContent = msg;
  stack.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 3800);
}

function formatTimeSec(sec) {
  const s = Math.max(0, Math.round(sec || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

function extractYoutubeId(url) {
  if (!url) return null;
  try {
    const u = new URL(url.trim());
    if (u.hostname.includes('youtu.be')) return u.pathname.slice(1).split('/')[0] || null;
    if (u.hostname.includes('youtube.com')) {
      if (u.searchParams.get('v')) return u.searchParams.get('v');
      const parts = u.pathname.split('/');
      const idx = parts.findIndex((p) => p === 'embed' || p === 'shorts');
      if (idx >= 0 && parts[idx + 1]) return parts[idx + 1];
    }
  } catch {
    return null;
  }
  return null;
}

async function resolveBlobUrl(blobId) {
  if (!blobId) return null;
  if (mediaUrlCache.has(blobId)) return mediaUrlCache.get(blobId);
  const blob = await getMediaBlob(blobId);
  if (!blob) return null;
  const url = URL.createObjectURL(blob);
  mediaUrlCache.set(blobId, url);
  return url;
}

function getCurrentUser() {
  if (state.currentUserId === 'guest') return null;
  return state.users[state.currentUserId] || null;
}

function updateKeyUi() {
  const dot = document.getElementById('keyStatusDot');
  const pill = document.getElementById('engineStatusPill');
  const hasAny = Boolean(aiKeys.gemini || aiKeys.openrouter || aiKeys.openaiTts || aiKeys.elevenLabs);
  dot.classList.toggle('is-configured', hasAny);
  if (aiKeys.gemini) {
    pill.textContent = 'Gemini 2.5 Flash VLM Ready';
  } else if (aiKeys.openrouter) {
    pill.textContent = 'OpenRouter VLM Ready';
  } else {
    pill.textContent = 'Zero-Key Smart Synthesizer Ready';
  }
}

// ── Navigation ─────────────────────────────────────────────────────────────
function switchView(viewName) {
  activeView = viewName;
  document.querySelectorAll('.view').forEach((v) => {
    v.classList.toggle('is-active', v.dataset.view === viewName);
  });
  document.querySelectorAll('.nav-tab, .mobile-tab').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.nav === viewName);
  });

  if (viewName === 'discover') renderDiscover();
  if (viewName === 'hackathons') renderHackathons();
  if (viewName === 'scoring') renderScoringLab();
  if (viewName === 'analytics') renderAnalyticsAndProfile();
}

function openModal(id) {
  document.getElementById(id).hidden = false;
}

function closeModal(id) {
  document.getElementById(id).hidden = true;
}

// ── Procedural Canvas Player for Seeded Demo Reels ─────────────────────────
function stopAllFeedCanvasLoops() {
  for (const loop of feedCanvasLoops.values()) {
    loop.stop();
  }
  feedCanvasLoops.clear();
}

function attachProceduralFeedCanvas(canvas, post) {
  const ctx = canvas.getContext('2d');
  const scenes = (post.scenes && post.scenes.length > 0)
    ? post.scenes.map((s, i) => ({
        badge: s.badge || `SCENE ${i + 1}`,
        headline: s.headline || post.title,
        narration: s.narration || post.summary,
        highlight: post.tags[i % Math.max(1, post.tags.length)] || 'Live',
        motion: i % 2 === 0 ? 'zoom-in' : 'pan-down',
        durationSec: 3.2,
        assetIndex: i % 2,
      }))
    : [{
        badge: 'DEMO',
        headline: post.title,
        narration: post.summary,
        highlight: post.tags[0] || 'Build',
        motion: 'zoom-in',
        durationSec: 4,
        assetIndex: 0,
      }];

  const assets = [
    synthesizeSceneCardAsset({
      variant: 'live-preview',
      title: post.title,
      subtitle: post.summary,
      url: post.liveUrl || post.githubUrl,
      tags: post.tags,
    }),
    synthesizeSceneCardAsset({
      variant: 'architecture',
      title: post.title,
      subtitle: `${post.track || 'Product Demo'} · ${post.avgWatchPct}% Avg Watch`,
      url: post.githubUrl || post.liveUrl,
      tags: post.tags,
      bullets: scenes.map((s) => `${s.badge}: ${s.headline}`),
    }),
  ];

  let playing = false;
  let elapsed = 0.6;
  let lastTs = performance.now();
  let rafId = null;

  const drawAt = (tSec) => {
    const total = scenes.reduce((s, x) => s + x.durationSec, 0);
    const modT = tSec % total;
    let acc = 0;
    let idx = 0;
    for (let i = 0; i < scenes.length; i++) {
      if (modT >= acc && modT < acc + scenes[i].durationSec) {
        idx = i;
        break;
      }
      acc += scenes[i].durationSec;
    }
    const prog = (modT - acc) / scenes[idx].durationSec;
    drawSceneFrame(ctx, canvas.width, canvas.height, {
      projectTitle: post.title,
      scene: scenes[idx],
      sceneIndex: idx,
      totalScenes: scenes.length,
      sceneProgress: prog,
      assets,
    });
  };

  Promise.all(assets.map((a) => a.img.decode?.().catch(() => {}) || Promise.resolve())).then(() => {
    drawAt(elapsed);
  });

  const loop = {
    toggle(btn) {
      playing = !playing;
      btn.textContent = playing ? 'Pause Reel' : 'Play Reel';
      if (playing) {
        post.views += 1;
        saveState(state);
        lastTs = performance.now();
        const step = (now) => {
          if (!playing) return;
          elapsed += (now - lastTs) / 1000;
          lastTs = now;
          drawAt(elapsed);
          rafId = requestAnimationFrame(step);
        };
        rafId = requestAnimationFrame(step);
      } else if (rafId) {
        cancelAnimationFrame(rafId);
      }
    },
    stop() {
      playing = false;
      if (rafId) cancelAnimationFrame(rafId);
    },
  };

  feedCanvasLoops.set(post.id, loop);
  return loop;
}

// ── VIEW 1: DISCOVER FEED ──────────────────────────────────────────────────
async function renderDiscover() {
  stopAllFeedCanvasLoops();
  const grid = document.getElementById('feedGrid');
  const query = (document.getElementById('feedSearch').value || '').trim().toLowerCase();
  const sortMode = document.getElementById('feedSort').value;
  const rMetrics = computeReviewerMetrics(state);
  const currentUser = getCurrentUser();

  let list = state.posts.map((p) => ({
    post: p,
    scoreInfo: computeProjectScore(p, state, rMetrics),
  }));

  if (query) {
    list = list.filter(({ post }) => {
      const author = state.users[post.authorId];
      const hay = `${post.title} ${post.summary} ${post.tags.join(' ')} ${author?.handle || ''}`.toLowerCase();
      return hay.includes(query);
    });
  }

  if (sortMode === 'hackathon') {
    list = list.filter(({ post }) => Boolean(post.hackathonId));
    list.sort((a, b) => b.scoreInfo.composite - a.scoreInfo.composite);
  } else if (sortMode === 'likes') {
    list.sort((a, b) => (b.post.likes?.length || 0) - (a.post.likes?.length || 0));
  } else if (sortMode === 'newest') {
    list.sort((a, b) => b.post.createdAt - a.post.createdAt);
  } else {
    list.sort((a, b) => b.scoreInfo.composite - a.scoreInfo.composite);
  }

  if (list.length === 0) {
    grid.innerHTML = `<div class="panel empty-inline" style="grid-column: 1 / -1;">No builds match your filter. Try generating a new pitch video in AI Video Studio.</div>`;
    return;
  }

  grid.innerHTML = list
    .map(({ post, scoreInfo }) => {
      const author = state.users[post.authorId] || { handle: '@builder', name: 'Builder' };
      const isLiked = currentUser && post.likes.includes(currentUser.id);
      const isFollowing = currentUser && currentUser.following.includes(author.id);
      const isSelf = currentUser && currentUser.id === author.id;
      const hack = state.hackathons.find((h) => h.id === post.hackathonId);
      const initials = author.name
        .split(' ')
        .map((n) => n[0])
        .join('')
        .slice(0, 2)
        .toUpperCase();

      return `
        <article class="build-card" data-post-id="${escapeHtml(post.id)}">
          <div class="build-media" id="media-${escapeHtml(post.id)}">
            ${
              post.mediaType === 'blob'
                ? `<video controls playsinline preload="metadata" data-blob-id="${escapeHtml(post.blobId)}"></video>`
                : post.mediaType === 'youtube' && post.youtubeId
                ? `<iframe src="https://www.youtube.com/embed/${escapeHtml(post.youtubeId)}" allowfullscreen title="${escapeHtml(post.title)}"></iframe>`
                : `<canvas width="640" height="360" data-procedural-id="${escapeHtml(post.id)}"></canvas>
                   <button class="play-toggle-btn" type="button" data-play-reel="${escapeHtml(post.id)}">Play Reel</button>`
            }
          </div>
          <div class="build-meta-strip">
            <span>${escapeHtml(formatTimeSec(post.durationSec))} · ${escapeHtml(post.aspectRatio || '16:9')} · ${post.views} views</span>
            <span class="build-meta-score">Score ${scoreInfo.composite}</span>
          </div>

          <div class="build-body">
            <div class="builder-row">
              <div class="builder-id">
                <span class="avatar-badge" data-avatar-user="${escapeHtml(author.id)}">${escapeHtml(initials)}</span>
                <span class="builder-handle">${escapeHtml(author.handle)}</span>
              </div>
              ${
                !isSelf && currentUser
                  ? `<button class="btn btn-ghost btn-xs" type="button" data-follow-user="${escapeHtml(author.id)}">${isFollowing ? 'Following' : 'Follow'}</button>`
                  : ''
              }
            </div>

            <h2 class="build-title">${escapeHtml(post.title)}</h2>
            <p class="build-summary">${escapeHtml(post.summary)}</p>

            <div class="tag-row">
              ${hack ? `<span class="tag-chip is-hack">${escapeHtml(post.track || 'Hackathon')}</span>` : ''}
              ${post.tags.slice(0, 3).map((t) => `<span class="tag-chip">${escapeHtml(t)}</span>`).join('')}
            </div>

            <div class="build-foot">
              <div class="build-actions">
                <button class="action-stat ${isLiked ? 'is-liked' : ''}" type="button" data-like-post="${escapeHtml(post.id)}">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="${isLiked ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2"><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/></svg>
                  ${post.likes.length}
                </button>
                <button class="action-stat" type="button" data-open-detail="${escapeHtml(post.id)}">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
                  ${post.comments.length}
                </button>
                <button class="action-stat" type="button" data-open-review="${escapeHtml(post.id)}" title="Peer review rubric">
                  Review (${post.reviews.length})
                </button>
              </div>
              <button class="btn btn-ghost btn-xs" type="button" data-open-detail="${escapeHtml(post.id)}">Inspect</button>
            </div>
          </div>
        </article>
      `;
    })
    .join('');

  // Wire video blobs, avatars, and procedural canvas loops
  for (const { post } of list) {
    const mediaContainer = document.getElementById(`media-${post.id}`);
    if (!mediaContainer) continue;
    const vid = mediaContainer.querySelector('video[data-blob-id]');
    if (vid) {
      const url = await resolveBlobUrl(vid.dataset.blobId);
      if (url) {
        vid.src = url;
        vid.addEventListener('play', () => {
          post.views += 1;
          saveState(state);
        }, { once: true });
      }
    }
    const canvas = mediaContainer.querySelector('canvas[data-procedural-id]');
    if (canvas) {
      const loop = attachProceduralFeedCanvas(canvas, post);
      const btn = mediaContainer.querySelector(`[data-play-reel="${post.id}"]`);
      if (btn) btn.addEventListener('click', () => loop.toggle(btn));
    }
  }

  hydrateAvatars();
}

async function hydrateAvatars() {
  const nodes = document.querySelectorAll('[data-avatar-user]');
  for (const el of nodes) {
    const user = state.users[el.dataset.avatarUser];
    if (user?.avatarBlobId) {
      const url = await resolveBlobUrl(user.avatarBlobId);
      if (url) {
        el.innerHTML = `<img src="${url}" alt="${escapeHtml(user.handle)}" />`;
      }
    }
  }
}

// ── VIEW 2: AI VIDEO STUDIO ────────────────────────────────────────────────
function updateStudioCanvasDimensions() {
  const ratio = document.getElementById('aspectRatio').value;
  const frame = document.getElementById('stageFrame');
  const canvas = document.getElementById('renderCanvas');
  if (ratio === '9:16') {
    frame.classList.remove('is-landscape');
    frame.classList.add('is-portrait');
    canvas.width = 720;
    canvas.height = 1280;
  } else {
    frame.classList.remove('is-portrait');
    frame.classList.add('is-landscape');
    canvas.width = 1280;
    canvas.height = 720;
  }
  if (studio.scenes.length > 0 && studio.context) {
    drawStudioStill(0);
  }
}

function drawStudioStill(sceneIdx = 0) {
  const canvas = document.getElementById('renderCanvas');
  const ctx = canvas.getContext('2d');
  if (!studio.scenes.length || !studio.context) return;
  const idx = Math.max(0, Math.min(studio.scenes.length - 1, sceneIdx));
  drawSceneFrame(ctx, canvas.width, canvas.height, {
    projectTitle: studio.context.title,
    scene: studio.scenes[idx],
    sceneIndex: idx,
    totalScenes: studio.scenes.length,
    sceneProgress: 0.45,
    assets: studio.context.assets,
  });
}

function renderScenesList() {
  const container = document.getElementById('scenesList');
  const meta = document.getElementById('sceneMetaReadout');
  const totalSec = studio.scenes.reduce((s, x) => s + Number(x.durationSec || 2.6), 0);
  meta.textContent = `${studio.scenes.length} scenes · ${totalSec.toFixed(1)}s`;
  document.getElementById('renderTimer').textContent = `00:00 / ${formatTimeSec(totalSec)}`;

  if (!studio.scenes.length) {
    container.innerHTML = `<div class="empty-inline">No storyboard scenes yet. Click <strong>1. Capture URLs &amp; Generate Storyboard</strong> above.</div>`;
    return;
  }

  container.innerHTML = studio.scenes
    .map((sc, idx) => {
      const asset = studio.context?.assets?.[sc.assetIndex] || studio.context?.assets?.[0];
      return `
        <div class="scene-row" data-scene-idx="${idx}">
          <div class="scene-thumb-box">
            <img class="scene-thumb" src="${asset ? asset.dataUrl : ''}" alt="Scene ${idx + 1} visual" />
            <label class="btn btn-ghost btn-xs" style="width:100%;">
              <input type="file" accept="image/*" data-scene-upload="${idx}" hidden />
              Replace Image
            </label>
          </div>
          <div class="scene-fields">
            <div class="scene-top-row">
              <input type="text" value="${escapeHtml(sc.badge)}" data-scene-field="badge" data-idx="${idx}" aria-label="Scene badge" />
              <input type="text" value="${escapeHtml(sc.headline)}" data-scene-field="headline" data-idx="${idx}" aria-label="Scene headline" />
              <select data-scene-field="motion" data-idx="${idx}" aria-label="Scene motion">
                <option value="zoom-in" ${sc.motion === 'zoom-in' ? 'selected' : ''}>Zoom In</option>
                <option value="zoom-out" ${sc.motion === 'zoom-out' ? 'selected' : ''}>Zoom Out</option>
                <option value="pan-down" ${sc.motion === 'pan-down' ? 'selected' : ''}>Pan Down</option>
                <option value="pan-right" ${sc.motion === 'pan-right' ? 'selected' : ''}>Pan Right</option>
              </select>
              <input type="text" value="${escapeHtml(sc.durationSec)}" data-scene-field="durationSec" data-idx="${idx}" aria-label="Scene duration in seconds" />
            </div>
            <textarea rows="2" data-scene-field="narration" data-idx="${idx}" aria-label="Scene narration">${escapeHtml(sc.narration)}</textarea>
          </div>
        </div>
      `;
    })
    .join('');
}

async function handleGenerateStoryboard() {
  if (studio.isBusy) return;
  const title = document.getElementById('studioTitle').value.trim();
  const liveUrl = document.getElementById('studioLiveUrl').value.trim();
  const githubUrl = document.getElementById('studioGithubUrl').value.trim();
  const description = document.getElementById('studioDesc').value.trim();
  const stack = document.getElementById('studioStack').value.trim();
  const lang = document.getElementById('scriptLang').value;
  const paceMode = document.getElementById('paceMode').value;

  if (!title && !liveUrl && !githubUrl && !description) {
    showToast('Enter a project title, live URL, GitHub URL, or pitch notes (or click a sample preset).', 'error');
    return;
  }

  studio.isBusy = true;
  const btn = document.getElementById('generateStoryboardBtn');
  btn.disabled = true;
  const statusEl = document.getElementById('renderStatusText');
  const diagEl = document.getElementById('captureSummary');

  try {
    document.getElementById('studioOutputVideo').hidden = true;
    document.getElementById('renderCanvas').hidden = false;
    document.getElementById('exportActions').hidden = true;

    const context = await captureProjectContext({
      title,
      liveUrl,
      githubUrl,
      description,
      stack,
      customAssets: studio.customAssets,
      onProgress: (msg) => {
        statusEl.textContent = msg;
      },
    });
    studio.context = context;

    if (!title) document.getElementById('studioTitle').value = context.title;
    if (!stack && context.tags.length) document.getElementById('studioStack').value = context.tags.join(', ');

    const storyboard = await generateStoryboard(context, {
      keys: aiKeys,
      lang,
      paceMode,
      onProgress: (msg) => {
        statusEl.textContent = msg;
      },
    });

    studio.scenes = storyboard.scenes;
    renderScenesList();
    drawStudioStill(0);

    diagEl.hidden = false;
    diagEl.innerHTML = [
      `<div><strong>Engine:</strong> ${escapeHtml(storyboard.engine)}</div>`,
      `<div><strong>Visual Buffer:</strong> ${context.assets.length} untainted CORS-safe frames loaded</div>`,
      ...context.logs.map((l) => `<div>• ${escapeHtml(l)}</div>`),
    ].join('');

    statusEl.textContent = `Storyboard ready (${storyboard.engine}). Edit any scene or click 2. Render Pitch Video.`;
    showToast(`Generated ${studio.scenes.length}-scene storyboard via ${storyboard.engine}`, 'success');
  } catch (err) {
    statusEl.textContent = err.message || 'Failed to capture URL context.';
    showToast(err.message || 'Capture failed', 'error');
  } finally {
    studio.isBusy = false;
    btn.disabled = false;
  }
}

function previewStudioScenes() {
  if (!studio.scenes.length || !studio.context) {
    showToast('Generate a storyboard first.', 'error');
    return;
  }
  if (studio.previewTimer) {
    clearInterval(studio.previewTimer);
    studio.previewTimer = null;
  }

  document.getElementById('studioOutputVideo').hidden = true;
  document.getElementById('renderCanvas').hidden = false;

  const lang = document.getElementById('scriptLang').value;
  const voiceMode = document.getElementById('voiceMode').value;
  const totalDur = studio.scenes.reduce((s, x) => s + Number(x.durationSec || 2.6), 0);
  const startMs = performance.now();
  let lastScene = -1;

  document.getElementById('stageStateBadge').textContent = 'PREVIEW';
  document.getElementById('stageStateBadge').classList.add('is-live');

  studio.previewTimer = setInterval(() => {
    const elapsed = (performance.now() - startMs) / 1000;
    if (elapsed >= totalDur) {
      clearInterval(studio.previewTimer);
      studio.previewTimer = null;
      document.getElementById('stageStateBadge').textContent = 'READY';
      document.getElementById('stageStateBadge').classList.remove('is-live');
      return;
    }

    let acc = 0;
    let idx = 0;
    for (let i = 0; i < studio.scenes.length; i++) {
      const d = Number(studio.scenes[i].durationSec || 2.6);
      if (elapsed >= acc && elapsed < acc + d) {
        idx = i;
        break;
      }
      acc += d;
    }

    if (idx !== lastScene) {
      lastScene = idx;
      if (voiceMode === 'browser') speakSceneLine(studio.scenes[idx].narration, lang);
    }

    const prog = (elapsed - acc) / Number(studio.scenes[idx].durationSec || 2.6);
    const canvas = document.getElementById('renderCanvas');
    drawSceneFrame(canvas.getContext('2d'), canvas.width, canvas.height, {
      projectTitle: studio.context.title,
      scene: studio.scenes[idx],
      sceneIndex: idx,
      totalScenes: studio.scenes.length,
      sceneProgress: Math.max(0, Math.min(1, prog)),
      assets: studio.context.assets,
    });
    document.getElementById('renderTimer').textContent = `${formatTimeSec(elapsed)} / ${formatTimeSec(totalDur)}`;
  }, 40);
}

async function handleRenderVideo() {
  if (studio.isBusy) return;
  if (!studio.scenes.length || !studio.context) {
    showToast('Generate a storyboard first.', 'error');
    return;
  }

  if (studio.previewTimer) {
    clearInterval(studio.previewTimer);
    studio.previewTimer = null;
  }

  studio.isBusy = true;
  const renderBtn = document.getElementById('renderVideoBtn');
  const genBtn = document.getElementById('generateStoryboardBtn');
  renderBtn.disabled = true;
  genBtn.disabled = true;

  const progressWrap = document.getElementById('renderProgressWrap');
  const progressBar = document.getElementById('renderProgressBar');
  const statusEl = document.getElementById('renderStatusText');
  const badge = document.getElementById('stageStateBadge');
  const canvas = document.getElementById('renderCanvas');
  const videoEl = document.getElementById('studioOutputVideo');

  progressWrap.hidden = false;
  progressBar.style.width = '0%';
  videoEl.hidden = true;
  canvas.hidden = false;
  badge.textContent = 'REC';
  badge.classList.add('is-live');

  try {
    const result = await renderPitchVideo({
      canvas,
      projectTitle: studio.context.title,
      scenes: studio.scenes,
      assets: studio.context.assets,
      bgmPreset: document.getElementById('bgmPreset').value,
      voiceMode: document.getElementById('voiceMode').value,
      scriptLang: document.getElementById('scriptLang').value,
      keys: aiKeys,
      onProgress: (pct, msg, cur, tot) => {
        progressBar.style.width = `${pct}%`;
        statusEl.textContent = msg;
        if (tot) {
          document.getElementById('renderTimer').textContent = `${formatTimeSec(cur)} / ${formatTimeSec(tot)}`;
        }
      },
    });

    if (studio.rendered?.objectUrl) {
      URL.revokeObjectURL(studio.rendered.objectUrl);
    }
    studio.rendered = result;

    videoEl.src = result.objectUrl;
    videoEl.hidden = false;
    canvas.hidden = true;
    badge.textContent = result.ext.toUpperCase();
    badge.classList.remove('is-live');

    const dlBtn = document.getElementById('downloadVideoBtn');
    dlBtn.href = result.objectUrl;
    const slug = studio.context.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 28) || 'arrakis-pitch';
    dlBtn.download = `${slug}.${result.ext}`;
    document.getElementById('exportActions').hidden = false;
    document.getElementById('pubStudioOption').disabled = false;

    showToast(`Rendered ${result.durationSec.toFixed(1)}s ${result.ext.toUpperCase()} video with audio track!`, 'success');
  } catch (err) {
    badge.textContent = 'ERR';
    badge.classList.remove('is-live');
    statusEl.textContent = err.message || 'Render failed.';
    showToast(err.message || 'Render failed', 'error');
  } finally {
    studio.isBusy = false;
    renderBtn.disabled = false;
    genBtn.disabled = false;
  }
}

async function publishStudioRender() {
  const user = getCurrentUser();
  if (!user) {
    showToast('Switch out of Guest mode in the top right to publish a build.', 'error');
    return;
  }
  if (!studio.rendered?.blob || !studio.context) {
    showToast('Render a pitch video first.', 'error');
    return;
  }

  const blobId = `vid_${Date.now()}`;
  await saveMediaBlob(blobId, studio.rendered.blob);

  const newPost = {
    id: `post_${Date.now()}`,
    authorId: user.id,
    title: document.getElementById('studioTitle').value.trim() || studio.context.title,
    summary: document.getElementById('studioDesc').value.trim() || studio.context.description,
    tags: studio.context.tags,
    liveUrl: studio.context.liveUrl,
    githubUrl: studio.context.githubUrl,
    hackathonId: state.selectedHackathonId || null,
    track: state.hackathons.find((h) => h.id === state.selectedHackathonId)?.tracks?.[0] || 'Open Build',
    mediaType: 'blob',
    blobId,
    youtubeId: null,
    aspectRatio: document.getElementById('aspectRatio').value,
    durationSec: Number(studio.rendered.durationSec.toFixed(1)),
    createdAt: Date.now(),
    likes: [user.id],
    views: 1,
    avgWatchPct: 88,
    demoClickCtr: 12.0,
    retentionBins: [100, 96, 92, 88, 84, 80],
    scenes: studio.scenes.map((s) => ({ badge: s.badge, headline: s.headline, narration: s.narration })),
    comments: [],
    reviews: [],
  };

  state.posts.unshift(newPost);
  saveState(state);
  showToast('Published AI pitch video to Discover feed!', 'success');
  switchView('discover');
}

// ── Dictation (Wispr-Flow Style) ───────────────────────────────────────────
let activeRecognition = null;
function toggleVoiceDictation() {
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  const btn = document.getElementById('dictateBtn');
  const label = document.getElementById('dictateBtnLabel');

  if (!SpeechRec) {
    showToast('Web SpeechRecognition is not supported in this browser; paste notes and click Clean & Punctuate.', 'error');
    return;
  }

  if (activeRecognition) {
    activeRecognition.stop();
    activeRecognition = null;
    btn.classList.remove('is-recording');
    label.textContent = 'Dictate';
    return;
  }

  const rec = new SpeechRec();
  rec.lang = document.getElementById('dictationLang').value;
  rec.continuous = true;
  rec.interimResults = false;

  rec.onresult = (event) => {
    const area = document.getElementById('studioDesc');
    let added = '';
    for (let i = event.resultIndex; i < event.results.length; i++) {
      if (event.results[i].isFinal) {
        added += event.results[i][0].transcript + ' ';
      }
    }
    if (added.trim()) {
      area.value = `${area.value.trim()} ${added.trim()}`.trim();
    }
  };
  rec.onerror = () => {
    btn.classList.remove('is-recording');
    label.textContent = 'Dictate';
    activeRecognition = null;
  };
  rec.onend = () => {
    btn.classList.remove('is-recording');
    label.textContent = 'Dictate';
    activeRecognition = null;
  };

  activeRecognition = rec;
  rec.start();
  btn.classList.add('is-recording');
  label.textContent = 'Listening...';
}

// ── VIEW 3: HACKATHONS & PEER REVIEW ───────────────────────────────────────
function renderHackathons() {
  const cardsEl = document.getElementById('hackathonCards');
  cardsEl.innerHTML = state.hackathons
    .map((h) => {
      const daysLeft = Math.max(0, Math.ceil((new Date(h.deadlineIso).getTime() - Date.now()) / (86400 * 1000)));
      const selected = h.id === state.selectedHackathonId;
      return `
        <div class="hack-card ${selected ? 'is-selected' : ''}" data-select-hack="${escapeHtml(h.id)}">
          <div class="hack-top">
            <h2 class="hack-title">${escapeHtml(h.name)}</h2>
            <span class="hack-meta">${daysLeft}d left</span>
          </div>
          <p class="panel-note">${escapeHtml(h.description)}</p>
          <div class="tag-row">
            ${h.tracks.map((t) => `<span class="tag-chip">${escapeHtml(t)}</span>`).join('')}
          </div>
        </div>
      `;
    })
    .join('');

  const selectedHack = state.hackathons.find((h) => h.id === state.selectedHackathonId) || state.hackathons[0];
  document.getElementById('leaderboardTitle').textContent = `${selectedHack.name} — Leaderboard`;

  const rMetrics = computeReviewerMetrics(state);
  const entries = state.posts
    .filter((p) => p.hackathonId === selectedHack.id)
    .map((p) => ({
      post: p,
      scoreInfo: computeProjectScore(p, state, rMetrics),
      avgRubric: getAverageRubric(p),
    }))
    .sort((a, b) => b.scoreInfo.composite - a.scoreInfo.composite);

  const tbody = document.getElementById('leaderboardBody');
  if (!entries.length) {
    tbody.innerHTML = `<tr><td colspan="8" style="color:var(--text-muted);text-align:center;">No submissions in this hackathon yet.</td></tr>`;
    return;
  }

  tbody.innerHTML = entries
    .map(
      ({ post, scoreInfo, avgRubric }, idx) => `
      <tr>
        <td><strong>#${idx + 1}</strong></td>
        <td>
          <strong>${escapeHtml(post.title)}</strong>
          <div class="hint">${escapeHtml(state.users[post.authorId]?.handle || '@builder')}</div>
        </td>
        <td><span class="tag-chip is-hack">${escapeHtml(post.track || 'General')}</span></td>
        <td>${avgRubric !== null ? `${avgRubric} / 10` : 'Unreviewed'}</td>
        <td>${post.reviews.length}</td>
        <td>${post.avgWatchPct}%</td>
        <td><strong style="color:var(--accent);">${scoreInfo.composite}</strong></td>
        <td>
          <button class="btn btn-secondary btn-xs" type="button" data-open-review="${escapeHtml(post.id)}">Peer Review</button>
        </td>
      </tr>
    `
    )
    .join('');
}

// ── VIEW 4: SCORING & RECOMMENDATION LAB ───────────────────────────────────
const SCORING_SLIDERS = [
  { key: 'watchRetention', label: 'Watch Retention %' },
  { key: 'peerReview', label: 'Calibration-Weighted Peer Reviews' },
  { key: 'engagement', label: 'Log-Dampened Engagement (Likes + Comments)' },
  { key: 'demoDepth', label: 'Demo Completeness (Video + Live + Repo)' },
  { key: 'freshness', label: 'Freshness Time Decay' },
];

function updateScoringReadoutsAndTables() {
  const sum = Object.values(state.weights).reduce((a, b) => a + b, 0);
  document.getElementById('weightSumBadge').textContent = `Total Raw Weight: ${sum} (normalized automatically)`;

  for (const s of SCORING_SLIDERS) {
    const val = state.weights[s.key];
    const pct = sum ? Math.round((val / sum) * 100) : 0;
    const labelEl = document.querySelector(`[data-weight-readout="${s.key}"]`);
    if (labelEl) labelEl.textContent = `${val} (${pct}%)`;
  }

  const rMetrics = computeReviewerMetrics(state);
  document.getElementById('reviewerTableBody').innerHTML = Object.values(state.users)
    .map((u) => {
      const m = rMetrics[u.id];
      return `
        <tr>
          <td><strong>${escapeHtml(u.handle)}</strong> <span class="hint">${escapeHtml(u.name)}</span></td>
          <td>${m.count}</td>
          <td>${m.avgDepthChars} chars</td>
          <td>${m.calibration}%</td>
          <td><strong style="color:var(--green);">${m.trustWeight}x</strong></td>
        </tr>
      `;
    })
    .join('');

  const byLikes = [...state.posts].sort((a, b) => b.likes.length - a.likes.length);
  const likeRankMap = new Map(byLikes.map((p, i) => [p.id, i + 1]));

  const ranked = state.posts
    .map((p) => ({ post: p, scoreInfo: computeProjectScore(p, state, rMetrics) }))
    .sort((a, b) => b.scoreInfo.composite - a.scoreInfo.composite);

  document.getElementById('rankingCompareBody').innerHTML = ranked
    .map(
      ({ post, scoreInfo }, idx) => `
      <tr>
        <td><strong>#${idx + 1}</strong></td>
        <td>#${likeRankMap.get(post.id)} <span class="hint">(${post.likes.length} likes)</span></td>
        <td><strong>${escapeHtml(post.title)}</strong></td>
        <td>${scoreInfo.components.watchScore}%</td>
        <td>${scoreInfo.components.peerScore}</td>
        <td>${scoreInfo.components.demoScore}</td>
        <td><strong style="color:var(--accent);">${scoreInfo.composite}</strong></td>
      </tr>
    `
    )
    .join('');
}

function renderScoringLab() {
  const sum = Object.values(state.weights).reduce((a, b) => a + b, 0);
  document.getElementById('slidersStack').innerHTML = SCORING_SLIDERS
    .map((s) => {
      const val = state.weights[s.key];
      const pct = sum ? Math.round((val / sum) * 100) : 0;
      return `
        <div class="slider-row">
          <div class="slider-head">
            <span>${escapeHtml(s.label)}</span>
            <span data-weight-readout="${escapeHtml(s.key)}">${val} (${pct}%)</span>
          </div>
          <input type="range" min="0" max="60" value="${val}" data-weight-key="${escapeHtml(s.key)}" />
        </div>
      `;
    })
    .join('');

  updateScoringReadoutsAndTables();
}

// ── VIEW 5: AUTH-SCOPED ANALYTICS & PROFILE ────────────────────────────────
function renderAnalyticsAndProfile() {
  const user = getCurrentUser();
  const banner = document.getElementById('analyticsAuthBanner');
  const content = document.getElementById('analyticsContent');

  if (!user) {
    banner.innerHTML = `
      <div class="auth-gate">
        <h2>Authentication Required for Private Post Analytics</h2>
        <p>Per privacy rules, retention curves, click-through rates, and score diagnostics are strictly scoped to the post author. Switch to an account below to inspect your builds.</p>
        <div class="auth-btn-row">
          <button class="btn btn-primary btn-sm" type="button" data-quick-signin="ritam">Sign in as @ritam</button>
          <button class="btn btn-secondary btn-sm" type="button" data-quick-signin="srinjoy">Sign in as @srinjoy</button>
          <button class="btn btn-secondary btn-sm" type="button" data-quick-signin="ananya">Sign in as @ananya</button>
        </div>
      </div>
    `;
    content.innerHTML = '';
    return;
  }

  banner.innerHTML = '';
  const myPosts = state.posts.filter((p) => p.authorId === user.id);
  const rMetrics = computeReviewerMetrics(state);
  const myRev = rMetrics[user.id];

  const totalViews = myPosts.reduce((s, p) => s + (p.views || 0), 0);
  const avgWatch = myPosts.length
    ? Math.round(myPosts.reduce((s, p) => s + (p.avgWatchPct || 0), 0) / myPosts.length)
    : 0;
  const totalLikes = myPosts.reduce((s, p) => s + (p.likes?.length || 0), 0);
  const initials = user.name.split(' ').map((n) => n[0]).join('').slice(0, 2).toUpperCase();

  content.innerHTML = `
    <aside class="panel">
      <div class="profile-head">
        <div class="profile-avatar-lg" data-avatar-user="${escapeHtml(user.id)}">${escapeHtml(initials)}</div>
        <div>
          <h2 class="panel-title">${escapeHtml(user.name)}</h2>
          <div class="mono-meta">${escapeHtml(user.handle)} · ${escapeHtml(user.role)}</div>
        </div>
      </div>

      <div class="profile-stats">
        <div><strong>${user.followers.length}</strong> Followers</div>
        <div><strong>${user.following.length}</strong> Following</div>
        <div><strong>${myRev.trustWeight}x</strong> Review Trust</div>
      </div>

      <div class="field">
        <label for="profileBioEdit">Builder Bio</label>
        <textarea id="profileBioEdit" rows="3">${escapeHtml(user.bio)}</textarea>
      </div>
      <div class="studio-action-row">
        <button class="btn btn-primary btn-sm" id="saveProfileBioBtn" type="button">Save Bio</button>
        <label class="btn btn-secondary btn-sm">
          <input id="avatarUploadInput" type="file" accept="image/*" hidden />
          Upload Avatar
        </label>
      </div>
    </aside>

    <div>
      <div class="stat-strip">
        <div class="stat-tile">
          <div class="stat-tile-label">My Authored Builds</div>
          <div class="stat-tile-value">${myPosts.length}</div>
        </div>
        <div class="stat-tile">
          <div class="stat-tile-label">Total Video Views</div>
          <div class="stat-tile-value">${totalViews.toLocaleString()}</div>
        </div>
        <div class="stat-tile">
          <div class="stat-tile-label">Avg Watch Retention</div>
          <div class="stat-tile-value">${avgWatch}%</div>
        </div>
        <div class="stat-tile">
          <div class="stat-tile-label">Total Likes</div>
          <div class="stat-tile-value">${totalLikes}</div>
        </div>
      </div>

      <div class="panel">
        <div class="panel-head">
          <h2 class="panel-title">Auth-Scoped Analytics (Visible Only to ${escapeHtml(user.handle)})</h2>
          <span class="status-pill">Owner Verified</span>
        </div>
        ${
          myPosts.length === 0
            ? `<div class="empty-inline">You have not published any builds yet under ${escapeHtml(user.handle)}.</div>`
            : `<div class="table-wrap">
                <table class="data-table">
                  <thead>
                    <tr>
                      <th>Build</th>
                      <th>Views</th>
                      <th>Avg Watch</th>
                      <th>Demo CTR</th>
                      <th>Retention Curve</th>
                      <th>Composite Score</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${myPosts
                      .map((p) => {
                        const s = computeProjectScore(p, state, rMetrics);
                        const bins = p.retentionBins || [100, 88, 79, 72, 66];
                        return `
                          <tr>
                            <td><strong>${escapeHtml(p.title)}</strong></td>
                            <td>${p.views}</td>
                            <td>${p.avgWatchPct}%</td>
                            <td>${p.demoClickCtr}%</td>
                            <td>
                              <div style="display:flex;align-items:flex-end;gap:3px;height:26px;">
                                ${bins
                                  .map(
                                    (b) =>
                                      `<span title="${b}%" style="width:9px;height:${Math.max(15, b)}%;background:var(--accent);border-radius:2px;"></span>`
                                  )
                                  .join('')}
                              </div>
                            </td>
                            <td><strong style="color:var(--accent);">${s.composite}</strong></td>
                          </tr>
                        `;
                      })
                      .join('')}
                  </tbody>
                </table>
              </div>`
        }
      </div>
    </div>
  `;

  hydrateAvatars();
}

// ── Modals: Detail & Peer Review ───────────────────────────────────────────
function openDetailModal(postId) {
  const post = state.posts.find((p) => p.id === postId);
  if (!post) return;
  const rMetrics = computeReviewerMetrics(state);
  const scoreInfo = computeProjectScore(post, state, rMetrics);
  const author = state.users[post.authorId];

  document.getElementById('detailModalTitle').textContent = post.title;
  const c = scoreInfo.components;
  const rows = [
    { label: 'Watch Retention', val: c.watchScore },
    { label: 'Peer Rubric (Weighted)', val: c.peerScore },
    { label: 'Demo Depth', val: c.demoScore },
    { label: 'Log Engagement', val: c.engagementScore },
    { label: 'Freshness Decay', val: c.freshnessScore },
  ];

  document.getElementById('detailModalBody').innerHTML = `
    <p class="modal-note">Built by <strong>${escapeHtml(author?.handle || '@builder')}</strong> · Composite Score: <strong style="color:var(--accent);">${scoreInfo.composite}</strong></p>
    <p>${escapeHtml(post.summary)}</p>
    <div class="studio-action-row" style="margin-bottom:14px;">
      ${post.liveUrl ? `<a class="btn btn-secondary btn-sm" href="${escapeHtml(post.liveUrl)}" target="_blank" rel="noopener noreferrer">Open Live URL</a>` : ''}
      ${post.githubUrl ? `<a class="btn btn-secondary btn-sm" href="${escapeHtml(post.githubUrl)}" target="_blank" rel="noopener noreferrer">Open GitHub Repo</a>` : ''}
      <button class="btn btn-primary btn-sm" type="button" data-open-review="${escapeHtml(post.id)}">Add Peer Review</button>
    </div>

    <h3 style="margin:12px 0 6px;font-size:14px;">Score Breakdown</h3>
    <div class="score-breakdown-list">
      ${rows
        .map(
          (r) => `
          <div class="breakdown-row">
            <span>${escapeHtml(r.label)}</span>
            <div class="bar-meter"><span style="width:${Math.min(100, r.val)}%"></span></div>
            <span class="mono-meta">${r.val}</span>
          </div>
        `
        )
        .join('')}
    </div>

    <h3 style="margin:16px 0 6px;font-size:14px;">Comments (${post.comments.length})</h3>
    <div class="comments-list">
      ${
        post.comments.length === 0
          ? `<div class="hint">No comments yet.</div>`
          : post.comments
              .map(
                (cm) => `
            <div class="comment-item">
              <div class="comment-meta">
                <strong>${escapeHtml(state.users[cm.authorId]?.handle || '@builder')}</strong>
                <span>${new Date(cm.createdAt).toLocaleDateString()}</span>
              </div>
              <div>${escapeHtml(cm.text)}</div>
            </div>
          `
              )
              .join('')
      }
    </div>
    <form id="commentAddForm" data-comment-post="${escapeHtml(post.id)}" class="studio-action-row">
      <input id="commentInputText" type="text" required placeholder="Leave feedback on this build..." style="flex:1;" />
      <button class="btn btn-primary btn-sm" type="submit">Post Comment</button>
    </form>
  `;
  openModal('detailModal');
}

function openReviewModal(postId) {
  const user = getCurrentUser();
  if (!user) {
    showToast('Switch to a builder or reviewer account in the top bar to submit a review.', 'error');
    return;
  }
  const post = state.posts.find((p) => p.id === postId);
  if (!post) return;
  currentReviewPostId = postId;
  document.getElementById('reviewTargetLabel').textContent = `Reviewing "${post.title}" as ${user.handle}`;
  openModal('reviewModal');
}

// ── Publish Modal (Local Upload / YouTube / Latest Studio Render) ──────────
function openPublishModal() {
  const selectHack = document.getElementById('pubHackathon');
  selectHack.innerHTML = `<option value="">None (General Discover Feed)</option>` +
    state.hackathons.map((h) => `<option value="${escapeHtml(h.id)}">${escapeHtml(h.name)}</option>`).join('');
  document.getElementById('pubStudioOption').disabled = !studio.rendered?.blob;
  openModal('publishModal');
}

async function handlePublishModalSubmit(e) {
  e.preventDefault();
  const user = getCurrentUser();
  if (!user) {
    showToast('Sign in using the top-right account menu before publishing.', 'error');
    return;
  }

  const title = document.getElementById('pubTitle').value.trim();
  const summary = document.getElementById('pubSummary').value.trim();
  const tags = document.getElementById('pubTags').value.split(',').map((s) => s.trim()).filter(Boolean);
  const liveUrl = document.getElementById('pubLiveUrl').value.trim();
  const githubUrl = document.getElementById('pubGithubUrl').value.trim();
  const sourceType = document.getElementById('pubSourceType').value;
  const hackathonId = document.getElementById('pubHackathon').value || null;

  const liveCheck = validateSafeHttpUrl(liveUrl);
  if (!liveCheck.ok) {
    showToast(liveCheck.error, 'error');
    return;
  }

  let mediaType = 'procedural';
  let blobId = null;
  let youtubeId = null;
  let durationSec = 15;

  if (sourceType === 'local') {
    const file = document.getElementById('pubLocalFile').files?.[0];
    if (!file) {
      showToast('Select a local video file (.mp4 / .webm) to upload.', 'error');
      return;
    }
    blobId = `vid_upload_${Date.now()}`;
    await saveMediaBlob(blobId, file);
    mediaType = 'blob';
  } else if (sourceType === 'youtube') {
    const ytUrl = document.getElementById('pubYoutubeUrl').value.trim();
    youtubeId = extractYoutubeId(ytUrl);
    if (!youtubeId) {
      showToast('Enter a valid YouTube URL.', 'error');
      return;
    }
    mediaType = 'youtube';
  } else if (sourceType === 'studio' && studio.rendered?.blob) {
    blobId = `vid_studio_${Date.now()}`;
    await saveMediaBlob(blobId, studio.rendered.blob);
    mediaType = 'blob';
    durationSec = Math.round(studio.rendered.durationSec);
  }

  const hack = state.hackathons.find((h) => h.id === hackathonId);
  state.posts.unshift({
    id: `post_${Date.now()}`,
    authorId: user.id,
    title,
    summary,
    tags: tags.length ? tags : ['Web App'],
    liveUrl: liveCheck.url,
    githubUrl,
    hackathonId,
    track: hack?.tracks?.[0] || null,
    mediaType,
    blobId,
    youtubeId,
    aspectRatio: '16:9',
    durationSec,
    createdAt: Date.now(),
    likes: [user.id],
    views: 1,
    avgWatchPct: 80,
    demoClickCtr: 10.5,
    retentionBins: [100, 93, 86, 80, 74, 70],
    scenes: [],
    comments: [],
    reviews: [],
  });

  saveState(state);
  closeModal('publishModal');
  document.getElementById('publishForm').reset();
  showToast('Build published cleanly to Discover!', 'success');
  switchView('discover');
}

// ── Event Binding ──────────────────────────────────────────────────────────
function bindEvents() {
  // Navigation
  document.getElementById('brandBtn').addEventListener('click', () => switchView('discover'));
  document.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.nav));
  });
  document.getElementById('topCreateBtn').addEventListener('click', () => switchView('studio'));

  // Account Switcher
  const accountSelect = document.getElementById('accountSelect');
  accountSelect.value = state.currentUserId;
  accountSelect.addEventListener('change', () => {
    state.currentUserId = accountSelect.value;
    saveState(state);
    switchView(activeView);
    showToast(`Switched account to ${state.currentUserId === 'guest' ? 'Guest' : state.users[state.currentUserId].handle}`);
  });

  // Keys Modal
  document.getElementById('openKeysBtn').addEventListener('click', () => {
    document.getElementById('keyGemini').value = aiKeys.gemini;
    document.getElementById('keyOpenRouter').value = aiKeys.openrouter;
    document.getElementById('keyOpenRouterModel').value = aiKeys.openrouterModel;
    document.getElementById('keyOpenAiTts').value = aiKeys.openaiTts;
    document.getElementById('keyElevenLabs').value = aiKeys.elevenLabs;
    openModal('keysModal');
  });
  document.getElementById('saveKeysBtn').addEventListener('click', () => {
    aiKeys = {
      gemini: document.getElementById('keyGemini').value.trim(),
      openrouter: document.getElementById('keyOpenRouter').value.trim(),
      openrouterModel: document.getElementById('keyOpenRouterModel').value.trim() || 'google/gemini-2.5-flash',
      openaiTts: document.getElementById('keyOpenAiTts').value.trim(),
      elevenLabs: document.getElementById('keyElevenLabs').value.trim(),
    };
    saveAiKeys(aiKeys);
    updateKeyUi();
    closeModal('keysModal');
    showToast('AI & TTS keys saved locally in browser storage.', 'success');
  });
  document.getElementById('clearKeysBtn').addEventListener('click', () => {
    aiKeys = { gemini: '', openrouter: '', openrouterModel: 'google/gemini-2.5-flash', openaiTts: '', elevenLabs: '' };
    saveAiKeys(aiKeys);
    updateKeyUi();
    closeModal('keysModal');
    showToast('Cleared all saved API keys.');
  });

  // Modal Close Buttons & Backdrop
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
  });
  document.querySelectorAll('.modal-backdrop').forEach((bg) => {
    bg.addEventListener('click', (e) => {
      if (e.target === bg) bg.hidden = true;
    });
  });

  // Feed Filter & Search
  document.getElementById('feedSearch').addEventListener('input', renderDiscover);
  document.getElementById('feedSort').addEventListener('change', renderDiscover);
  document.getElementById('openUploadModalBtn').addEventListener('click', openPublishModal);
  document.getElementById('openHackathonSubmitBtn').addEventListener('click', openPublishModal);

  // Publish Modal Source Toggle
  document.getElementById('pubSourceType').addEventListener('change', (e) => {
    document.getElementById('pubLocalWrap').hidden = e.target.value !== 'local';
    document.getElementById('pubYoutubeWrap').hidden = e.target.value !== 'youtube';
  });
  document.getElementById('publishForm').addEventListener('submit', handlePublishModalSubmit);

  // Studio Presets
  document.querySelectorAll('[data-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = PRESETS[btn.dataset.preset];
      if (!p) return;
      document.getElementById('studioTitle').value = p.title;
      document.getElementById('studioLiveUrl').value = p.liveUrl;
      document.getElementById('studioGithubUrl').value = p.githubUrl;
      document.getElementById('studioStack').value = p.stack;
      document.getElementById('studioDesc').value = p.desc;
      showToast(`Loaded "${p.title}" preset. Click 1. Capture URLs & Generate Storyboard.`);
    });
  });

  // Studio Inputs & Actions
  document.getElementById('aspectRatio').addEventListener('change', updateStudioCanvasDimensions);
  document.getElementById('generateStoryboardBtn').addEventListener('click', handleGenerateStoryboard);
  document.getElementById('previewCanvasBtn').addEventListener('click', previewStudioScenes);
  document.getElementById('renderVideoBtn').addEventListener('click', handleRenderVideo);
  document.getElementById('publishStudioBtn').addEventListener('click', publishStudioRender);

  // Dictation + Wispr Clean
  document.getElementById('dictateBtn').addEventListener('click', toggleVoiceDictation);
  document.getElementById('cleanTranscriptBtn').addEventListener('click', async () => {
    const area = document.getElementById('studioDesc');
    if (!area.value.trim()) return;
    area.value = await cleanTranscriptWithOptionalAi(area.value, aiKeys);
    showToast('Cleaned fillers and normalized punctuation.', 'success');
  });

  // Custom Screenshot Upload
  document.getElementById('customScreenshotsInput').addEventListener('change', async (e) => {
    const files = Array.from(e.target.files || []);
    for (const f of files) {
      const asset = await loadFileAsAsset(f, f.name);
      studio.customAssets.push(asset);
      if (studio.context) {
        studio.context.assets.unshift(asset);
      }
    }
    if (files.length) {
      showToast(`Added ${files.length} custom screenshot(s) to storyboard buffer.`, 'success');
      if (studio.scenes.length && studio.context) {
        studio.scenes[0].assetIndex = 0;
        renderScenesList();
        drawStudioStill(0);
      }
    }
  });

  // Storyboard Scene Live Editing & Per-Scene Image Upload
  document.getElementById('scenesList').addEventListener('input', (e) => {
    const field = e.target.dataset.sceneField;
    const idx = Number(e.target.dataset.idx);
    if (!field || Number.isNaN(idx) || !studio.scenes[idx]) return;
    studio.scenes[idx][field] = field === 'durationSec' ? Math.max(1.5, Number(e.target.value) || 2.5) : e.target.value;
    drawStudioStill(idx);
  });

  document.getElementById('scenesList').addEventListener('change', async (e) => {
    if (e.target.dataset.sceneUpload !== undefined) {
      const idx = Number(e.target.dataset.sceneUpload);
      const file = e.target.files?.[0];
      if (!file || !studio.context) return;
      const asset = await loadFileAsAsset(file, file.name);
      studio.context.assets.push(asset);
      studio.scenes[idx].assetIndex = studio.context.assets.length - 1;
      renderScenesList();
      drawStudioStill(idx);
      showToast(`Updated Scene ${idx + 1} visual.`);
    }
  });

  // Global Delegated Clicks (Likes, Follow, Reviews, Details, Hackathons, Analytics)
  document.body.addEventListener('click', (e) => {
    const likeBtn = e.target.closest('[data-like-post]');
    if (likeBtn) {
      const user = getCurrentUser();
      if (!user) {
        showToast('Sign in via top-right menu to like builds.', 'error');
        return;
      }
      const post = state.posts.find((p) => p.id === likeBtn.dataset.likePost);
      if (!post) return;
      const idx = post.likes.indexOf(user.id);
      if (idx >= 0) post.likes.splice(idx, 1);
      else post.likes.push(user.id);
      saveState(state);
      renderDiscover();
      return;
    }

    const followBtn = e.target.closest('[data-follow-user]');
    if (followBtn) {
      const user = getCurrentUser();
      const target = state.users[followBtn.dataset.followUser];
      if (!user || !target) return;
      const idx = user.following.indexOf(target.id);
      if (idx >= 0) {
        user.following.splice(idx, 1);
        target.followers = target.followers.filter((id) => id !== user.id);
      } else {
        user.following.push(target.id);
        if (!target.followers.includes(user.id)) target.followers.push(user.id);
      }
      saveState(state);
      renderDiscover();
      return;
    }

    const detailBtn = e.target.closest('[data-open-detail]');
    if (detailBtn) {
      openDetailModal(detailBtn.dataset.openDetail);
      return;
    }

    const reviewBtn = e.target.closest('[data-open-review]');
    if (reviewBtn) {
      closeModal('detailModal');
      openReviewModal(reviewBtn.dataset.openReview);
      return;
    }

    const hackCard = e.target.closest('[data-select-hack]');
    if (hackCard) {
      state.selectedHackathonId = hackCard.dataset.selectHack;
      saveState(state);
      renderHackathons();
      return;
    }

    const quickSignIn = e.target.closest('[data-quick-signin]');
    if (quickSignIn) {
      state.currentUserId = quickSignIn.dataset.quickSignin;
      document.getElementById('accountSelect').value = state.currentUserId;
      saveState(state);
      renderAnalyticsAndProfile();
      showToast(`Signed in as ${state.users[state.currentUserId].handle}`, 'success');
    }
  });

  // Detail Modal Comment Submit
  document.body.addEventListener('submit', (e) => {
    if (e.target.id === 'commentAddForm') {
      e.preventDefault();
      const user = getCurrentUser();
      if (!user) {
        showToast('Sign in to post a comment.', 'error');
        return;
      }
      const post = state.posts.find((p) => p.id === e.target.dataset.commentPost);
      const text = document.getElementById('commentInputText').value.trim();
      if (!post || !text) return;
      post.comments.push({ id: `c_${Date.now()}`, authorId: user.id, text, createdAt: Date.now() });
      saveState(state);
      openDetailModal(post.id);
      renderDiscover();
      showToast('Comment posted.', 'success');
    }
  });

  // Review Rubric Sliders & Submit
  ['Problem', 'Tech', 'Demo', 'Ux'].forEach((name) => {
    const input = document.getElementById(`rubric${name}`);
    const valEl = document.getElementById(`val${name}`);
    input.addEventListener('input', () => {
      valEl.textContent = input.value;
    });
  });

  document.getElementById('reviewForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const user = getCurrentUser();
    const post = state.posts.find((p) => p.id === currentReviewPostId);
    if (!user || !post) return;
    post.reviews.push({
      id: `rev_${Date.now()}`,
      reviewerId: user.id,
      scores: {
        problem: Number(document.getElementById('rubricProblem').value),
        tech: Number(document.getElementById('rubricTech').value),
        demo: Number(document.getElementById('rubricDemo').value),
        ux: Number(document.getElementById('rubricUx').value),
      },
      notes: document.getElementById('reviewNotes').value.trim(),
      createdAt: Date.now(),
    });
    saveState(state);
    closeModal('reviewModal');
    document.getElementById('reviewForm').reset();
    ['Problem', 'Tech', 'Demo', 'Ux'].forEach((n) => (document.getElementById(`val${n}`).textContent = '8'));
    showToast('Peer review recorded — composite score & reviewer trust updated!', 'success');
    if (activeView === 'hackathons') renderHackathons();
    if (activeView === 'discover') renderDiscover();
    if (activeView === 'scoring') renderScoringLab();
  });

  // Scoring Lab Sliders & Buttons
  document.getElementById('slidersStack').addEventListener('input', (e) => {
    const key = e.target.dataset.weightKey;
    if (!key) return;
    state.weights[key] = Number(e.target.value);
    saveState(state);
    updateScoringReadoutsAndTables();
  });

  document.getElementById('resetScoringBtn').addEventListener('click', () => {
    state.weights = { ...DEFAULT_WEIGHTS };
    saveState(state);
    renderScoringLab();
    showToast('Reset ranking weights to defaults.');
  });

  document.getElementById('copyScoringConfigBtn').addEventListener('click', async () => {
    const json = JSON.stringify({ weights: state.weights }, null, 2);
    try {
      await navigator.clipboard.writeText(json);
      showToast('Copied scoring config JSON to clipboard.', 'success');
    } catch {
      showToast('Clipboard blocked; weights saved in localStorage.');
    }
  });

  // Profile Bio & Avatar Upload inside Analytics view
  document.body.addEventListener('click', (e) => {
    if (e.target.id === 'saveProfileBioBtn') {
      const user = getCurrentUser();
      if (!user) return;
      user.bio = document.getElementById('profileBioEdit').value.trim();
      saveState(state);
      showToast('Profile bio updated.', 'success');
    }
  });

  document.body.addEventListener('change', async (e) => {
    if (e.target.id === 'avatarUploadInput') {
      const user = getCurrentUser();
      const file = e.target.files?.[0];
      if (!user || !file) return;
      const blobId = `avatar_${user.id}_${Date.now()}`;
      await saveMediaBlob(blobId, file);
      user.avatarBlobId = blobId;
      saveState(state);
      renderAnalyticsAndProfile();
      showToast('Profile avatar updated!', 'success');
    }
  });
}

// ── Boot ───────────────────────────────────────────────────────────────────
function boot() {
  updateKeyUi();
  bindEvents();
  updateStudioCanvasDimensions();
  renderDiscover();
}

boot();
