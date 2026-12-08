"use client";

import { useSignIn, useViewer } from "./viewer";

import type { FeedItem } from "@arrakis/contracts";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  BookmarkIcon,
  MessageIcon,
  PlayIcon,
  ShareIcon,
  TerminalIcon,
  VerifiedIcon,
} from "./icons";
import { ProjectLikeButton } from "./project-like-button";
import { ReasonChip } from "./reason-chip";
import { queueEvent } from "@/lib/events";
import { cn, compact, extractYouTubeId, getYouTubeThumbnailUrl, isYouTubeShort } from "@/lib/utils";
import { loadYouTubeIframeApi, YT_STATE, type YouTubePlayerInstance } from "@/lib/youtube-player";

interface ReelCardProps {
  item: FeedItem;
  isActive: boolean;
  onTry: (item: FeedItem) => void;
  onShare: (item: FeedItem) => void;
  onComments: (item: FeedItem) => void;
  onFollowChange?: (authorId: string, following: boolean) => void;
}

export const MODE_LABEL: Record<string, string> = {
  container: "Live Sandbox",
  api: "Interactive API",
  web: "Web App",
  handoff: "Desktop App",
};

export function ReelCard({ item, isActive, onTry, onShare, onComments, onFollowChange }: ReelCardProps) {
  const { post, reason } = item;
  const duplicateFlagged = post.isDuplicateFlagged || post.demo.isDuplicateFlagged ||
    post.tags.includes("flagged-duplicate");
  const hasCaptionDetails = Boolean(post.problemStatement || post.category || post.tags.length ||
    post.hackathonName || item.viewerState?.tried || duplicateFlagged);
  const { usabilityScore, popularityScore } = post;
  const showUse = typeof usabilityScore === "number" && Number.isFinite(usabilityScore);
  const showPop = typeof popularityScore === "number" && Number.isFinite(popularityScore);
  const { viewer } = useViewer();
  const signIn = useSignIn();
  const MAX_AUTO_PLAYS = 2;
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const ytHostRef = useRef<HTMLDivElement | null>(null);
  const ytPlayerRef = useRef<YouTubePlayerInstance | null>(null);
  const ytReadyRef = useRef(false);
  const playsCompletedRef = useRef(0);
  const ytId = extractYouTubeId(post.videoUrl);
  const isShort = isYouTubeShort(post.videoUrl);
  const youtubePoster = getYouTubeThumbnailUrl(post.videoUrl);
  const poster = youtubePoster && (!post.thumbUrl || post.thumbUrl === youtubePoster)
    ? youtubePoster.replace("/hqdefault.jpg", "/maxresdefault.jpg")
    : post.thumbUrl;

  const saved = Boolean(item.viewerState?.saved);
  const [following, setFollowing] = useState(Boolean(item.viewerState?.followingAuthor));
  const isOwnPost = viewer?.id === post.author.id;

  useEffect(() => {
    setFollowing(Boolean(item.viewerState?.followingAuthor));
  }, [item.viewerState?.followingAuthor]);
  const [muted, setMuted] = useState(true);
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const [paused, setPaused] = useState(true);
  const [ytStarted, setYtStarted] = useState(false);
  const [failedPoster, setFailedPoster] = useState<string>();
  const posterSrc = failedPoster === poster && youtubePoster !== poster ? youtubePoster : poster;
  const mediaClass = "absolute inset-0 h-full w-full object-cover opacity-90";

  // Poster-first lazy media lifecycle for native videos
  useEffect(() => {
    if (ytId) return;
    playsCompletedRef.current = 0;
    if (!isActive) {
      setPaused(true);
      return;
    }
    const video = videoRef.current;
    if (!video) return;

    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      void video.play().catch(() => setPaused(true));
    }
  }, [isActive, post.videoUrl, ytId]);

  // Inline YouTube IFrame Player API lifecycle with two-play limit
  useEffect(() => {
    if (!ytId) return;
    playsCompletedRef.current = 0;
    ytReadyRef.current = false;

    if (!isActive) {
      setPaused(true);
      setYtStarted(false);
      return;
    }

    let cancelled = false;
    const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    void loadYouTubeIframeApi()
      .then((YT) => {
        if (cancelled || !ytHostRef.current) return;
        const mountEl = document.createElement("div");
        mountEl.className = "h-full w-full";
        ytHostRef.current.replaceChildren(mountEl);

        ytPlayerRef.current = new YT.Player(mountEl, {
          host: "https://www.youtube-nocookie.com",
          videoId: ytId,
          playerVars: {
            autoplay: prefersReducedMotion ? 0 : 1,
            controls: 0,
            disablekb: 1,
            fs: 0,
            modestbranding: 1,
            playsinline: 1,
            rel: 0,
            mute: 1,
            origin: window.location.origin,
          },
          events: {
            onReady: ({ target }) => {
              if (cancelled) return;
              ytReadyRef.current = true;
              if (mutedRef.current) target.mute();
              else {
                target.unMute();
                target.setVolume(100);
              }
              if (!prefersReducedMotion) {
                target.playVideo();
              }
            },
            onStateChange: ({ target, data }) => {
              if (cancelled) return;
              if (data === YT_STATE.PLAYING) {
                setPaused(false);
                setYtStarted(true);
              } else if (data === YT_STATE.PAUSED) {
                setPaused(true);
              } else if (data === YT_STATE.ENDED) {
                playsCompletedRef.current += 1;
                if (playsCompletedRef.current < MAX_AUTO_PLAYS) {
                  target.seekTo(0, true);
                  target.playVideo();
                } else {
                  target.seekTo(0, true);
                  target.pauseVideo();
                  setPaused(true);
                }
              }
            },
            onError: () => {
              if (!cancelled) setPaused(true);
            },
          },
        });
      })
      .catch(() => {
        if (!cancelled) setPaused(true);
      });

    return () => {
      cancelled = true;
      ytReadyRef.current = false;
      try {
        ytPlayerRef.current?.destroy();
      } catch {
        // Ignore cleanup errors if iframe already detached
      }
      ytPlayerRef.current = null;
      ytHostRef.current?.replaceChildren();
    };
  }, [isActive, ytId]);

  // Dwell telemetry
  useEffect(() => {
    if (!isActive) return;
    const started = Date.now();
    return () => {
      const dwellSec = Math.round((Date.now() - started) / 1000);
      if (dwellSec >= 2) {
        queueEvent({ type: "view", postId: post.id, value: dwellSec });
      }
    };
  }, [isActive, post.id]);

  async function handleToggleFollow() {
    if (!viewer) return signIn();
    if (isOwnPost) return;
    const next = !following;
    setFollowing(next);
    onFollowChange?.(post.author.id, next);
    try {
      const response = await fetch(`/api/follow/${encodeURIComponent(post.author.id)}`, {
        method: next ? "POST" : "DELETE",
      });
      if (response.status === 401) {
        setFollowing(!next);
        onFollowChange?.(post.author.id, !next);
        return signIn();
      }
      if (!response.ok) throw new Error("follow_write_failed");
    } catch {
      setFollowing(!next);
      onFollowChange?.(post.author.id, !next);
    }
  }

  function handlePlayPause() {
    if (ytId) {
      const player = ytPlayerRef.current;
      if (!player || !ytReadyRef.current) return;
      if (paused) {
        if (playsCompletedRef.current >= 2) {
          playsCompletedRef.current = 1;
          player.seekTo(0, true);
        }
        player.playVideo();
      } else {
        player.pauseVideo();
      }
      return;
    }

    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      if (playsCompletedRef.current >= 2) {
        playsCompletedRef.current = 1;
        video.currentTime = 0;
      }
      void video.play().catch(() => setPaused(true));
    } else {
      video.pause();
    }
  }

  function handleToggleMute(e: React.MouseEvent) {
    e.stopPropagation();
    const next = !muted;
    setMuted(next);
    if (ytId && ytPlayerRef.current && ytReadyRef.current) {
      if (next) {
        ytPlayerRef.current.mute();
      } else {
        ytPlayerRef.current.unMute();
        ytPlayerRef.current.setVolume(100);
      }
    }
  }

  return (
    <article
      aria-label={`${post.title} by @${post.author.handle}`}
      data-post-id={post.id}
      className="relative h-full w-full max-w-[440px] mx-auto sm:rounded-2xl bg-ink text-dune overflow-hidden shadow-md flex flex-col justify-between"
    >
      {/* Posters and media share the 9:16 frame; landscape YouTube videos fit inside with a soft poster fill. */}
      <div className="absolute inset-0 bg-ink">
        {ytId && !isShort ? (
          <>
            {posterSrc && (
              <img
                src={posterSrc}
                alt=""
                loading={isActive ? "eager" : "lazy"}
                decoding="async"
                onError={() => {
                  if (youtubePoster && posterSrc === poster) setFailedPoster(poster);
                }}
                onLoad={(event) => {
                  if (youtubePoster && posterSrc === poster && poster.endsWith("/maxresdefault.jpg") &&
                    event.currentTarget.naturalWidth <= 120) setFailedPoster(poster);
                }}
                className="absolute inset-0 h-full w-full object-cover scale-110 blur-2xl opacity-45"
              />
            )}
            <div className="absolute inset-0 flex items-center justify-center">
              <div className="relative w-full aspect-video max-h-full overflow-hidden bg-ink">
                {posterSrc && (!isActive || !ytStarted) && (
                  <img
                    src={posterSrc}
                    alt=""
                    loading={isActive ? "eager" : "lazy"}
                    decoding="async"
                    className="absolute inset-0 h-full w-full object-contain"
                  />
                )}
                {isActive && (
                  <div
                    ref={ytHostRef}
                    className="pointer-events-none absolute inset-0 h-full w-full [&>iframe]:h-full [&>iframe]:w-full [&>iframe]:border-0"
                  />
                )}
              </div>
            </div>
          </>
        ) : ytId ? (
          <>
            {posterSrc && (
              <img
                src={posterSrc}
                alt=""
                loading={isActive ? "eager" : "lazy"}
                decoding="async"
                onError={() => {
                  if (youtubePoster && posterSrc === poster) setFailedPoster(poster);
                }}
                onLoad={(event) => {
                  if (youtubePoster && posterSrc === poster && poster.endsWith("/maxresdefault.jpg") &&
                    event.currentTarget.naturalWidth <= 120) setFailedPoster(poster);
                }}
                className={mediaClass}
              />
            )}

            {isActive && (
              <div
                ref={ytHostRef}
                className="pointer-events-none absolute inset-0 h-full w-full [&>iframe]:h-full [&>iframe]:w-full [&>iframe]:border-0"
              />
            )}
          </>
        ) : (
          <>
            {posterSrc && (
              <img
                src={posterSrc}
                alt=""
                loading={isActive ? "eager" : "lazy"}
                decoding="async"
                className="absolute inset-0 h-full w-full object-cover scale-110 blur-2xl opacity-45"
              />
            )}
            {posterSrc && (!isActive || paused) && (
              <img
                src={posterSrc}
                alt=""
                loading={isActive ? "eager" : "lazy"}
                decoding="async"
                className="absolute inset-0 h-full w-full object-contain"
              />
            )}
            {post.videoUrl && isActive && (
              <video
                ref={videoRef}
                src={post.videoUrl}
                preload="metadata"
                width={440}
                height={782}
                muted={muted}
                playsInline
                onPlaying={() => setPaused(false)}
                onPause={() => setPaused(true)}
                onEmptied={() => setPaused(true)}
                onEnded={(e) => {
                  playsCompletedRef.current += 1;
                  const video = e.currentTarget;
                  if (playsCompletedRef.current < MAX_AUTO_PLAYS) {
                    video.currentTime = 0;
                    void video.play().catch(() => setPaused(true));
                  } else {
                    video.currentTime = 0;
                    video.pause();
                    setPaused(true);
                  }
                }}
                className="relative z-0 h-full w-full object-contain"
              />
            )}
          </>
        )}

        {isActive && (ytId || post.videoUrl) && (
          <button
            type="button"
            onClick={handlePlayPause}
            aria-label={paused ? `Play video for ${post.title}` : `Pause video for ${post.title}`}
            className="absolute inset-0 grid place-items-center focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-dune"
          >
            {paused && (
              <span className="grid size-14 place-items-center rounded-full bg-surface text-ink shadow-md">
                <PlayIcon aria-hidden="true" className="size-6 translate-x-0.5" />
              </span>
            )}
          </button>
        )}
      </div>

      {/* Top Overlay Bar: Reason Attribution + Category & Sound */}
      <div className="relative z-feed flex items-start justify-between gap-2 p-2.5 sm:p-3.5">
        <div className="min-w-0 flex-1">
          <ReasonChip reason={reason} />
        </div>

        <div className="flex flex-col items-end gap-1 shrink-0">
          <div className="flex items-center gap-1.5">
            <span className="rounded-full bg-ink/85 px-2.5 py-1 text-[10px] sm:text-[11px] font-semibold text-dune">
              {MODE_LABEL[post.demo.mode] ?? "Live Demo"}
            </span>
            {(ytId || post.videoUrl) && (
              <button
                type="button"
                onClick={handleToggleMute}
                aria-label={muted ? "Unmute pitch video" : "Mute pitch video"}
                className="rounded-full bg-ink/85 px-2.5 py-1 text-[10px] sm:text-[11px] font-semibold text-dune hover:bg-ink transition-colors"
              >
                {muted ? "Muted" : "Sound"}
              </button>
            )}
          </div>

          {(post.health.verifiedUtility || showUse || showPop) && (
            <div className="hidden sm:flex items-center gap-1.5">
              {post.health.verifiedUtility && (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-ink/85 px-2.5 py-0.5 text-[10px] font-semibold text-sage-soft">
                  <span className="size-1.5 rounded-full bg-sage" />
                  Verified Demo
                </span>
              )}
              {(showUse || showPop) && (
                <span className="rounded-full bg-ink/85 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-dune tabular-nums">
                  {showUse && <span className="text-sage-soft">Use {usabilityScore.toFixed(2)}</span>}
                  {showUse && showPop && <span className="text-dune/40 mx-1" aria-hidden="true">·</span>}
                  {showPop && <span>Pop {Math.round(popularityScore)}</span>}
                </span>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Right Floating Action Rail (Instagram Reels style — sits cleanly above bottom Try bar) */}
      <div className="absolute right-2.5 sm:right-3 bottom-16 sm:bottom-20 z-feed flex flex-col items-center gap-2 sm:gap-2.5">
        <ProjectLikeButton key={post.id} projectId={post.id}
          liked={Boolean(post.viewerHasLiked)} count={post.stats.upvotes} rail />

        <div className="flex flex-col items-center gap-0.5">
          <button
            type="button"
            aria-haspopup="dialog"
            onClick={() => onComments(item)}
            aria-label="View project comments"
            className="grid size-10 sm:size-11 place-items-center rounded-full bg-ink/85 text-dune shadow-sm hover:bg-ink transition-transform active:scale-95"
          >
            <MessageIcon aria-hidden="true" className="size-4 sm:size-5" />
          </button>
          <span className="rounded-full bg-ink/85 px-2 py-0.5 text-[10px] font-semibold text-dune tabular-nums">
            {compact(post.stats.comments)}
          </span>
        </div>

        <div className="flex flex-col items-center gap-0.5">
          <button
            type="button"
            disabled
            title="Bookmarks require the new interaction schema"
            aria-label="Bookmarks unavailable"
            aria-pressed={saved}
            className={cn(
              "grid size-10 sm:size-11 place-items-center rounded-full shadow-sm transition-transform active:scale-95",
              saved
                ? "bg-amber text-white"
                : "bg-ink/85 text-dune hover:bg-ink"
            )}
          >
            <BookmarkIcon className="size-4 sm:size-5" />
          </button>
          <span className="rounded-full bg-ink/85 px-2 py-0.5 text-[10px] font-semibold text-dune">
            {saved ? "Saved" : "Save"}
          </span>
        </div>

        <div className="flex flex-col items-center gap-0.5">
          <button
            type="button"
            onClick={() => onShare(item)}
            aria-label="Share project"
            className="grid size-10 sm:size-11 place-items-center rounded-full bg-ink/85 text-dune shadow-sm hover:bg-ink transition-transform active:scale-95"
          >
            <ShareIcon className="size-4 sm:size-5" />
          </button>
          <span className="rounded-full bg-ink/85 px-2 py-0.5 text-[10px] font-semibold text-dune">
            Share
          </span>
        </div>
      </div>

      {/* Bottom overlay: builder, caption, and Try action */}
      <div className="relative z-feed mt-auto flex flex-col gap-2 p-2.5 sm:p-3.5">
        {/* Leave space for the action rail */}
        <div className="flex flex-col gap-2 pr-14 sm:pr-16">
          {/* Author & Follow Pill */}
          <div className="flex items-center gap-2">
            <Link
              href={`/u/${post.author.handle}`}
              className="flex min-w-0 items-center gap-2 rounded-full bg-ink/85 py-1 pl-1 pr-3 text-dune hover:bg-ink transition-colors"
            >
              <img
                src={post.author.avatarUrl}
                alt={post.author.displayName}
                width={28}
                height={28}
                className="size-6 sm:size-7 rounded-full bg-dune object-cover shrink-0"
              />
              <span className="truncate text-xs font-bold">@{post.author.handle}</span>
              {post.author.verifiedUtility && (
                <VerifiedIcon className="size-3.5 text-sage shrink-0" />
              )}
            </Link>

            {!isOwnPost && (
              <button
                type="button"
                onClick={handleToggleFollow}
                aria-pressed={following}
                className={cn(
                  "ml-auto shrink-0 rounded-full px-3 py-1 text-[11px] sm:text-xs font-bold transition-transform active:scale-95",
                  following
                    ? "bg-ink/85 text-dune"
                    : "bg-dune text-ink hover:bg-surface"
                )}
              >
                {following ? "Following" : "+ Follow"}
              </button>
            )}
          </div>

          <div className="rounded-xl bg-ink/95 px-3 py-1.5 text-dune">
            <Link
              href={`/p/${post.id}`}
              className="block truncate font-display text-sm font-bold hover:underline sm:text-base"
            >
              {post.title}
            </Link>
            {hasCaptionDetails && (
              <details name="reel-caption" className="group">
                <summary className="flex min-h-8 cursor-pointer list-none items-center gap-2 rounded text-xs focus-visible:outline-2 focus-visible:outline-dune [&::-webkit-details-marker]:hidden">
                  {post.problemStatement && (
                    <span className="min-w-0 flex-1 truncate group-open:hidden">{post.problemStatement}</span>
                  )}
                  <span className="shrink-0 font-semibold underline group-open:hidden">Read more</span>
                  <span className="hidden font-semibold underline group-open:inline">Show less</span>
                </summary>
                <div
                  role="region"
                  aria-label="Project caption"
                  tabIndex={0}
                  className="max-h-[min(24dvh,12rem)] space-y-2 overflow-y-auto overscroll-contain pb-1 pr-1 text-xs focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-dune"
                >
                  {post.problemStatement && (
                    <p className="whitespace-pre-wrap break-words text-pretty leading-relaxed">{post.problemStatement}</p>
                  )}
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    {post.category && <span>{post.category}</span>}
                    {item.viewerState?.tried && <span>Tested by you</span>}
                    {post.hackathonName && (
                      <Link href="/hackathons" className="underline">Built at {post.hackathonName}</Link>
                    )}
                  </div>
                  {duplicateFlagged && <p className="font-semibold">Flagged: Duplicate Git SHA</p>}
                  {post.tags.length > 0 && (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      {post.tags.slice(0, 3).map((tag) => (
                        <Link key={tag} href={`/explore?q=${encodeURIComponent(tag)}`} className="break-all underline">
                          #{tag}
                        </Link>
                      ))}
                    </div>
                  )}
                </div>
              </details>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={() => onTry(item)}
          className="flex h-11 w-full items-center justify-center gap-2 rounded-full bg-accent px-4 text-sm font-bold text-white shadow-md hover:bg-accent-hover sm:h-12"
        >
          <TerminalIcon aria-hidden="true" className="size-4" />
          Try it
        </button>
      </div>
    </article>
  );
}
