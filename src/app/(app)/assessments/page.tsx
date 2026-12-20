"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, CheckCircle2, ClipboardCheck, Clock, Flag, Play, RotateCcw, Sparkles, Trash2, XCircle } from "lucide-react";
import { Badge, Button, Card, CardTitle, EmptyState, ErrorState, PageHeader, ScoreRing, Skeleton, Stat, useToast } from "@/components/ui";
import { api, cx, fmtDate, fmtRelative, useApi } from "@/lib/client";
import type {
  AssessmentCategory,
  AssessmentCategoryMeta,
  AssessmentDifficulty,
  GradedQuestionResult,
  PublicAssessmentQuestion,
  TopicStat,
} from "@/lib/assessments";

type AttemptSummary = {
  id: number;
  category: AssessmentCategory;
  difficulty: AssessmentDifficulty;
  title: string;
  status: string;
  totalQuestions: number;
  durationMinutes: number;
  correctCount: number;
  score: number;
  topicStats: TopicStat[];
  startedAt: string;
  completedAt: string | null;
};

type ListResponse = {
  categories: AssessmentCategoryMeta[];
  stats: { totalCompleted: number; avgScore: number | null };
  history: AttemptSummary[];
};

type ActiveAttempt = {
  id: number;
  title: string;
  category: AssessmentCategory;
  difficulty: AssessmentDifficulty;
  durationMinutes: number;
  initialRemainingSeconds: number | null;
  questions: PublicAssessmentQuestion[];
};

type GradedReview = {
  attemptId: number;
  title: string;
  score: number;
  correctCount: number;
  totalQuestions: number;
  topicStats: TopicStat[];
  weakTopics: TopicStat[];
  results: GradedQuestionResult[];
};

const PRESETS: { label: string; desc: string; category: AssessmentCategory; difficulty: AssessmentDifficulty; count: 5 | 10 | 15 | 20; durationMinutes: number }[] = [
  { label: "Quick 5-Min Aptitude", desc: "5 Quantitative & Logical MCQs", category: "quant", difficulty: "mixed", count: 5, durationMinutes: 5 },
  { label: "Coding & DSA Sprint", desc: "10 Complexity, DSA & Output Qs", category: "coding", difficulty: "mixed", count: 10, durationMinutes: 15 },
  { label: "Core CS & SQL Check", desc: "10 DBMS, OS, CN & OOP Qs", category: "core_cs", difficulty: "mixed", count: 10, durationMinutes: 12 },
  { label: "Full Placement Mock", desc: "15 Mixed Aptitude + Coding + CS", category: "mixed", difficulty: "mixed", count: 15, durationMinutes: 20 },
];

export default function AssessmentsPage() {
  const { push } = useToast();
  const { data, error, loading, refetch } = useApi<ListResponse>("/api/assessments");

  const [category, setCategory] = useState<AssessmentCategory>("mixed");
  const [difficulty, setDifficulty] = useState<AssessmentDifficulty>("mixed");
  const [count, setCount] = useState<5 | 10 | 15 | 20>(10);
  const [durationMinutes, setDurationMinutes] = useState<number>(15);

  const [busy, setBusy] = useState<string | null>(null);
  const [active, setActive] = useState<ActiveAttempt | null>(null);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [flagged, setFlagged] = useState<Record<string, boolean>>({});
  const [currentIdx, setCurrentIdx] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const [review, setReview] = useState<GradedReview | null>(null);

  const answersRef = useRef(answers);
  const activeIdRef = useRef<number | null>(active?.id ?? null);
  const patchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    answersRef.current = answers;
    activeIdRef.current = active?.id ?? null;
  }, [answers, active]);

  useEffect(() => {
    return () => {
      if (patchTimerRef.current) clearTimeout(patchTimerRef.current);
    };
  }, []);

  function updateAnswerDraft(attemptId: number, updater: (prev: Record<string, number>) => Record<string, number>) {
    setAnswers((prev) => {
      const next = updater(prev);
      if (patchTimerRef.current) clearTimeout(patchTimerRef.current);
      patchTimerRef.current = setTimeout(() => {
        void api.patch(`/api/assessments/${attemptId}`, { answers: next }).catch(() => undefined);
      }, 350);
      return next;
    });
  }

  async function startGeneratedTest(opts: { category: AssessmentCategory; difficulty: AssessmentDifficulty; count: 5 | 10 | 15 | 20; durationMinutes: number }) {
    setBusy("generate");
    setReview(null);
    if (patchTimerRef.current) clearTimeout(patchTimerRef.current);
    try {
      const res = await api.post<{
        attempt: { id: number; title: string; category: AssessmentCategory; difficulty: AssessmentDifficulty; durationMinutes: number };
        questions: PublicAssessmentQuestion[];
      }>("/api/assessments/generate", opts);
      const initialRemainingSeconds = res.attempt.durationMinutes > 0 ? res.attempt.durationMinutes * 60 : null;
      setActive({ ...res.attempt, initialRemainingSeconds, questions: res.questions });
      setAnswers({});
      setFlagged({});
      setCurrentIdx(0);
      setSecondsLeft(initialRemainingSeconds);
      refetch();
    } catch (e) {
      push(e instanceof Error ? e.message : "Could not generate test.", "error");
    } finally {
      setBusy(null);
    }
  }

  const submitActiveTest = useCallback(
    async (reason: "manual" | "timeout" = "manual") => {
      const attemptId = activeIdRef.current;
      if (!attemptId) return;
      if (patchTimerRef.current) clearTimeout(patchTimerRef.current);
      setBusy("submit");
      try {
        const res = await api.post<{
          attemptId: number;
          title: string;
          graded: {
            score: number;
            correctCount: number;
            totalQuestions: number;
            topicStats: TopicStat[];
            weakTopics: TopicStat[];
            results: GradedQuestionResult[];
          };
        }>(`/api/assessments/${attemptId}/submit`, { answers: answersRef.current });
        setActive(null);
        setSecondsLeft(null);
        setReview({ attemptId: res.attemptId, title: res.title, ...res.graded });
        push(
          reason === "timeout"
            ? `Time is up — test auto-submitted (${res.graded.score}%).`
            : `Test graded: ${res.graded.correctCount}/${res.graded.totalQuestions} correct (${res.graded.score}%).`,
          res.graded.score >= 70 ? "success" : "info",
        );
        refetch();
      } catch (e) {
        push(e instanceof Error ? e.message : "Could not submit test.", "error");
      } finally {
        setBusy(null);
      }
    },
    [push, refetch],
  );

  useEffect(() => {
    const initialRemaining = active?.initialRemainingSeconds ?? null;
    if (!active || initialRemaining === null) return;
    const endAt = Date.now() + initialRemaining * 1000;
    const timer = setInterval(() => {
      const rem = Math.max(0, Math.ceil((endAt - Date.now()) / 1000));
      setSecondsLeft(rem);
      if (rem <= 0) {
        clearInterval(timer);
        void submitActiveTest("timeout");
      }
    }, 500);
    return () => clearInterval(timer);
  }, [active, submitActiveTest]);

  async function openAttempt(id: number) {
    setBusy(`open-${id}`);
    if (patchTimerRef.current) clearTimeout(patchTimerRef.current);
    try {
      const res = await api.get<{
        attempt: { id: number; title: string; category: AssessmentCategory; difficulty: AssessmentDifficulty; status: string; durationMinutes: number; remainingSeconds?: number | null };
        questions?: PublicAssessmentQuestion[];
        savedAnswers?: Record<string, number>;
        graded?: Omit<GradedReview, "attemptId" | "title">;
      }>(`/api/assessments/${id}`);
      if (res.attempt.status === "completed" && res.graded) {
        setActive(null);
        setReview({ attemptId: res.attempt.id, title: res.attempt.title, ...res.graded });
      } else if (res.questions) {
        setReview(null);
        const initialRemainingSeconds = res.attempt.remainingSeconds ?? (res.attempt.durationMinutes > 0 ? res.attempt.durationMinutes * 60 : null);
        setActive({ ...res.attempt, initialRemainingSeconds, questions: res.questions });
        setAnswers(res.savedAnswers ?? {});
        setFlagged({});
        setCurrentIdx(0);
        setSecondsLeft(initialRemainingSeconds);
      }
    } catch (e) {
      push(e instanceof Error ? e.message : "Could not load test.", "error");
    } finally {
      setBusy(null);
    }
  }

  async function deleteAttempt(id: number) {
    setBusy(`del-${id}`);
    try {
      await api.del(`/api/assessments/${id}`);
      if (review?.attemptId === id) setReview(null);
      push("Test attempt removed.", "info");
      refetch();
    } catch (e) {
      push(e instanceof Error ? e.message : "Could not delete attempt.", "error");
    } finally {
      setBusy(null);
    }
  }

  const formatTimer = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  };

  /* -------------------- Active Test Runner -------------------- */
  if (active) {
    const q = active.questions[currentIdx]!;
    const answeredCount = Object.keys(answers).length;
    const selected = answers[q.id];
    return (
      <div className="space-y-5">
        <PageHeader
          title={active.title}
          subtitle={`Question ${currentIdx + 1} of ${active.questions.length} · ${answeredCount} answered`}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              {secondsLeft !== null ? (
                <Badge tone={secondsLeft < 60 ? "danger" : "brand"} className="px-3 py-1 text-[13px]">
                  <Clock size={14} /> {formatTimer(secondsLeft)}
                </Badge>
              ) : (
                <Badge tone="neutral" className="px-3 py-1 text-[12.5px]">Untimed</Badge>
              )}
              <Button loading={busy === "submit"} onClick={() => submitActiveTest("manual")} icon={<CheckCircle2 size={15} />}>
                Submit test
              </Button>
            </div>
          }
        />

        <div className="grid gap-5 lg:grid-cols-[1.6fr_0.9fr]">
          <Card>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="brand">{q.topic}</Badge>
                <Badge tone={q.difficulty === "hard" ? "danger" : q.difficulty === "medium" ? "warning" : "success"}>{q.difficulty}</Badge>
              </div>
              <button
                type="button"
                onClick={() => setFlagged((prev) => ({ ...prev, [q.id]: !prev[q.id] }))}
                className={cx(
                  "inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[12px] font-medium transition-colors",
                  flagged[q.id] ? "border-amber-300 bg-amber-50 text-amber-800" : "border-line text-slate-600 hover:bg-surface-2",
                )}
              >
                <Flag size={12} /> {flagged[q.id] ? "Flagged" : "Flag"}
              </button>
            </div>

            <h2 className="whitespace-pre-line text-[15.5px] font-medium leading-relaxed text-ink">{q.prompt}</h2>

            {q.code ? (
              <pre className="cp-scroll mt-3 overflow-x-auto rounded-xl border border-slate-200 bg-slate-900 p-4 font-mono text-[13px] leading-relaxed text-slate-100">
                <code>{q.code}</code>
              </pre>
            ) : null}

            <div className="mt-4 space-y-2.5">
              {q.options.map((opt, idx) => {
                const isChosen = selected === idx;
                const letter = String.fromCharCode(65 + idx);
                return (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => updateAnswerDraft(active.id, (prev) => ({ ...prev, [q.id]: idx }))}
                    className={cx(
                      "flex w-full items-start gap-3 rounded-xl border px-3.5 py-3 text-left text-[13.5px] transition-colors",
                      isChosen ? "border-brand bg-indigo-50/70 font-medium text-ink" : "border-line bg-white text-slate-700 hover:bg-surface-2",
                    )}
                  >
                    <span
                      className={cx(
                        "grid h-6 w-6 shrink-0 place-items-center rounded-md text-[12px] font-semibold",
                        isChosen ? "bg-brand text-white" : "bg-slate-100 text-slate-600",
                      )}
                    >
                      {letter}
                    </span>
                    <span className="pt-0.5 leading-snug">{opt}</span>
                  </button>
                );
              })}
            </div>

            <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-4">
              <div className="flex gap-2">
                <Button variant="secondary" size="sm" icon={<ArrowLeft size={14} />} disabled={currentIdx === 0} onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}>
                  Previous
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={selected === undefined}
                  onClick={() =>
                    updateAnswerDraft(active.id, (prev) => {
                      const next = { ...prev };
                      delete next[q.id];
                      return next;
                    })
                  }
                >
                  Clear choice
                </Button>
              </div>
              {currentIdx < active.questions.length - 1 ? (
                <Button size="sm" icon={<ArrowRight size={14} />} onClick={() => setCurrentIdx((i) => Math.min(active.questions.length - 1, i + 1))}>
                  Next
                </Button>
              ) : (
                <Button size="sm" loading={busy === "submit"} onClick={() => submitActiveTest("manual")} icon={<CheckCircle2 size={14} />}>
                  Finish &amp; grade
                </Button>
              )}
            </div>
          </Card>

          <Card>
            <CardTitle title="Question palette" subtitle="Jump cleanly to any question." />
            <div className="grid grid-cols-5 gap-2">
              {active.questions.map((item, idx) => {
                const isAnswered = answers[item.id] !== undefined;
                const isFlagged = flagged[item.id];
                const isCurrent = idx === currentIdx;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setCurrentIdx(idx)}
                    className={cx(
                      "rounded-lg border py-2 text-[12.5px] font-semibold transition-colors",
                      isCurrent && "ring-2 ring-brand ring-offset-1",
                      isFlagged
                        ? "border-amber-300 bg-amber-50 text-amber-800"
                        : isAnswered
                          ? "border-brand bg-brand text-white"
                          : "border-line bg-surface-2 text-slate-700 hover:bg-slate-100",
                    )}
                  >
                    {idx + 1}
                  </button>
                );
              })}
            </div>
            <div className="mt-4 space-y-1.5 text-[12px] text-muted">
              <p>Answered: {answeredCount} / {active.questions.length}</p>
              <p>Unanswered: {active.questions.length - answeredCount}</p>
              <p>Flagged: {Object.values(flagged).filter(Boolean).length}</p>
            </div>
          </Card>
        </div>
      </div>
    );
  }

  /* -------------------- Graded Review -------------------- */
  if (review) {
    return (
      <div className="space-y-5">
        <PageHeader
          title={`Results · ${review.title}`}
          subtitle="Review every answer and step-by-step explanation below."
          actions={
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" icon={<ArrowLeft size={15} />} onClick={() => setReview(null)}>
                Back to generator
              </Button>
              <Button icon={<RotateCcw size={15} />} loading={busy === "generate"} onClick={() => startGeneratedTest({ category, difficulty, count, durationMinutes })}>
                Generate fresh test
              </Button>
            </div>
          }
        />

        <div className="grid gap-5 lg:grid-cols-[1fr_1.4fr]">
          <Card>
            <div className="flex items-center gap-4">
              <ScoreRing value={review.score} size={76} />
              <div>
                <p className="text-lg font-semibold text-ink">
                  {review.correctCount} / {review.totalQuestions} correct
                </p>
                <p className="text-[13px] text-muted">
                  {review.score >= 80 ? "Strong placement readiness in this set." : review.score >= 55 ? "Good foundation — review missed topics below." : "Needs practice — focus on weak topics first."}
                </p>
              </div>
            </div>
            {review.weakTopics.length > 0 ? (
              <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50/70 p-3.5">
                <p className="text-[12.5px] font-semibold text-amber-900">Focus areas (&lt; 70%)</p>
                <p className="mt-1 text-[12.5px] text-amber-800">{review.weakTopics.map((t) => `${t.topic} (${t.accuracy}%)`).join(" · ")}</p>
                <div className="mt-2.5 flex flex-wrap gap-2 text-[12px]">
                  <Link href="/skills" className="font-medium text-brand hover:underline">Open Skill Gap Analyzer</Link>
                  <Link href="/roadmap" className="font-medium text-brand hover:underline">Open Learning Roadmap</Link>
                </div>
              </div>
            ) : null}
          </Card>

          <Card>
            <CardTitle title="Topic accuracy breakdown" />
            <div className="space-y-2.5">
              {review.topicStats.map((t) => (
                <div key={t.topic}>
                  <div className="mb-1 flex items-center justify-between text-[12.5px]">
                    <span className="font-medium text-ink">{t.topic}</span>
                    <span className="text-muted">
                      {t.correct}/{t.total} ({t.accuracy}%)
                    </span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-slate-100">
                    <div className={cx("h-full rounded-full", t.accuracy >= 70 ? "bg-emerald-500" : t.accuracy >= 40 ? "bg-amber-500" : "bg-red-500")} style={{ width: `${t.accuracy}%` }} />
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </div>

        <div className="space-y-3">
          {review.results.map((r, i) => (
            <Card key={r.id}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[13px] font-semibold text-ink">Q{i + 1}.</span>
                  <Badge tone="brand">{r.topic}</Badge>
                  <Badge tone={r.isCorrect ? "success" : "danger"}>
                    {r.isCorrect ? <><CheckCircle2 size={12} /> Correct</> : <><XCircle size={12} /> {r.selectedIndex === null ? "Skipped" : "Incorrect"}</>}
                  </Badge>
                </div>
                <span className="text-[12px] capitalize text-muted">{r.difficulty}</span>
              </div>
              <p className="mt-2 whitespace-pre-line text-[14px] font-medium text-ink">{r.prompt}</p>
              {r.code ? (
                <pre className="cp-scroll mt-2 overflow-x-auto rounded-xl border border-slate-200 bg-slate-900 p-3 font-mono text-[12.5px] text-slate-100">
                  <code>{r.code}</code>
                </pre>
              ) : null}
              <ul className="mt-3 grid gap-2 sm:grid-cols-2">
                {r.options.map((opt, idx) => {
                  const isCorrectOpt = idx === r.correctIndex;
                  const isSelectedWrong = idx === r.selectedIndex && !isCorrectOpt;
                  return (
                    <li
                      key={idx}
                      className={cx(
                        "rounded-xl border px-3 py-2 text-[13px]",
                        isCorrectOpt
                          ? "border-emerald-300 bg-emerald-50 font-medium text-emerald-900"
                          : isSelectedWrong
                            ? "border-red-300 bg-red-50 text-red-900"
                            : "border-line bg-surface-2 text-slate-600",
                      )}
                    >
                      <span className="mr-1.5 font-semibold">{String.fromCharCode(65 + idx)}.</span>
                      {opt}
                    </li>
                  );
                })}
              </ul>
              <p className="mt-3 rounded-xl bg-surface-2 px-3.5 py-2.5 text-[12.5px] leading-relaxed text-slate-700">
                <span className="font-semibold text-ink">Explanation: </span>
                {r.explanation}
              </p>
            </Card>
          ))}
        </div>
      </div>
    );
  }

  /* -------------------- Generator + History View -------------------- */
  const categories = data?.categories ?? [];
  return (
    <div className="space-y-5">
      <PageHeader
        title="Aptitude & Mock Tests"
        subtitle="Generate randomized Quantitative Aptitude, Logical Reasoning, Coding & DSA, or Core CS tests instantly — graded with step-by-step explanations."
      />

      {error ? <ErrorState message={error.error} onRetry={refetch} /> : null}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {PRESETS.map((p) => (
          <button
            key={p.label}
            type="button"
            disabled={busy === "generate"}
            onClick={() => startGeneratedTest(p)}
            className="rounded-2xl border border-line bg-white p-4 text-left shadow-sm transition-colors hover:border-brand hover:bg-indigo-50/40 disabled:opacity-60"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13.5px] font-semibold text-ink">{p.label}</span>
              <Play size={14} className="shrink-0 text-brand" />
            </div>
            <p className="mt-1 text-[12px] text-muted">{p.desc}</p>
          </button>
        ))}
      </div>

      <div className="grid gap-5 lg:grid-cols-[1.35fr_1fr]">
        <Card>
          <CardTitle title="Custom test generator" subtitle="Pick topic, difficulty, length, and optional countdown timer." />
          <div className="space-y-4">
            <div>
              <p className="mb-2 text-[13px] font-medium text-ink">Section / Topic</p>
              <div className="grid gap-2 sm:grid-cols-2">
                {categories.map((c) => {
                  const selected = category === c.id;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        setCategory(c.id);
                        setDurationMinutes(c.defaultMinutes);
                      }}
                      className={cx(
                        "rounded-xl border px-3.5 py-2.5 text-left transition-colors",
                        selected ? "border-brand bg-indigo-50/70" : "border-line bg-white hover:bg-surface-2",
                      )}
                    >
                      <span className="block text-[13px] font-semibold text-ink">{c.label}</span>
                      <span className="mt-0.5 block text-[11.5px] leading-snug text-muted">{c.subtitle}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <p className="mb-1.5 text-[13px] font-medium text-ink">Difficulty</p>
                <div className="flex flex-wrap gap-1.5">
                  {(["mixed", "easy", "medium", "hard"] as AssessmentDifficulty[]).map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setDifficulty(d)}
                      className={cx(
                        "rounded-full px-3 py-1 text-[12px] font-medium capitalize",
                        difficulty === d ? "bg-brand text-white" : "border border-line text-slate-600 hover:bg-surface-2",
                      )}
                    >
                      {d}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <p className="mb-1.5 text-[13px] font-medium text-ink">Questions</p>
                <div className="flex flex-wrap gap-1.5">
                  {([5, 10, 15, 20] as const).map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setCount(n)}
                      className={cx(
                        "rounded-full px-3 py-1 text-[12px] font-medium",
                        count === n ? "bg-brand text-white" : "border border-line text-slate-600 hover:bg-surface-2",
                      )}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <p className="mb-1.5 text-[13px] font-medium text-ink">Timer</p>
                <div className="flex flex-wrap gap-1.5">
                  {[0, 10, 15, 20, 30].map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setDurationMinutes(m)}
                      className={cx(
                        "rounded-full px-2.5 py-1 text-[12px] font-medium",
                        durationMinutes === m ? "bg-brand text-white" : "border border-line text-slate-600 hover:bg-surface-2",
                      )}
                    >
                      {m === 0 ? "Untimed" : `${m}m`}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="pt-2">
              <Button loading={busy === "generate"} icon={<Sparkles size={16} />} onClick={() => startGeneratedTest({ category, difficulty, count, durationMinutes })}>
                Generate &amp; Start Test
              </Button>
            </div>
          </div>
        </Card>

        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <Stat label="Tests completed" value={data?.stats.totalCompleted ?? 0} icon={<ClipboardCheck size={17} />} />
            <Stat label="Average score" value={data?.stats.avgScore !== null && data?.stats.avgScore !== undefined ? `${data.stats.avgScore}%` : "—"} icon={<Sparkles size={17} />} tone="violet" />
          </div>

          <Card>
            <CardTitle title="Recent attempts" subtitle="Resume unfinished tests or review detailed explanations." />
            {loading && !data ? <Skeleton lines={4} /> : null}
            {!loading && (data?.history.length ?? 0) === 0 ? (
              <EmptyState icon={<ClipboardCheck size={18} />} title="No tests attempted yet" message="Pick a quick preset above or generate a custom test to benchmark your speed and accuracy." />
            ) : (
              <ul className="space-y-2.5">
                {(data?.history ?? []).map((h) => (
                  <li key={h.id} className="rounded-xl border border-line px-3.5 py-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-[13px] font-medium text-ink">{h.title}</p>
                        <p className="text-[11.5px] text-muted">
                          {h.status === "completed" ? `${h.correctCount}/${h.totalQuestions} correct · ${fmtDate(h.completedAt ?? h.startedAt, true)}` : `In progress · started ${fmtRelative(h.startedAt)}`}
                        </p>
                      </div>
                      <Badge tone={h.status === "completed" ? (h.score >= 70 ? "success" : "warning") : "brand"}>
                        {h.status === "completed" ? `${h.score}%` : "open"}
                      </Badge>
                    </div>
                    <div className="mt-2 flex items-center gap-3 text-[12px]">
                      <button type="button" onClick={() => openAttempt(h.id)} disabled={busy === `open-${h.id}`} className="font-medium text-brand hover:underline">
                        {h.status === "completed" ? "Review solutions" : "Resume test"}
                      </button>
                      <button type="button" onClick={() => deleteAttempt(h.id)} disabled={busy === `del-${h.id}`} className="inline-flex items-center gap-1 font-medium text-red-600 hover:underline">
                        <Trash2 size={11} /> Remove
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
