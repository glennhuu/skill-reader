"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import type { ReaderResult } from "./data";
import { FileTree } from "./file-tree";
import { Icon } from "./icon";
import { githubSource, GitHubLink } from "./shell";
import { syntaxTokens } from "./syntax";

type Citation = ReaderResult["graph"]["main"]["nodes"][number]["citations"][number];
type FileData = { path: string; content: string | null; kind: "text" | "binary"; truncated: boolean };
export type EvidenceSelection = {
  id: string; kind: "node" | "edge" | "overview" | "risk"; label: string;
  title: string; detail?: string; citations: Citation[];
};

const lineHeight = 26;

export function EvidencePanel({ result, selected, revision, mobileOpen, close }: {
  result: ReaderResult; selected: EvidenceSelection | null; revision: number; mobileOpen: boolean; close: () => void;
}) {
  const { graph, source, analysisId, updatedAt } = result;
  const [choice, setChoice] = useState<{ revision: number; index: number; path: string | null }>({ revision, index: 0, path: null });
  const [file, setFile] = useState<FileData | null>(null);
  const [error, setError] = useState<{ path: string; message: string } | null>(null);
  const [scroll, setScroll] = useState(0);
  const [loadKey, setLoadKey] = useState(0);
  const cache = useRef(new Map<string, FileData>());
  const viewer = useRef<HTMLDivElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const { index, path: manualPath } = choice.revision === revision ? choice : { index: 0, path: null };
  const hit = manualPath ? undefined : selected?.citations[index];
  const path = manualPath ?? hit?.file ?? graph.main.file;
  const activeFile = file?.path === path ? file : null;
  const lines = useMemo(() => activeFile?.content?.split(/\r\n|\r|\n/) ?? [], [activeFile]);
  const fileError = !activeFile && error?.path === path ? error.message : undefined;
  const range = hit ? `#L${hit.startLine}${hit.endLine > hit.startLine ? "-L" + hit.endLine : ""}` : "";
  const href = githubSource(source, "blob", source.canonicalCommitSha, [source.skillPath, path].filter(Boolean).join("/")) + range;

  useEffect(() => {
    if (!mobileOpen || !window.matchMedia("(max-width: 1023px)").matches) return;
    const opener = document.activeElement;
    closeButton.current?.focus({ preventScroll: true });
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, [mobileOpen]);

  useEffect(() => {
    const key = JSON.stringify([analysisId, updatedAt, path]);
    const controller = new AbortController();
    async function load() {
      try {
        let data = cache.current.get(key);
        if (!data) {
          const response = await fetch(`/api/analyses/${encodeURIComponent(analysisId)}/files?${new URLSearchParams({ path })}`, {
            signal: controller.signal, cache: "no-store",
          });
          if (!response.ok) throw new Error("无法读取此文件。");
          data = await response.json() as FileData;
          if (cache.current.size >= 10) cache.current.clear();
          cache.current.set(key, data);
        }
        if (!controller.signal.aborted) setFile(data);
      } catch {
        if (!controller.signal.aborted) setError({ path, message: "无法读取此文件。" });
      }
    }
    void Promise.resolve().then(load);
    return () => controller.abort();
  }, [analysisId, loadKey, updatedAt, path]);

  useEffect(() => {
    const panel = viewer.current;
    if (!panel || !activeFile) return;
    const top = hit ? Math.max(0, ((hit.startLine + hit.endLine) / 2 - 0.5) * lineHeight - panel.clientHeight / 2) : 0;
    const behavior = hit && !window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "smooth" : "instant";
    panel.scrollTo({ top, left: 0, behavior });
  }, [activeFile, hit, revision]);

  const first = Math.max(0, Math.min(lines.length - 1, Math.floor(scroll / lineHeight) - 12));
  const end = Math.min(lines.length, first + 90);
  const move = (step: number) => {
    const count = selected?.citations.length ?? 0;
    if (count) setChoice({ revision, index: (index + step + count) % count, path: null });
  };
  function chooseFile(value: string) {
    setChoice({ revision, index, path: value });
  }

  return <>
    {mobileOpen && <div className="evidence-backdrop" aria-hidden="true" onClick={close} />}
    <section aria-label="原文依据" className={`reader-card evidence-panel ${mobileOpen ? "mobile-expanded" : ""}`}>
      <header className="workspace-bar">
        <h2><Icon name="evidence" />原文依据</h2>
        <span className="file-badge mono" title={path}>{path}</span>
        <button ref={closeButton} type="button" className="tool-button evidence-close" aria-label="关闭原文依据" onClick={close}><Icon name="close" /></button>
      </header>
      <div className="evidence-body">
        <div className="evidence-details" aria-live="polite">
          {selected ? <>
            <div className="evidence-title"><span className="badge">{selected.label}</span><h3>{selected.title}</h3></div>
            {selected.detail && <p>{selected.detail}</p>}
            {selected.citations.length > 1 && <div className="citations">
              <span>依据 [{index + 1}/{selected.citations.length}]</span>
              <button type="button" aria-label="上一条依据" className="tool-button" onClick={() => move(-1)}><Icon name="left" /></button>
              <button type="button" aria-label="下一条依据" className="tool-button" onClick={() => move(1)}><Icon name="right" /></button>
            </div>}
            {!selected.citations.length && <p>此条目没有可定位的原文依据。</p>}
          </> : <p>点击左侧任意节点查看其原文依据</p>}
        </div>
        <div className="code-viewer">
          <div className="code-toolbar">
            <label htmlFor="evidence-file" className="sr-only">选择文件</label>
            <select id="evidence-file" className="mono" value={path} onChange={(event) => chooseFile(event.target.value)}>
              {graph.files.map((item) => <option key={item.path} value={item.path}>{item.path}</option>)}
            </select>
            <GitHubLink href={href} />
          </div>
          <div ref={viewer} className="code-lines mono" tabIndex={0} aria-label="文件原文" onScroll={(event) => setScroll(event.currentTarget.scrollTop)}>
            {fileError ? <div className="code-message" role="alert">{fileError} <button type="button" onClick={() => {
              setError(null);
              setLoadKey((key) => key + 1);
            }}>重试</button></div> : !activeFile ? <p className="code-message" role="status">正在读取原文…</p>
              : activeFile.kind === "binary" ? <p className="code-message">此文件为二进制文件。</p>
                : <div className="line-stack" style={{ paddingTop: first * lineHeight, paddingBottom: (lines.length - end) * lineHeight }}>
                  {lines.slice(first, end).map((line, offset) => {
                    const number = first + offset + 1;
                    const highlighted = Boolean(hit && number >= hit.startLine && number <= hit.endLine);
                    return <div key={number} data-line={number} data-highlighted={highlighted ? "true" : undefined} className="code-line">
                      <span className="line-number" aria-hidden="true">{number}</span><span>{line
                        ? syntaxTokens(path, line).map((token, position) => <span className={`syntax-${token.kind}`} key={position}>{token.text}</span>)
                        : " "}</span>
                    </div>;
                  })}
                </div>}
          </div>
          {activeFile?.truncated && <p className="code-note">仅显示文件的前 1 MB。</p>}
        </div>
      </div>
      <FileTree files={graph.files} active={path} choose={chooseFile} />
    </section>
  </>;
}
