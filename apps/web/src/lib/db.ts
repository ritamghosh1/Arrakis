import pg from "pg";
import {
  classifyTelemetryRunTier,
  computeContentHash,
  computeSimHash64,
  getQuickFeedbackTagDelta,
  type DemoConfig,
  type DemoMode,
  type Hackathon,
  type LeaderboardPeriod,
  type LeaderboardResponse,
  type LeaderboardType,
  type Post,
  type TelemetryEvent,
  type TelemetryPayload,
  type UploadPostInput,
  type User,
} from "@arrakis/contracts";

const globalForPg = globalThis as typeof globalThis & {
  __arrakisPool?: pg.Pool;
  __arrakisPoolUrl?: string;
};

export function pool(): pg.Pool {
  const connectionString = process.env.DATABASE_URL;
  const previousPool = globalForPg.__arrakisPool;
  if (previousPool && globalForPg.__arrakisPoolUrl === connectionString && connectionString) {
    return previousPool;
  }

  if (!connectionString || !/^postgres(?:ql)?:\/\//.test(connectionString)) {
    throw new Error("Set a valid Postgres DATABASE_URL in apps/web/.env.local.");
  }
  try {
    // The pool parses the connection string only when it creates its first client.
    // Validate it here so a driver error cannot include credentials in a route log.
    new pg.Client({ connectionString });
  } catch {
    throw new Error("Postgres could not parse DATABASE_URL. Check the URI and encode any reserved password characters.");
  }

  const nextPool = new pg.Pool({ connectionString, max: 10, connectionTimeoutMillis: 5000 });
  globalForPg.__arrakisPool = nextPool;
  globalForPg.__arrakisPoolUrl = connectionString;
  if (previousPool) {
    void previousPool.end().catch(() => console.warn("[db] Could not close the previous connection pool."));
  }
  return nextPool;
}

export function dbId(value: unknown): number | null {
  if (typeof value !== "string" || !/^[1-9]\d*$/.test(value)) return null;
  const id = Number(value);
  return id <= 2147483647 ? id : null;
}

type UserRow = {
  id: number;
  username: string;
  display_name: string | null;
  avatar_url: string | null;
  bio: string;
  github_url: string | null;
  cofounder_open: boolean;
  role: string;
  created_at: Date;
  followers_count: number;
  following_count: number;
  scout_xp: number;
  builder_score: number;
};

const userCounts = `
  (SELECT count(*)::int FROM arrakis.follows f WHERE f.followee_id = u.id) AS followers_count,
  (SELECT count(*)::int FROM arrakis.follows f WHERE f.follower_id = u.id) AS following_count,
  (SELECT COALESCE(sum(r.points), 0)::int FROM arrakis.reward_ledger r WHERE r.user_id = u.id) AS scout_xp,
  (SELECT count(*)::int FROM arrakis.project_likes l JOIN arrakis.projects p ON p.id = l.project_id
    WHERE p.user_id = u.id) AS builder_score`;

function rowToUser(row: UserRow): User {
  return {
    id: String(row.id), handle: row.username, displayName: row.display_name ?? row.username,
    avatarUrl: row.avatar_url ?? "/icon.svg", bio: row.bio, githubUrl: row.github_url ?? undefined,
    role: row.role === "tester" || row.role === "builder" ? row.role : "both",
    cofounderOpen: row.cofounder_open, followersCount: row.followers_count,
    followingCount: row.following_count, scoutXp: row.scout_xp, builderScore: row.builder_score,
    verifiedUtility: false, badges: [], createdAt: row.created_at.toISOString(),
  };
}

type ProjectRow = {
  id: number;
  user_id: number;
  username: string;
  display_name: string | null;
  avatar_url: string | null;
  title: string;
  tagline: string | null;
  body: string | null;
  category: string;
  video_url: string | null;
  thumb_url: string | null;
  screenshot_urls: string[];
  duration_sec: number;
  demo_mode: DemoMode | null;
  demo_url: string | null;
  repo_url: string | null;
  demo_config: Omit<DemoConfig, "mode" | "target" | "repoUrl"> | null;
  tech_stack: string[];
  hackathon_id: number | null;
  hackathon_name: string | null;
  created_at: Date;
  likes: number;
  viewer_has_liked?: boolean;
  comments: number;
  views: number;
  media_bucket: string | null;
  media_key: string | null;
};

const projectSelect = (viewerParam?: number) => `
  SELECT p.*, u.username, u.display_name, u.avatar_url, h.name AS hackathon_name,
    (SELECT count(*)::int FROM arrakis.project_likes l WHERE l.project_id = p.id) AS likes,
    ${viewerParam ? `EXISTS (SELECT 1 FROM arrakis.project_likes l WHERE l.project_id = p.id AND l.user_id = $${viewerParam}) AS viewer_has_liked,` : ""}
    (SELECT count(*)::int FROM arrakis.comments c WHERE c.project_id = p.id AND c.deleted_at IS NULL) AS comments,
    (SELECT count(*)::int FROM arrakis.interaction_events e WHERE e.project_id = p.id AND e.event_type = 'view') AS views,
    media.bucket AS media_bucket, media.object_key AS media_key
  FROM arrakis.projects p
  JOIN arrakis.users u ON u.id = p.user_id
  LEFT JOIN arrakis.hackathons h ON h.id = p.hackathon_id
  LEFT JOIN LATERAL (
    SELECT bucket, object_key FROM arrakis.media_assets
    WHERE project_id = p.id AND mime_type LIKE 'video/%'
    ORDER BY created_at DESC, id DESC LIMIT 1
  ) media ON true`;

function rowToProject(row: ProjectRow): Post {
  const storageUrl = process.env.SUPABASE_URL?.replace(/\/+$/, "");
  const assetUrl = storageUrl && row.media_bucket && row.media_key
    ? `${storageUrl}/storage/v1/object/public/${encodeURIComponent(row.media_bucket)}/${row.media_key.split("/").map(encodeURIComponent).join("/")}`
    : "";
  return {
    id: String(row.id), authorId: String(row.user_id),
    author: {
      id: String(row.user_id), handle: row.username, displayName: row.display_name ?? row.username,
      avatarUrl: row.avatar_url ?? "/icon.svg",
    },
    title: row.title, problemStatement: row.tagline ?? row.body ?? "", category: row.category,
    videoUrl: row.video_url ?? assetUrl, thumbUrl: row.thumb_url ?? "", durationSec: row.duration_sec,
    screenshotUrls: row.screenshot_urls,
    demo: {
      ...row.demo_config,
      mode: row.demo_mode ?? (row.demo_url ? "web" : "handoff"),
      target: row.demo_url ?? "", repoUrl: row.repo_url ?? undefined,
    },
    tags: row.tech_stack, indexingStatus: "ready",
    stats: { views: row.views, tries: 0, upvotes: row.likes, trialUpvotes: 0, comments: row.comments },
    health: { p50LatencyMs: 0, p95LatencyMs: 0, crashRate: 0, verifiedUtility: false },
    viewerHasLiked: row.viewer_has_liked,
    postScore: row.likes,
    hackathonId: row.hackathon_id === null ? undefined : String(row.hackathon_id),
    hackathonName: row.hackathon_name ?? undefined,
    createdAt: row.created_at.toISOString(),
  };
}

async function getProjects(clause: string, params: unknown[] = [], viewerId?: string): Promise<Post[]> {
  const viewer = dbId(viewerId);
  const { rows } = await pool().query<ProjectRow>(`${projectSelect(params.length + 1)} ${clause}`, [...params, viewer]);
  return rows.map(rowToProject);
}

export async function dbPostById(id: string, viewerId?: string) {
  const numericId = dbId(id);
  if (!numericId) return null;
  const [project] = await getProjects("WHERE p.id = $1", [numericId], viewerId);
  return project ?? null;
}

export async function dbGetUser(handleOrId: string) {
  const { rows } = await pool().query<UserRow>(`
    SELECT u.*, ${userCounts} FROM arrakis.users u
    WHERE u.id = $1 OR u.username = $2
    ORDER BY (u.id = $1) DESC NULLS LAST LIMIT 1
  `, [dbId(handleOrId), handleOrId]);
  return rows[0] ? rowToUser(rows[0]) : null;
}

export async function dbUpdateUserProfile(id: string, input: {
  displayName: string; bio: string; githubUrl?: string; cofounderOpen: boolean;
}) {
  const { rowCount } = await pool().query(`
    UPDATE arrakis.users SET display_name = $2, bio = $3, github_url = $4, cofounder_open = $5
    WHERE id = $1
  `, [dbId(id), input.displayName, input.bio, input.githubUrl ?? null, input.cofounderOpen]);
  return rowCount ? dbGetUser(id) : null;
}

export async function dbUpdateUserAvatar(id: string, avatarUrl: string | null) {
  const client = await pool().connect();
  try {
    await client.query("BEGIN");
    const { rows: [user] } = await client.query<{ avatar_url: string | null }>(
      "SELECT avatar_url FROM arrakis.users WHERE id = $1 FOR UPDATE", [dbId(id)],
    );
    if (!user) {
      await client.query("ROLLBACK");
      return null;
    }
    await client.query("UPDATE arrakis.users SET avatar_url = $2 WHERE id = $1", [dbId(id), avatarUrl]);
    await client.query("COMMIT");
    return user.avatar_url;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function dbGetNetworkUsers(id: string, direction: "followers" | "following") {
  const [source, target] = direction === "followers"
    ? ["followee_id", "follower_id"] : ["follower_id", "followee_id"];
  const { rows } = await pool().query<UserRow>(`
    SELECT u.*, ${userCounts} FROM arrakis.users u
    JOIN arrakis.follows n ON n.${target} = u.id WHERE n.${source} = $1
    ORDER BY n.created_at DESC, u.id
  `, [dbId(id)]);
  return rows.map(rowToUser);
}

export async function dbSuggestedUsers(viewerId: string, limit: number) {
  const { rows } = await pool().query<UserRow>(`
    SELECT u.*, ${userCounts} FROM arrakis.users u
    WHERE u.id IS DISTINCT FROM $1::int AND NOT EXISTS (
      SELECT 1 FROM arrakis.follows f WHERE f.follower_id = $1 AND f.followee_id = u.id
    ) ORDER BY followers_count DESC, u.id LIMIT $2
  `, [dbId(viewerId), limit]);
  return rows.map(rowToUser);
}

export async function dbGetFollowingIds(viewerId?: string, candidateIds?: string[]): Promise<Set<string>> {
  const follower = dbId(viewerId);
  if (!follower) return new Set();
  if (candidateIds) {
    const targets = [...new Set(candidateIds.map(dbId).filter((id): id is number => id !== null))];
    if (!targets.length) return new Set();
    const { rows } = await pool().query<{ followee_id: number }>(
      "SELECT followee_id FROM arrakis.follows WHERE follower_id = $1 AND followee_id = ANY($2::int[])",
      [follower, targets],
    );
    return new Set(rows.map((r) => String(r.followee_id)));
  }
  const { rows } = await pool().query<{ followee_id: number }>(
    "SELECT followee_id FROM arrakis.follows WHERE follower_id = $1",
    [follower],
  );
  return new Set(rows.map((r) => String(r.followee_id)));
}

export async function dbToggleFollow(followerId: string, followeeId: string, following: boolean) {
  const follower = dbId(followerId);
  const followee = dbId(followeeId);
  if (!follower || !followee || follower === followee) return false;
  await pool().query(following
    ? "INSERT INTO arrakis.follows (follower_id, followee_id) VALUES ($1, $2) ON CONFLICT DO NOTHING"
    : "DELETE FROM arrakis.follows WHERE follower_id = $1 AND followee_id = $2", [follower, followee]);
  return true;
}

export async function dbInsertPost(input: UploadPostInput) {
  const { mode, target, repoUrl, ...config } = input.demo;
  const { rows: [saved] } = await pool().query<{ id: number }>(`
    INSERT INTO arrakis.projects
      (user_id, title, tagline, category, video_url, thumb_url, duration_sec, demo_mode, demo_url,
       repo_url, demo_config, tech_stack, hackathon_id, screenshot_urls)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
    RETURNING id
  `, [dbId(input.authorId), input.title, input.problemStatement, input.category, input.videoUrl,
    input.thumbUrl ?? null, input.durationSec, mode, target, repoUrl ?? null,
    JSON.stringify(config), input.tags, dbId(input.hackathonId), input.screenshotUrls ?? []]);
  if (!saved) throw new Error("project_write_failed");
  const post = await dbPostById(String(saved.id));
  if (!post) throw new Error("project_write_failed");
  return { post, deduplicated: false, matchedPostId: undefined, contentHash: computeContentHash(post), simHash: computeSimHash64(post).toString() };
}

export async function dbDeletePost(id: string, authorId: string) {
  const client = await pool().connect();
  try {
    await client.query("BEGIN");
    const { rows: [post] } = await client.query<{
      video_url: string | null; thumb_url: string | null; screenshot_urls: string[] | null;
    }>(`
      SELECT video_url, thumb_url, screenshot_urls FROM arrakis.projects
      WHERE id = $1 AND user_id = $2 FOR UPDATE
    `, [dbId(id), dbId(authorId)]);
    if (!post) {
      await client.query("ROLLBACK");
      return { deleted: false, mediaUrls: [] as string[] };
    }
    const { rows: assets } = await client.query<{ bucket: string; object_key: string }>(
      "SELECT bucket, object_key FROM arrakis.media_assets WHERE project_id = $1", [dbId(id)],
    );
    await client.query(
      "DELETE FROM arrakis.reward_ledger WHERE source_event_id IN (SELECT id FROM arrakis.interaction_events WHERE project_id = $1)",
      [dbId(id)],
    );
    await client.query("DELETE FROM arrakis.media_assets WHERE project_id = $1", [dbId(id)]);
    await client.query("DELETE FROM arrakis.projects WHERE id = $1 AND user_id = $2", [dbId(id), dbId(authorId)]);
    await client.query("COMMIT");
    return {
      deleted: true,
      mediaUrls: [post.video_url, post.thumb_url, ...(post.screenshot_urls ?? []),
        ...assets.map((asset) => `${process.env.SUPABASE_URL?.replace(/\/+$/, "")}/storage/v1/object/public/${encodeURIComponent(asset.bucket)}/${asset.object_key.split("/").map(encodeURIComponent).join("/")}`)]
        .filter((url): url is string => typeof url === "string"),
    };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

const recentFirst = "ORDER BY p.created_at DESC, p.id DESC";

export const dbGetFreshBuilds = (limit: number, viewerId?: string) => getProjects(
  `WHERE p.user_id IS DISTINCT FROM $2::int ${recentFirst} LIMIT $1`, [limit, dbId(viewerId)], viewerId);
export const dbGetPostsByAuthor = (id: string) => getProjects(`WHERE p.user_id = $1 ${recentFirst}`, [dbId(id)]);
export const dbFollowingFeed = (id: string, limit: number, offset: number) => getProjects(`
  WHERE EXISTS (SELECT 1 FROM arrakis.follows f WHERE f.follower_id = $1 AND f.followee_id = p.user_id)
  ${recentFirst} LIMIT $2 OFFSET $3
`, [dbId(id), limit, offset], id);
export const dbActivityFeed = (limit: number, offset = 0, viewerId?: string) => getProjects(
  `WHERE p.user_id IS DISTINCT FROM $3::int
   ORDER BY likes DESC, p.created_at DESC, p.id DESC LIMIT $1 OFFSET $2`,
  [limit, offset, dbId(viewerId)], viewerId);

export function dbSearchGlobalFeed(filters: { q?: string; mode?: DemoMode; category?: string; verifiedOnly?: boolean }, viewerId?: string) {
  if (filters.verifiedOnly) return Promise.resolve([]);
  return getProjects(`
    WHERE ($1::text IS NULL OR position(lower($1) in lower(concat_ws(' ', p.title, p.tagline, p.body, array_to_string(p.tech_stack, ' ')))) > 0)
      AND ($2::text IS NULL OR COALESCE(p.demo_mode, CASE WHEN p.demo_url IS NULL THEN 'handoff' ELSE 'web' END) = $2)
      AND ($3::text IS NULL OR lower(p.category) = lower($3))
    ORDER BY likes DESC, p.created_at DESC, p.id DESC LIMIT 50
  `, [filters.q?.trim() || null, filters.mode || null, filters.category || null], viewerId);
}

export async function dbAppendEvents(events: TelemetryEvent[]) {
  const client = await pool().connect();
  try {
    await client.query("BEGIN");
    for (const event of events) {
      await client.query(`
        INSERT INTO arrakis.interaction_events (id, actor_id, project_id, event_type, occurred_at, details)
        VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (id) DO NOTHING
      `, [event.id ?? crypto.randomUUID(), dbId(event.userId), dbId(event.postId),
        event.type === "try" ? "try_clicked" : event.type, event.ts, JSON.stringify({ value: event.value })]);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function dbRecordTelemetry(payload: TelemetryPayload) {
  const post = await dbPostById(payload.project_id);
  if (!post) return null;
  const runTier = classifyTelemetryRunTier(payload);
  const tagDelta = getQuickFeedbackTagDelta(payload.quick_feedback_tag);
  await pool().query(`
    INSERT INTO arrakis.interaction_events (actor_id, project_id, event_type, details)
    VALUES ($1, $2, 'sandbox_telemetry', $3)
  `, [dbId(payload.user_id), dbId(payload.project_id), JSON.stringify({ ...payload, run_tier: runTier, tag_delta: tagDelta })]);
  return { run_tier: runTier, tag_delta: tagDelta };
}

export async function dbLeaderboard(type: LeaderboardType, period: LeaderboardPeriod): Promise<LeaderboardResponse> {
  const rows: LeaderboardResponse["rows"] = [];
  const window = period === "24h" ? "24 hours" : period === "7d" ? "7 days" : null;
  const breakdown = (summary: string, likes = 0) => ({
    weightedVotes: likes, passiveUpvotes: likes, trialUpvotes3x: 0, trialConversionRate: 0,
    workedRate: 0, uptimePct: 0, freshnessDecay: 1, formulaSummary: summary,
  });

  if (type === "builders" || type === "testers") {
    const score = type === "builders"
      ? `(SELECT count(*)::int FROM arrakis.project_likes l JOIN arrakis.projects p ON p.id = l.project_id
          WHERE p.user_id = u.id AND ($1::interval IS NULL OR l.created_at >= now() - $1))`
      : `(SELECT COALESCE(sum(points), 0)::int FROM arrakis.reward_ledger r
          WHERE r.user_id = u.id AND ($1::interval IS NULL OR r.created_at >= now() - $1))`;
    const result = await pool().query<UserRow & { score: number }>(`
      SELECT u.*, ${userCounts}, ${score} AS score FROM arrakis.users u
      ORDER BY score DESC, u.id LIMIT 100
    `, [window]);
    result.rows.forEach((row, i) => rows.push({
      rank: i + 1, prevRank: i + 1, delta: 0, entityType: "user", user: rowToUser(row), score: row.score,
      breakdown: type === "builders" ? breakdown("Project likes", row.score) : breakdown("Points recorded in the reward ledger"),
    }));
  } else if (type !== "useful") {
    const result = await pool().query<ProjectRow & { period_likes: number }>(`
      SELECT ranked.*, (SELECT count(*)::int FROM arrakis.project_likes l WHERE l.project_id = ranked.id
        AND ($1::interval IS NULL OR l.created_at >= now() - $1)) AS period_likes
      FROM (${projectSelect()}) ranked ORDER BY period_likes DESC, created_at DESC, id DESC LIMIT 100
    `, [window]);
    result.rows.forEach((row, i) => rows.push({
      rank: i + 1, prevRank: i + 1, delta: 0, entityType: "post", post: rowToProject(row), score: row.period_likes,
      breakdown: breakdown("Project likes", row.period_likes),
    }));
  }
  return { type, period, rows, updatedAt: new Date().toISOString() };
}

type HackathonRow = {
  id: number; slug: string | null; tag: string | null; name: string; description: string | null;
  organizer_name: string; website_url: string | null; banner_url: string | null;
  project_count: number; created_at: Date;
};

const hackathonsSelect = `
  SELECT h.*, COALESCE(u.display_name, u.username) AS organizer_name,
    (SELECT count(*)::int FROM arrakis.projects p WHERE p.hackathon_id = h.id) AS project_count
  FROM arrakis.hackathons h JOIN arrakis.users u ON u.id = h.organizer_id`;

function rowToHackathon(row: HackathonRow): Hackathon {
  return {
    id: String(row.id), slug: row.slug ?? String(row.id), tag: row.tag ?? String(row.id),
    name: row.name, description: row.description ?? "", organizerName: row.organizer_name,
    websiteUrl: row.website_url ?? undefined, bannerUrl: row.banner_url ?? undefined,
    projectCount: row.project_count, createdAt: row.created_at.toISOString(),
  };
}

export async function dbGetHackathons() {
  const { rows } = await pool().query<HackathonRow>(`${hackathonsSelect} ORDER BY h.start_date DESC, h.id DESC`);
  return rows.map(rowToHackathon);
}

export async function dbGetHackathonBySlug(slug: string) {
  const { rows } = await pool().query<HackathonRow>(`${hackathonsSelect}
    WHERE h.id = $1 OR h.slug = $2 OR h.tag = $2 ORDER BY (h.id = $1) DESC NULLS LAST, h.id LIMIT 1
  `, [dbId(slug), slug]);
  return rows[0] ? rowToHackathon(rows[0]) : null;
}

export async function dbGetHackathonProjects(slug: string) {
  const hackathon = await dbGetHackathonBySlug(slug);
  return hackathon ? getProjects(`WHERE p.hackathon_id = $1 ${recentFirst}`, [dbId(hackathon.id)]) : [];
}

export async function dbCreateHackathon(input: {
  name: string; slug?: string; tag?: string; description?: string; websiteUrl?: string;
  bannerUrl?: string; organizerId: string; startDate: string; endDate: string;
}) {
  const { rows: [row] } = await pool().query<{ id: number }>(`
    INSERT INTO arrakis.hackathons
      (name, slug, tag, description, website_url, banner_url, organizer_id, start_date, end_date)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id
  `, [input.name, input.slug ?? null, input.tag ?? null, input.description ?? null,
    input.websiteUrl ?? null, input.bannerUrl ?? null, dbId(input.organizerId), input.startDate, input.endDate]);
  if (!row) throw new Error("hackathon_write_failed");
  const hackathon = await dbGetHackathonBySlug(String(row.id));
  if (!hackathon) throw new Error("hackathon_write_failed");
  return hackathon;
}
