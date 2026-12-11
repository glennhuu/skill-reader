"use client";

import dynamic from "next/dynamic";
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";

import { formatBytes, formatTokens } from "@/lib/analysis/metrics";
import { getMessages, localizeRiskLabel, localizeWarning, t, type Messages } from "@/lib/i18n";
import type { UiLocale } from "@/lib/i18n/locale";
import { orderedSteps } from "@/lib/graph/traverse";
import type { ReaderResult } from "./data";
import { EvidencePanel, type EvidenceSelection } from "./evidence";
import { FileList } from "./file-tree";
import { childFlow, instanceId, nodeEvidence, riskEvidence, type Flow } from "./flow-data";
import { FlowSkeleton } from "./flow-skeleton";
import { Icon } from "./icon";
import { clearInApp } from "./navigation";

const FlowCanvas = dynamic(() => import("./flow-canvas"), { ssr: false, loading: () => <FlowSkeleton /> });

function FootprintDetails({ footprint, m, locale }: {
  footprint: ReaderResult["metrics"]["footprint"]; m: Messages; locale: UiLocale;
}) {
  const { idle, entry, maxContext, disk } = footprint;
  const c = m.result.footprint;
  const rows = [
    { key: "resident", label: c.residentLabel, estimate: { ...idle, truncated: false },
      content: c.residentContent, detail: c.residentDetail },
    { key: "activation", label: c.activationLabel, estimate: entry,
      content: c.activationContent, detail: c.activationDetail },
    { key: "reference", label: c.referenceLabel, estimate: maxContext,
      content: t(c.referenceContent, { count: maxContext.referencedCount }), detail: c.referenceDetail },
  ];
  return <details className="footprint-details">
    <summary>{c.breakdown}</summary>
    <table className="footprint-tiers" aria-label={c.estimateLabel}>
      {rows.map(({ key, label, estimate, content, detail }) => <tbody key={key} className={estimate === entry ? "footprint-primary" : undefined}>
        <tr><th scope="row">{label}</th><td className="footprint-tokens">{formatTokens(estimate.tokens, estimate, locale)} tokens</td></tr>
        <tr><td colSpan={2}>{content}<small>{detail}</small></td></tr>
      </tbody>)}
    </table>
    <p className="footprint-note">{c.note}{maxContext.truncated && c.noteTruncated}</p>
    {disk.categories.length > 0 && <div className="footprint-disk">
      <h3>{c.diskComposition}</h3>
      {disk.totalBytes > 0 && <div className="disk-bar" aria-hidden="true">
        {disk.categories.map(({ key, ratio }) => <span className={`disk-${key}`} key={key} style={{ flexGrow: ratio }} />)}
      </div>}
      <ul className="disk-legend">{disk.categories.map(({ key, label, count, bytes }) => <li key={key}>
        <span className={`disk-swatch disk-${key}`} aria-hidden="true" />
        <span>{label} <small>{t(c.diskLegend, { count, size: formatBytes(bytes) })}</small></span>
      </li>)}</ul>
    </div>}
  </details>;
}

function Overview({ result, selected, activePath, select, chooseFile, m, locale }: {
  result: ReaderResult; selected: EvidenceSelection | null; activePath?: string;
  select: (item: EvidenceSelection) => void; chooseFile: (path: string) => void;
  m: Messages; locale: UiLocale;
}) {
  const { graph, metrics, meta, source } = result;
  const { overview, risks, warnings, files } = graph;
  const { footprint, prerequisites, scanCoverage } = metrics;
  const riskPrefix = useId();
  const o = m.result.overview;
  const running = m.result.running;

  const sameDescription = meta.degraded && overview.purpose.text === overview.triggers.text;
  const descriptions: [string, typeof overview.purpose][] = sameDescription
    ? [[o.purposeMerged, {
      text: overview.purpose.text,
      citations: [...new Map([...overview.purpose.citations, ...overview.triggers.citations]
        .map((range) => [JSON.stringify(range), range])).values()],
    }]]
    : [[o.purpose, overview.purpose], [o.triggers, overview.triggers]];
  const diskSize = formatBytes(footprint.disk.totalBytes);
  const { scannedFiles, totalFiles, unscannedFiles } = scanCoverage;
  const coverage = risks.length > 0
    ? t(running.coverageWithRisks, {
      scanned: scannedFiles, total: totalFiles,
      unscanned: unscannedFiles > 0 ? t(running.coverageUnscanned, { count: unscannedFiles }) : "",
    })
    : unscannedFiles > 0
      ? t(running.coverageCleanPartial, { scanned: scannedFiles, count: unscannedFiles })
      : t(running.coverageCleanFull, { scanned: scannedFiles });

  return <>
    <div className="pane-section overview-description">
      {descriptions.map(([title, item]) => <div key={title}>
        <h3>{title}</h3>
        {item.citations.length > 0 ? <button type="button" className="pane-item" aria-pressed={selected?.id === title}
          onClick={() => select({ id: title, kind: "overview", label: o.label, title, detail: item.text, citations: item.citations })}>
          {item.text || o.noDescription}
        </button> : <p>{item.text || o.noDescription}</p>}
      </div>)}
    </div>
    <dl className="io-list">
      {([{ key: "inputs", title: o.inputs, items: overview.inputs },
        { key: "outputs", title: o.outputs, items: overview.outputs }] as const).map(({ key, title, items }) => <div key={key}>
        <dt>{title}</dt>
        <dd>{items.length ? <ul>{items.map((item, index) => {
          const id = `${key}-${index}`;
          const badge = key === "inputs" && item.required !== null ? (item.required ? o.required : o.optional) :
            key === "outputs" && item.form ? o.forms[item.form] : null;
          return <li key={id}><button className="pane-item" type="button" aria-pressed={selected?.id === id} onClick={() => select({
            id, kind: "overview", label: title, title: item.name, detail: item.description, citations: item.citations,
          })}>
            <span>{item.name}</span>{badge && <small className="badge">{badge}</small>}
            {item.description && <small className="overview-item-detail">{item.description}</small>}
          </button></li>;
        })}</ul> : <p className="muted">{o.noDescription}</p>}</dd>
      </div>)}
    </dl>
    <details className="pane-section" open>
      <summary>{m.result.footprint.filesAndSize}</summary>
      <p className="footprint-summary">{t(m.result.footprint.summary, {
        count: footprint.disk.fileCount, size: diskSize,
        tokens: formatTokens(footprint.entry.tokens, footprint.entry, locale),
      })} <span
        className={`entry-weight entry-weight-${footprint.entry.level}`}>{m.result.footprint.entryLevels[footprint.entry.level]}</span></p>
      <FootprintDetails footprint={footprint} m={m} locale={locale} />
      <FileList {...{ files, source }} active={activePath} choose={chooseFile} />
    </details>
    <details className="pane-section running-notes" open={Boolean(prerequisites.length || risks.length || warnings.length)}>
      <summary>{running.notes}</summary>
      <div className="overview-prerequisites">
        <h3>{running.prerequisites}</h3>
        {prerequisites.length ? <ul>{prerequisites.map(({ id, kind, name, detail, citations }) => {
          const label = running.kinds[kind];
          const content = <>
            <small className="badge prerequisite-kind">{label}</small><span>{name}</span>
            <small className="overview-item-detail">{detail}</small>
          </>;
          return <li key={id}>{citations.length > 0
            ? <button type="button" className="prerequisite-item" aria-pressed={selected?.id === id}
              onClick={() => select({ id, kind: "overview", label, title: name, detail, citations })}>{content}</button>
            : <div className="prerequisite-item muted">{content}</div>}
          </li>;
        })}</ul> : <p className="muted">{running.noPrerequisites}</p>}
      </div>
      <h3>{running.riskLabels}</h3>
      <div className="risks">
        {risks.map((risk) => <button type="button" className={`risk risk-${risk.level}`} key={risk.id}
          aria-pressed={selected?.id === risk.id} aria-label={localizeRiskLabel(m, risk)}
          aria-describedby={riskPrefix + risk.id}
          onClick={() => select(riskEvidence(risk, m))}>
          <Icon name={risk.level === "high" ? "warning" : risk.level === "medium" ? "shield" : "info"} />
          {localizeRiskLabel(m, risk)} <small>×{risk.hits.length}</small>{risk.source === "ai" && <small>{running.aiAdded}</small>}
          <span className="sr-only" id={riskPrefix + risk.id}>
            {t(running.riskSr, {
              level: m.flow.riskLevels[risk.level], count: risk.hits.length,
              ai: risk.source === "ai" ? running.riskSrAi : "",
            })}
          </span>
        </button>)}
        <p className="risk-coverage">{coverage}</p>
      </div>
      {warnings.length > 0 && <>
        <h3>{running.warnings}</h3>
        <ul className="warnings">{warnings.map((warning, index) => (
          <li key={`${warning.code}-${index}`}>{localizeWarning(m, warning)}</li>
        ))}</ul>
      </>}
    </details>
  </>;
}

const mobileQuery = "(max-width: 760px)";
const defaultPanes = { desktop: { left: true, right: false }, mobile: { left: false, right: false } };

function subscribeToMobile(change: () => void) {
  const media = window.matchMedia(mobileQuery);
  media.addEventListener("change", change);
  return () => media.removeEventListener("change", change);
}

function SidePane({ side, open, toggle, children, m }: {
  side: "left" | "right"; open: boolean; toggle: () => void; children: ReactNode; m: Messages;
}) {
  const id = useId();
  const label = side === "left" ? m.result.panes.overview : m.result.panes.evidence;
  const action = t(open ? m.result.panes.collapse : m.result.panes.expand, { label });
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

export function ResultWorkspace({ result, locale = "en" }: { result: ReaderResult; locale?: UiLocale }) {
  const { graph } = result;
  const m = getMessages(locale);
  const [view, setView] = useState<{ selected: EvidenceSelection | null; path?: string; revision: number }>(() => {
    const files = new Set(graph.files.map(({ path }) => path));
    const first = orderedSteps(graph.main).find(({ citations }) => citations.some(({ file }) => files.has(file)));
    const selected = first ? nodeEvidence({ ...first, citations: first.citations.filter(({ file }) => files.has(file)) }, [], m) : null;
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

  function renderOutline(flow: Flow, ancestors: string[] = []): ReactNode {
    return <ol>{orderedSteps(flow).map((node) => {
      const child = childFlow(node, ancestors, subflows);
      return <li key={node.id}>
        <span>{node.title}</span>{node.detail ? <small className="muted">（{node.detail}）</small> : null}
        {child && (child.notAnalyzed ? <p className="muted">{m.flow.notAnalyzed}</p> :
          child.kind === "reference" || !child.nodes.length ? child.summary && <p className="muted">{child.summary}</p> :
            renderOutline(child, [...ancestors, child.id]))}
      </li>;
    })}</ol>;
  }

  const allExpanded = expandKeys.length > 0 && expandKeys.every((id) => expanded.has(id));
  const plainFlow = !result.meta.degraded ? graph.plainFlow : null;
  const textFlowHeading = plainFlow ? m.result.textFlow.plainHeading : m.result.textFlow.outlineHeading;
  const textFlow = plainFlow ? <>
    {plainFlow.summary && <p className="text-flow-summary">{plainFlow.summary}</p>}
    <ol>{plainFlow.steps.map((step, index) => <li key={index}>{step}</li>)}</ol>
  </> : renderOutline(graph.main);
  return <>
    <div className={`desk${left ? "" : " left-folded"}${right ? "" : " right-folded"}`} ref={desk} data-viewport={mobile === undefined ? "unknown" : undefined}>
      <SidePane side="left" open={left} toggle={() => setPane("left", !left)} m={m}>
        <Overview result={result} selected={view.selected} activePath={view.path} select={select} chooseFile={chooseFile}
          m={m} locale={locale} />
      </SidePane>
      <section ref={flowPanel} className="map dots" aria-label={m.result.textFlow.flowAria}>
        <FlowCanvas panel={flowPanel} main={graph.main} subflows={subflows} expanded={expanded} risks={graph.risks} selected={view.selected}
          select={select} clear={clear} toggle={toggle} allExpanded={allExpanded} canExpand={expandKeys.length > 0} m={m}
          toggleAll={() => setExpanded(new Set(allExpanded ? [] : expandKeys))} />
        <noscript><div className="maphead"><h2><Icon name="flow" />{m.flow.heading}</h2></div>
          <p className="padded">{t(m.result.textFlow.noscript, { heading: textFlowHeading })}</p>
        </noscript>
      </section>
      <SidePane side="right" open={right} toggle={() => setPane("right", !right)} m={m}>
        <EvidencePanel result={result} selected={view.selected} revision={view.revision} filePath={view.path} open={right}
          chooseFile={(path) => chooseFile(path, false)} locale={locale} />
      </SidePane>
    </div>
    <details className="text-flow result-strip" aria-label={textFlowHeading} open={Boolean(plainFlow)}>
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
