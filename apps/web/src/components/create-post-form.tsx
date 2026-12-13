"use client";

import {
  type Hackathon,
  type Post,
} from "@arrakis/contracts";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  CheckCircleIcon,
  PlayIcon,
  PlusSquareIcon,
  ShareIcon,
  SparklesIcon,
  UploadCloudIcon,
} from "./icons";
import { InAppBrowser } from "./in-app-browser";
import { ShareSheet } from "./share-sheet";
import { StudioVideoGenerator } from "./studio-video-generator";
import { CATEGORIES } from "@/lib/categories";
import { IMAGE_TYPES, MAX_IMAGE_BYTES, MAX_SCREENSHOTS, MAX_VIDEO_BYTES, VIDEO_TYPES } from "@/lib/project-media";
import {
  cn,
  extractYouTubeId,
  getYouTubeEmbedUrl,
  getYouTubeThumbnailUrl,
} from "@/lib/utils";
import type { AuthViewer } from "@arrakis/contracts";
import { SESSION_EXPIRED, SignInAgain } from "./viewer";

const DRAFT_STORAGE_KEY = "arrakis_create_post_draft_v2";
const DEMO_TYPES = [
  { id: "web", label: "Web App", description: "Link to your live website." },
  { id: "handoff", label: "Desktop App", description: "Link to a download or release page." },
] as const;

function toDemoUrl(input: string): string | null {
  const target = input.trim();
  if (!target) return null;
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(target) ? target : `https://${target}`);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password
      ? url.href : null;
  } catch {
    return null;
  }
}

export function CreatePostForm({ viewer }: { viewer: AuthViewer }) {
  const searchParams = useSearchParams();
  const hackathonParam = searchParams.get("hackathon");

  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);

  // Hackathon Mapping & Dynamic Link states
  const [hackathons, setHackathons] = useState<Hackathon[]>([]);
  const [selectedHackathon, setSelectedHackathon] = useState<Hackathon | null>(null);
  const [createHackModalOpen, setCreateHackModalOpen] = useState(false);
  const [newHackName, setNewHackName] = useState("");
  const [newHackTag, setNewHackTag] = useState("");
  const [hackStart, setHackStart] = useState("");
  const [hackEnd, setHackEnd] = useState("");
  const [newHackDesc, setNewHackDesc] = useState("");
  const [newHackWebsite, setNewHackWebsite] = useState("");
  const [creatingHack, setCreatingHack] = useState(false);
  const [hackModalError, setHackModalError] = useState<string | null>(null);
  const [generatedDynamicLink, setGeneratedDynamicLink] = useState<string | null>(null);
  const [copiedInvite, setCopiedInvite] = useState(false);

  // Step 1: Pitch video (YouTube link, upload, or AI Studio)
  const [videoSourceMode, setVideoSourceMode] = useState<"youtube" | "upload" | "studio">("youtube");
  const [youtubeInput, setYoutubeInput] = useState("");
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [thumbnailFile, setThumbnailFile] = useState<File | null>(null);
  const [screenshots, setScreenshots] = useState<File[]>([]);
  const [uploadPreview, setUploadPreview] = useState("");
  const [thumbnailPreview, setThumbnailPreview] = useState("");
  const [durationSec, setDurationSec] = useState(0);
  const uploadedUrls = useRef(new WeakMap<File, string>());
  const thumbnailInput = useRef<HTMLInputElement>(null);
  const screenshotsInput = useRef<HTMLInputElement>(null);
  const videoUrl = videoSourceMode === "upload" || videoSourceMode === "studio" ? uploadPreview
    : extractYouTubeId(youtubeInput) ? youtubeInput.trim() : "";
  const thumbUrl = thumbnailPreview || getYouTubeThumbnailUrl(videoUrl) || "";
  const [videoError, setVideoError] = useState<string | null>(null);

  // Step 2: Problem & Basics
  const [title, setTitle] = useState("");
  const [problemStatement, setProblemStatement] = useState("");
  const [category, setCategory] = useState<string>(CATEGORIES[0]);
  const [tagsInput, setTagsInput] = useState("cli, automation, devtools");

  // Step 3: Demo link
  const [demoMode, setDemoMode] = useState<(typeof DEMO_TYPES)[number]["id"]>("web");
  const [demoTarget, setDemoTarget] = useState("");
  const [repoUrl, setRepoUrl] = useState("");
  const [demoError, setDemoError] = useState<string | null>(null);

  // Step 4: Review & Publish
  const [reviewPreviewTab, setReviewPreviewTab] = useState<"browser" | "video">("video");
  const [publishing, setPublishing] = useState(false);
  const [publishError, setPublishError] = useState<string | null>(null);
  const [publishedPost, setPublishedPost] = useState<Post | null>(null);
  const [activeSharePost, setActiveSharePost] = useState<Post | null>(null);
  const [draftSavedNotice, setDraftSavedNotice] = useState(false);

  // Load hackathons list and auto-select if query param provided
  useEffect(() => {
    fetch("/api/hackathons")
      .then((r) => r.json())
      .then((data) => {
        if (Array.isArray(data.hackathons)) {
          setHackathons(data.hackathons);
          if (hackathonParam) {
            const found = data.hackathons.find(
              (h: Hackathon) =>
                h.slug === hackathonParam ||
                h.id === hackathonParam ||
                h.tag === hackathonParam
            );
            if (found) setSelectedHackathon(found);
          }
        }
      })
      .catch(() => {});
  }, [hackathonParam]);

  async function handleCreateHackathonSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!newHackName.trim() || creatingHack) return;
    if (!hackStart || !hackEnd || new Date(hackEnd) <= new Date(hackStart)) {
      setHackModalError("Enter a start date and a later end date.");
      return;
    }
    setCreatingHack(true);
    setHackModalError(null);
    try {
      const res = await fetch("/api/hackathons", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: newHackName.trim(),
          tag: newHackTag.trim() || undefined,
          startDate: new Date(hackStart).toISOString(),
          endDate: new Date(hackEnd).toISOString(),
          description: newHackDesc.trim() || undefined,
          websiteUrl: newHackWebsite.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.hackathon) {
        setHackModalError(res.status === 401 ? SESSION_EXPIRED : data.error || "Failed to create hackathon");
        return;
      }
      const created: Hackathon = data.hackathon;
      setHackathons((prev) => [created, ...prev]);
      setSelectedHackathon(created);
      setGeneratedDynamicLink(data.inviteUrl || `${window.location.origin}/create?hackathon=${created.slug}`);
    } catch {
      setHackModalError("Network error creating hackathon");
    } finally {
      setCreatingHack(false);
    }
  }

  function handleCopyInviteLink() {
    if (!generatedDynamicLink) return;
    navigator.clipboard.writeText(generatedDynamicLink).catch(() => {});
    setCopiedInvite(true);
    setTimeout(() => setCopiedInvite(false), 2400);
  }

  // Restore saved draft on mount
  useEffect(() => {
    try {
      const raw = localStorage.getItem(DRAFT_STORAGE_KEY);
      if (!raw) return;
      const draft = JSON.parse(raw);
      if (draft.title) setTitle(draft.title);
      if (draft.problemStatement) setProblemStatement(draft.problemStatement);
      if (draft.category) setCategory(draft.category);
      if (draft.tagsInput) setTagsInput(draft.tagsInput);
      if (draft.demoMode === "web" || draft.demoMode === "handoff") {
        setDemoMode(draft.demoMode);
        if (typeof draft.demoTarget === "string") setDemoTarget(draft.demoTarget);
      }
      if (typeof draft.repoUrl === "string") setRepoUrl(draft.repoUrl);
      if (draft.youtubeInput) {
        setYoutubeInput(draft.youtubeInput);
      }
    } catch {
      // Ignore draft parse error
    }
  }, []);

  function handleSaveDraft() {
    try {
      localStorage.setItem(
        DRAFT_STORAGE_KEY,
        JSON.stringify({
          title,
          problemStatement,
          category,
          tagsInput,
          demoMode,
          demoTarget,
          repoUrl,
          youtubeInput,
        })
      );
      setDraftSavedNotice(true);
      setTimeout(() => setDraftSavedNotice(false), 2400);
    } catch {
      // Ignore storage error
    }
  }

  useEffect(() => {
    if (!videoFile) {
      setUploadPreview("");
      return;
    }
    const url = URL.createObjectURL(videoFile);
    setUploadPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [videoFile]);

  useEffect(() => {
    if (!thumbnailFile) {
      setThumbnailPreview("");
      return;
    }
    const url = URL.createObjectURL(thumbnailFile);
    setThumbnailPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [thumbnailFile]);

  function handleYouTubeUrlChange(nextUrl: string) {
    setYoutubeInput(nextUrl);
    setVideoError(nextUrl.trim() && !extractYouTubeId(nextUrl) ? "Enter a valid YouTube link." : null);
  }

  function selectVideo(file: File | null) {
    setDurationSec(0);
    if (file && (!VIDEO_TYPES.some(type => type === file.type) || !file.size || file.size > MAX_VIDEO_BYTES)) {
      setVideoFile(null);
      setVideoError("Choose an MP4 or WebM video up to 40 MiB.");
      return false;
    }
    setVideoFile(file);
    setVideoError(null);
    return true;
  }

  function selectImages(files: File[], thumbnail: boolean) {
    const valid = files.length <= MAX_SCREENSHOTS && files.every(file =>
      IMAGE_TYPES.some(type => type === file.type) && file.size > 0 && file.size <= MAX_IMAGE_BYTES);
    if (thumbnail) setThumbnailFile(valid ? files[0] ?? null : null);
    else setScreenshots(valid ? files : []);
    setVideoError(valid ? null : "Choose up to eight JPEG, PNG, or WebP images, each up to 5 MiB.");
    return valid;
  }

  async function uploadMedia(file: File): Promise<string> {
    const savedUrl = uploadedUrls.current.get(file);
    if (savedUrl) return savedUrl;
    const res = await fetch("/api/project-media", {
      method: "POST",
      headers: { "Content-Type": file.type },
      body: file,
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || typeof data?.url !== "string") {
      throw new Error(res.status === 401 ? SESSION_EXPIRED : data?.error ?? `Could not upload ${file.name}.`);
    }
    uploadedUrls.current.set(file, data.url);
    return data.url;
  }

  async function handlePublish(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (publishing) return;
    if (videoSourceMode === "upload" || videoSourceMode === "studio" ? !videoFile : !videoUrl) {
      setPublishError("Add, upload, or generate a pitch video in Step 1.");
      return;
    }

    if (!title.trim() || !problemStatement.trim()) {
      setPublishError("Add a title and problem statement in Step 2.");
      return;
    }

    const demoUrl = toDemoUrl(demoTarget);
    if (!demoUrl) {
      setPublishError("Add a valid website or download URL in Step 3.");
      return;
    }

    setPublishing(true);
    setPublishError(null);
    try {
      const tags = tagsInput
        .split(",")
        .map((t) => t.trim().toLowerCase().replace(/^#/, ""))
        .filter(Boolean);

      if (selectedHackathon) {
        const slugTag = `built-at-${selectedHackathon.slug}`;
        if (!tags.includes(slugTag)) tags.push(slugTag);
        if (selectedHackathon.tag && !tags.includes(selectedHackathon.tag)) {
          tags.push(selectedHackathon.tag);
        }
      }

      const finalVideoUrl = (videoSourceMode === "upload" || videoSourceMode === "studio") && videoFile ? await uploadMedia(videoFile) : videoUrl;
      const finalThumbUrl = thumbnailFile ? await uploadMedia(thumbnailFile) : getYouTubeThumbnailUrl(finalVideoUrl);
      const screenshotUrls: string[] = [];
      for (const screenshot of screenshots) screenshotUrls.push(await uploadMedia(screenshot));

      const res = await fetch("/api/posts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim(),
          problemStatement: problemStatement.trim(),
          category,
          videoUrl: finalVideoUrl,
          thumbUrl: finalThumbUrl || undefined,
          screenshotUrls,
          durationSec: videoSourceMode === "upload" || videoSourceMode === "studio" ? durationSec : 0,
          demo: {
            mode: demoMode,
            target: demoUrl,
            repoUrl: repoUrl.trim() || undefined,
          },
          tags: tags.length > 0 ? tags : ["devtools", "utility"],
          hackathonId: selectedHackathon?.id,
          hackathonName: selectedHackathon?.name,
        }),
      });

      const data = await res.json();
      const created: Post | null = data?.post ?? (data?.id ? (data as Post) : null);
      if (res.ok && created) {
        localStorage.removeItem(DRAFT_STORAGE_KEY);
        setPublishedPost(created);
      } else {
        setPublishError(res.status === 401 ? SESSION_EXPIRED : data?.error ?? "Could not publish build. Please check your fields.");
      }
    } catch (error) {
      setPublishError(error instanceof Error ? error.message : "Could not publish the project.");
    } finally {
      setPublishing(false);
    }
  }

  const ytEmbedUrl = getYouTubeEmbedUrl(videoUrl);

  const normalizedPreviewTarget = toDemoUrl(demoTarget);
  const draftPreviewPost: Post = {
    id: "post_draft_preview",
    authorId: viewer.id,
    author: {
      ...viewer,
      verifiedUtility: false,
    },
    title: title.trim() || "Untitled Build",
    problemStatement:
      problemStatement.trim() ||
      "Add the problem your build solves.",
    category,
    videoUrl,
    thumbUrl,
    durationSec,
    demo: {
      mode: demoMode,
      target: normalizedPreviewTarget ?? "",
      repoUrl: repoUrl.trim() || undefined,
    },
    tags: tagsInput
      .split(",")
      .map((t) => t.trim().toLowerCase().replace(/^#/, ""))
      .filter(Boolean),
    indexingStatus: "pending",
    stats: { views: 0, tries: 0, upvotes: 0, trialUpvotes: 0, comments: 0 },
    health: {
      p50LatencyMs: 0,
      p95LatencyMs: 0,
      crashRate: 0,
      verifiedUtility: false,
    },
    postScore: 0,
    hackathonId: selectedHackathon?.id,
    hackathonName: selectedHackathon?.name,
    createdAt: new Date().toISOString(),
  };

  if (publishedPost) {
    return (
      <div className="mx-auto max-w-[1000px] px-4 sm:px-6 py-8 space-y-6">
        <div className="rounded-2xl border border-sage/40 bg-surface p-6 sm:p-8 shadow-sm space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <span className="flex size-11 items-center justify-center rounded-2xl bg-sage-soft text-sage shrink-0">
                <CheckCircleIcon className="size-6" />
              </span>
              <div className="space-y-1">
                <span className="text-xs font-bold uppercase tracking-wider text-sage">
                  Published
                </span>
                <h1 className="font-display text-2xl font-bold text-ink">{publishedPost.title}</h1>
                <p className="text-sm text-muted">
                  Your build is now live in the Arrakis Feed, on your Builder Profile (@{publishedPost.author.handle}), and in Explore.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Link
                href="/"
                className="inline-flex items-center gap-2 rounded-xl bg-accent px-4 py-2.5 text-xs font-semibold text-white hover:bg-accent-hover transition-colors"
              >
                <span>View in Feed →</span>
              </Link>

              <Link
                href={`/u/${publishedPost.author.handle}`}
                className="inline-flex items-center gap-2 rounded-xl border border-border bg-dune px-3.5 py-2.5 text-xs font-semibold text-ink hover:bg-border/40 transition-colors"
              >
                <span>View on Profile (@{publishedPost.author.handle})</span>
              </Link>

              <button
                type="button"
                onClick={() => setActiveSharePost(publishedPost)}
                className="inline-flex items-center gap-2 rounded-xl border border-border bg-dune px-3.5 py-2.5 text-xs font-semibold text-ink hover:bg-border/40 transition-colors"
              >
                <ShareIcon className="size-4" />
                <span>Share</span>
              </button>

              <Link
                href={`/p/${publishedPost.id}`}
                className="inline-flex items-center gap-2 rounded-xl bg-ink px-4 py-2.5 text-xs font-semibold text-dune hover:bg-ink/90 transition-colors"
              >
                <span>Open Project Page →</span>
              </Link>
            </div>
          </div>
        </div>

        <ShareSheet post={activeSharePost} onClose={() => setActiveSharePost(null)} />
      </div>
    );
  }

  const STEPS = [
    { num: 1, title: "Pitch Video" },
    { num: 2, title: "Problem & Info" },
    { num: 3, title: "Demo Link" },
    { num: 4, title: "Review & Publish" },
  ] as const;

  return (
    <div className="mx-auto max-w-[920px] px-4 sm:px-6 py-6 lg:py-9 space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-ink">
            Publish a Build
          </h1>
          <p className="text-sm text-muted mt-0.5">
            Share a short video and a link to your web or desktop app.
          </p>
        </div>

        <button
          type="button"
          onClick={handleSaveDraft}
          className="rounded-xl border border-border bg-surface px-3.5 py-2 text-xs font-semibold text-ink hover:bg-dune transition-colors"
        >
          {draftSavedNotice ? "✓ Draft Saved" : "Save Draft"}
        </button>
      </div>

      {/* Hackathon Selection & Dynamic Link Creator Toolbar */}
      <div className="rounded-2xl border border-border bg-surface p-4 sm:p-5 shadow-xs flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div className="flex items-start gap-3">
          <span className="grid size-10 place-items-center rounded-xl bg-amber-500/15 text-amber-700 text-lg shrink-0">
            🏆
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-bold text-ink">
                {selectedHackathon
                  ? `Publishing to: ${selectedHackathon.name}`
                  : "Publishing to a Hackathon?"}
              </span>
              {selectedHackathon && (
                <span className="rounded-md bg-amber-500/20 border border-amber-500/30 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                  Tag: #{selectedHackathon.tag}
                </span>
              )}
            </div>
            <p className="text-xs text-muted mt-0.5">
              {selectedHackathon
                ? `Build will be marked with 'Built at ${selectedHackathon.name}' and showcased in event standings.`
                : "Organizers can generate dynamic submission links, or participants can link their event build."}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {selectedHackathon ? (
            <button
              type="button"
              onClick={() => setSelectedHackathon(null)}
              className="rounded-xl border border-border bg-dune px-3 py-2 text-xs font-semibold text-ink hover:bg-border/40 transition-colors"
            >
              Clear Hackathon
            </button>
          ) : (
            <select
              aria-label="Select Hackathon"
              value=""
              onChange={(e) => {
                const found = hackathons.find(
                  (h) => h.id === e.target.value || h.slug === e.target.value
                );
                if (found) setSelectedHackathon(found);
              }}
              className="rounded-xl border border-border bg-dune px-3 py-2 text-xs font-semibold text-ink focus:border-accent focus:outline-none"
            >
              <option value="">Select Hackathon...</option>
              {hackathons.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name}
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            onClick={() => {
              setHackModalError(null);
              setGeneratedDynamicLink(null);
              setCreateHackModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-xl bg-ink px-3.5 py-2 text-xs font-semibold text-dune hover:bg-ink/90 transition-colors shadow-xs"
          >
            <span>+ Create Hackathon Space</span>
          </button>
        </div>
      </div>

      {/* Create Hackathon Modal Dialog */}
      {createHackModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-hackathon-title"
          className="fixed inset-0 z-modal flex items-center justify-center bg-ink/70 backdrop-blur-xs p-4"
        >
          <div className="w-full max-w-[520px] rounded-2xl border border-border bg-surface p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <div className="flex items-center gap-2">
                <span className="text-xl">🏆</span>
                <h2 id="create-hackathon-title" className="font-display text-lg font-bold text-ink">
                  Create New Hackathon Space
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setCreateHackModalOpen(false)}
                className="rounded-lg p-1.5 text-muted hover:text-ink text-sm font-bold"
              >
                ✕
              </button>
            </div>

            {generatedDynamicLink ? (
              <div className="space-y-4">
                <div className="rounded-xl bg-sage-soft/60 border border-sage/40 p-4 space-y-2">
                  <span className="block text-xs font-bold text-sage">
                    ✓ Hackathon Space Ready & Mapped!
                  </span>
                  <p className="text-xs text-ink">
                    Give this dynamic link to your participants. Any tool published through this link will automatically receive the <strong>Built at {selectedHackathon?.name}</strong> badge and appear in your event showcase.
                  </p>
                  <div className="flex items-center gap-2 pt-2">
                    <input
                      type="text"
                      readOnly
                      value={generatedDynamicLink}
                      className="flex-1 rounded-lg border border-border bg-surface px-3 py-1.5 font-mono text-xs text-ink"
                    />
                    <button
                      type="button"
                      onClick={handleCopyInviteLink}
                      className="rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-white hover:bg-accent-hover transition-colors shrink-0"
                    >
                      {copiedInvite ? "✓ Copied!" : "Copy Link"}
                    </button>
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setCreateHackModalOpen(false)}
                    className="rounded-xl bg-ink px-4 py-2 text-xs font-semibold text-dune hover:bg-ink/90 transition-colors"
                  >
                    Continue Submission →
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleCreateHackathonSubmit} className="space-y-3.5">
                <div className="space-y-1">
                  <label htmlFor="hack-name" className="text-xs font-bold text-ink">
                    Hackathon Name *
                  </label>
                  <input
                    id="hack-name"
                    type="text"
                    required
                    placeholder="e.g. Berkeley AI Hackathon 2026"
                    value={newHackName}
                    onChange={(e) => {
                      setNewHackName(e.target.value);
                      if (!newHackTag) {
                        setNewHackTag(
                          e.target.value
                            .toLowerCase()
                            .replace(/[^a-z0-9]+/g, "-")
                            .replace(/^-|-$/g, "")
                            .slice(0, 32)
                        );
                      }
                    }}
                    className="w-full rounded-xl border border-border bg-dune/40 px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label htmlFor="hack-tag" className="text-xs font-bold text-ink">
                      Project Tag Identifier
                    </label>
                    <input
                      id="hack-tag"
                      type="text"
                      placeholder="e.g. berkeley-ai-2026"
                      value={newHackTag}
                      onChange={(e) => setNewHackTag(e.target.value)}
                      className="w-full rounded-xl border border-border bg-dune/40 px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
                    />
                  </div>

                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="space-y-1 text-xs font-bold text-ink">
                    <span>Starts (local time)</span>
                    <input
                      type="datetime-local"
                      required
                      value={hackStart}
                      onChange={(e) => { setHackStart(e.target.value); setHackModalError(null); }}
                      className="block w-full rounded-xl border border-border bg-dune/40 px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-accent"
                    />
                  </label>
                  <label className="space-y-1 text-xs font-bold text-ink">
                    <span>Ends (local time)</span>
                    <input
                      type="datetime-local"
                      required
                      value={hackEnd}
                      onChange={(e) => { setHackEnd(e.target.value); setHackModalError(null); }}
                      aria-invalid={Boolean(hackStart && hackEnd && new Date(hackEnd) <= new Date(hackStart))}
                      aria-describedby={hackModalError ? "hack-form-error" : undefined}
                      className="block w-full rounded-xl border border-border bg-dune/40 px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-accent"
                    />
                  </label>
                </div>

                <div className="space-y-1">
                  <label htmlFor="hack-desc" className="text-xs font-bold text-ink">
                    Event Description
                  </label>
                  <textarea
                    id="hack-desc"
                    rows={2}
                    placeholder="Short summary of hackathon theme or criteria..."
                    value={newHackDesc}
                    onChange={(e) => setNewHackDesc(e.target.value)}
                    className="w-full rounded-xl border border-border bg-dune/40 px-3 py-2 text-xs text-ink focus:border-accent focus:outline-none"
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="hack-website" className="text-xs font-bold text-ink">
                    Website or Registration URL (Optional)
                  </label>
                  <input
                    id="hack-website"
                    type="url"
                    placeholder="https://hackathon.org"
                    value={newHackWebsite}
                    onChange={(e) => setNewHackWebsite(e.target.value)}
                    className="w-full rounded-xl border border-border bg-dune/40 px-3 py-2 text-xs text-ink focus:border-accent focus:outline-none"
                  />
                </div>

                {hackModalError && (
                  <p id="hack-form-error" role="alert" className="text-xs font-semibold text-crimson">{hackModalError} {hackModalError === SESSION_EXPIRED && <SignInAgain />}</p>
                )}

                <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-border">
                  <button
                    type="button"
                    onClick={() => setCreateHackModalOpen(false)}
                    className="rounded-xl border border-border bg-dune px-4 py-2 text-xs font-semibold text-ink"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={creatingHack || !newHackName.trim()}
                    className="inline-flex items-center gap-2 rounded-xl bg-accent px-5 py-2 text-xs font-semibold text-white hover:bg-accent-hover disabled:opacity-50 transition-colors shadow-xs"
                  >
                    <span>{creatingHack ? "Generating Space..." : "Generate Dynamic Link"}</span>
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Stepper Bar */}
      <ol className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        {STEPS.map((s) => {
          const active = step === s.num;
          const completed = step > s.num;
          return (
            <li key={s.num}>
              <button
                type="button"
                onClick={() => setStep(s.num)}
                className={cn(
                  "w-full flex items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-left transition-colors",
                  active
                    ? "border-ink bg-ink text-dune shadow-sm"
                    : completed
                    ? "border-sage/40 bg-sage-soft/50 text-ink"
                    : "border-border bg-surface text-muted hover:text-ink"
                )}
              >
                <span
                  className={cn(
                    "flex size-6 items-center justify-center rounded-full text-xs font-bold shrink-0",
                    active
                      ? "bg-accent text-white"
                      : completed
                      ? "bg-sage text-white"
                      : "bg-dune text-muted"
                  )}
                >
                  {completed ? "✓" : s.num}
                </span>
                <span className="text-xs font-semibold truncate">{s.title}</span>
              </button>
            </li>
          );
        })}
      </ol>

      {/* Main Step Card */}
      <div className="rounded-2xl border border-border bg-surface p-5 sm:p-7 shadow-sm">
        {/* STEP 1: PITCH VIDEO OR YOUTUBE LINK */}
        {step === 1 && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-lg font-bold text-ink">
                  Step 1 · Add Your Pitch Video
                </h2>
                <p className="text-xs text-muted mt-0.5">
                  Use a YouTube link or select a video file.
                </p>
              </div>

              {/* Source Mode Selector */}
              <div className="inline-flex rounded-xl border border-border bg-dune p-1">
                <button
                  type="button"
                  onClick={() => {
                    setVideoSourceMode("youtube");
                    handleYouTubeUrlChange(youtubeInput);
                  }}
                  aria-pressed={videoSourceMode === "youtube"}
                  className={cn(
                    "rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors",
                    videoSourceMode === "youtube"
                      ? "bg-ink text-dune shadow-sm"
                      : "text-muted hover:text-ink"
                  )}
                >
                  YouTube Link
                </button>
                <button
                  type="button"
                  onClick={() => { setVideoSourceMode("upload"); setVideoError(null); }}
                  aria-pressed={videoSourceMode === "upload"}
                  className={cn(
                    "rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors",
                    videoSourceMode === "upload"
                      ? "bg-ink text-dune shadow-sm"
                      : "text-muted hover:text-ink"
                  )}
                >
                  Upload video
                </button>
                <button
                  type="button"
                  onClick={() => { setVideoSourceMode("studio"); setVideoError(null); }}
                  aria-pressed={videoSourceMode === "studio"}
                  className={cn(
                    "rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors",
                    videoSourceMode === "studio"
                      ? "bg-ink text-dune shadow-sm"
                      : "text-muted hover:text-ink"
                  )}
                >
                  AI Studio (Auto)
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Left Input Panel */}
              <div className="lg:col-span-6 space-y-4">
                {videoSourceMode === "youtube" && (
                  <div className="rounded-2xl border border-border bg-dune/50 p-5 space-y-4">
                    <div className="space-y-1.5">
                      <label
                        htmlFor="youtube-url-input"
                        className="block text-xs font-bold uppercase tracking-wider text-ink"
                      >
                        YouTube Video or Shorts Link
                      </label>
                      <input
                        id="youtube-url-input"
                        type="url"
                        inputMode="url"
                        placeholder="https://www.youtube.com/watch?v=... or https://youtu.be/..."
                        value={youtubeInput}
                        onChange={(e) => handleYouTubeUrlChange(e.target.value)}
                        className="w-full rounded-xl border border-border bg-surface px-3.5 py-2.5 text-sm text-ink focus:border-accent focus:outline-none"
                      />
                      <p className="text-xs text-muted">
                        Supports standard YouTube watch URLs, shortened{" "}
                        <code className="font-mono text-[11px]">youtu.be</code> links, and YouTube
                        Shorts.
                      </p>
                    </div>

                  </div>
                )}

                {videoSourceMode === "upload" && (
                  <label
                    htmlFor="pitch-video-file"
                    className="flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-border bg-dune/50 p-8 text-center cursor-pointer hover:border-accent focus-within:outline-2 focus-within:outline-accent transition-colors"
                  >
                    <UploadCloudIcon className="size-9 text-accent mb-2.5" />
                    <span className="text-sm font-semibold text-ink">
                      {videoFile ? videoFile.name : "Click to select an MP4 or WebM file"}
                    </span>
                    <span className="text-xs text-muted mt-1">
                      MP4 or WebM, up to 40 MiB
                    </span>
                    <input
                      id="pitch-video-file"
                      type="file"
                      accept={VIDEO_TYPES.join(",")}
                      onChange={(e) => {
                        const file = e.currentTarget.files?.[0] ?? null;
                        if (!selectVideo(file)) e.currentTarget.value = "";
                      }}
                      className="sr-only"
                    />
                  </label>
                )}

                {videoSourceMode === "studio" && (
                  <StudioVideoGenerator
                    title={title}
                    problemStatement={problemStatement}
                    liveUrl={demoTarget}
                    repoUrl={repoUrl}
                    tagsInput={tagsInput}
                    creatorHandle={viewer.handle}
                    onSyncContext={(patch) => {
                      if (patch.title !== undefined) setTitle(patch.title);
                      if (patch.problemStatement !== undefined) setProblemStatement(patch.problemStatement);
                      if (patch.liveUrl !== undefined) setDemoTarget(patch.liveUrl);
                      if (patch.repoUrl !== undefined) setRepoUrl(patch.repoUrl);
                    }}
                    onVideoRendered={({ videoFile: renderedFile, durationSec: renderedDur, thumbnailFile: renderedThumb, screenshotFiles }) => {
                      setVideoFile(renderedFile);
                      setDurationSec(renderedDur);
                      if (renderedThumb && !thumbnailFile) setThumbnailFile(renderedThumb);
                      if (screenshotFiles.length > 0 && screenshots.length === 0) {
                        setScreenshots(screenshotFiles);
                      }
                      setVideoError(null);
                    }}
                  />
                )}

                <div className="space-y-1">
                  <label htmlFor="pitch-thumbnail" className="block text-sm font-semibold">Custom thumbnail</label>
                  <input ref={thumbnailInput} id="pitch-thumbnail" type="file" accept={IMAGE_TYPES.join(",")} aria-describedby="pitch-thumbnail-help"
                    onChange={(e) => {
                      if (!selectImages(Array.from(e.currentTarget.files ?? []), true)) e.currentTarget.value = "";
                    }} />
                  <p id="pitch-thumbnail-help" className="text-xs text-muted">
                    JPEG, PNG, or WebP, up to 5 MiB. Leave empty to use the YouTube thumbnail.
                  </p>
                  {thumbnailFile && (
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <span className="break-all">{thumbnailFile.name}</span>
                      <button type="button" className="underline" onClick={() => {
                        setThumbnailFile(null);
                        if (thumbnailInput.current) thumbnailInput.current.value = "";
                      }}>Clear thumbnail</button>
                    </div>
                  )}
                </div>

                <div className="space-y-1">
                  <label htmlFor="project-screenshots" className="block text-sm font-semibold">Screenshot gallery</label>
                  <input ref={screenshotsInput} id="project-screenshots" type="file" multiple accept={IMAGE_TYPES.join(",")} aria-describedby="project-screenshots-help"
                    onChange={(e) => {
                      if (!selectImages(Array.from(e.currentTarget.files ?? []), false)) e.currentTarget.value = "";
                    }} />
                  <p id="project-screenshots-help" className="text-xs text-muted">
                    Up to eight JPEG, PNG, or WebP images, each up to 5 MiB.
                  </p>
                  {screenshots.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <span>{screenshots.length} selected</span>
                      <button type="button" className="underline" onClick={() => {
                        setScreenshots([]);
                        if (screenshotsInput.current) screenshotsInput.current.value = "";
                      }}>Clear screenshots</button>
                    </div>
                  )}
                </div>

                {videoError && (
                  <p role="alert" className="rounded-xl bg-crimson/10 px-3.5 py-2.5 text-xs font-semibold text-crimson">
                    {videoError}
                  </p>
                )}
              </div>

              {/* Right Live Video / YouTube Preview */}
              <div className="lg:col-span-6 space-y-2">
                <span className="block text-xs font-semibold text-muted">Live Player Preview</span>
                <div className="aspect-[16/10] w-full rounded-2xl overflow-hidden bg-ink border border-border">
                  {ytEmbedUrl ? (
                    <iframe
                      title="YouTube pitch preview"
                      src={ytEmbedUrl}
                      className="h-full w-full border-0"
                      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                      allowFullScreen
                    />
                  ) : videoUrl ? (
                    <video
                      key={videoUrl}
                      src={videoUrl}
                      poster={thumbUrl || undefined}
                      onLoadedMetadata={(e) => {
                        const seconds = e.currentTarget.duration;
                        if (videoSourceMode === "upload" && Number.isFinite(seconds)) setDurationSec(Math.ceil(seconds));
                      }}
                      controls
                      playsInline
                      className="h-full w-full object-contain"
                    />
                  ) : (
                    <p className="grid h-full place-items-center p-4 text-center text-sm text-dune">
                      Add a video to see a preview.
                    </p>
                  )}
                </div>
              </div>
            </div>

            <div className="flex justify-end pt-3 border-t border-border">
              <button
                type="button"
                onClick={() => setStep(2)}
                className="rounded-xl bg-ink px-5 py-2.5 text-sm font-semibold text-dune hover:bg-ink/90 transition-colors"
              >
                Continue to Problem & Info →
              </button>
            </div>
          </div>
        )}

        {/* STEP 2: PROBLEM STATEMENT & BASICS */}
        {step === 2 && (
          <div className="space-y-5">
            <div>
              <h2 className="font-display text-lg font-bold text-ink">
                Step 2 · Problem Statement & Project Info
              </h2>
              <p className="text-xs text-muted mt-0.5">
                Describe the exact problem your build solves in plain language.
              </p>
            </div>

            <div className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="post-title" className="block text-xs font-bold text-ink">
                  Project Title
                </label>
                <input
                  id="post-title"
                  type="text"
                  required
                  placeholder="e.g., ResumeJSON — Instant ATS Parser & Validator"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full rounded-xl border border-border bg-surface px-3.5 py-2.5 text-sm text-ink focus:border-accent focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="post-problem" className="block text-xs font-bold text-ink">
                  What specific problem does it solve?
                </label>
                <textarea
                  id="post-problem"
                  rows={3}
                  required
                  placeholder="e.g., Converts messy multi-column PDF resumes into clean, validated JSON schemas in one click without losing work history."
                  value={problemStatement}
                  onChange={(e) => setProblemStatement(e.target.value)}
                  className="w-full rounded-xl border border-border bg-surface px-3.5 py-2.5 text-sm text-ink focus:border-accent focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label htmlFor="post-category" className="block text-xs font-bold text-ink">
                    Category
                  </label>
                  <select
                    id="post-category"
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="w-full rounded-xl border border-border bg-surface px-3.5 py-2.5 text-sm text-ink focus:border-accent focus:outline-none"
                  >
                    {CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="post-tags" className="block text-xs font-bold text-ink">
                    Tags (comma-separated)
                  </label>
                  <input
                    id="post-tags"
                    type="text"
                    placeholder="cli, rust, parser, productivity"
                    value={tagsInput}
                    onChange={(e) => setTagsInput(e.target.value)}
                    className="w-full rounded-xl border border-border bg-surface px-3.5 py-2.5 text-sm text-ink focus:border-accent focus:outline-none"
                  />
                </div>
              </div>


            </div>

            <div className="flex items-center justify-between pt-3 border-t border-border">
              <button
                type="button"
                onClick={() => setStep(1)}
                className="rounded-xl border border-border bg-dune px-4 py-2.5 text-xs font-semibold text-ink"
              >
                ← Back
              </button>
              <button
                type="button"
                onClick={() => setStep(3)}
                className="rounded-xl bg-ink px-5 py-2.5 text-sm font-semibold text-dune hover:bg-ink/90 transition-colors"
              >
                Continue to Demo Link →
              </button>
            </div>
          </div>
        )}

        {step === 3 && (
          <form className="space-y-6" onSubmit={(event) => {
            event.preventDefault();
            if (!normalizedPreviewTarget) {
              setDemoError("Enter a valid HTTP or HTTPS URL.");
              return;
            }
            setStep(4);
          }}>
            <fieldset className="space-y-3">
              <legend className="font-display text-lg font-bold text-ink">Demo link</legend>
              <div className="grid gap-2.5 sm:grid-cols-2">
                {DEMO_TYPES.map((type) => (
                  <label key={type.id} className={cn(
                    "flex cursor-pointer items-start gap-3 rounded-xl border p-3",
                    demoMode === type.id ? "border-ink bg-dune" : "border-border bg-surface",
                  )}>
                    <input
                      className="mt-0.5 size-4 shrink-0 accent-ink"
                      type="radio"
                      name="demo-type"
                      value={type.id}
                      checked={demoMode === type.id}
                      onChange={() => {
                        setDemoMode(type.id);
                        setDemoError(null);
                        setReviewPreviewTab("video");
                      }}
                    />
                    <span>
                      <span className="block text-sm font-semibold text-ink">{type.label}</span>
                      <span className="block text-xs text-muted">{type.description}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label htmlFor="demo-target" className="block text-xs font-bold text-ink">
                  {demoMode === "web" ? "Live website URL" : "Download or release URL"}
                </label>
                <input
                  id="demo-target"
                  type="text"
                  inputMode="url"
                  required
                  placeholder={demoMode === "web" ? "https://your-project.com" : "https://your-project.com/download"}
                  value={demoTarget}
                  onChange={(event) => {
                    setDemoTarget(event.target.value);
                    setDemoError(null);
                  }}
                  aria-invalid={Boolean(demoError)}
                  aria-describedby={demoError ? "demo-target-error" : undefined}
                  className="w-full rounded-xl border border-border bg-surface px-3.5 py-2 text-sm text-ink"
                />
                {demoError && <p id="demo-target-error" role="alert" className="text-xs text-crimson">{demoError}</p>}
              </div>
              <div className="space-y-1.5">
                <label htmlFor="demo-repo" className="block text-xs font-bold text-ink">Repository URL (optional)</label>
                <input
                  id="demo-repo"
                  type="url"
                  value={repoUrl}
                  onChange={(event) => setRepoUrl(event.target.value)}
                  className="w-full rounded-xl border border-border bg-surface px-3.5 py-2 text-sm text-ink"
                />
              </div>
            </div>

            <div className="flex items-center justify-between border-t border-border pt-3">
              <button type="button" onClick={() => setStep(2)}
                className="rounded-xl border border-border bg-dune px-4 py-2.5 text-xs font-semibold text-ink">
                ← Back
              </button>
              <button type="submit"
                className="rounded-xl bg-ink px-5 py-2.5 text-sm font-semibold text-dune hover:bg-ink/90">
                Review & Publish →
              </button>
            </div>
          </form>
        )}

        {/* STEP 4: CLEAN REVIEW & PUBLISH */}
        {step === 4 && (
          <form onSubmit={handlePublish} className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-lg font-bold text-ink">
                  Step 4 · Review & Publish
                </h2>
                <p className="text-xs text-muted mt-0.5">
                  Check your project details and pitch video before publishing.
                </p>
              </div>

              {demoMode === "web" && normalizedPreviewTarget && (
                <div className="inline-flex items-center gap-1 rounded-xl border border-border bg-dune p-1">
                  <button
                    type="button"
                    aria-pressed={reviewPreviewTab === "browser"}
                    onClick={() => setReviewPreviewTab("browser")}
                    className={cn(
                      "rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors",
                      reviewPreviewTab === "browser"
                        ? "bg-ink text-dune shadow-sm"
                        : "text-muted hover:text-ink"
                    )}
                  >
                    Website Preview
                  </button>
                  <button
                    type="button"
                    aria-pressed={reviewPreviewTab === "video"}
                    onClick={() => setReviewPreviewTab("video")}
                    className={cn(
                      "rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors",
                      reviewPreviewTab === "video"
                        ? "bg-ink text-dune shadow-sm"
                        : "text-muted hover:text-ink"
                    )}
                  >
                    Pitch Video
                  </button>
                </div>
              )}
            </div>

            {/* Clean Summary Details */}
            <div className="rounded-2xl border border-border bg-dune/60 p-5 space-y-3">
              <p className="text-xs font-semibold text-muted">
                {demoMode === "web" ? "Web App" : "Desktop App"} · {category}
                {selectedHackathon ? ` · ${selectedHackathon.name}` : ""}
              </p>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="font-display text-xl font-bold text-ink">
                    {title.trim() || "Untitled Build"}
                  </h3>
                  <p className="text-sm text-muted mt-1">
                    {problemStatement.trim() || "Add the problem your build solves."}
                  </p>
                </div>

                {normalizedPreviewTarget && (
                  <a href={normalizedPreviewTarget} target="_blank" rel="noreferrer"
                    className="text-sm font-semibold text-accent underline underline-offset-4">
                    {demoMode === "web" ? "Open website" : "Open download page"}
                  </a>
                )}
              </div>
            </div>

            {/* Live Preview Stage */}
            {demoMode === "web" && normalizedPreviewTarget && reviewPreviewTab === "browser" ? (
              <InAppBrowser post={draftPreviewPost} className="min-h-[440px]" />
            ) : (
              <div className="rounded-2xl border border-border bg-ink overflow-hidden aspect-[16/10] max-w-[680px]">
                {ytEmbedUrl ? (
                  <iframe
                    title="YouTube preview"
                    src={ytEmbedUrl}
                    className="h-full w-full border-0"
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                    allowFullScreen
                  />
                ) : videoUrl ? (
                  <video
                    src={videoUrl}
                    poster={thumbUrl || undefined}
                    controls
                    playsInline
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <p className="grid h-full place-items-center p-4 text-center text-sm text-dune">
                    Add a video in Step 1 to see a preview.
                  </p>
                )}
              </div>
            )}

            {publishError && (
              <p
                role="alert"
                className="rounded-xl bg-crimson/10 border border-crimson/30 px-4 py-3 text-xs font-semibold text-crimson"
              >
                {publishError} {publishError === SESSION_EXPIRED && <SignInAgain />}
              </p>
            )}

            <div className="flex items-center justify-between pt-3 border-t border-border">
              <button
                type="button"
                onClick={() => setStep(3)}
                className="rounded-xl border border-border bg-dune px-4 py-2.5 text-xs font-semibold text-ink"
              >
                ← Back
              </button>
              <button
                type="submit"
                disabled={publishing}
                className="inline-flex items-center gap-2 rounded-xl bg-accent px-6 py-3 text-sm font-semibold text-white hover:bg-accent-hover disabled:opacity-60 transition-colors shadow-sm"
              >
                <SparklesIcon className="size-4" />
                <span>{publishing ? "Publishing..." : "Publish Build Now"}</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
