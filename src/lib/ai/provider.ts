import "server-only";
import type { ZodType } from "zod";

/**
 * LLM provider abstraction.
 *
 * CareerPilot works with zero LLM configuration: every agent has a deterministic
 * implementation, and the LLM is only used to enrich reasoning/extraction when a
 * provider is actually configured and reachable. We never fabricate a model call:
 * `completeJson` returns `{ data: null, error }` on any failure so callers fall
 * back to deterministic output and can report which engine produced the answer.
 */

export type ProviderName = "ollama" | "openai" | "anthropic" | "gemini" | "none";

export type AiStatus = {
  mode: "llm" | "deterministic";
  provider: ProviderName;
  model: string | null;
  detail: string;
  /** env vars that would enable an LLM */
  requiredEnv: string[];
};

const OLLAMA_BASE = process.env.OLLAMA_BASE_URL?.replace(/\/$/, "") || "http://127.0.0.1:11434";
const OLLAMA_MODEL = process.env.OLLAMA_MODEL || "llama3.1:8b";

export function configuredProvider(): { provider: ProviderName; model: string } {
  if (process.env.OPENAI_API_KEY) return { provider: "openai", model: process.env.OPENAI_MODEL || "gpt-4o-mini" };
  if (process.env.ANTHROPIC_API_KEY) return { provider: "anthropic", model: process.env.ANTHROPIC_MODEL || "claude-3-5-haiku-latest" };
  if (process.env.GEMINI_API_KEY) return { provider: "gemini", model: process.env.GEMINI_MODEL || "gemini-2.0-flash" };
  if (process.env.OLLAMA_ENABLED === "true" || process.env.OLLAMA_BASE_URL) return { provider: "ollama", model: OLLAMA_MODEL };
  return { provider: "none", model: "" };
}

let cachedStatus: { at: number; value: AiStatus } | null = null;

export async function aiStatus(force = false): Promise<AiStatus> {
  if (!force && cachedStatus && Date.now() - cachedStatus.at < 30_000) return cachedStatus.value;
  const { provider, model } = configuredProvider();
  const requiredEnv = ["OLLAMA_BASE_URL + OLLAMA_MODEL", "OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GEMINI_API_KEY"];
  if (provider === "none") {
    const value: AiStatus = {
      mode: "deterministic",
      provider: "none",
      model: null,
      detail:
        "No LLM provider is configured. All agents are running their deterministic engines (rule-based extraction, weighted scoring, curated knowledge base). Set OLLAMA_BASE_URL or an LLM API key to enable natural-language enrichment.",
      requiredEnv,
    };
    cachedStatus = { at: Date.now(), value };
    return value;
  }
  // probe the configured provider
  let detail = "";
  let reachable = false;
  try {
    if (provider === "ollama") {
      const res = await fetch(`${OLLAMA_BASE}/api/tags`, { signal: AbortSignal.timeout(3000), cache: "no-store" });
      const json = (await res.json()) as { models?: { name: string }[] };
      reachable = res.ok;
      const has = json.models?.some((m) => m.name === model || m.name.startsWith(model.split(":")[0]!));
      detail = reachable
        ? has
          ? `Ollama reachable at ${OLLAMA_BASE}; model "${model}" installed.`
          : `Ollama reachable at ${OLLAMA_BASE}, but model "${model}" was not found. Run: ollama pull ${model}`
        : `Ollama at ${OLLAMA_BASE} responded with HTTP ${res.status}.`;
      if (reachable && !has) reachable = false;
    } else {
      reachable = true;
      detail = `${provider} configured with model "${model}".`;
    }
  } catch (e) {
    detail = `Provider "${provider}" is configured but unreachable: ${e instanceof Error ? e.message : "unknown error"}`;
  }
  const value: AiStatus = {
    mode: reachable ? "llm" : "deterministic",
    provider,
    model: reachable ? model : null,
    detail: reachable ? detail : `${detail} Falling back to deterministic engines.`,
    requiredEnv,
  };
  cachedStatus = { at: Date.now(), value };
  return value;
}

export type LlmResult<T> = { data: T | null; provider: ProviderName; error?: string };

function extractJson(text: string): unknown {
  const trimmed = text.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(trimmed.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

/**
 * Ask the configured LLM for a JSON object matching `schema`.
 * Any transport error, timeout or schema violation yields `data: null`.
 */
export async function completeJson<T>(opts: {
  system: string;
  prompt: string;
  schema: ZodType<T>;
  maxTokens?: number;
}): Promise<LlmResult<T>> {
  const status = await aiStatus();
  if (status.mode !== "llm" || !status.model) return { data: null, provider: status.provider, error: "no_llm" };
  const { provider, model } = { provider: status.provider, model: status.model };
  const maxTokens = opts.maxTokens ?? 1200;

  try {
    let raw = "";
    if (provider === "openai") {
      const res = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
        body: JSON.stringify({
          model,
          messages: [
            { role: "system", content: opts.system },
            { role: "user", content: opts.prompt },
          ],
          response_format: { type: "json_object" },
          max_tokens: maxTokens,
        }),
        signal: AbortSignal.timeout(25_000),
      });
      if (!res.ok) return { data: null, provider, error: `openai_http_${res.status}` };
      const json = (await res.json()) as { choices?: { message?: { content?: string } }[] };
      raw = json.choices?.[0]?.message?.content ?? "";
    } else if (provider === "anthropic") {
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": process.env.ANTHROPIC_API_KEY ?? "",
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model,
          max_tokens: maxTokens,
          system: `${opts.system}\nReturn ONLY a JSON object. No prose, no markdown fences.`,
          messages: [{ role: "user", content: opts.prompt }],
        }),
        signal: AbortSignal.timeout(25_000),
      });
      if (!res.ok) return { data: null, provider, error: `anthropic_http_${res.status}` };
      const json = (await res.json()) as { content?: { text?: string }[] };
      raw = json.content?.map((c) => c.text ?? "").join("") ?? "";
    } else if (provider === "gemini") {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(process.env.GEMINI_API_KEY ?? "")}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: opts.system }] },
            contents: [{ role: "user", parts: [{ text: opts.prompt }] }],
            generationConfig: { responseMimeType: "application/json", maxOutputTokens: maxTokens },
          }),
          signal: AbortSignal.timeout(25_000),
        },
      );
      if (!res.ok) return { data: null, provider, error: `gemini_http_${res.status}` };
      const json = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
      raw = json.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
    } else {
      const res = await fetch(`${OLLAMA_BASE}/api/chat`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model,
          stream: false,
          format: "json",
          messages: [
            { role: "system", content: opts.system },
            { role: "user", content: opts.prompt },
          ],
          options: { temperature: 0.2, num_predict: maxTokens },
        }),
        signal: AbortSignal.timeout(40_000),
      });
      if (!res.ok) return { data: null, provider, error: `ollama_http_${res.status}` };
      const json = (await res.json()) as { message?: { content?: string } };
      raw = json.message?.content ?? "";
    }

    const parsed = extractJson(raw);
    if (parsed === null) return { data: null, provider, error: "invalid_json" };
    const safe = opts.schema.safeParse(parsed);
    if (!safe.success) return { data: null, provider, error: "schema_mismatch" };
    return { data: safe.data, provider };
  } catch (e) {
    return { data: null, provider, error: e instanceof Error ? e.message.slice(0, 120) : "llm_error" };
  }
}

/** Free-text completion used by the chat assistant. Returns null when unavailable. */
export async function completeText(opts: { system: string; prompt: string; maxTokens?: number }): Promise<{ text: string | null; provider: ProviderName }> {
  const status = await aiStatus();
  if (status.mode !== "llm" || !status.model) return { text: null, provider: status.provider };
  const { provider, model } = { provider: status.provider, model: status.model };
  try {
    if (provider === "openai") {
      const res = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
        body: JSON.stringify({
          model,
          messages: [
            { role: "system", content: opts.system },
            { role: "user", content: opts.prompt },
          ],
          max_tokens: opts.maxTokens ?? 700,
        }),
        signal: AbortSignal.timeout(25_000),
      });
      if (!res.ok) return { text: null, provider };
      const json = (await res.json()) as { choices?: { message?: { content?: string } }[] };
      return { text: json.choices?.[0]?.message?.content?.trim() ?? null, provider };
    }
    if (provider === "anthropic") {
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": process.env.ANTHROPIC_API_KEY ?? "", "anthropic-version": "2023-06-01" },
        body: JSON.stringify({ model, max_tokens: opts.maxTokens ?? 700, system: opts.system, messages: [{ role: "user", content: opts.prompt }] }),
        signal: AbortSignal.timeout(25_000),
      });
      if (!res.ok) return { text: null, provider };
      const json = (await res.json()) as { content?: { text?: string }[] };
      return { text: json.content?.map((c) => c.text ?? "").join("").trim() || null, provider };
    }
    if (provider === "gemini") {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(process.env.GEMINI_API_KEY ?? "")}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ systemInstruction: { parts: [{ text: opts.system }] }, contents: [{ role: "user", parts: [{ text: opts.prompt }] }] }),
          signal: AbortSignal.timeout(25_000),
        },
      );
      if (!res.ok) return { text: null, provider };
      const json = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
      return { text: json.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("").trim() || null, provider };
    }
    const res = await fetch(`${OLLAMA_BASE}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model,
        stream: false,
        messages: [
          { role: "system", content: opts.system },
          { role: "user", content: opts.prompt },
        ],
        options: { temperature: 0.3, num_predict: opts.maxTokens ?? 700 },
      }),
      signal: AbortSignal.timeout(45_000),
    });
    if (!res.ok) return { text: null, provider };
    const json = (await res.json()) as { message?: { content?: string } };
    return { text: json.message?.content?.trim() ?? null, provider };
  } catch {
    return { text: null, provider };
  }
}

/** Optional Vision OCR for scanned PDFs when GEMINI_API_KEY is configured. */
export async function extractPdfTextWithVision(pdfBuffer: Buffer): Promise<string | null> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  const model = process.env.GEMINI_MODEL || "gemini-2.0-flash";
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          contents: [
            {
              role: "user",
              parts: [
                {
                  text: "Transcribe every legible word from this resume PDF verbatim as plain text preserving section headings and line breaks. Output only the extracted text, never invent details.",
                },
                {
                  inlineData: {
                    mimeType: "application/pdf",
                    data: pdfBuffer.toString("base64"),
                  },
                },
              ],
            },
          ],
          generationConfig: { temperature: 0, maxOutputTokens: 4000 },
        }),
        signal: AbortSignal.timeout(30_000),
      },
    );
    if (!res.ok) return null;
    const json = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
    const text = json.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("\n").trim();
    return text || null;
  } catch {
    return null;
  }
}
