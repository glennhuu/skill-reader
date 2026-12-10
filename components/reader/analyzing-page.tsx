"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from "react";

import type { PartialAnalysis, ProgressEvent } from "@/lib/analysis/progress";
import type { ContentLanguage } from "@/lib/lang";
import { treeUrl } from "@/lib/routing/paths";
import type { MirrorTarget, ReadySkill, Resolution, SkillListing } from "@/lib/routing/resolution";
import { followAnalysis, resolveAnalysis, startAnalysis } from "./analysis-client";
import { AnalysisTracker, PartialView, type StageState } from "./analysis-progress";
import { analysisName, AnalysisFrame, originalGitHubUrl } from "./analyzing-frame";
import { Icon } from "./icon";
import { getPreferredContentLang, takeTrigger } from "./navigation";
import { ReaderPath, ReaderShell } from "./shell";
import { SkillList } from "./skill-list";

const message = {
  "zh-CN": {
    start: "开始解析", retry: "重试解析", edit: "返回首页修改链接",
    error: "暂时无法解析 Skill", failure: "解析失败，请重试。", unavailable: "解析服务暂未配置。",
    missing: "这里没有找到 skill（缺少 SKILL.md）", missingDetail: "请检查仓库、提交或目录链接。",
    nearby: "当前层目录", root: "仓库根目录", done: "解析完成", analyzing: "正在解析", javascript: "请启用 JavaScript 以开始解析。",
  },
  en: {
    start: "Start analysis", retry: "Retry analysis", edit: "Edit link on homepage",
    error: "Could not analyze Skill", failure: "Analysis failed. Please try again.", unavailable: "The analysis service is unavailable.",
    missing: "No Skill found (SKILL.md is missing)", missingDetail: "Check the repository, commit, or directory link.",
    nearby: "Nearby directories", root: "Repository root", done: "Analysis complete", analyzing: "Analyzing",
    javascript: "Enable JavaScript to start analysis.",
  },
};

const unchanged = () => () => {};

export function ResolvedSkillList({ listing, language = "zh-CN" }: { listing: SkillListing; language?: ContentLanguage }) {
  const { repository, commitSha, items, canAnalyze, discoveryError, skillPath } = listing;
  const repo = listing.kind === "repo";
  const en = language === "en";
  return <ReaderShell page="directory" language={language}>
    <div className="wrap directory-page">
      <ReaderPath repository={repository} version={commitSha && "@" + commitSha.slice(0, 7)} path={skillPath} language={language} />
      <div className="page-head"><div>
        <h1>{repo ? `${repository.owner}/${repository.repo}` : en ? "Choose a Skill" : "选择 Skill"}</h1>
        <p>{repo ? (en ? "Agent Skills in this repository" : "仓库中的 Agent Skills") :
          `${skillPath || message[language].root} · ${items.length} ${en ? "Skills" : "个 Skill"}`}</p>
      </div></div>
      {discoveryError && <p role="status" className="reader-card padded muted">{discoveryError}</p>}
      {(!discoveryError || items.length > 0) && <SkillList {...{ items, repository, commitSha, canAnalyze, language }} />}
    </div>
  </ReaderShell>;
}

export function AnalyzingPage({ initial, preset, initialError }: {
  initial: MirrorTarget; preset?: ReadySkill | SkillListing; initialError?: string;
}) {
  const router = useRouter();
  const language = useSyncExternalStore(unchanged, getPreferredContentLang, () => "zh-CN" as const);
  const copy = message[language];
  const [resolution, setResolution] = useState<Resolution | undefined>(preset);
  const [busy, setBusy] = useState((!preset && !initialError) || (preset?.kind === "ready" && Boolean(preset.analysisId)));
  const [error, setError] = useState(preset?.kind === "ready" ? preset.error : initialError);
  const [progress, setProgress] = useState<StageState>({});
  const [partial, setPartial] = useState<PartialAnalysis | null>(null);
  const [degraded, setDegraded] = useState(false);
  const [originalInput, setOriginalInput] = useState<string>();
  const active = useRef<AbortController | null>(null);
  const ready = resolution?.kind === "ready" ? resolution : undefined;
  const [completed, setCompleted] = useState<string>();
  const name = partial?.overview.name || ready?.skill.name;
  const titleName = name || analysisName(initial);
  const editUrl = `${language === "en" ? "/en" : "/"}?url=${encodeURIComponent(originalInput || originalGitHubUrl(initial))}`;

  function receive(event: ProgressEvent) {
    if (event.event === "stage") setProgress((current) => ({ ...current, [event.data.stage]: event.data }));
    if (event.event === "partial") setPartial(event.data);
    if (event.event === "error" && event.data.degraded) setDegraded(true);
  }

  async function run(target: ReadySkill | undefined, intent: boolean, retry = false) {
    if (active.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    active.current = controller;
    setBusy(true);
    setError(undefined);
    setProgress({});
    setPartial(null);
    setDegraded(false);
    try {
      // Resolve again for retries so stale tokens and interrupted jobs both recover.
      const next = target ?? await resolveAnalysis(initial, signal);
      signal.throwIfAborted();
      if (next.kind === "repo" || next.kind === "selection") {
        if (window.location.pathname !== next.canonicalUrl) window.history.replaceState(null, "", next.canonicalUrl);
      }
      setResolution(next);
      if (next.kind === "done") setCompleted(next.canonicalUrl);
      if (next.kind !== "ready") return;
      setError(next.error);
      if (!next.analysisId && (!intent || !next.token)) return;
      const job = next.analysisId
        ? await followAnalysis(next.analysisId, signal, receive)
        : await startAnalysis(next.target, next.token!, signal, retry || Boolean(next.error));
      if ("status" in job && job.status === "queued") {
        setProgress((current) => ({ ...current, queued: { stage: "queued", status: "queued" } }));
      }
      const result = "status" in job && job.status !== "done" ? await followAnalysis(job.analysisId, signal, receive) : job;
      signal.throwIfAborted();
      setError(undefined);
      setCompleted(result.canonicalUrl);
    } catch (failure) {
      if (!signal.aborted) setError(failure instanceof Error ? failure.message : copy.failure);
    } finally {
      if (active.current === controller) {
        active.current = null;
        setBusy(false);
      }
    }
  }

  const begin = useEffectEvent(() => {
    const trigger = takeTrigger();
    const intent = Boolean(trigger);
    if (typeof trigger?.input === "string") setOriginalInput(trigger.input);
    if (!preset && (!initialError || intent)) void run(undefined, intent);
    else if (preset?.kind === "repo" && intent && preset.items.length === 1 && preset.items[0].skillPath === "") {
      const [rootSkill] = preset.items;
      if (rootSkill.status === "done" && rootSkill.canonicalUrl) setCompleted(rootSkill.canonicalUrl);
      else void run(undefined, intent);
    }
    else if (preset?.kind === "ready" && (intent || preset.analysisId)) void run(preset, intent);
  });

  useEffect(() => {
    let mounted = true;
    queueMicrotask(() => { if (mounted) begin(); });
    return () => {
      mounted = false;
      active.current?.abort();
      active.current = null;
    };
  }, []);

  useEffect(() => {
    if (!completed) return;
    const timer = window.setTimeout(() => {
      if (window.location.pathname === completed) router.refresh();
      else router.replace(completed);
    }, window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 450);
    return () => window.clearTimeout(timer);
  }, [completed, router]);

  useEffect(() => {
    if (!busy && !completed) return;
    const previous = document.title;
    const title = `${completed ? copy.done : copy.analyzing} · ${titleName} | Skill Reader`;
    document.title = title;
    return () => { if (document.title === title) document.title = previous; };
  }, [busy, completed, copy.analyzing, copy.done, titleName]);

  const emptyRepo = resolution?.kind === "repo" && !resolution.items.length && !resolution.discoveryError;
  if ((resolution?.kind === "repo" || resolution?.kind === "selection") && !emptyRepo && !busy && !completed && !error) {
    return <ResolvedSkillList listing={resolution} language={language} />;
  }
  const missing = resolution?.kind === "missing" ? resolution : undefined;
  const currentTarget: MirrorTarget = ready ? {
    kind: "tree", owner: ready.target.owner, repo: ready.target.repo,
    segments: [ready.target.commitSha, ...ready.target.skillPath.split("/").filter(Boolean)],
  } : initial;
  const status = completed ? "complete" : busy ? "running" : "idle";
  return <AnalysisFrame target={currentTarget} original={initial.kind === "blob" ? initial : currentTarget}
    name={titleName} language={language} status={status} description={partial?.overview.description || ready?.skill.description}>
    {(busy || completed) && <AnalysisTracker {...{ progress, language, degraded }}
      complete={Boolean(completed)} attached={Boolean(ready?.analysisId)} />}
    {!busy && !completed && error && <section className="reader-card padded missing-card">
      <h2>{copy.error}</h2><p className="analysis-error" role="alert">{error}</p>
      <div className="analysis-actions">
        <button type="button" className="btn green" onClick={() => void run(undefined, true, true)}>
          <Icon name="refresh" />{copy.retry}
        </button>
        <Link className="btn light" href={editUrl}>{copy.edit}</Link>
      </div>
    </section>}
    {(busy || completed || partial) && <PartialView partial={partial} language={language} />}
    {(missing || emptyRepo) && <section className="reader-card padded missing-card">
      <h2>{copy.missing}</h2><p className="muted">{copy.missingDetail}</p>
      {!!missing?.directories.length && <><h3>{copy.nearby}</h3><ul>{missing.directories.map((path) => <li key={path}>
        <Link prefetch={false} className="reader-link mono" rel="nofollow"
          href={treeUrl(missing.input.owner, missing.input.repo, missing.input.commitSha, path)}>{path}</Link>
      </li>)}</ul></>}
      <Link className="btn light" href={editUrl}>{copy.edit}</Link>
    </section>}
    {ready && !busy && !error && !completed && <AnalysisTracker progress={{}} language={language} ready>
      {ready.token ? <button type="button" className="btn green start-analysis" onClick={() => void run(ready, true)}>
        {copy.start}<Icon name="arrow" />
      </button> : <p role="status">{copy.unavailable}</p>}
    </AnalysisTracker>}
    <p className="reader-card padded analysis-noscript">{copy.javascript}</p>
  </AnalysisFrame>;
}
