import type {
  DemoMode, FeedItem, FeedResponse, Hackathon, LeaderboardPeriod,
  LeaderboardResponse, LeaderboardType, Post, ProfileResponse,
  TelemetryPayload, UploadPostInput, User,
} from "@arrakis/contracts";
import {
  dbActivityFeed, dbCreateHackathon, dbDeletePost, dbGetFreshBuilds, dbGetHackathonBySlug,
  dbGetHackathonProjects, dbGetHackathons, dbGetFollowingIds, dbGetNetworkUsers, dbGetPostsByAuthor, dbGetUser,
  dbInsertPost, dbLeaderboard, dbPostById, dbRecordTelemetry, dbSearchGlobalFeed,
  dbSuggestedUsers, dbToggleFollow, dbFollowingFeed,
} from "./db";
import { getYouTubeThumbnailUrl } from "./utils";

export { CATEGORIES } from "./categories";

export async function getLivePost(id: string, viewerId?: string): Promise<Post | undefined> {
  return (await dbPostById(id, viewerId)) ?? undefined;
}

export async function createPost(input: UploadPostInput) {
  const author = await dbGetUser(input.authorId);
  if (!author) throw new Error("author_not_found");
  const hackathon = input.hackathonId ? await dbGetHackathonBySlug(input.hackathonId) : null;
  if (input.hackathonId && !hackathon) throw new Error("hackathon_not_found");
  return dbInsertPost({
    ...input, hackathonId: hackathon?.id, authorId: author.id, title: input.title.trim(),
    problemStatement: input.problemStatement.trim(),
    thumbUrl: input.thumbUrl || getYouTubeThumbnailUrl(input.videoUrl) || undefined,
  });
}

export async function deletePost(id: string, authorId: string) {
  return dbDeletePost(id, authorId);
}

export async function fetchSuggestedUsers(viewerId: string, limit = 6): Promise<User[]> {
  return dbSuggestedUsers(viewerId, limit);
}

export async function getFollowersForUser(userId: string): Promise<User[]> {
  return dbGetNetworkUsers(userId, "followers");
}

export async function getFollowingForUser(userId: string): Promise<User[]> {
  return dbGetNetworkUsers(userId, "following");
}

export async function getViewerFollowingIds(viewerId?: string, candidateIds?: string[]): Promise<string[]> {
  const ids = await dbGetFollowingIds(viewerId, candidateIds);
  return [...ids];
}

export async function toggleFollow(
  followerId: string, followeeId: string, following: boolean,
): Promise<{ ok: boolean; followerId: string; followeeId: string; following: boolean }> {
  if (followerId === followeeId) return { ok: false, followerId, followeeId, following: false };
  const ok = await dbToggleFollow(followerId, followeeId, following);
  return { ok, followerId, followeeId, following: ok && following };
}

export async function recordTelemetry(payload: TelemetryPayload) {
  const result = await dbRecordTelemetry(payload);
  if (!result) throw new Error("post_not_found");
  return result;
}

export async function rankedFeedProjects(limit = 10, viewerId?: string): Promise<Post[]> {
  return dbActivityFeed(limit, 0, viewerId);
}

export async function fetchHomeFeed(
  userId: string, mode: "for_you" | "following", cursor?: string | null,
): Promise<FeedResponse> {
  const offset = cursor ? Number(cursor) : 0;
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 2147483647) throw new Error("invalid_cursor");
  const limit = 10;
  const posts = mode === "following"
    ? await dbFollowingFeed(userId, limit + 1, offset)
    : await dbActivityFeed(limit + 1, offset, userId);
  const pagePosts = posts.slice(0, limit);
  const followedIds = mode === "following"
    ? new Set(pagePosts.map((p) => p.author.id))
    : await dbGetFollowingIds(userId, pagePosts.map((p) => p.author.id));
  const items: FeedItem[] = pagePosts.map((post) => ({
    post,
    reason: mode === "following"
      ? { kind: "followed", via: post.author, text: `From @${post.author.handle}, whom you follow` }
      : { kind: "trending", text: "Ordered by likes and recency" },
    viewerState: {
      upvoted: Boolean(post.viewerHasLiked),
      saved: false,
      tried: false,
      followingAuthor: followedIds.has(post.author.id),
    },
  }));
  return {
    items,
    nextCursor: posts.length > limit ? String(offset + limit) : null,
    mode,
  };
}

export async function fetchGlobalFeed(params: {
  q?: string; mode?: DemoMode; category?: string; verifiedOnly?: boolean;
}, viewerId?: string): Promise<FeedResponse> {
  const found = await dbSearchGlobalFeed(params, viewerId);
  const followedIds = await dbGetFollowingIds(viewerId, found.map((p) => p.author.id));
  return {
    items: found.map((post) => ({
      post,
      reason: params.q
        ? { kind: "search", matchedTopic: params.q,
            text: `Matches your search for “${params.q}”` }
        : { kind: "trending", text: "Ordered by likes and recency" },
      viewerState: {
        upvoted: Boolean(post.viewerHasLiked),
        saved: false,
        tried: false,
        followingAuthor: followedIds.has(post.author.id),
      },
    })),
    nextCursor: null,
    mode: "global",
  };
}

export async function fetchLeaderboard(
  type: LeaderboardType = "builders", period: LeaderboardPeriod = "7d", viewerId = "",
): Promise<LeaderboardResponse> {
  const board = await dbLeaderboard(type, period);
  board.me = board.rows.find((r) => r.user?.id === viewerId);
  return board;
}

export async function fetchProfile(handleOrId: string, viewerId = ""): Promise<ProfileResponse> {
  const user = await dbGetUser(handleOrId);
  if (!user) throw new Error("user_not_found");
  const [followers, projects] = await Promise.all([
    dbGetNetworkUsers(user.id, "followers"), dbGetPostsByAuthor(user.id),
  ]);
  return {
    user,
    isFollowing: followers.some((f) => f.id === viewerId),
    rank: { percentile: 0 },
    projects, triedPosts: [], recentReviews: [],
  };
}

export async function fetchFreshBuilds(limit = 10, viewerId?: string): Promise<Post[]> {
  return dbGetFreshBuilds(limit, viewerId);
}

export async function fetchHackathons(): Promise<Hackathon[]> {
  return dbGetHackathons();
}

export async function fetchHackathonBySlug(slug: string): Promise<Hackathon | null> {
  return dbGetHackathonBySlug(slug);
}

export async function createHackathonSpace(input: {
  name: string; slug?: string; tag?: string; description?: string;
  organizerId: string; startDate: string; endDate: string; websiteUrl?: string; bannerUrl?: string;
}): Promise<Hackathon> {
  return dbCreateHackathon(input);
}

export async function fetchHackathonProjects(slugOrId: string): Promise<Post[]> {
  return dbGetHackathonProjects(slugOrId);
}
