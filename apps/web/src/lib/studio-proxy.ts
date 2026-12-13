import { requireWriteSession } from "@/lib/auth";
import { NextResponse, type NextRequest } from "next/server";

const STUDIO_SERVICE_URL = (process.env.STUDIO_SERVICE_URL?.trim() || "http://127.0.0.1:4004").replace(/\/+$/, "");

export async function proxyStudioJson(req: NextRequest, path: string, timeoutMs = 60_000) {
  const session = await requireWriteSession(req);
  if (session instanceof Response) return session;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  try {
    const upstream = await fetch(`${STUDIO_SERVICE_URL}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.any([req.signal, AbortSignal.timeout(timeoutMs)]),
    });

    const data = await upstream.json().catch(() => null);
    if (!upstream.ok) {
      return NextResponse.json(
        { error: data?.error ?? `Studio service returned HTTP ${upstream.status}.` },
        { status: upstream.status }
      );
    }
    return NextResponse.json(data, { status: 200 });
  } catch (err) {
    if (err instanceof Error && (err.name === "AbortError" || err.name === "TimeoutError")) {
      return NextResponse.json({ error: "Studio request timed out." }, { status: 504 });
    }
    return NextResponse.json(
      { error: "studio_service_unavailable: Start services/studio (npm run dev:studio) or set STUDIO_SERVICE_URL." },
      { status: 503 }
    );
  }
}

export async function proxyStudioBinary(req: NextRequest, path: string, timeoutMs = 20_000) {
  const session = await requireWriteSession(req);
  if (session instanceof Response) return session;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  try {
    const upstream = await fetch(`${STUDIO_SERVICE_URL}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.any([req.signal, AbortSignal.timeout(timeoutMs)]),
    });

    if (!upstream.ok) {
      const data = await upstream.json().catch(() => null);
      return NextResponse.json(
        { error: data?.error ?? `Studio TTS returned HTTP ${upstream.status}.` },
        { status: upstream.status }
      );
    }

    const buf = await upstream.arrayBuffer();
    return new NextResponse(buf, {
      status: 200,
      headers: { "Content-Type": upstream.headers.get("content-type") || "audio/mpeg" },
    });
  } catch {
    return NextResponse.json(
      { error: "studio_service_unavailable: Start services/studio (npm run dev:studio) or set STUDIO_SERVICE_URL." },
      { status: 503 }
    );
  }
}
