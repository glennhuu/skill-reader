import type { ReactNode } from "react";

import type { ContentLanguage } from "@/lib/lang";
import type { MirrorTarget } from "@/lib/routing/resolution";
import { fullSha, mirrorUrlForTarget } from "@/lib/routing/paths";
import { Icon } from "./icon";
import { GitHubLink, ReaderShell } from "./shell";

export const analyzingTitle = "正在解析 | Skill Reader";
export const pipelineLabels = {
  "zh-CN": ["定位仓库", "发现 Skill", "拉取代码", "结构解析", "AI 理解流程", "校验原文依据", "生成流程图", "跳转规范地址"],
  en: ["Locate repository", "Discover Skill", "Fetch source", "Parse structure", "Map the flow with AI",
    "Verify source evidence", "Build flowchart", "Open canonical result"],
};

export function AnalysisStageTrack({ language, index = 0, complete = false, detail, units }: {
  language: ContentLanguage; index?: number; complete?: boolean;
  detail?: string; units?: { done: number; total: number };
}) {
  return <ol className="analysis-track" aria-label={language === "en" ? "Analysis progress" : "解析进度"}>
    {pipelineLabels[language].map((label, position) => {
      const status = complete || position < index ? "done" : position === index ? "running" : "queued";
      return <li key={label} data-status={status} aria-current={!complete && position === index ? "step" : undefined}>
        <span className="analysis-step-marker" aria-hidden="true">{status === "done" ? <Icon name="check" /> : position + 1}</span>
        <span>{label}</span>
        {position === 3 && detail && <small>{detail}</small>}
        {position === index && units && units.total > 0 && <small>{units.done}/{units.total}</small>}
      </li>;
    })}
  </ol>;
}

export function originalGitHubUrl(target: MirrorTarget) {
  return "https://github.com" + mirrorUrlForTarget(target.kind === "repo" ? { ...target, path: "" } : target).slice("/github".length);
}

export function AnalysisFrame({ target, name, description, language = "zh-CN", children }: {
  target?: MirrorTarget; name?: string; description?: string; language?: ContentLanguage; children: ReactNode;
}) {
  const [ref, ...path] = target?.segments ?? [];
  const title = name || (language === "en" ? "Analyzing Skill" : "正在解析");
  return <ReaderShell repository={target} name={title} language={language} className="analysis-screen"
    title={<section className="reader-card title-card analysis-heading">
      <div className="title-row">
        <div><h1>{title}</h1>
          {target && <p className="analysis-target mono">
            <span>{target.owner}/{target.repo}</span>
            {ref && <><span aria-hidden="true">·</span><span>{fullSha.test(ref) ? "@" + ref.slice(0, 7) : ref}</span></>}
            {path.length > 0 && <><span aria-hidden="true">·</span><span>{path.join("/")}</span></>}
          </p>}
        </div>
        {target && <GitHubLink href={originalGitHubUrl(target)} language={language} />}
      </div>
      {description && <p className="analysis-description">{description}</p>}
    </section>}>
    {children}
  </ReaderShell>;
}

export function SkillBlueprint({ active = true }: { active?: boolean }) {
  const edges = "M127 47h44 M251 47h20q12 0 12 12v59q0 12 12 12h8 M351 130h43 M327 105V78q0-13 13-13h97";
  const arrows = "M166 43l5 4-5 4 M298 126l5 4-5 4 M389 126l5 4-5 4 M432 61l5 4-5 4";
  return <div className="skill-blueprint" data-active={active} aria-hidden="true">
    <svg viewBox="0 0 520 184" fill="none">
      <path className="blueprint-edge" d={edges} />
      <path className="blueprint-signal" d={edges} />
      <path className="blueprint-arrow" d={arrows} />
      <circle cx="441" cy="65" r="4" className="blueprint-endpoint" />
      <rect x="45" y="30" width="82" height="34" rx="17" className="blueprint-start" />
      <rect x="171" y="27" width="80" height="40" rx="9" className="blueprint-step" />
      <path d="m327 105 24 25-24 25-24-25Z" className="blueprint-decision" />
      <rect x="394" y="110" width="84" height="40" rx="9" className="blueprint-tool" />
      <g className="blueprint-labels" textAnchor="middle">
        <text x="86" y="51">start</text><text x="211" y="51">step</text>
        <text x="327" y="134">?</text><text x="327" y="174">decision</text><text x="436" y="134">tool_call</text>
      </g>
    </svg>
  </div>;
}

export function AnalysisLoading({ target, language = "zh-CN" }: { target?: MirrorTarget; language?: ContentLanguage }) {
  const english = language === "en";
  return <AnalysisFrame target={target} language={language}>
    <section className="reader-card analysis-pipeline">
      <div className="analysis-meter" aria-hidden="true"><span style={{ width: "6%" }} /></div>
      <div className="analysis-pipeline-body">
        <div className="analysis-stage-copy" role="status">
          <h2>{english ? "Locating repository" : "定位仓库"}</h2>
          <p className="analysis-hint">{english ? "Resolving the GitHub link…" : "正在定位 GitHub 仓库与提交版本…"}</p>
        </div>
        <SkillBlueprint />
      </div>
      <AnalysisStageTrack language={language} />
    </section>
  </AnalysisFrame>;
}

export function CrawlerAnalysisNotice({ target, name, description }: { target: MirrorTarget; name?: string; description?: string }) {
  return <AnalysisFrame target={target} name={name} description={description}>
    <section className="reader-card padded pending-card">
      <h2>待解析</h2><p className="muted">在浏览器中打开此页面即可查看或开始解析。</p>
    </section>
  </AnalysisFrame>;
}
