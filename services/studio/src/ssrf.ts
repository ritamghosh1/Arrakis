import { lookup } from "node:dns/promises";
import net from "node:net";

const BLOCKED_HOSTS = new Set([
  "localhost",
  "0.0.0.0",
  "::1",
  "metadata.google.internal",
  "metadata.goog",
]);

/**
 * Checks whether an IPv4 or IPv6 address belongs to a private, loopback,
 * link-local, or reserved range to prevent SSRF attacks.
 */
export function isBlockedIpAddress(ip: string): boolean {
  const normalized = ip.trim().toLowerCase();
  if (!normalized) return true;

  // Handle IPv4-mapped IPv6 addresses like ::ffff:127.0.0.1
  if (normalized.startsWith("::ffff:")) {
    return isBlockedIpAddress(normalized.slice(7));
  }

  if (net.isIPv4(normalized)) {
    const parts = normalized.split(".").map(Number);
    const a = parts[0];
    const b = parts[1];
    if (
      parts.length !== 4 ||
      a === undefined ||
      b === undefined ||
      parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)
    ) {
      return true;
    }
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
    if (a === 169 && b === 254) return true; // Link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a >= 224) return true; // Multicast / reserved
    return false;
  }

  if (net.isIPv6(normalized)) {
    if (normalized === "::" || normalized === "::1") return true;
    if (normalized.startsWith("fc") || normalized.startsWith("fd")) return true; // Unique local
    if (normalized.startsWith("fe80:")) return true; // Link-local
    if (normalized.startsWith("ff")) return true; // Multicast
    return false;
  }

  return true;
}

export interface UrlValidationResult {
  ok: boolean;
  url: string;
  error?: string;
}

/**
 * Validates URL syntax, scheme, credentials, and static hostname rules.
 */
export function validateSafeHttpUrl(raw: string | undefined): UrlValidationResult {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return { ok: true, url: "" };

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, url: "", error: "Invalid URL format." };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, url: "", error: "Only http:// and https:// URLs are allowed." };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, url: "", error: "URLs with embedded credentials are not allowed." };
  }

  const host = parsed.hostname.toLowerCase();
  if (
    BLOCKED_HOSTS.has(host) ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".localhost")
  ) {
    return { ok: false, url: "", error: `Blocked private or local host: ${host}` };
  }

  if (net.isIP(host) && isBlockedIpAddress(host)) {
    return { ok: false, url: "", error: `Blocked private IP address: ${host}` };
  }

  return { ok: true, url: parsed.toString() };
}

/**
 * Resolves DNS for a URL's hostname and ensures all resolved IPs are public.
 */
export async function assertPublicHostname(urlStr: string): Promise<UrlValidationResult> {
  const syntaxCheck = validateSafeHttpUrl(urlStr);
  if (!syntaxCheck.ok || !syntaxCheck.url) return syntaxCheck;

  const parsed = new URL(syntaxCheck.url);
  const host = parsed.hostname;
  if (net.isIP(host)) {
    if (isBlockedIpAddress(host)) {
      return { ok: false, url: "", error: `Blocked private IP address: ${host}` };
    }
    return syntaxCheck;
  }

  try {
    const records = await lookup(host, { all: true });
    if (!records.length) {
      return { ok: false, url: "", error: `Could not resolve host: ${host}` };
    }
    for (const rec of records) {
      if (isBlockedIpAddress(rec.address)) {
        return { ok: false, url: "", error: `Host ${host} resolved to private IP ${rec.address}` };
      }
    }
    return syntaxCheck;
  } catch {
    return { ok: false, url: "", error: `DNS lookup failed for host: ${host}` };
  }
}
