"use client";

import dynamic from "next/dynamic";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";

import { formatBytes, formatTokens } from "@/lib/analysis/metrics";
import { orderedSteps } from "@/lib/graph/traverse";
import type { ReaderResult } from "./data";
import { EvidencePanel, type EvidenceSelection } from "./evidence";
import { childFlow, instanceId, riskEvidence, riskLevels, type Flow } from "./flow-data";
import { FlowSkeleton } from "./flow-skeleton";
import { Icon } from "./icon";
import { clearInApp } from "./navigation";

const FlowCanvas = dynamic(() => import("./flow-canvas"), { ssr: false, loading: () => <FlowSkeleton /> });
const overviewKey = "skill_reader_overview_collapsed";
const forms = { file: "文件", text: "文本", data: "数据", side_effect: "副作用", other: "其它" };
const entryLevels = { light: "轻量", medium: "适中", heavy: "偏重" };
const prerequisiteKinds = { runtime: "环境", package: "依赖", credential: "凭据", permission: "权限", script: "脚本" };

function FootprintDetails({ footprint, id, open }: {
  footprint: ReaderResult["metrics"]["footprint"]; id: string; open: boolean;
}) {
  const { idle, entry, maxContext, disk } = footprint;
  const rows = [
    { label: "常驻", estimate: { ...idle, truncated: false }, content: "frontmatter 的 name + description", detail: "装上后，每次对话都会占用" },
    { label: "激活", estimate: entry, content: "SKILL.md 全文", detail: "触发这个 Skill 时最少要读的内容" },
    { label: "引用上限", estimate: maxContext, content: `入口文件 + 已引用的文档与配置（含 ${maxContext.referencedCount} 个引用文档）`,
      detail: "走完全部子流程时的上限，不含脚本源码和资源文件" },
  ];
  return <div className="footprint-details" id={id} hidden={!open}>
    <table className="footprint-tiers" aria-label="上下文用量估算">
      <tbody>{rows.map(({ label, estimate, content, detail }) => <tr key={label} className={estimate === entry ? "footprint-primary" : undefined}>
        <th scope="row">{label}</th>
        <td className="footprint-tokens">{formatTokens(estimate.tokens, estimate)} tokens</td>
        <td>{content}<small>{detail}</small></td>
      </tr>)}</tbody>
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
  </div>;
}

function Overview({ graph, degraded, metrics, selected, select }: {
  graph: ReaderResult["graph"]; degraded: boolean; metrics: ReaderResult["metrics"];
  selected: EvidenceSelection | null; select: (item: EvidenceSelection) => void;
}) {
  const { overview, risks } = graph;
  const { footprint, prerequisites, scanCoverage } = metrics;
  const [collapsed, setCollapsed] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const riskPrefix = useId();
  const detailsId = useId();
  useEffect(() => {
    void Promise.resolve().then(() => {
      try { setCollapsed(localStorage.getItem(overviewKey) === "1"); } catch { /* Storage may be unavailable. */ }
    });
  }, []);

  function toggle() {
    setCollapsed(!collapsed);
    try { localStorage.setItem(overviewKey, collapsed ? "0" : "1"); } catch { /* Keep the current in-memory preference. */ }
  }

  const sameDescription = degraded && overview.purpose.text === overview.triggers.text;
  const descriptions: [string, typeof overview.purpose][] = sameDescription
    ? [["功能说明", {
      text: overview.purpose.text,
      citations: [...new Map([...overview.purpose.citations, ...overview.triggers.citations]
        .map((range) => [JSON.stringify(range), range])).values()],
    }]]
    : [["用途", overview.purpose], ["何时触发", overview.triggers]];
  const activation = `激活${formatTokens(footprint.entry.tokens, footprint.entry)} tokens`;
  const diskSize = formatBytes(footprint.disk.totalBytes);
  const { scannedFiles, totalFiles, unscannedFiles } = scanCoverage;
  const coverage = risks.length > 0
    ? `已扫描 ${scannedFiles}/${totalFiles} 个文件${unscannedFiles > 0 ? `（${unscannedFiles} 个资源或未拉取文件未扫描）` : ""} · 静态检测不代表安全背书`
    : unscannedFiles > 0
      ? `规则已扫描 ${scannedFiles} 个文本文件未命中已知模式；另有 ${unscannedFiles} 个资源/二进制或未拉取文件未扫描（静态检测不代表安全背书）`
      : `规则已扫描全部 ${scannedFiles} 个文本文件，未命中已知风险模式（静态检测不代表安全背书）`;

  return <section aria-label="Skill 概览" className="reader-card overview">
    <div className="overview-bar">
      <h2><span><Icon name="summary" /></span>概览</h2>
      {collapsed ? <div className="overview-compact" id="overview-body">
        <p title={overview.purpose.text}>{overview.purpose.text || "原文未提供用途说明"}</p>
        <span>{overview.inputs.length} 项输入 · {overview.outputs.length} 项输出 · {risks.length} 项风险</span>
        <span>{activation} · 磁盘 {diskSize}</span>
      </div> : <div className="overview-metrics">
        <span className="overview-metric">{activation} · <span className={`entry-weight entry-weight-${footprint.entry.level}`}>{entryLevels[footprint.entry.level]}</span></span>
        <span className="overview-metric">磁盘 {diskSize} · {footprint.disk.fileCount} 个文件</span>
        <button type="button" className="small-button" aria-expanded={detailsOpen} aria-controls={detailsId}
          onClick={() => setDetailsOpen(!detailsOpen)}>体量明细<Icon name={detailsOpen ? "up" : "down"} /></button>
      </div>}
      <button type="button" className="small-button" aria-expanded={!collapsed} aria-controls="overview-body" onClick={toggle}>{collapsed ? "展开" : "收起"}<Icon name={collapsed ? "down" : "up"} /></button>
    </div>
    {!collapsed && <div id="overview-body" className="overview-body">
      <FootprintDetails footprint={footprint} id={detailsId} open={detailsOpen} />
      <div className={sameDescription ? "overview-single" : "overview-two"}>
        {descriptions.map(([title, item]) =>
          <button type="button" key={title} className="overview-tile overview-summary" aria-pressed={selected?.id === title}
            onClick={() => select({ id: title, kind: "overview", label: "概览", title, detail: item.text, citations: item.citations })}>
            <span>{title}</span><p>{item.text || "原文未提供说明"}</p>
          </button>)}
      </div>
      <div className="overview-three">
        {([["输入", overview.inputs], ["输出", overview.outputs]] as const)
          .map(([title, items]) => <div key={title} className="overview-tile">
            <h3>{title}</h3>
            {items.length ? <ul>{items.map((item, index) => {
              const id = `${title}-${index}`;
              const badge = title === "输入" && item.required !== null ? (item.required ? "必需" : "可选") :
                title === "输出" && item.form ? forms[item.form] : null;
              return <li key={id}><button type="button" aria-pressed={selected?.id === id} onClick={() => select({
                id, kind: "overview", label: title, title: item.name, detail: item.description, citations: item.citations,
              })}>
                <span>{item.name}</span>{badge && <small className="badge">{badge}</small>}
                {item.description && <small className="overview-item-detail">{item.description}</small>}
              </button></li>;
            })}</ul> : <p className="muted">原文未提供说明</p>}
          </div>)}
        <div className="overview-tile overview-prerequisites">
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
      </div>
      <div className="risks">
        <span>风险标签：</span>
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
    </div>}
  </section>;
}

const clampSplit = (value: number) => Math.max(40, Math.min(70, value));

export function ResultWorkspace({ result }: { result: ReaderResult }) {
  const { graph } = result;
  const [view, setView] = useState<{ selected: EvidenceSelection | null; revision: number; mobileOpen: boolean }>(
    { selected: null, revision: 0, mobileOpen: false },
  );
  const [split, setSplit] = useState(60);
  const workspace = useRef<HTMLDivElement>(null);
  const flowPanel = useRef<HTMLElement>(null);
  const subflows = useMemo(() => new Map(graph.subflows.map((flow) => [flow.id, flow])), [graph.subflows]);

  useEffect(clearInApp, []);
  function select(item: EvidenceSelection) {
    setView(({ revision }) => ({ selected: item, revision: revision + 1, mobileOpen: true }));
  }
  function clear() {
    setView(({ revision }) => ({ selected: null, revision: revision + 1, mobileOpen: false }));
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
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(expandKeys));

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
  return <div className="result-content" onKeyDown={(event) => { if (event.key === "Escape") clear(); }}>
    <Overview graph={graph} degraded={result.meta.degraded} metrics={result.metrics} selected={view.selected} select={select} />
    <div className="result-workspace" ref={workspace} style={{ "--reader-split": `${split}fr`, "--reader-other": `${100 - split}fr` } as CSSProperties}>
      <section ref={flowPanel} className="reader-card flow-panel" aria-label="流程与分支图">
        <FlowCanvas panel={flowPanel} main={graph.main} subflows={subflows} expanded={expanded} risks={graph.risks} selected={view.selected}
          select={select} clear={clear} toggle={toggle} allExpanded={allExpanded}
          toggleAll={() => setExpanded(new Set(allExpanded ? [] : expandKeys))} />
        <noscript><p className="padded">启用 JavaScript 可使用交互流程图。下方提供{textFlowHeading}。</p></noscript>
      </section>
      <div className="workspace-divider" role="separator" tabIndex={0} aria-label="调整流程图与原文宽度" aria-orientation="vertical"
        aria-valuemin={40} aria-valuemax={70} aria-valuenow={Math.round(split)}
        onPointerDown={(event) => {
          if (event.button === 0) event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
          const bounds = workspace.current?.getBoundingClientRect();
          if (bounds?.width) setSplit(clampSplit((event.clientX - bounds.left) / bounds.width * 100));
        }}
        onKeyDown={(event) => {
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          event.preventDefault();
          setSplit((current) => clampSplit(current + (event.key === "ArrowLeft" ? -2 : 2)));
        }} />
      <EvidencePanel result={result} selected={view.selected} revision={view.revision} mobileOpen={view.mobileOpen}
        close={() => setView((current) => ({ ...current, mobileOpen: false }))} />
    </div>
    <section className="reader-card padded text-flow" aria-label={textFlowHeading}>
      <h2>{textFlowHeading}</h2>
      {plainFlow ? <>
        {plainFlow.summary && <p className="text-flow-summary">{plainFlow.summary}</p>}
        <ol>{plainFlow.steps.map((step, index) => <li key={index}>{step}</li>)}</ol>
      </> : renderOutline(graph.main)}
    </section>
    {graph.warnings.length > 0 && <details className="reader-card padded warnings">
      <summary>解析提示（{graph.warnings.length}）</summary>
      <ul>{graph.warnings.map((warning, index) => <li key={index}>{warning.message}</li>)}</ul>
    </details>}
  </div>;
}
