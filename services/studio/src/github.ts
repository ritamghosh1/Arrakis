import type { StudioReadmeHighlights, StudioRepoData, StudioWarning } from "@arrakis/contracts";

export interface GitHubFetchResult {
  repoData: StudioRepoData | null;
  readmeHighlights: StudioReadmeHighlights;
  warnings: StudioWarning[];
  logs: string[];
}

export function parseGithubRepo(rawUrl: string | undefined): { owner: string; repo: string } | null {
  if (!rawUrl) return null;
  try {
    const u = new URL(rawUrl.trim());
    if (!u.hostname.toLowerCase().includes("github.com")) return null;
    const parts = u.pathname.replace(/^\/+|\/+$/g, "").split("/");
    const owner = parts[0];
    const repo = parts[1];
    if (!owner || !repo) return null;
    return { owner, repo: repo.replace(/\.git$/i, "") };
  } catch {
    return null;
  }
}

function stripMarkdown(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/^[#>*\-\s]+/gm, "")
    .replace(/[`*_~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function extractReadmeHighlights(md: string): StudioReadmeHighlights {
  const lines = md.split("\n");
  const headings: string[] = [];
  const bullets: string[] = [];

  for (const raw of lines) {
    const line = raw.trim();
    if (/^#{1,3}\s+/.test(line)) {
      const h = line.replace(/^#{1,3}\s+/, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").trim();
      if (h.length > 2 && h.length < 70) headings.push(h);
    } else if (/^[-*+]\s+/.test(line)) {
      const b = stripMarkdown(line.replace(/^[-*+]\s+/, ""));
      if (b.length > 14 && b.length < 130) bullets.push(b);
    }
  }

  return {
    headings: headings.slice(0, 6),
    bullets: bullets.slice(0, 8),
    plainText: stripMarkdown(md).slice(0, 3200),
  };
}

export async function fetchGitHubContext(githubUrl: string | undefined): Promise<GitHubFetchResult> {
  const empty: GitHubFetchResult = {
    repoData: null,
    readmeHighlights: { headings: [], bullets: [], plainText: "" },
    warnings: [],
    logs: [],
  };

  const parsed = parseGithubRepo(githubUrl);
  if (!parsed) return empty;

  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "User-Agent": "Arrakis-Studio-Bot/1.0",
  };
  if (process.env.GITHUB_TOKEN) {
    headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  }

  try {
    const [repoRes, readmeRes] = await Promise.all([
      fetch(`https://api.github.com/repos/${parsed.owner}/${parsed.repo}`, {
        headers,
        signal: AbortSignal.timeout(9000),
      }),
      fetch(`https://api.github.com/repos/${parsed.owner}/${parsed.repo}/readme`, {
        headers,
        signal: AbortSignal.timeout(9000),
      }),
    ]);

    if (repoRes.status === 403 || repoRes.status === 429) {
      empty.warnings.push({
        code: "github_rate_limited",
        message: "GitHub API rate limit reached; continuing without full repository metadata.",
        url: githubUrl,
      });
      return empty;
    }

    if (repoRes.ok) {
      const r = (await repoRes.json()) as {
        full_name?: string;
        description?: string;
        stargazers_count?: number;
        forks_count?: number;
        language?: string;
        topics?: string[];
      };
      empty.repoData = {
        fullName: r.full_name ?? `${parsed.owner}/${parsed.repo}`,
        description: r.description ?? "",
        stars: r.stargazers_count ?? 0,
        forks: r.forks_count ?? 0,
        language: r.language ?? "Code",
        topics: Array.isArray(r.topics) ? r.topics : [],
      };
      empty.logs.push(
        `GitHub API: ${empty.repoData.fullName} (${empty.repoData.stars.toLocaleString()} stars, ${empty.repoData.language}).`
      );
    }

    if (readmeRes.ok) {
      const rm = (await readmeRes.json()) as { content?: string };
      if (rm.content) {
        const decoded = Buffer.from(rm.content.replace(/\s+/g, ""), "base64").toString("utf-8");
        empty.readmeHighlights = extractReadmeHighlights(decoded);
        empty.logs.push(
          `Parsed README.md (${empty.readmeHighlights.bullets.length} bullets, ${empty.readmeHighlights.headings.length} headings).`
        );
      }
    }
  } catch {
    empty.logs.push("GitHub API request timed out or failed; continuing with live page context.");
  }

  return empty;
}
