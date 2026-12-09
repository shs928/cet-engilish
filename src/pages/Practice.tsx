import { useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { ArrowRight, Shuffle, Target } from "@phosphor-icons/react";
import type { AttemptRow } from "@/lib/db";
import { answeredCount, attemptKey, paperPath } from "@/lib/attempts";
import { EXAMS, isIeltsExam, kindName, type PaperIndexItem, type SectionIndexItem, type SectionKind } from "@/lib/papers";
import { KINDS, MIN_ANSWERS, pct, spentText, useAttemptItems, useKindStats, usePaperIndex } from "@/lib/insights";
import { setSetting, useSettings } from "@/lib/settings";
import { getTargetMeta, normalizeTargetExam, resolveTargetExam } from "@/lib/targetExam";
import { cn, timeAgo } from "@/lib/utils";
import { Button, EmptyState, LoadingBlock, PageHeader, Segmented } from "@/components/ui";
import { KIND_PIXELS, PixelIcon } from "@/components/PixelIcon";
import { Bubbles, PaperGroup, PaperGroups, PaperThumb } from "@/components/paper-ui";
import { IeltsPracticeView } from "@/ielts/components/IeltsPracticeView";

const SUBJECTIVE = new Set<SectionKind>(["translation", "writing"]);
type Status = "all" | "new" | "doing" | "done";

const FILTERS: { value: Status; label: string }[] = [
  { value: "all", label: "全部" },
  { value: "new", label: "没练过" },
  { value: "doing", label: "进行中" },
  { value: "done", label: "已完成" },
];

interface Row {
  paper: PaperIndexItem;
  section: SectionIndexItem;
  attempt?: AttemptRow;
}

const statusOf = (a?: AttemptRow): Exclude<Status, "all"> => (!a ? "new" : a.submittedAt ? "done" : "doing");
const sittingName = (p: PaperIndexItem) => (p.month ? `${p.year}年${p.month}月${p.set ? ` 第${p.set}套` : ""}` : `${p.year}`);

/** 一行的状态：没练、做到哪（答题卡小泡）、交卷后的得分 */
function Status({ row }: { row: Row }) {
  const { section, attempt } = row;
  if (!attempt) return <span className="text-[13px] text-[var(--ink-500)]">还没练</span>;
  const practice = attempt.mode === "practice";
  if (attempt.submittedAt) {
    if (!attempt.total) return <span className="text-[13px] text-[var(--ink-500)]">已交卷 · {timeAgo(attempt.submittedAt)}</span>;
    const p = pct(attempt.score ?? 0, attempt.total);
    return (
      <span className="flex items-baseline gap-2 text-[13px] text-[var(--ink-500)]">
        <b className="num text-[18px] text-[var(--ink)]">{p}%</b>
        <span className="hidden lg:inline">{spentText(attempt.spentSec)}</span>
      </span>
    );
  }
  const n = answeredCount(attempt);
  return (
    <span className="flex items-center gap-2">
      <Bubbles total={section.questionCount} done={n} max={10} />
      <span className="num text-[13px] text-[var(--ink-500)]">
        {n}/{section.questionCount}
      </span>
      {practice && <span className="text-[13px] text-[var(--ink-500)]">练习</span>}
    </span>
  );
}

/** 专项训练只回答"练哪种"：像一个文具盒——每种题型一格，看练得怎么样；选中一格，下面逐篇列出。每篇只截取原卷里的那一部分，和整套模考分开计分 */
export function PracticePage() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { index, error } = usePaperIndex();
  const items = useAttemptItems(index);
  const [status, setStatus] = useState<Status>("all");
  const settings = useSettings();
  const startPath = (r: Row) => paperPath(r.paper.id, r.section.id) + (r.attempt ? "" : `?mode=${settings.practiceMode}`);

  const exam = resolveTargetExam(settings);
  const targetMeta = getTargetMeta(exam);
  const ieltsMode = isIeltsExam(exam);
  const papers = useMemo(() => (index ?? []).filter((p) => normalizeTargetExam(p.exam) === exam), [index, exam]);
  const examItems = useMemo(() => (items ?? []).filter((it) => normalizeTargetExam(it.paper.exam) === exam), [items, exam]);
  const stats = useKindStats(index ? papers : null, items ? examItems : null);
  const attemptMap = useMemo(() => new Map(examItems.filter((it) => it.section).map((it) => [it.key, it.attempt])), [examItems]);

  const rowsOf = (k: SectionKind): Row[] =>
    papers
      .flatMap((paper) => paper.sections.filter((s) => s.kind === k && !s.from).map((section) => ({ paper, section, attempt: attemptMap.get(attemptKey(paper.id, section.id)) })))
      .sort((a, b) => b.paper.year - a.paper.year || (b.paper.month ?? 0) - (a.paper.month ?? 0) || (a.paper.set ?? 0) - (b.paper.set ?? 0));
  const kinds = KINDS.filter((k) => papers.some((p) => p.sections.some((s) => s.kind === k)));
  const asked = params.get("kind") as SectionKind | null;
  const kind = asked && kinds.includes(asked) ? asked : kinds[0];
  const rows = kind ? rowsOf(kind) : [];
  const shown = rows.filter((r) => status === "all" || statusOf(r.attempt) === status);
  const years: { year: number; halves: { half: number; rows: Row[] }[] }[] = [];
  for (const r of shown) {
    const half = r.paper.month ? (r.paper.month <= 9 ? 1 : 2) : 0;
    let y = years.at(-1);
    if (y?.year !== r.paper.year) years.push((y = { year: r.paper.year, halves: [] }));
    let h = y.halves.at(-1);
    if (h?.half !== half) y.halves.push((h = { half, rows: [] }));
    h.rows.push(r);
  }
  const count = (s: Status) => (s === "all" ? rows.length : rows.filter((r) => statusOf(r.attempt) === s).length);

  const chooseKind = (k: SectionKind) => {
    setStatus("all");
    setParams({ kind: k }, { replace: true });
  };
  const pick = (k: SectionKind) => {
    const all = rowsOf(k);
    const fresh = all.filter((r) => !r.attempt);
    const rate = (r: Row) => (r.attempt?.score ?? 0) / Math.max(1, r.attempt?.total ?? 1);
    const r = fresh.length ? fresh[Math.floor(Math.random() * fresh.length)] : [...all].sort((a, b) => rate(a) - rate(b))[0];
    if (r) navigate(startPath(r));
  };

  return (
    <div>
      <PageHeader
        title="专项训练"
        desc={`当前目标：${targetMeta.name} · 按题型逐篇拆分精练，练习模式选完即判、即时查看解析。`}
      />

      {ieltsMode ? (
        <IeltsPracticeView exam={exam} />
      ) : (
        <>
          {error && <EmptyState title="试卷目录加载失败" desc={error} />}
          {!index && !error && <LoadingBlock />}
          {index && !kinds.length && <EmptyState icon={<Target className="size-[22px]" />} title={`还没有收录${EXAMS.find((e) => e.id === exam)?.name}`} desc="收录真题后，这里会按题型列出每套卷子的各个部分。" />}

          {/* 文具盒：每种题型一格——图标、名称、已练几篇、正确率（答够 5 题才显示）。选中的一格抬起来，左边一道品牌蓝 */}
          {kinds.length > 0 && (
            <div className="mb-7 grid grid-cols-2 gap-3 sm:mb-9 sm:gap-5 lg:grid-cols-3">
              {kinds.map((k) => {
                const st = stats?.find((s) => s.kind === k);
                const all = rowsOf(k);
                const practiced = all.filter((r) => r.attempt?.submittedAt).length;
                const acc = st && st.answered >= MIN_ANSWERS ? pct(st.correct, st.total) : null;
                const active = k === kind;
                return (
                  <div
                    key={k}
                    role="button"
                    tabIndex={0}
                    aria-pressed={active}
                    onClick={() => chooseKind(k)}
                    onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && chooseKind(k)}
                    className={cn(
                      "card card-press relative flex items-center gap-2 overflow-hidden p-3 sm:gap-4 sm:p-6",
                      active && "shadow-[inset_0_0_0_2px_var(--blue),var(--elev-2)]",
                    )}
                  >
                    <PixelIcon name={KIND_PIXELS[k]} size={36} />
                    <div className="min-w-0 flex-1">
                      <div className="text-[15px] leading-5 font-semibold sm:text-[18px] sm:leading-6">{kindName(k, exam)}</div>
                      <div className="mt-0.5 text-[13px] text-[var(--ink-500)]">
                        已练 <span className="num text-[var(--ink-700)]">{practiced}</span>/{all.length}
                      </div>
                    </div>
                    {!SUBJECTIVE.has(k) && acc !== null && (
                      <div className="num flex-none text-[20px] leading-8 sm:text-[28px]" title={`正确率：答对 ${st!.correct} / ${st!.total} 题（含整套模考）`}>
                        {acc}
                        <span className="text-[15px]">%</span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {kind && (
            <section>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-4">
                <div className="flex flex-wrap items-center gap-2.5 sm:gap-4">
                  <h2 className="t-h2">{kindName(kind, exam)}</h2>
                  <Button size="sm" onClick={() => pick(kind)}>
                    <Shuffle className="size-4" /> 来一篇
                  </Button>
                  <Segmented
                    label="新开一篇的模式"
                    value={settings.practiceMode}
                    onChange={(v) => setSetting("practiceMode", v)}
                    options={[
                      { value: "exam", label: "考试模式" },
                      { value: "practice", label: "练习模式" },
                    ]}
                  />
                </div>
                <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="按状态筛选">
                  {FILTERS.map(({ value, label }) => (
                    <button key={value} type="button" role="radio" aria-checked={status === value} onClick={() => setStatus(value)} className={cn("pill", status === value && "pill-on")}>
                      {label} <span className="num">{count(value)}</span>
                    </button>
                  ))}
                </div>
              </div>
              {!shown.length && <p className="py-10 text-center text-[14px] text-[var(--ink-500)]">没有符合条件的篇目</p>}
              <PaperGroups entries={years.map(({ year }) => ({ id: `y${year}`, label: year }))}>
                {years.map(({ year, halves }) => (
                  <PaperGroup key={year} id={`y${year}`} tab={year} heading={`${year} 年`} className="space-y-4">
                    {halves.map(({ half, rows }) => (
                      <div key={half}>
                        {half > 0 && <h3 className="mb-2 px-1 text-[14px] font-semibold text-[var(--ink-700)]">{half === 1 ? "上半年" : "下半年"}</h3>}
                        <div className="card divide-y divide-[var(--line-soft)] p-1.5">
                          {rows.map((row) => {
                            const { paper, section, attempt } = row;
                            const action = !attempt ? "开始" : attempt.submittedAt ? "查看" : "继续";
                            return (
                              <Link
                                key={`${paper.id}-${section.id}`}
                                to={startPath(row)}
                                className="group flex min-h-[52px] items-center gap-2 rounded-[8px] px-2 py-2 transition-colors duration-[var(--dur-fast)] hover:bg-[var(--paper-50)] sm:gap-4 sm:px-3"
                              >
                                <PaperThumb id={paper.id} width={24} />
                                <div className="min-w-0 flex-1">
                                  <div className="truncate text-[14px] font-semibold">{sittingName(paper)}</div>
                                  <div className="mt-0.5 truncate text-[13px] text-[var(--ink-500)]">{[section.part, section.subtitle, `${section.questionCount} 题`, kind === "listening" && paper.hasAudio && "含录音"].filter(Boolean).join(" · ")}</div>
                                </div>
                                <div className="flex flex-none justify-end">
                                  <Status row={row} />
                                </div>
                                <span className="inline-flex flex-none items-center justify-end gap-1 text-[13px] font-medium text-[var(--blue)] sm:w-14">
                                  {action} <ArrowRight className="size-3.5 transition-transform duration-[var(--dur-fast)] group-hover:translate-x-0.5" />
                                </span>
                              </Link>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </PaperGroup>
                ))}
              </PaperGroups>
            </section>
          )}
        </>
      )}
    </div>
  );
}
