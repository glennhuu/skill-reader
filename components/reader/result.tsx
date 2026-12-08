"use client";

import dynamic from "next/dynamic";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";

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

function Overview({ graph, selected, select }: {
  graph: ReaderResult["graph"]; selected: EvidenceSelection | null; select: (item: EvidenceSelection) => void;
}) {
  const { overview, risks } = graph;
  const [collapsed, setCollapsed] = useState(false);
  const riskPrefix = useId();
  useEffect(() => {
    void Promise.resolve().then(() => {
      try { setCollapsed(localStorage.getItem(overviewKey) === "1"); } catch { /* Storage may be unavailable. */ }
    });
  }, []);

  function toggle() {
    setCollapsed(!collapsed);
    try { localStorage.setItem(overviewKey, collapsed ? "0" : "1"); } catch { /* Keep the current in-memory preference. */ }
  }

  return <section aria-label="Skill 概览" className="reader-card overview">
    <div className="overview-bar">
      <h2><span><Icon name="summary" /></span>OVERVIEW CARD</h2>
      {collapsed && <div className="overview-compact" id="overview-body">
        <p title={overview.purpose.text}>{overview.purpose.text || "原文未提供用途说明"}</p>
        <span>{overview.inputs.length} 项输入 · {overview.outputs.length} 项输出 · {risks.length} 项风险</span>
      </div>}
      <button type="button" className="small-button" aria-expanded={!collapsed} aria-controls="overview-body" onClick={toggle}>{collapsed ? "展开" : "收起"}<Icon name={collapsed ? "down" : "up"} /></button>
    </div>
    {!collapsed && <div id="overview-body" className="overview-body">
      <div className="overview-two">
        {([["用途", overview.purpose], ["何时触发", overview.triggers]] as const).map(([title, item]) =>
          <button type="button" key={title} className="overview-tile overview-summary" aria-pressed={selected?.id === title}
            onClick={() => select({ id: title, kind: "overview", label: "概览", title, detail: item.text, citations: item.citations })}>
            <span>{title}</span><p>{item.text || "原文未提供说明"}</p>
          </button>)}
      </div>
      <div className="overview-three">
        {([["输入", overview.inputs], ["输出", overview.outputs], ["依赖与工具", [...overview.dependencies, ...overview.tools]]] as const)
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
            })}</ul> : <p className="muted">{title === "依赖与工具" ? "规则未检测到依赖或工具" : "原文未提供说明"}</p>}
          </div>)}
      </div>
      <div className="risks">
        <span>风险标签：</span>
        {risks.length ? risks.map((risk) => <button type="button" className={`risk risk-${risk.level}`} key={risk.id}
          aria-pressed={selected?.id === risk.id} aria-label={risk.label}
          aria-describedby={riskPrefix + risk.id}
          onClick={() => select(riskEvidence(risk))}>
          <Icon name={risk.level === "high" ? "warning" : risk.level === "medium" ? "shield" : "info"} />
          {risk.label} <small>×{risk.hits.length}</small>{risk.source === "ai" && <small>AI 补充</small>}
          <span className="sr-only" id={riskPrefix + risk.id}>
            {riskLevels[risk.level]}，{risk.hits.length} 处命中{risk.source === "ai" ? "，AI 补充" : ""}
          </span>
        </button>) : <span>未检测到风险规则命中</span>}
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
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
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
    <Overview graph={graph} selected={view.selected} select={select} />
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
