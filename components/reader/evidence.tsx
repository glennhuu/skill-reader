"use client";

import { useEffect, useId, useMemo, useRef, useState, type CSSProperties } from "react";

import type { ReaderResult } from "./data";
import { Icon } from "./icon";
import { githubSource } from "./shell";
import { SourceLine } from "./source-line";

type Citation = ReaderResult["graph"]["main"]["nodes"][number]["citations"][number];
type FileData = { path: string; content: string | null; kind: "text" | "binary"; truncated: boolean };
export type EvidenceSelection = {
  id: string; kind: "node" | "edge" | "overview" | "risk"; label: string;
  title: string; detail?: string; citations: Citation[];
};

const lineHeight = 24;

export function EvidencePanel({ result, selected, revision, filePath, open, chooseFile }: {
  result: ReaderResult; selected: EvidenceSelection | null; revision: number; filePath?: string; open: boolean; chooseFile: (path: string) => void;
}) {
  const { graph, source, analysisId, updatedAt } = result;
  const [choice, setChoice] = useState({ revision, index: 0 });
  const [file, setFile] = useState<{ key: string; data: FileData } | null>(null);
  const [failedKey, setFailedKey] = useState<string>();
  const [scroll, setScroll] = useState(0);
  const [loadKey, setLoadKey] = useState(0);
  const cache = useRef(new Map<string, FileData>());
  const viewer = useRef<HTMLDivElement>(null);
  const fieldId = useId();
  const index = choice.revision === revision ? choice.index : 0;
  const hit = selected?.citations[index];
  const path = filePath ?? hit?.file ?? graph.main.file;
  const key = JSON.stringify([analysisId, updatedAt, path]);
  const activeFile = file?.key === key ? file.data : null;
  const lines = useMemo(() => activeFile?.content?.split(/\r\n|\r|\n/) ?? [], [activeFile]);
  const fileError = !activeFile && failedKey === key;
  const range = hit ? `#L${hit.startLine}${hit.endLine > hit.startLine ? "-L" + hit.endLine : ""}` : "";
  const href = githubSource(source, "blob", source.canonicalCommitSha, [source.skillPath, path].filter(Boolean).join("/")) + range;

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    async function load() {
      try {
        let data = cache.current.get(key);
        if (!data) {
          const response = await fetch(`/api/analyses/${encodeURIComponent(analysisId)}/files?${new URLSearchParams({ path })}`, {
            signal: controller.signal, cache: "no-store",
          });
          if (!response.ok) throw new Error("File request failed");
          data = await response.json() as FileData;
          if (controller.signal.aborted) return;
          if (cache.current.size >= 10) cache.current.clear();
          cache.current.set(key, data);
        }
        if (!controller.signal.aborted) setFile({ key, data });
      } catch {
        if (!controller.signal.aborted) setFailedKey(key);
      }
    }
    void Promise.resolve().then(load);
    return () => controller.abort();
  }, [analysisId, key, loadKey, open, path]);

  function scrollToHit(target?: Citation, smooth = false) {
    const panel = viewer.current;
    if (!panel) return;
    const top = target ? ((target.startLine + target.endLine) / 2 - 0.5) * lineHeight - panel.clientHeight / 2 : 0;
    panel.scrollTo({ top: Math.max(0, top), left: 0, behavior: smooth ? "smooth" : "instant" });
  }

  useEffect(() => {
    if (open && activeFile) scrollToHit(hit);
  }, [activeFile, hit, open, revision]);

  const first = Math.max(0, Math.min(lines.length - 1, Math.floor(scroll / lineHeight) - 12));
  const end = Math.min(lines.length, first + 90);
  const count = selected?.citations.length ?? 0;
  function move(step: number) {
    setChoice({ revision, index: (index + step + count) % count });
  }
  function locate() {
    scrollToHit(hit, !window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    viewer.current?.focus({ preventScroll: true });
  }

  return <>
    <div className="citation" aria-live="polite">
      {selected ? <>
        <span className="citation-kind"><Icon name="quote" />{selected.label}</span>
        <h3>{selected.title}</h3>
        {selected.detail && <p>{selected.detail}</p>}
        {hit && <div className="citation-actions">
          <button type="button" className="ref" onClick={locate}>
            {hit.file} · L{hit.startLine}{hit.endLine > hit.startLine ? `–${hit.endLine}` : ""}
          </button>
          {count > 1 && <div className="citations">
            <button type="button" aria-label="上一条依据" className="tool-button" onClick={() => move(-1)}><Icon name="left" /></button>
            <span>依据 [{index + 1}/{count}]</span>
            <button type="button" aria-label="下一条依据" className="tool-button" onClick={() => move(1)}><Icon name="right" /></button>
          </div>}
        </div>}
        {!count && <p>此条目没有可定位的原文依据。</p>}
      </> : <p>选择流程节点查看原文依据。</p>}
    </div>
    <div className="file-head">
      <label htmlFor={fieldId}>源文件</label>
      <select id={fieldId} value={path} onChange={(event) => chooseFile(event.currentTarget.value)}>
        {graph.files.map((item) => <option key={item.path} value={item.path}>{item.path}</option>)}
      </select>
      <a className="file-github" href={href} target="_blank" rel="noopener noreferrer nofollow"
        aria-label="在 GitHub 查看" title="在 GitHub 查看"><Icon name="external" />{hit && `L${hit.startLine}`}</a>
    </div>
    <div ref={viewer} className="file-lines" tabIndex={0} aria-label="文件原文"
      style={{ "--source-line-height": `${lineHeight}px` } as CSSProperties}
      onScroll={(event) => setScroll(event.currentTarget.scrollTop)}>
      {fileError ? <div className="code-message" role="alert">无法读取此文件。 <button type="button" onClick={() => {
        setFailedKey(undefined);
        setLoadKey((value) => value + 1);
      }}>重试</button></div> : !activeFile ? <p className="code-message" role="status">正在读取原文…</p>
        : activeFile.kind === "binary" ? <p className="code-message">此文件为二进制文件。</p>
          : <div className="line-stack" style={{ paddingTop: first * lineHeight, paddingBottom: (lines.length - end) * lineHeight }}>
            {lines.slice(first, end).map((line, offset) => {
              const number = first + offset + 1;
              return <SourceLine key={number} {...{ path, line, number }}
                highlighted={Boolean(hit && number >= hit.startLine && number <= hit.endLine)} />;
            })}
          </div>}
    </div>
    {activeFile?.truncated && <p className="code-note">仅显示文件的前 1 MB。</p>}
    <noscript><p className="code-message">可在 GitHub 查看文件原文。</p></noscript>
  </>;
}
