import type { ReactNode } from "react";

import { getMessages } from "@/lib/i18n";
import type { UiLocale } from "@/lib/i18n/locale";
import type { MirrorTarget } from "@/lib/routing/resolution";
import { fullSha, mirrorUrlForTarget } from "@/lib/routing/paths";
import { AnalysisTracker, PartialView } from "./analysis-progress";
import { GitHubLink, ReaderPath, ReaderShell } from "./shell";

export function originalGitHubUrl(target: MirrorTarget) {
  return "https://github.com" + mirrorUrlForTarget(target.kind === "repo" ? { ...target, path: "" } : target).slice("/github".length);
}

export function analysisName(target?: MirrorTarget) {
  const parts = target?.segments ?? [];
  const directory = target?.kind === "blob" ? parts.slice(1, -1) : parts.slice(1);
  return directory.at(-1) || target?.repo || "Skill";
}

export function AnalysisFrame({ target, original = target, name, description, locale = "en", status = "running", preview, children }: {
  target?: MirrorTarget; original?: MirrorTarget; name?: string; description?: string; locale?: UiLocale;
  status?: "running" | "complete" | "idle"; preview?: boolean; children: ReactNode;
}) {
  const [ref, ...path] = target?.segments ?? [];
  const m = getMessages(locale);
  const prefix = status === "running" ? m.analyzing.analyzing :
    status === "complete" ? m.analyzing.done : null;
  const slug = name || analysisName(target);
  return <ReaderShell page="analysis" locale={locale} preview={preview}>
    <div className="wrap run">
      {target && <ReaderPath repository={target} version={ref && (fullSha.test(ref) ? "@" + ref.slice(0, 7) : ref)}
        path={path.join("/")} locale={locale} />}
      <div className="page-head">
        <div>
          <h1>{prefix ? <>{prefix} <span>{slug}</span></> : slug}</h1>
          {description && <p>{description}</p>}
        </div>
        {original && <GitHubLink href={originalGitHubUrl(original)} locale={locale} />}
      </div>
      {children}
    </div>
  </ReaderShell>;
}

export function AnalysisLoading({ target, locale = "en", preview }: {
  target?: MirrorTarget; locale?: UiLocale; preview?: boolean;
}) {
  return <AnalysisFrame target={target} locale={locale} preview={preview}>
    <AnalysisTracker progress={{}} locale={locale} />
    <PartialView locale={locale} preview={preview} />
  </AnalysisFrame>;
}

export function CrawlerAnalysisNotice({ target, name, description, locale = "en" }: {
  target: MirrorTarget; name?: string; description?: string; locale?: UiLocale;
}) {
  const m = getMessages(locale);
  return <AnalysisFrame target={target} name={name} description={description} locale={locale}>
    <section className="reader-card padded missing-card">
      <h2>{m.analyzing.ready}</h2><p className="muted">{m.analyzing.crawlerBody}</p>
    </section>
  </AnalysisFrame>;
}
