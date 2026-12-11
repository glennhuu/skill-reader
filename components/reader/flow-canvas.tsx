"use client";

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import {
  BaseEdge, EdgeLabelRenderer, getViewportForBounds, Handle, MarkerType, MiniMap, Position, ReactFlow,
  type Edge, type EdgeProps, type Node, type NodeProps, type ReactFlowInstance,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";

import { localizeRiskLabel, t, type Messages } from "@/lib/i18n";

import type { EvidenceSelection } from "./evidence";
import { isBranchHint, isUnverified, riskEvidence, stepLabel, type Flow, type Risk } from "./flow-data";
import { layoutFlow, type LayoutEdge, type LayoutNode } from "./flow-layout";
import { Icon } from "./icon";

type Selection = (item: EvidenceSelection) => void;
type CanvasNode = Node<LayoutNode & {
  selected: boolean; selectionId?: string; select: Selection; toggle: (id: string) => void; m: Messages;
}, "skillStep">;
type CanvasEdge = Edge<LayoutEdge & { active: boolean; selected: boolean; select: Selection }, "skillEdge">;

const nodeIcons = {
  start: "file", end: "check", step: "flow", decision: "branch", ask_user: "quote", tool_call: "code", output: "file", subflow: "layers",
} as const;

function SkillStep({ data }: NodeProps<CanvasNode>) {
  const { step, child, conditions, evidence, header, open, risks, select, selected, toggle, m } = data;
  const unverified = isUnverified(step);
  const hinted = isBranchHint(step);
  const unavailable = m.flow.unavailable;
  const descriptionId = useId();
  const description = [stepLabel(m, step.type), ...conditions, ...(unverified ? [unavailable] : [])].join(", ");
  return <div className={`graph-node graph-${step.type} ${open ? "graph-group" : ""}`}>
    <Handle type="target" position={Position.Top} isConnectable={false} />
    <div className="graph-node-header" style={{ height: header }}>
      <button type="button" data-node-id={data.id} aria-pressed={selected} aria-expanded={child ? open : undefined}
        aria-label={[step.title, step.tool, unverified && m.flow.unverified].filter(Boolean).join(" ")}
        aria-describedby={descriptionId} title={unverified ? unavailable : hinted ? step.detail : step.title}
        className={`nodrag nopan step${unverified ? " flow-unverified" : ""}${selected ? " picked node-selected" : ""}`}
        onClick={() => {
          if (child) toggle(data.id);
          select(evidence);
        }}>
        <small className="step-kind"><Icon name={hinted ? "branch" : nodeIcons[step.type]} />{stepLabel(m, step.type)}
          {child && <Icon name={open ? "down" : "right"} className="step-caret" />}
        </small>
        <strong className="graph-node-title">{step.title}</strong>
        {step.tool && <small className="mono graph-node-path">{step.tool}</small>}
        {child && child.file !== step.title && <small className="mono graph-node-path" title={child.file}>{child.file}</small>}
        {hinted && <small>{step.detail}</small>}
        {unverified && <small className="graph-unverified"><Icon name="warning" />{m.flow.unverified}</small>}
      </button>
      <span id={descriptionId} className="sr-only">{description}</span>
      {risks.length > 0 && <div className="graph-risks nowheel nopan" aria-label={m.flow.relatedRisks}>
        {risks.map((risk) => <button key={risk.id} type="button" className={`risk risk-${risk.level}`}
          aria-pressed={data.selectionId === risk.id} onClick={() => select(riskEvidence(risk, m))}>{localizeRiskLabel(m, risk)}</button>)}
      </div>}
    </div>
    {open && child && (child.notAnalyzed || child.kind === "reference" || !child.nodes.length) &&
      <p className="graph-child-summary">{child.notAnalyzed ? m.flow.notAnalyzed : child.summary ?? m.flow.noSteps}</p>}
    <Handle type="source" position={Position.Bottom} isConnectable={false} />
  </div>;
}

function SkillEdge({ id, data, markerEnd, style }: EdgeProps<CanvasEdge>) {
  if (!data?.points.length) return null;
  const path = data.points.map(({ x, y }, index) => `${index === 0 ? "M" : "L"} ${x} ${y}`).join(" ");
  return <>
    <BaseEdge id={id} path={path} markerEnd={markerEnd} style={style} />
    {data.label && data.labelPosition && <EdgeLabelRenderer>
      <button type="button" className={`graph-edge-label nodrag nopan edge-${data.kind}`}
        aria-pressed={data.selected} title={data.label} onClick={() => data.select(data.evidence)}
        style={{ transform: `translate(-50%, -50%) translate(${data.labelPosition.x}px,${data.labelPosition.y}px)` }}>
        {data.label}
      </button>
    </EdgeLabelRenderer>}
  </>;
}

const nodeTypes = { skillStep: SkillStep };
const edgeTypes = { skillEdge: SkillEdge };

export default function FlowCanvas({ panel, main, subflows, expanded, risks, selected, select, clear, toggle, toggleAll, allExpanded, canExpand, m }: {
  panel: RefObject<HTMLElement | null>;
  main: Flow; subflows: Map<string, Flow>; expanded: Set<string>; risks: Risk[]; selected: EvidenceSelection | null;
  select: Selection; clear: () => void; toggle: (id: string) => void; toggleAll: () => void; allExpanded: boolean; canExpand: boolean;
  m: Messages;
}) {
  const [minimap, setMinimap] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [fullscreenError, setFullscreenError] = useState(false);
  const [instance, setInstance] = useState<ReactFlowInstance<CanvasNode, CanvasEdge> | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const motion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 220;
  const arrangement = useMemo(() => layoutFlow(main, subflows, expanded, risks, m), [main, subflows, expanded, risks, m]);
  const nodes: CanvasNode[] = arrangement.nodes.map((node) => ({
    id: node.id, parentId: node.parentId, position: node.position, width: node.width, height: node.height,
    type: "skillStep", draggable: false, selectable: false, focusable: false,
    data: { ...node, select, toggle, selectionId: selected?.id, selected: selected?.id === node.id, m },
  }));
  const edges: CanvasEdge[] = arrangement.edges.map((edge) => {
    const isSelected = selected?.id === edge.id;
    const active = isSelected || selected?.id === edge.source || selected?.id === edge.target;
    const color = edge.kind === "error" ? "#b42318" : active ? "#0c6259" : "#86a492";
    return { id: edge.id, source: edge.source, target: edge.target, type: "skillEdge", focusable: false,
      style: { stroke: color, strokeWidth: active ? 3.5 : 1.6, strokeDasharray: edge.kind === "loop" ? "6 4" : undefined },
      markerEnd: { type: MarkerType.ArrowClosed, color, width: 16, height: 16 },
      data: { ...edge, select, active, selected: isSelected } };
  });

  useEffect(() => {
    const element = stage.current;
    if (!instance || !element) return;
    let frame = 0;
    const fit = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const { clientWidth, clientHeight } = element;
        if (!clientWidth || !clientHeight) return;
        const viewport = getViewportForBounds({ x: 0, y: 0, width: arrangement.width, height: arrangement.height },
          clientWidth, clientHeight, 0.025, 1, 0.08);
        void instance.setViewport(viewport, { duration: motion() });
      });
    };
    const observer = new ResizeObserver(fit);
    observer.observe(element);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [arrangement, instance]);

  useEffect(() => {
    const syncFullscreen = () => setFullscreen(document.fullscreenElement === panel.current);
    document.addEventListener("fullscreenchange", syncFullscreen);
    return () => document.removeEventListener("fullscreenchange", syncFullscreen);
  }, [panel]);

  async function toggleFullscreen() {
    const element = panel.current;
    if (!element) return;
    setFullscreenError(false);
    try {
      if (document.fullscreenElement === element) await document.exitFullscreen();
      else await element.requestFullscreen();
    } catch {
      setFullscreenError(true);
    }
  }

  function navigate(event: KeyboardEvent) {
    if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)) return;
    const id = (event.target as HTMLElement).closest("button")?.dataset.nodeId;
    if (!id) return;
    const forward = event.key === "ArrowDown" || event.key === "ArrowRight";
    const adjacent = arrangement.edges.filter((edge) => (forward ? edge.source : edge.target) === id)
      .map((edge) => forward ? edge.target : edge.source);
    const sibling = arrangement.nodes.findIndex((node) => node.id === id) + (forward ? 1 : -1);
    const next = adjacent[event.key === "ArrowRight" ? adjacent.length - 1 : 0] ?? arrangement.nodes[sibling]?.id;
    if (!next) return;
    event.preventDefault();
    const button = [...(stage.current?.querySelectorAll<HTMLButtonElement>("button[data-node-id]") ?? [])]
      .find((candidate) => candidate.dataset.nodeId === next);
    button?.focus({ preventScroll: true });
    if (instance && button && stage.current) {
      const target = button.getBoundingClientRect();
      const viewport = stage.current.getBoundingClientRect();
      if (target.top < viewport.top || target.bottom > viewport.bottom || target.left < viewport.left || target.right > viewport.right) {
        const current = instance.getViewport();
        void instance.setViewport({
          x: current.x + (viewport.left + viewport.right - target.left - target.right) / 2,
          y: current.y + (viewport.top + viewport.bottom - target.top - target.bottom) / 2, zoom: current.zoom,
        }, { duration: motion() });
      }
    }
  }

  const unverified = [main, ...subflows.values()].reduce((count, flow) => count + flow.nodes.filter(isUnverified).length, 0);
  const fullscreenLabel = fullscreen ? m.flow.fullscreenExit : m.flow.fullscreenEnter;
  return <>
    <header className="maphead">
      <h2><Icon name="flow" />{m.flow.heading}</h2>
      <div className="flow-tools">
        <small>{main.edges.some(({ kind }) => kind === "branch") ? m.flow.branching : m.flow.sequential}</small>
        <button type="button" className="tool-button" title={m.flow.zoomOut} aria-label={m.flow.zoomOut}
          onClick={() => void instance?.zoomOut({ duration: motion() })}><Icon name="minus" /></button>
        <button type="button" className="tool-button" title={m.flow.zoomIn} aria-label={m.flow.zoomIn}
          onClick={() => void instance?.zoomIn({ duration: motion() })}><Icon name="plus" /></button>
        <button type="button" className="tool-button" title={m.flow.toggleSubflows} aria-label={m.flow.toggleSubflows}
          aria-pressed={allExpanded} disabled={!canExpand} onClick={toggleAll}><Icon name={allExpanded ? "fold" : "unfold"} /></button>
        <button type="button" className="tool-button" title={m.flow.minimap} aria-label={m.flow.minimap} aria-pressed={minimap}
          onClick={() => setMinimap((value) => !value)}><Icon name="tree" /></button>
        <button type="button" className="tool-button" title={fullscreenLabel} aria-label={fullscreenLabel}
          onClick={toggleFullscreen}><Icon name={fullscreen ? "minimize" : "maximize"} /></button>
      </div>
    </header>
    {fullscreenError && <p className="graph-warning" role="status">{m.flow.fullscreenFailed}</p>}
    {unverified > 0 && <p className="graph-warning"><Icon name="warning" />{t(m.flow.unverifiedNodes, { count: unverified })}</p>}
    <div className="graph-stage" ref={stage} onKeyDown={navigate}>
      <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes} onInit={setInstance}
        onlyRenderVisibleElements={false} nodesDraggable={false} nodesConnectable={false} elementsSelectable={false}
        disableKeyboardA11y minZoom={0.025} maxZoom={2} zoomOnScroll panOnDrag
        fitView fitViewOptions={{ padding: 0.07, maxZoom: 1 }} onPaneClick={clear}>
        {minimap && <MiniMap ariaLabel={m.flow.minimapAria} pannable zoomable />}
      </ReactFlow>
    </div>
  </>;
}
