import type { ReactNode } from "react";

import type { ContentLanguage } from "@/lib/lang";
import type { MirrorTarget } from "@/lib/routing/resolution";
import { fullSha, mirrorUrlForTarget } from "@/lib/routing/paths";
import { AnalysisTracker, PartialView } from "./analysis-progress";
import { GitHubLink, ReaderPath, ReaderShell } from "./shell";

export const analyzingTitle = "正在解析 | Skill Reader";

export function originalGitHubUrl(target: MirrorTarget) {
  return "https://github.com" + mirrorUrlForTarget(target.kind === "repo" ? { ...target, path: "" } : target).slice("/github".length);
}

export function analysisName(target?: MirrorTarget) {
  const parts = target?.segments ?? [];
  const directory = target?.kind === "blob" ? parts.slice(1, -1) : parts.slice(1);
  return directory.at(-1) || target?.repo || "Skill";
}

export function AnalysisFrame({ target, original = target, name, description, language = "zh-CN", status = "running", preview, children }: {
  target?: MirrorTarget; original?: MirrorTarget; name?: string; description?: string; language?: ContentLanguage;
  status?: "running" | "complete" | "idle"; preview?: boolean; children: ReactNode;
}) {
  const [ref, ...path] = target?.segments ?? [];
  const en = language === "en";
  const prefix = status === "running" ? en ? "Analyzing" : "正在解析" :
    status === "complete" ? en ? "Analysis complete" : "解析完成" : null;
  const slug = name || analysisName(target);
  return <ReaderShell page="analysis" language={language} preview={preview}>
    <div className="wrap run">
      {target && <ReaderPath repository={target} version={ref && (fullSha.test(ref) ? "@" + ref.slice(0, 7) : ref)}
        path={path.join("/")} language={language} />}
      <div className="page-head">
        <div>
          <h1>{prefix ? <>{prefix} <span>{slug}</span></> : slug}</h1>
          {description && <p>{description}</p>}
        </div>
        {original && <GitHubLink href={originalGitHubUrl(original)} language={language} />}
      </div>
      {children}
    </div>
  </ReaderShell>;
}

export function AnalysisLoading({ target, language = "zh-CN", preview }: {
  target?: MirrorTarget; language?: ContentLanguage; preview?: boolean;
}) {
  return <AnalysisFrame target={target} language={language} preview={preview}>
    <AnalysisTracker progress={{}} language={language} />
    <PartialView language={language} preview={preview} />
  </AnalysisFrame>;
}

export function CrawlerAnalysisNotice({ target, name, description }: { target: MirrorTarget; name?: string; description?: string }) {
  return <AnalysisFrame target={target} name={name} description={description}>
    <section className="reader-card padded missing-card">
      <h2>待解析</h2><p className="muted">在浏览器中打开此页面即可查看或开始解析。</p>
    </section>
  </AnalysisFrame>;
}
