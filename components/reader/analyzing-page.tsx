"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { startTransition, useEffect, useEffectEvent, useRef, useState } from "react";

import type { PartialAnalysis, ProgressEvent } from "@/lib/analysis/progress";
import { getMessages, localizeApiError, t } from "@/lib/i18n";
import { homePathFor, type UiLocale } from "@/lib/i18n/locale";
import { treeUrl } from "@/lib/routing/paths";
import type { MirrorTarget, ReadySkill, Resolution, SkillListing } from "@/lib/routing/resolution";
import { followAnalysis, resolveAnalysis, startAnalysis, startReanalysis } from "./analysis-client";
import { AnalysisTracker, PartialView, type StageState } from "./analysis-progress";
import { analysisName, AnalysisFrame, originalGitHubUrl } from "./analyzing-frame";
import { Icon } from "./icon";
import { takeTrigger } from "./navigation";
import { ReaderPath, ReaderShell } from "./shell";
import { SkillList } from "./skill-list";

export function ResolvedSkillList({ listing, locale = "en" }: { listing: SkillListing; locale?: UiLocale }) {
  const { repository, commitSha, items, discoveryError, discoveryErrorCode, skillPath } = listing;
  const repo = listing.kind === "repo";
  const m = getMessages(locale);
  return <ReaderShell page="directory" locale={locale}>
    <div className="wrap directory-page">
      <ReaderPath repository={repository} version={commitSha && "@" + commitSha.slice(0, 7)} path={skillPath} locale={locale} />
      <div className="page-head"><div>
        <h1>{repo ? `${repository.owner}/${repository.repo}` : m.analyzing.chooseSkill}</h1>
        <p>{repo ? m.analyzing.repoSkills :
          t(m.analyzing.skillsAt, { path: skillPath || m.common.repositoryRoot, count: items.length })}</p>
      </div></div>
      {discoveryError && <p role="status" className="reader-card padded muted">
        {localizeApiError(m, { code: discoveryErrorCode, message: discoveryError })}
      </p>}
      {(!discoveryError || items.length > 0) && <SkillList {...{ items, repository, commitSha, canAnalyze: listing.canAnalyze, locale }} />}
    </div>
  </ReaderShell>;
}

export function AnalyzingPage({ initial, preset, initialError, reanalyze = false, locale = "en" }: {
  initial: MirrorTarget; preset?: ReadySkill | SkillListing; initialError?: string; reanalyze?: boolean; locale?: UiLocale;
}) {
  const router = useRouter();
  const m = getMessages(locale);
  const copy = m.analyzing;
  const [resolution, setResolution] = useState<Resolution | undefined>(preset);
  const [busy, setBusy] = useState((!preset && !initialError) || (preset?.kind === "ready" && Boolean(preset.analysisId)));
  const [error, setError] = useState(preset?.kind === "ready" && preset.error
    ? localizeApiError(m, { code: preset.errorCode, message: preset.error })
    : initialError);
  const [progress, setProgress] = useState<StageState>({});
  const [partial, setPartial] = useState<PartialAnalysis | null>(null);
  const [degraded, setDegraded] = useState(false);
  const [originalInput, setOriginalInput] = useState<string>();
  const active = useRef<AbortController | null>(null);
  const ready = resolution?.kind === "ready" ? resolution : undefined;
  const [completed, setCompleted] = useState<string>();
  const name = partial?.overview.name || ready?.skill.name;
  const titleName = name || analysisName(initial);
  const editUrl = `${homePathFor(locale)}?url=${encodeURIComponent(originalInput || originalGitHubUrl(initial))}`;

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
      const next = target ?? await resolveAnalysis(initial, signal, reanalyze);
      signal.throwIfAborted();
      if (reanalyze && next.kind !== "ready") throw new Error(m.common.analysisFailed);
      if (next.kind === "repo" || next.kind === "selection") {
        if (window.location.pathname !== next.canonicalUrl) window.history.replaceState(null, "", next.canonicalUrl);
      }
      setResolution(next);
      if (next.kind === "done") setCompleted(next.canonicalUrl);
      if (next.kind !== "ready") return;
      setError(next.error ? localizeApiError(m, { code: next.errorCode, message: next.error }) : undefined);
      if (reanalyze && !next.analysisId && !next.token) throw new Error(m.common.analysisServiceUnavailable);
      if (!next.analysisId && (!intent || !next.token)) return;
      const job = next.analysisId
        ? await followAnalysis(next.analysisId, signal, receive)
        : reanalyze
          ? await startReanalysis(next.target, next.token!, signal, locale)
          : await startAnalysis(next.target, next.token!, signal, retry || Boolean(next.error));
      if ("status" in job && job.status === "queued") {
        setProgress((current) => ({ ...current, queued: { stage: "queued", status: "queued" } }));
      }
      const result = "status" in job && job.status !== "done" ? await followAnalysis(job.analysisId, signal, receive) : job;
      signal.throwIfAborted();
      setError(undefined);
      setCompleted(result.canonicalUrl);
    } catch (failure) {
      if (!signal.aborted) setError(failure instanceof Error ? failure.message : m.common.analysisFailed);
    } finally {
      if (active.current === controller) {
        active.current = null;
        setBusy(false);
      }
    }
  }

  const begin = useEffectEvent(() => {
    const trigger = takeTrigger();
    const intent = reanalyze || Boolean(trigger);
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
      if (window.location.pathname !== completed) router.replace(completed);
      else if (!reanalyze) router.refresh();
      else startTransition(() => {
        // A new content language remounts ResultShell. If the old result was
        // retained, this instance survives the refresh and offers a retry.
        router.refresh();
        setCompleted(undefined);
        setError(m.common.analysisFailed);
      });
    }, window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 450);
    return () => window.clearTimeout(timer);
  }, [completed, router, reanalyze, m.common.analysisFailed]);

  useEffect(() => {
    if (!busy && !completed) return;
    const previous = document.title;
    const title = `${completed ? copy.done : copy.analyzing} · ${titleName} | Skill Reader`;
    document.title = title;
    return () => { if (document.title === title) document.title = previous; };
  }, [busy, completed, copy.analyzing, copy.done, titleName]);

  const emptyRepo = resolution?.kind === "repo" && !resolution.items.length && !resolution.discoveryError;
  if ((resolution?.kind === "repo" || resolution?.kind === "selection") && !emptyRepo && !busy && !completed && !error) {
    return <ResolvedSkillList listing={resolution} locale={locale} />;
  }
  const missing = resolution?.kind === "missing" ? resolution : undefined;
  const currentTarget: MirrorTarget = ready ? {
    kind: "tree", owner: ready.target.owner, repo: ready.target.repo,
    segments: [ready.target.commitSha, ...ready.target.skillPath.split("/").filter(Boolean)],
  } : initial;
  const status = completed ? "complete" : busy ? "running" : "idle";
  return <AnalysisFrame target={currentTarget} original={initial.kind === "blob" ? initial : currentTarget}
    name={titleName} locale={locale} status={status} description={partial?.overview.description || ready?.skill.description}>
    {(busy || completed) && <AnalysisTracker {...{ progress, locale, degraded }}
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
    {(busy || completed || partial) && <PartialView partial={partial} locale={locale} />}
    {(missing || emptyRepo) && <section className="reader-card padded missing-card">
      <h2>{copy.missing}</h2><p className="muted">{copy.missingDetail}</p>
      {!!missing?.directories.length && <><h3>{copy.nearby}</h3><ul>{missing.directories.map((path) => <li key={path}>
        <Link prefetch={false} className="reader-link mono" rel="nofollow"
          href={treeUrl(missing.input.owner, missing.input.repo, missing.input.commitSha, path)}>{path}</Link>
      </li>)}</ul></>}
      <Link className="btn light" href={editUrl}>{copy.edit}</Link>
    </section>}
    {ready && !busy && !error && !completed && <AnalysisTracker progress={{}} locale={locale} ready>
      {ready.token ? <button type="button" className="btn green start-analysis" onClick={() => void run(ready, true)}>
        {copy.start}<Icon name="arrow" />
      </button> : <p role="status">{m.common.analysisServiceUnavailable}</p>}
    </AnalysisTracker>}
    <p className="reader-card padded analysis-noscript">{copy.javascript}</p>
  </AnalysisFrame>;
}
