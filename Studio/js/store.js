// Durable client-side store: localStorage for state + IndexedDB for binary video blobs & avatars.

const STORAGE_KEY = 'arrakis_studio_state_v1';
const KEYS_STORAGE_KEY = 'arrakis_studio_ai_keys_v1';
const DB_NAME = 'arrakis_media_db';
const DB_STORE = 'media_blobs';

export const DEFAULT_WEIGHTS = {
  watchRetention: 32,
  engagement: 18,
  demoDepth: 15,
  peerReview: 25,
  freshness: 10,
};

function nowMinusHours(hours) {
  return Date.now() - hours * 3600 * 1000;
}

function createInitialState() {
  return {
    currentUserId: 'ritam',
    selectedHackathonId: 'hack_winter_ai',
    weights: { ...DEFAULT_WEIGHTS },
    users: {
      ritam: {
        id: 'ritam',
        handle: '@ritam',
        name: 'Ritam Ghosh',
        bio: 'Systems & Web builder. Exploring browser-native video generation, OS kernels, and developer tools.',
        role: 'Builder',
        followers: ['srinjoy', 'ananya'],
        following: ['srinjoy'],
        avatarBlobId: null,
      },
      srinjoy: {
        id: 'srinjoy',
        handle: '@srinjoy',
        name: 'Srinjoy Ray',
        bio: 'Full-stack TypeScript engineer working on ranking pipelines and fast developer workflows.',
        role: 'Builder',
        followers: ['ritam'],
        following: ['ritam', 'ananya'],
        avatarBlobId: null,
      },
      ananya: {
        id: 'ananya',
        handle: '@ananya',
        name: 'Ananya Sen',
        bio: 'Product designer & hackathon reviewer focused on clarity, latency, and real user demos.',
        role: 'Reviewer',
        followers: ['srinjoy'],
        following: ['ritam'],
        avatarBlobId: null,
      },
    },
    hackathons: [
      {
        id: 'hack_winter_ai',
        name: 'Winter Builder Pitch Sprint 2026',
        sponsor: 'Open Web & AI Track',
        deadlineIso: '2026-12-20T23:59:00+05:30',
        tracks: ['DevTools', 'Multimodal Media', 'Zero-GPU AI'],
        description: 'Ship a working live deployment with a 30-second real-UI video pitch. Scored on watch retention + peer rubric.',
      },
      {
        id: 'hack_campus_systems',
        name: 'Campus Systems & Infra Demo Day',
        sponsor: 'CSE Systems Guild',
        deadlineIso: '2026-12-28T18:00:00+05:30',
        tracks: ['Observability', 'Storage', 'Local-First'],
        description: 'Practical developer utilities, compilers, and browser-native workspaces with measurable performance.',
      },
    ],
    posts: [
      {
        id: 'post_arrakis_pitch',
        authorId: 'ritam',
        title: 'Arrakis — Zero-GPU Pitch Studio',
        summary: 'Turns any live web app URL and GitHub README into a narrated product demo using screenshots, VLM storyboards, and Canvas recording.',
        tags: ['Web Audio', 'Canvas', 'VLM', 'Playwright'],
        liveUrl: 'https://github.com/excalidraw/excalidraw',
        githubUrl: 'https://github.com/excalidraw/excalidraw',
        hackathonId: 'hack_winter_ai',
        track: 'Zero-GPU AI',
        mediaType: 'procedural',
        blobId: null,
        youtubeId: null,
        aspectRatio: '16:9',
        durationSec: 15,
        createdAt: nowMinusHours(4),
        likes: ['srinjoy', 'ananya'],
        views: 418,
        avgWatchPct: 84,
        demoClickCtr: 14.2,
        retentionBins: [100, 95, 90, 86, 81, 76],
        scenes: [
          { badge: 'HOOK', headline: 'Skip Slow Diffusion GPUs', narration: 'Why pay per second for hallucinated AI video when your live web app already looks real?' },
          { badge: 'CAPTURE', headline: 'Real UI + GitHub Context', narration: 'Fetch live screenshots and README architecture straight into a structured multimodal prompt.' },
          { badge: 'EXPORT', headline: '60fps Canvas + Audio Mix', narration: 'Render smooth Ken Burns motion, synced captions, and BGM straight to downloadable video.' },
        ],
        comments: [
          { id: 'c1', authorId: 'srinjoy', text: 'Zero-server Canvas export runs super smooth and fixes UI hallucination completely.', createdAt: nowMinusHours(3) },
        ],
        reviews: [
          {
            id: 'r1',
            reviewerId: 'ananya',
            scores: { problem: 9, tech: 9, demo: 9, ux: 8 },
            notes: 'Clever pivot away from diffusion models. Real screenshots make the product immediately believable.',
            createdAt: nowMinusHours(2.5),
          },
          {
            id: 'r2',
            reviewerId: 'srinjoy',
            scores: { problem: 9, tech: 8, demo: 9, ux: 9 },
            notes: 'Audio ducking and instant IndexedDB persistence feel snappy without needing backend GPU workers.',
            createdAt: nowMinusHours(1.8),
          },
        ],
      },
      {
        id: 'post_trace_lens',
        authorId: 'srinjoy',
        title: 'TraceLens — Commit-Pinned Dependency Explorer',
        summary: 'Interactive TypeScript AST graph and blast-radius analyzer with citation-verified Q&A grounded in exact line ranges.',
        tags: ['TypeScript', 'AST', 'ELK Graph', 'Node.js'],
        liveUrl: 'https://vitejs.dev',
        githubUrl: 'https://github.com/vitejs/vite',
        hackathonId: 'hack_campus_systems',
        track: 'Observability',
        mediaType: 'procedural',
        blobId: null,
        youtubeId: null,
        aspectRatio: '16:9',
        durationSec: 14,
        createdAt: nowMinusHours(14),
        likes: ['ritam', 'ananya'],
        views: 312,
        avgWatchPct: 79,
        demoClickCtr: 11.8,
        retentionBins: [100, 92, 85, 79, 73, 68],
        scenes: [
          { badge: 'PROBLEM', headline: 'Pinpoint Blast Radius Fast', narration: 'Before merging a risky refactor, trace every reverse importer across workspace packages.' },
          { badge: 'GRAPH', headline: 'Deterministic Dependency Map', narration: 'Inspect shortest paths, Tarjan SCC cycles, and synchronized tree navigation in one workspace.' },
          { badge: 'SHIP', headline: 'Citation-Verified Answers', narration: 'Every architectural summary cites exact commit-pinned paths and line numbers.' },
        ],
        comments: [],
        reviews: [
          {
            id: 'r3',
            reviewerId: 'ananya',
            scores: { problem: 9, tech: 9, demo: 8, ux: 8 },
            notes: 'Strong technical depth; synchronized list view makes dense graphs accessible on smaller screens.',
            createdAt: nowMinusHours(10),
          },
          {
            id: 'r4',
            reviewerId: 'ritam',
            scores: { problem: 8, tech: 9, demo: 8, ux: 8 },
            notes: 'Fast cycle detection and clear diff provenance. Would love a 15-second onboarding tour.',
            createdAt: nowMinusHours(8),
          },
        ],
      },
      {
        id: 'post_katha_voice',
        authorId: 'ananya',
        title: 'KathaNote — Bilingual Voice-to-Clean-Spec',
        summary: 'Browser-native voice dictation in English and Bengali that strips filler words and formats structured product notes.',
        tags: ['Speech API', 'Bengali NLP', 'Local-First'],
        liveUrl: 'https://excalidraw.com',
        githubUrl: 'https://github.com/supabase/supabase',
        hackathonId: 'hack_winter_ai',
        track: 'Multimodal Media',
        mediaType: 'procedural',
        blobId: null,
        youtubeId: null,
        aspectRatio: '16:9',
        durationSec: 12,
        createdAt: nowMinusHours(28),
        likes: ['ritam', 'srinjoy'],
        views: 540,
        avgWatchPct: 62,
        demoClickCtr: 9.1,
        retentionBins: [100, 84, 72, 63, 55, 49],
        scenes: [
          { badge: 'VOICE', headline: 'Speak Naturally in EN / বাংলা', narration: 'Capture rough product thoughts hands-free without pausing to fix punctuation.' },
          { badge: 'CLEAN', headline: 'Automatic Filler Stripping', narration: 'Transforms messy transcripts into crisp bullet specs ready for your pitch storyboard.' },
        ],
        comments: [],
        reviews: [
          {
            id: 'r5',
            reviewerId: 'ritam',
            scores: { problem: 8, tech: 7, demo: 8, ux: 9 },
            notes: 'Bengali voice support works cleanly for quick builder notes before generating slides.',
            createdAt: nowMinusHours(20),
          },
        ],
      },
    ],
  };
}

// ── IndexedDB Blob Helpers ─────────────────────────────────────────────────
function openMediaDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(DB_STORE)) {
        db.createObjectStore(DB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveMediaBlob(id, blob) {
  const db = await openMediaDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, 'readwrite');
    tx.objectStore(DB_STORE).put(blob, id);
    tx.oncomplete = () => resolve(id);
    tx.onerror = () => reject(tx.error);
  });
}

export async function getMediaBlob(id) {
  if (!id) return null;
  const db = await openMediaDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, 'readonly');
    const req = tx.objectStore(DB_STORE).get(id);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

// ── State Persistence ──────────────────────────────────────────────────────
export function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const seeded = createInitialState();
      localStorage.setItem(STORAGE_KEY, JSON.stringify(seeded));
      return seeded;
    }
    const parsed = JSON.parse(raw);
    if (!parsed.posts || !parsed.users || !parsed.weights) {
      throw new Error('Invalid saved state');
    }
    return parsed;
  } catch {
    const seeded = createInitialState();
    localStorage.setItem(STORAGE_KEY, JSON.stringify(seeded));
    return seeded;
  }
}

export function saveState(state) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

export function loadAiKeys() {
  try {
    const raw = localStorage.getItem(KEYS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return {
      gemini: parsed.gemini || '',
      openrouter: parsed.openrouter || '',
      openrouterModel: parsed.openrouterModel || 'google/gemini-2.5-flash',
      openaiTts: parsed.openaiTts || '',
      elevenLabs: parsed.elevenLabs || '',
    };
  } catch {
    return {
      gemini: '',
      openrouter: '',
      openrouterModel: 'google/gemini-2.5-flash',
      openaiTts: '',
      elevenLabs: '',
    };
  }
}

export function saveAiKeys(keys) {
  localStorage.setItem(KEYS_STORAGE_KEY, JSON.stringify(keys));
}

// ── Scoring & Reviewer Reputation Algorithms ───────────────────────────────
function avgRubricScore(review) {
  const s = review.scores;
  return (s.problem + s.tech + s.demo + s.ux) / 4;
}

export function computeReviewerMetrics(state) {
  const allReviews = [];
  const projectConsensus = new Map();

  for (const post of state.posts) {
    if (post.reviews && post.reviews.length > 0) {
      const avg =
        post.reviews.reduce((sum, r) => sum + avgRubricScore(r), 0) /
        post.reviews.length;
      projectConsensus.set(post.id, avg);
      for (const r of post.reviews) {
        allReviews.push({ ...r, postId: post.id, consensus: avg });
      }
    }
  }

  const metrics = {};
  for (const userId of Object.keys(state.users)) {
    const authored = allReviews.filter((r) => r.reviewerId === userId);
    const count = authored.length;
    if (count === 0) {
      metrics[userId] = {
        count: 0,
        avgDepthChars: 0,
        calibration: 0.5,
        trustWeight: 0.65,
      };
      continue;
    }

    const avgDepthChars = Math.round(
      authored.reduce((sum, r) => sum + (r.notes ? r.notes.trim().length : 0), 0) / count
    );

    const meanAbsError =
      authored.reduce(
        (sum, r) => sum + Math.abs(avgRubricScore(r) - r.consensus),
        0
      ) / count;

    // Closer to consensus -> higher calibration [0.4, 1.0]
    const calibration = Math.max(0.4, Math.min(1, 1 - meanAbsError / 5));
    const volumeFactor = Math.min(1, Math.log1p(count) / Math.log1p(10));
    const depthFactor = Math.min(1, avgDepthChars / 110);

    // Trust weight ranges from 0.65 to 1.60
    const trustWeight = Number(
      (0.65 + 0.45 * volumeFactor + 0.35 * calibration + 0.15 * depthFactor).toFixed(2)
    );

    metrics[userId] = {
      count,
      avgDepthChars,
      calibration: Number((calibration * 100).toFixed(0)),
      trustWeight,
    };
  }
  return metrics;
}

export function computeProjectScore(post, state, reviewerMetrics = null) {
  const rMetrics = reviewerMetrics || computeReviewerMetrics(state);
  const w = state.weights || DEFAULT_WEIGHTS;
  const totalWeight =
    w.watchRetention + w.engagement + w.demoDepth + w.peerReview + w.freshness || 100;

  // 1. Watch Retention (0..100)
  const watchScore = Math.max(0, Math.min(100, post.avgWatchPct || 55));

  // 2. Log-dampened Engagement (prevents pure like-farming)
  const rawEngagement = (post.likes?.length || 0) + 2 * (post.comments?.length || 0);
  const engagementScore = Math.min(100, (Math.log1p(rawEngagement) / Math.log1p(25)) * 100);

  // 3. Demo Completeness (video + live URL + GitHub URL + storyboard scenes)
  let demoScore = 30;
  if (post.liveUrl) demoScore += 25;
  if (post.githubUrl) demoScore += 25;
  if ((post.scenes && post.scenes.length >= 3) || post.blobId || post.youtubeId) {
    demoScore += 20;
  }

  // 4. Calibration-weighted Peer Review Score (0..100)
  let peerScore = 55;
  if (post.reviews && post.reviews.length > 0) {
    let weightedSum = 0;
    let weightTotal = 0;
    for (const r of post.reviews) {
      const tw = rMetrics[r.reviewerId]?.trustWeight || 0.75;
      weightedSum += avgRubricScore(r) * 10 * tw;
      weightTotal += tw;
    }
    peerScore = weightTotal > 0 ? weightedSum / weightTotal : 55;
  }

  // 5. Freshness decay (half-life ~72h)
  const ageHours = Math.max(0, (Date.now() - post.createdAt) / (3600 * 1000));
  const freshnessScore = 100 * Math.exp(-ageHours / 96);

  const composite =
    (watchScore * w.watchRetention +
      engagementScore * w.engagement +
      demoScore * w.demoDepth +
      peerScore * w.peerReview +
      freshnessScore * w.freshness) /
    totalWeight;

  return {
    composite: Number(composite.toFixed(1)),
    components: {
      watchScore: Number(watchScore.toFixed(1)),
      engagementScore: Number(engagementScore.toFixed(1)),
      demoScore: Number(demoScore.toFixed(1)),
      peerScore: Number(peerScore.toFixed(1)),
      freshnessScore: Number(freshnessScore.toFixed(1)),
    },
  };
}

export function getAverageRubric(post) {
  if (!post.reviews || post.reviews.length === 0) return null;
  const total = post.reviews.reduce((sum, r) => sum + avgRubricScore(r), 0);
  return Number((total / post.reviews.length).toFixed(1));
}
