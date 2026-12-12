"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import type { SkillSummary } from "@/lib/discover";
import { getMessages, t } from "@/lib/i18n";
import { localeLabels, UI_LOCALES, type UiLocale } from "@/lib/i18n/locale";
import type { ContentLanguage } from "@/lib/lang";
import { parseGitHubInput, type Repository } from "@/lib/routing/input";
import { treeUrl } from "@/lib/routing/paths";
import type { MirrorTarget } from "@/lib/routing/resolution";
import { resolveAnalysis, startAnalysis } from "./analysis-client";
import { useAnalysisNavigation } from "./analysis-navigation";
import { Icon } from "./icon";
import { clearInApp } from "./navigation";

function reanalyzeTargetFor(item: SkillSummary, repository: Repository, commitSha?: string): MirrorTarget | null {
  if (item.canonicalUrl?.startsWith("/github/")) {
    const parsed = parseGitHubInput(item.canonicalUrl.slice("/github/".length));
    if (parsed?.kind === "tree") return parsed;
  }
  if (!commitSha) return null;
  return { ...repository, kind: "tree", segments: [commitSha, ...item.skillPath.split("/").filter(Boolean)] };
}

function ReanalyzeMenu({ locale, disabled, onSelect }: {
  locale: UiLocale;
  disabled: boolean;
  onSelect: (lang: ContentLanguage) => void;
}) {
  const details = useRef<HTMLDetailsElement>(null);
  const summary = useRef<HTMLElement>(null);
  const m = getMessages(locale);

  useEffect(() => {
    function handlePointerDown(event: PointerEvent) {
      const root = details.current;
      if (root?.open && event.target instanceof Node && !root.contains(event.target)) root.open = false;
    }
    function handleKeyDown(event: KeyboardEvent) {
      const root = details.current;
      if (event.key !== "Escape" || !root?.open) return;
      const inside = root.contains(document.activeElement);
      root.open = false;
      if (inside) summary.current?.focus();
    }
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  return <details
    ref={details}
    className="skill-reanalyze-menu"
    onBlur={(event) => {
      const root = event.currentTarget;
      if (root.open && event.relatedTarget instanceof Node && !root.contains(event.relatedTarget)) root.open = false;
    }}
    onKeyDown={(event) => {
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      const root = details.current;
      if (!root) return;
      const options = Array.from(root.querySelectorAll<HTMLButtonElement>(".skill-reanalyze-option:not(:disabled)"));
      if (!options.length) return;
      event.preventDefault();
      if (!root.open) {
        root.open = true;
        options[event.key === "ArrowUp" ? options.length - 1 : 0]?.focus();
        return;
      }
      const index = options.indexOf(document.activeElement as HTMLButtonElement);
      const next = index === -1
        ? (event.key === "ArrowUp" ? options.length - 1 : 0)
        : (index + (event.key === "ArrowUp" ? options.length - 1 : 1)) % options.length;
      options[next]?.focus();
    }}
  >
    <summary
      ref={summary}
      className="skill-reanalyze-trigger"
      aria-label={m.skills.reanalyzeMenu}
      title={m.skills.reanalyzeMenu}
      aria-disabled={disabled || undefined}
      onClick={(event) => {
        if (disabled) event.preventDefault();
      }}
    >
      <Icon name="more" />
    </summary>
    <ul className="skill-reanalyze-dropdown">
      {UI_LOCALES.map((lang) => <li key={lang}>
        <button
          type="button"
          className="skill-reanalyze-option"
          disabled={disabled}
          onClick={() => {
            if (details.current) details.current.open = false;
            onSelect(lang);
          }}
        >
          {t(m.skills.reanalyzeInLang, { lang: localeLabels[lang] })}
        </button>
      </li>)}
    </ul>
  </details>;
}

export function SkillList({ items, repository, commitSha, canAnalyze, locale = "en" }: {
  items: SkillSummary[]; repository: Repository; commitSha?: string; canAnalyze: boolean;
  locale?: UiLocale;
}) {
  const { navigate, preview } = useAnalysisNavigation();
  const m = getMessages(locale);
  const [query, setQuery] = useState("");
  const [reanalyzingKey, setReanalyzingKey] = useState<string | null>(null);
  const [reanalyzeError, setReanalyzeError] = useState<{ key: string; message: string } | null>(null);
  const reanalyzeAbort = useRef<AbortController | null>(null);

  useEffect(() => () => {
    reanalyzeAbort.current?.abort();
    reanalyzeAbort.current = null;
  }, []);

  async function handleReanalyze(key: string, target: MirrorTarget, lang: ContentLanguage) {
    if (reanalyzingKey) return;
    const controller = new AbortController();
    reanalyzeAbort.current = controller;
    setReanalyzingKey(key);
    setReanalyzeError(null);
    try {
      const resolved = await resolveAnalysis(target, controller.signal, true);
      if (resolved.kind === "done") {
        clearInApp();
        window.location.assign(resolved.canonicalUrl);
        return;
      }
      if (resolved.kind !== "ready") {
        throw new Error(m.common.analysisFailed);
      }
      if (resolved.analysisId) {
        clearInApp();
        window.location.assign(resolved.canonicalUrl);
        return;
      }
      if (!resolved.token) {
        throw new Error(m.common.analysisServiceUnavailable);
      }
      const job = await startAnalysis(resolved.target, resolved.token, controller.signal, true, lang, true);
      clearInApp();
      window.location.assign(job.canonicalUrl);
    } catch (failure) {
      if (!controller.signal.aborted) {
        setReanalyzeError({ key, message: failure instanceof Error ? failure.message : m.common.analysisFailed });
        setReanalyzingKey(null);
      }
    } finally {
      if (reanalyzeAbort.current === controller) reanalyzeAbort.current = null;
    }
  }

  const normalized = query.trim().toLowerCase();
  const shown = items.filter((item) => !normalized ||
    [item.name, item.description, item.skillPath].some((value) => value.toLowerCase().includes(normalized)));
  if (!items.length) return <p className="reader-card padded">{m.skills.none}</p>;
  return <>
    <label className="skill-search"><Icon name="search" /><span className="sr-only">{m.skills.search}</span>
      <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={m.skills.searchPlaceholder} type="search" />
    </label>
    <ul className="skill-grid">
      {shown.map((item) => {
        const finished = item.status === "done";
        const running = item.status === "running";
        const badgeLabel = finished
          ? (item.lang ? t(m.skills.analyzedWithLang, { lang: item.lang }) : m.skills.analyzed)
          : running ? m.skills.analyzing : m.skills.unanalyzed;
        const badgeClass = finished ? "badge-done" : running ? "badge-running" : "";
        const href = item.canonicalUrl ?? (commitSha ? treeUrl(repository.owner, repository.repo, commitSha, item.skillPath) : undefined);
        const key = `${item.skillPath}\0${item.treeSha}`;
        const reanalyzeTarget = finished && canAnalyze ? reanalyzeTargetFor(item, repository, commitSha) : null;
        if (finished && href) {
          return <li key={key}>
            <article className="reader-card skill-card">
              <div className="skill-title">
                <h2>
                  <a href={href} className="skill-card-link" rel={item.degraded ? "nofollow" : undefined} onClick={clearInApp}>
                    {item.name}
                  </a>
                </h2>
                <div className="skill-title-actions">
                  <span className={`badge ${badgeClass}`}>{badgeLabel}</span>
                  {reanalyzeTarget && <ReanalyzeMenu
                    locale={locale}
                    disabled={Boolean(reanalyzingKey)}
                    onSelect={(lang) => void handleReanalyze(key, reanalyzeTarget, lang)}
                  />}
                </div>
              </div>
              {item.description && <p>{item.description}</p>}
              {reanalyzeError?.key === key && <p className="skill-card-error" role="alert">{reanalyzeError.message}</p>}
              <div className="skill-path"><span className="mono">{item.skillPath || m.common.repositoryRoot}</span>
                {item.fileCount >= 0 && <span>{t(m.common.filesCount, { count: item.fileCount })}</span>}</div>
            </article>
          </li>;
        }
        const content = <>
          <div className="skill-title"><h2>{item.name}</h2><span className={`badge ${badgeClass}`}>
            {badgeLabel}
          </span></div>
          {item.description && <p>{item.description}</p>}
          <div className="skill-path"><span className="mono">{item.skillPath || m.common.repositoryRoot}</span>
            {item.fileCount >= 0 && <span>{t(m.common.filesCount, { count: item.fileCount })}</span>}</div>
        </>;
        if (!href) return <li key={key}><article className="reader-card skill-card">{content}</article></li>;
        return <li key={key}><Link href={href} prefetch={false} className="reader-card skill-card" rel="nofollow"
          onNavigate={(event) => {
            if (!commitSha || !canAnalyze) return;
            event.preventDefault();
            navigate(href, { ...repository, kind: "tree", segments: [commitSha, ...item.skillPath.split("/").filter(Boolean)] });
          }}>{content}</Link></li>;
      })}
    </ul>
    {!shown.length && <p className="muted" role="status">{m.skills.noMatch}</p>}
    {preview}
  </>;
}
