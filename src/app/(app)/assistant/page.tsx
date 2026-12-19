"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, Bot, Send, Sparkles, UserRound, Wrench } from "lucide-react";
import { Badge, Button, Card, ErrorState, PageHeader, Skeleton, Textarea } from "@/components/ui";
import { api, cx, fmtRelative, useApi } from "@/lib/client";
import { safeHttpUrl, safeInternalPath } from "@/lib/url";

type CardItem = { kind: string; title: string; subtitle?: string; href?: string; externalUrl?: string };
type Message = { id: number | string; role: string; content: string; cards: CardItem[] | null; createdAt: string; meta?: { tools?: string[]; provider?: string } };
type History = { messages: (Message & { cards: CardItem[] })[]; ai: { mode: "llm" | "deterministic"; provider: string; model: string | null; detail: string } };

const PROMPTS = [
  "Find Java internships in Hyderabad",
  "Which internships match my profile?",
  "Show remote internships with a stipend",
  "What skills am I missing?",
  "Prepare a cover letter",
  "Show opportunities closing this week",
];

export default function AssistantPage() {
  const { data, error, loading, refetch } = useApi<History>("/api/ai/career/chat");
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [lastTools, setLastTools] = useState<string[]>([]);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (data?.messages) setMessages(data.messages);
  }, [data]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, sending]);

  async function send(text: string) {
    const question = text.trim();
    if (!question || sending) return;
    setSending(true);
    setInput("");
    setMessages((m) => [...m, { id: `local-${Date.now()}`, role: "user", content: question, cards: [], createdAt: new Date().toISOString() }]);
    try {
      const res = await api.post<{ reply: string; cards: CardItem[]; tools: string[]; engine: string; provider: string }>("/api/ai/career/chat", { message: question });
      setMessages((m) => [...m, { id: `reply-${Date.now()}`, role: "assistant", content: res.reply, cards: res.cards, createdAt: new Date().toISOString(), meta: { tools: res.tools } }]);
      setLastTools(res.tools);
    } catch (e) {
      setMessages((m) => [...m, { id: `err-${Date.now()}`, role: "assistant", content: e instanceof Error ? e.message : "The assistant could not answer that.", cards: [], createdAt: new Date().toISOString() }]);
    } finally {
      setSending(false);
      refetch();
    }
  }

  return (
    <div>
      <PageHeader
        title="AI Career Assistant"
        subtitle="The assistant calls controlled tools that read your own profile and the discovered listings. It cannot see other students' data and does not invent opportunities."
      />

      <div className="mb-4 flex flex-wrap gap-2">
        {PROMPTS.map((p) => (
          <button key={p} onClick={() => send(p)} disabled={sending} className="rounded-full border border-line bg-white px-3 py-1.5 text-[12.5px] text-slate-600 transition-colors hover:border-brand hover:text-brand disabled:opacity-50">
            {p}
          </button>
        ))}
      </div>

      {error ? <ErrorState message={error.error} onRetry={refetch} /> : null}

      <Card className="flex flex-col">
        <div className="cp-scroll max-h-[56vh] min-h-[320px] space-y-4 overflow-y-auto pr-1">
          {loading && messages.length === 0 ? <Skeleton lines={6} /> : null}
          {messages.length === 0 && !loading ? (
            <div className="flex flex-col items-center gap-2 py-10 text-center">
              <span className="grid h-11 w-11 place-items-center rounded-2xl bg-indigo-50 text-brand">
                <Sparkles size={20} />
              </span>
              <h3 className="text-sm font-semibold text-ink">Ask about your career data</h3>
              <p className="max-w-md text-[13px] leading-relaxed text-muted">Try one of the suggestions above. Every listing the assistant returns is a real record from your account with a link to the original posting.</p>
            </div>
          ) : null}

          {messages.map((m) => (
            <div key={m.id} className={cx("flex gap-3", m.role === "user" ? "justify-end" : "justify-start")}>
              {m.role !== "user" ? (
                <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-indigo-50 text-brand">
                  <Bot size={16} />
                </span>
              ) : null}
              <div className={cx("max-w-[86%] space-y-2.5", m.role === "user" ? "items-end" : "")}>
                <div className={cx("rounded-2xl px-4 py-3 text-[13.5px] leading-relaxed", m.role === "user" ? "bg-brand text-white" : "border border-line bg-surface-2 text-slate-700")}>
                  <p className="cp-prose">{m.content}</p>
                </div>
                {m.meta?.tools?.length ? (
                  <p className="flex items-center gap-1.5 text-[11.5px] text-muted">
                    <Wrench size={12} /> tools: {m.meta.tools.join(", ")}
                  </p>
                ) : null}
                {(m.cards ?? []).length > 0 ? (
                  <div className="space-y-2">
                    {(m.cards ?? []).map((c, i) => (
                      <div key={i} className="rounded-xl border border-line bg-white px-3.5 py-2.5">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-[13px] font-medium leading-snug text-ink">{c.title}</p>
                            {c.subtitle ? <p className="mt-0.5 text-[12px] leading-snug text-muted">{c.subtitle}</p> : null}
                          </div>
                          <div className="flex shrink-0 gap-2">
                            {c.href ? (
                              <Link href={safeInternalPath(c.href, "/recommended")} className="text-[12px] font-medium text-brand hover:underline">
                                Details
                              </Link>
                            ) : null}
                            {safeHttpUrl(c.externalUrl) ? (
                              <a href={safeHttpUrl(c.externalUrl)!} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1 text-[12px] font-medium text-brand hover:underline">
                                Original <ArrowUpRight size={12} />
                              </a>
                            ) : null}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : null}
                {m.role === "assistant" ? <p className="text-[11.5px] text-slate-400">{fmtRelative(m.createdAt)}</p> : null}
              </div>
              {m.role === "user" ? (
                <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-slate-100 text-slate-500">
                  <UserRound size={16} />
                </span>
              ) : null}
            </div>
          ))}
          {sending ? (
            <div className="flex items-center gap-2 text-[12.5px] text-muted">
              <span className="flex gap-1">
                <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-brand" />
                <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-brand" style={{ animationDelay: "120ms" }} />
                <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-brand" style={{ animationDelay: "240ms" }} />
              </span>
              Checking your profile and live listings…
            </div>
          ) : null}
          <div ref={bottomRef} />
        </div>

        <form
          className="mt-4 flex items-end gap-2 border-t border-line pt-4"
          onSubmit={(e) => {
            e.preventDefault();
            void send(input);
          }}
        >
          <Textarea value={input} onChange={(e) => setInput(e.target.value)} placeholder="Ask: find remote internships with a stipend, why does this role match me, what skills am I missing…" className="min-h-[52px] flex-1 resize-none" onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void send(input);
            }
          }} />
          <Button type="submit" loading={sending} icon={<Send size={16} />}>
            Send
          </Button>
        </form>
        <p className="mt-2 text-[11.5px] leading-relaxed text-muted">
          {data?.ai.mode === "llm"
            ? `Answers are phrased by ${data.ai.provider} (${data.ai.model}) from tool output produced by deterministic code.`
            : "No LLM provider is configured, so answers are assembled deterministically from your data. The assistant still answers every supported question."}
        </p>
        {lastTools.length > 0 ? <Badge tone="neutral" className="mt-2">Last tools: {lastTools.join(", ")}</Badge> : null}
      </Card>
    </div>
  );
}
