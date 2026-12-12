import type { NextRequest } from "next/server";
import { proxyStudioBinary } from "@/lib/studio-proxy";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  return proxyStudioBinary(req, "/tts", 25_000);
}
