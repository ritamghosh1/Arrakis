import { MsEdgeTTS, OUTPUT_FORMAT } from "msedge-tts";

export const GEMINI_TTS_MODEL = "gemini-3.8-flash-tts";

/**
 * Synthesizes speech to a WAV Buffer using Google Gemini Interactions API (`gemini-3.8-flash-tts`).
 */
export async function synthesizeGeminiTtsWav(
  text: string,
  apiKey: string,
  voice = "Kore"
): Promise<Buffer> {
  const res = await fetch("https://generativelanguage.googleapis.com/v1beta/interactions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey,
    },
    body: JSON.stringify({
      model: GEMINI_TTS_MODEL,
      input: [
        {
          type: "user_input",
          content: [
            {
              type: "text",
              text,
              annotations: [
                {
                  type: "speech_metadata",
                  style: "cheerful, clear, and energetic",
                },
              ],
            },
          ],
        },
      ],
      response_format: { type: "audio" },
      generation_config: {
        speech_config: [{ voice }],
      },
    }),
    signal: AbortSignal.timeout(20_000),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Gemini TTS error ${res.status}: ${errText.slice(0, 200)}`);
  }

  const data = (await res.json()) as {
    output_audio?: { data?: string };
    outputs?: Array<{ type?: string; data?: string; output_audio?: { data?: string } }>;
  };

  const base64Audio =
    data.output_audio?.data ??
    data.outputs?.find((o) => o.output_audio?.data)?.output_audio?.data ??
    data.outputs?.find((o) => o.type === "audio" && o.data)?.data;

  if (!base64Audio) {
    throw new Error("Gemini TTS response did not include output_audio.data.");
  }

  return Buffer.from(base64Audio, "base64");
}

/**
 * Synthesizes speech to an MP3 Buffer using Microsoft Edge's free neural TTS.
 */
export async function synthesizeEdgeTtsMp3(text: string, lang: "en" | "bn" = "en"): Promise<Buffer> {
  const voice = lang === "bn" ? "bn-IN-TanishaaNeural" : "en-US-AriaNeural";
  const tts = new MsEdgeTTS({ connectionTimeoutMs: 10_000, synthesisTimeoutMs: 15_000 });
  try {
    await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
    const { audioStream } = tts.toStream(text);
    const chunks: Buffer[] = [];
    for await (const chunk of audioStream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const buf = Buffer.concat(chunks);
    if (!buf.byteLength) {
      throw new Error("Edge TTS returned empty audio stream.");
    }
    return buf;
  } finally {
    tts.close();
  }
}
