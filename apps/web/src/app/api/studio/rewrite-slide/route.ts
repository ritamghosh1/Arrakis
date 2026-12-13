import type { NextRequest } from "next/server";
import { proxyStudioJson } from "@/lib/studio-proxy";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  return proxyStudioJson(req, "/storyboard/rewrite-slide", 35_000);
}
