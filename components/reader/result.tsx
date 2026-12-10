"use client";

import dynamic from "next/dynamic";
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";

import { formatBytes, formatTokens } from "@/lib/analysis/metrics";
import { orderedSteps } from "@/lib/graph/traverse";
import type { ReaderResult } from "./data";
import { EvidencePanel, type EvidenceSelection } from "./evidence";
import { FileList } from "./file-tree";
import { childFlow, instanceId, nodeEvidence, riskEvidence, riskLevels, type Flow } from "./flow-data";
import { FlowSkeleton } from "./flow-skeleton";
import { Icon } from "./icon";
import { clearInApp } from "./navigation";

const FlowCanvas = dynamic(() => import("./flow-canvas"), { ssr: false, loading: () => <FlowSkeleton /> });
const forms = { file: "文件", text: "文本", data: "数据", side_effect: "副作用", other: "其它" };
const entryLevels = { light: "轻量", medium: "适中", heavy: "偏重" };
const prerequisiteKinds = { runtime: "环境", package: "依赖", credential: "凭据", permission: "权限", script: "脚本" };

function FootprintDetails({ footprint }: { footprint: ReaderResult["metrics"]["footprint"] }) {
  const { idle, entry, maxContext, disk } = footprint;
  const rows = [
    { label: "常驻", estimate: { ...idle, truncated: false }, content: "frontmatter 的 name + description", detail: "装上后，每次对话都会占用" },
    { label: "激活", estimate: entry, content: "SKILL.md 全文", detail: "触发这个 Skill 时最少要读的内容" },
    { label: "引用上限", estimate: maxContext, content: `入口文件 + 已引用的文档与配置（含 ${maxContext.referencedCount} 个引用文档）`,
      detail: "走完全部子流程时的上限，不含脚本源码和资源文件" },
  ];
  return <details className="footprint-details">
    <summary>体量明细</summary>
    <table className="footprint-tiers" aria-label="上下文用量估算">
      {rows.map(({ label, estimate, content, detail }) => <tbody key={label} className={estimate === entry ? "footprint-primary" : undefined}>
        <tr><th scope="row">{label}</th><td className="footprint-tokens">{formatTokens(estimate.tokens, estimate)} tokens</td></tr>
        <tr><td colSpan={2}>{content}<small>{detail}</small></td></tr>
      </tbody>)}
    </table>
    <p className="footprint-note">基于字符特征估算，不同模型略有差异{maxContext.truncated && "。≥ 表示文件已截断，用量为估算下限"}</p>
    {disk.categories.length > 0 && <div className="footprint-disk">
      <h3>磁盘构成</h3>
      {disk.totalBytes > 0 && <div className="disk-bar" aria-hidden="true">
        {disk.categories.map(({ key, ratio }) => <span className={`disk-${key}`} key={key} style={{ flexGrow: ratio }} />)}
      </div>}
      <ul className="disk-legend">{disk.categories.map(({ key, label, count, bytes }) => <li key={key}>
        <span className={`disk-swatch disk-${key}`} aria-hidden="true" />
        <span>{label} <small>{count} 个文件 · {formatBytes(bytes)}</small></span>
      </li>)}</ul>
    </div>}
  </details>;
}

function Overview({ result, selected, activePath, select, chooseFile }: {
  result: ReaderResult; selected: EvidenceSelection | null; activePath?: string;
  select: (item: EvidenceSelection) => void; chooseFile: (path: string) => void;
}) {
  const { graph, metrics, meta, source } = result;
  const { overview, risks, warnings, files } = graph;
  const { footprint, prerequisites, scanCoverage } = metrics;
  const riskPrefix = useId();

  const sameDescription = meta.degraded && overview.purpose.text === overview.triggers.text;
  const descriptions: [string, typeof overview.purpose][] = sameDescription
    ? [["功能说明", {
      text: overview.purpose.text,
      citations: [...new Map([...overview.purpose.citations, ...overview.triggers.citations]
        .map((range) => [JSON.stringify(range), range])).values()],
    }]]
    : [["用途", overview.purpose], ["何时触发", overview.triggers]];
  const activation = `激活 ${formatTokens(footprint.entry.tokens, footprint.entry)} tokens`;
  const diskSize = formatBytes(footprint.disk.totalBytes);
  const { scannedFiles, totalFiles, unscannedFiles } = scanCoverage;
  const coverage = risks.length > 0
    ? `已扫描 ${scannedFiles}/${totalFiles} 个文件${unscannedFiles > 0 ? `（${unscannedFiles} 个资源或未拉取文件未扫描）` : ""} · 静态检测不代表安全背书`
    : unscannedFiles > 0
      ? `规则已扫描 ${scannedFiles} 个文本文件未命中已知模式；另有 ${unscannedFiles} 个资源/二进制或未拉取文件未扫描（静态检测不代表安全背书）`
      : `规则已扫描全部 ${scannedFiles} 个文本文件，未命中已知风险模式（静态检测不代表安全背书）`;

  return <>
    <div className="pane-section overview-description">
      {descriptions.map(([title, item]) => <div key={title}>
        <h3>{title}</h3>
        {item.citations.length > 0 ? <button type="button" className="pane-item" aria-pressed={selected?.id === title}
          onClick={() => select({ id: title, kind: "overview", label: "概览", title, detail: item.text, citations: item.citations })}>
          {item.text || "原文未提供说明"}
        </button> : <p>{item.text || "原文未提供说明"}</p>}
      </div>)}
    </div>
    <dl className="io-list">
      {([["输入", overview.inputs], ["输出", overview.outputs]] as const).map(([title, items]) => <div key={title}>
        <dt>{title}</dt>
        <dd>{items.length ? <ul>{items.map((item, index) => {
          const id = `${title}-${index}`;
          const badge = title === "输入" && item.required !== null ? (item.required ? "必需" : "可选") :
            title === "输出" && item.form ? forms[item.form] : null;
          return <li key={id}><button className="pane-item" type="button" aria-pressed={selected?.id === id} onClick={() => select({
            id, kind: "overview", label: title, title: item.name, detail: item.description, citations: item.citations,
          })}>
            <span>{item.name}</span>{badge && <small className="badge">{badge}</small>}
            {item.description && <small className="overview-item-detail">{item.description}</small>}
          </button></li>;
        })}</ul> : <p className="muted">原文未提供说明</p>}</dd>
      </div>)}
    </dl>
    <details className="pane-section" open>
      <summary>文件与体量</summary>
      <p className="footprint-summary">{footprint.disk.fileCount} 个文件 · {diskSize} · {activation} <span
        className={`entry-weight entry-weight-${footprint.entry.level}`}>{entryLevels[footprint.entry.level]}</span></p>
      <FootprintDetails footprint={footprint} />
      <FileList {...{ files, source }} active={activePath} choose={chooseFile} />
    </details>
    <details className="pane-section running-notes" open={Boolean(prerequisites.length || risks.length || warnings.length)}>
      <summary>运行提示</summary>
      <div className="overview-prerequisites">
        <h3>使用前准备</h3>
        {prerequisites.length ? <ul>{prerequisites.map(({ id, kind, name, detail, citations }) => {
          const label = prerequisiteKinds[kind];
          const content = <>
            <small className="badge prerequisite-kind">{label}</small><span>{name}</span>
            <small className="overview-item-detail">{detail}</small>
          </>;
          return <li key={id}>{citations.length > 0
            ? <button type="button" className="prerequisite-item" aria-pressed={selected?.id === id}
              onClick={() => select({ id, kind: "overview", label, title: name, detail, citations })}>{content}</button>
            : <div className="prerequisite-item muted">{content}</div>}
          </li>;
        })}</ul> : <p className="muted">未检出额外运行环境、依赖安装或 API Key 要求</p>}
      </div>
      <h3>风险标签</h3>
      <div className="risks">
        {risks.map((risk) => <button type="button" className={`risk risk-${risk.level}`} key={risk.id}
          aria-pressed={selected?.id === risk.id} aria-label={risk.label}
          aria-describedby={riskPrefix + risk.id}
          onClick={() => select(riskEvidence(risk))}>
          <Icon name={risk.level === "high" ? "warning" : risk.level === "medium" ? "shield" : "info"} />
          {risk.label} <small>×{risk.hits.length}</small>{risk.source === "ai" && <small>AI 补充</small>}
          <span className="sr-only" id={riskPrefix + risk.id}>
            {riskLevels[risk.level]}，{risk.hits.length} 处命中{risk.source === "ai" ? "，AI 补充" : ""}
          </span>
        </button>)}
        <p className="risk-coverage">{coverage}</p>
      </div>
      {warnings.length > 0 && <>
        <h3>解析提示</h3>
        <ul className="warnings">{warnings.map(({ code, message }, index) => <li key={`${code}-${index}`}>{message}</li>)}</ul>
      </>}
    </details>
  </>;
}

const mobileQuery = "(max-width: 760px)";
const defaultPanes = { desktop: { left: true, right: true }, mobile: { left: false, right: false } };

function subscribeToMobile(change: () => void) {
  const media = window.matchMedia(mobileQuery);
  media.addEventListener("change", change);
  return () => media.removeEventListener("change", change);
}

function SidePane({ side, open, toggle, children }: {
  side: "left" | "right"; open: boolean; toggle: () => void; children: ReactNode;
}) {
  const id = useId();
  const label = side === "left" ? "技能概览" : "原文依据";
  const action = (open ? "收起" : "展开") + label;
  return <aside className={`side-pane ${side}`} aria-label={label}>
    <h2 className="pane-title" aria-label={label}>
      <button type="button" className="pane-toggle" aria-controls={id} aria-expanded={open} aria-label={action} title={action}
        onClick={toggle}>
        <span className="pane-label">{label}</span><span className="fold-icon" aria-hidden="true" />
      </button>
      <noscript>{label}</noscript>
    </h2>
    <div className="pane-body" id={id} hidden={!open}>{children}</div>
  </aside>;
}

export function ResultWorkspace({ result }: { result: ReaderResult }) {
  const { graph } = result;
  const [view, setView] = useState<{ selected: EvidenceSelection | null; path?: string; revision: number }>(() => {
    const files = new Set(graph.files.map(({ path }) => path));
    const first = orderedSteps(graph.main).find(({ citations }) => citations.some(({ file }) => files.has(file)));
    const selected = first ? nodeEvidence({ ...first, citations: first.citations.filter(({ file }) => files.has(file)) }, []) : null;
    return { selected, revision: 0 };
  });
  const mobile = useSyncExternalStore(subscribeToMobile, () => window.matchMedia(mobileQuery).matches, () => undefined);
  const mode = mobile ? "mobile" : "desktop";
  const [panes, setPanes] = useState(defaultPanes);
  const { left, right } = panes[mode];
  const flowPanel = useRef<HTMLElement>(null);
  const desk = useRef<HTMLDivElement>(null);
  const scrollFrame = useRef(0);
  const subflows = useMemo(() => new Map(graph.subflows.map((flow) => [flow.id, flow])), [graph.subflows]);

  function clear() {
    setView(({ revision }) => ({ selected: null, revision: revision + 1 }));
  }

  useEffect(() => {
    clearInApp();
    function onEscape(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented ||
        (event.target instanceof Element && event.target.closest(".skill-switch[open], select"))) return;
      clear();
    }
    document.addEventListener("keydown", onEscape);
    return () => {
      document.removeEventListener("keydown", onEscape);
      cancelAnimationFrame(scrollFrame.current);
    };
  }, []);

  function setPane(side: "left" | "right", open: boolean) {
    setPanes((current) => ({ ...current, [mode]: { ...current[mode], [side]: open } }));
  }

  function revealEvidence() {
    setPane("right", true);
    if (!mobile) return;
    cancelAnimationFrame(scrollFrame.current);
    scrollFrame.current = requestAnimationFrame(() => {
      const pane = desk.current?.querySelector(".side-pane.right");
      const motion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      pane?.scrollIntoView({ block: "start", behavior: motion ? "instant" : "smooth" });
    });
  }

  function select(item: EvidenceSelection) {
    setView(({ revision }) => ({ selected: item, revision: revision + 1 }));
    revealEvidence();
  }

  function chooseFile(path: string, reveal = true) {
    setView(({ revision }) => ({ selected: null, path, revision: revision + 1 }));
    if (reveal) revealEvidence();
  }

  function toggle(id: string) {
    setExpanded((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  const expandKeys = useMemo(() => {
    const keys: string[] = [];
    function visit(flow: Flow, path: string[], ancestors: string[]) {
      for (const node of flow.nodes) {
        const child = childFlow(node, ancestors, subflows);
        if (!child) continue;
        keys.push(instanceId(path, node.id));
        if (!child.notAnalyzed && child.kind !== "reference") visit(child, [...path, node.id], [...ancestors, child.id]);
      }
    }
    visit(graph.main, [], []);
    return keys;
  }, [graph.main, subflows]);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());

  function renderOutline(flow: Flow, ancestors: string[] = []) {
    return <ol>{orderedSteps(flow).map((node) => {
      const child = childFlow(node, ancestors, subflows);
      return <li key={node.id}>
        <span>{node.title}</span>{node.detail ? <small className="muted">（{node.detail}）</small> : null}
        {child && (child.notAnalyzed ? <p className="muted">未分析（过长/超出输入预算）</p> :
          child.kind === "reference" || !child.nodes.length ? child.summary && <p className="muted">{child.summary}</p> :
            renderOutline(child, [...ancestors, child.id]))}
      </li>;
    })}</ol>;
  }

  const allExpanded = expandKeys.length > 0 && expandKeys.every((id) => expanded.has(id));
  const plainFlow = !result.meta.degraded ? graph.plainFlow : null;
  const textFlowHeading = plainFlow ? "执行流程（AI 总结）" : "文档章节大纲";
  const textFlow = plainFlow ? <>
    {plainFlow.summary && <p className="text-flow-summary">{plainFlow.summary}</p>}
    <ol>{plainFlow.steps.map((step, index) => <li key={index}>{step}</li>)}</ol>
  </> : renderOutline(graph.main);
  return <>
    <div className={`desk${left ? "" : " left-folded"}${right ? "" : " right-folded"}`} ref={desk} data-viewport={mobile === undefined ? "unknown" : undefined}>
      <SidePane side="left" open={left} toggle={() => setPane("left", !left)}>
        <Overview result={result} selected={view.selected} activePath={view.path} select={select} chooseFile={chooseFile} />
      </SidePane>
      <section ref={flowPanel} className="map dots" aria-label="执行流程">
        <FlowCanvas panel={flowPanel} main={graph.main} subflows={subflows} expanded={expanded} risks={graph.risks} selected={view.selected}
          select={select} clear={clear} toggle={toggle} allExpanded={allExpanded} canExpand={expandKeys.length > 0}
          toggleAll={() => setExpanded(new Set(allExpanded ? [] : expandKeys))} />
        <noscript><div className="maphead"><h2><Icon name="flow" />执行流程</h2></div>
          <p className="padded">启用 JavaScript 可使用交互流程图。下方提供{textFlowHeading}。</p>
        </noscript>
      </section>
      <SidePane side="right" open={right} toggle={() => setPane("right", !right)}>
        <EvidencePanel result={result} selected={view.selected} revision={view.revision} filePath={view.path} open={right}
          chooseFile={(path) => chooseFile(path, false)} />
      </SidePane>
    </div>
    <details className="text-flow result-strip" aria-label={textFlowHeading}>
      <summary><h2>{textFlowHeading}</h2></summary>
      {textFlow}
    </details>
    <noscript>
      <section className="text-flow result-strip" aria-label={textFlowHeading}>
        <h2>{textFlowHeading}</h2>
        {textFlow}
      </section>
    </noscript>
  </>;
}
