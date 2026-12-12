"use client";

import { useEffect, useId, useRef, useState } from "react";

import { formatBytes, formatTokens } from "@/lib/analysis/metrics";
import { getMessages, t } from "@/lib/i18n";
import type { UiLocale } from "@/lib/i18n/locale";
import type { ReaderResult } from "./data";
import { Icon } from "./icon";

export function FootprintSummary({ footprint, locale = "en" }: {
  footprint: ReaderResult["metrics"]["footprint"];
  locale?: UiLocale;
}) {
  const m = getMessages(locale);
  const c = m.result.footprint;
  const { idle, entry, maxContext, disk } = footprint;
  const panelId = useId();
  const rootRef = useRef<HTMLSpanElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const suppressFocusRef = useRef(false);
  const [hoverOpen, setHoverOpen] = useState(false);
  const [focusOpen, setFocusOpen] = useState(false);
  const [pinned, setPinned] = useState(false);

  const open = hoverOpen || focusOpen || pinned;

  useEffect(() => {
    if (!open) return;
    function handlePointerDown(event: PointerEvent) {
      const root = rootRef.current;
      if (root && event.target instanceof Node && !root.contains(event.target)) {
        setPinned(false);
        setHoverOpen(false);
        setFocusOpen(false);
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      const root = rootRef.current;
      const focusedInside = Boolean(root && root.contains(document.activeElement));
      setPinned(false);
      setHoverOpen(false);
      setFocusOpen(false);
      if (focusedInside && document.activeElement !== triggerRef.current) {
        suppressFocusRef.current = true;
        triggerRef.current?.focus();
      }
    }
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  const rows = [
    { key: "resident", label: c.residentLabel, estimate: { ...idle, truncated: false },
      content: c.residentContent, detail: c.residentDetail },
    { key: "activation", label: c.activationLabel, estimate: entry,
      content: c.activationContent, detail: c.activationDetail },
    { key: "reference", label: c.referenceLabel, estimate: maxContext,
      content: t(c.referenceContent, { count: maxContext.referencedCount }), detail: c.referenceDetail },
  ];
  const diskSize = formatBytes(disk.totalBytes);

  return <div className="footprint-bar" lang={locale}>
    <p className="footprint-summary">
      {t(c.summary, {
        count: disk.fileCount,
        size: diskSize,
        tokens: formatTokens(entry.tokens, entry, locale),
      })}{" "}
      <span className={`entry-weight entry-weight-${entry.level}`}>{c.entryLevels[entry.level]}</span>
    </p>
    <span
      ref={rootRef}
      className="footprint-popover"
      data-open={open ? "true" : undefined}
      onPointerEnter={(event) => {
        if (event.pointerType !== "touch") setHoverOpen(true);
      }}
      onPointerLeave={(event) => {
        if (event.pointerType !== "touch") setHoverOpen(false);
      }}
      onFocus={(event) => {
        if (suppressFocusRef.current) {
          suppressFocusRef.current = false;
          return;
        }
        if (event.target instanceof HTMLElement && event.target.matches(":focus-visible")) {
          setFocusOpen(true);
        }
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setFocusOpen(false);
        }
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        className="footprint-trigger"
        aria-label={c.breakdown}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => {
          setPinned((current) => {
            const next = !current;
            if (!next) {
              setHoverOpen(false);
              setFocusOpen(false);
            }
            return next;
          });
        }}
      >
        <Icon name="info" />
      </button>
      <div id={panelId} className="footprint-card" role="region" aria-label={c.breakdown} hidden={!open}>
        <p className="footprint-card-title">{c.breakdown}</p>
        <table className="footprint-tiers" aria-label={c.estimateLabel}>
          {rows.map(({ key, label, estimate, content, detail }) => {
            const primary = estimate === entry;
            return <tbody key={key} className={primary ? "footprint-tier footprint-primary" : "footprint-tier"}>
              <tr className="footprint-tier-head">
                <th scope="row"><span className="footprint-tier-label">{label}</span></th>
                <td className="footprint-tokens">{formatTokens(estimate.tokens, estimate, locale)} tokens</td>
              </tr>
              <tr className="footprint-tier-body">
                <td colSpan={2}>
                  <span className="footprint-tier-content">{content}</span>
                  <small className="footprint-tier-detail">{detail}</small>
                </td>
              </tr>
            </tbody>;
          })}
        </table>
        <p className="footprint-note">
          <Icon name="info" />
          <span>{c.note}{maxContext.truncated && c.noteTruncated}</span>
        </p>
        {disk.categories.length > 0 && <div className="footprint-disk">
          <h3>{c.diskComposition}</h3>
          {disk.totalBytes > 0 && <div className="disk-bar" aria-hidden="true">
            {disk.categories.map(({ key, ratio }) => <span className={`disk-${key}`} key={key} style={{ flexGrow: ratio }} />)}
          </div>}
          <ul className="disk-legend">{disk.categories.map(({ key, label, count, bytes }) => <li key={key}>
            <span className={`disk-swatch disk-${key}`} aria-hidden="true" />
            <span className="disk-legend-label">{label}</span>
            <small className="disk-legend-meta">{t(c.diskLegend, { count, size: formatBytes(bytes) })}</small>
          </li>)}</ul>
        </div>}
      </div>
    </span>
  </div>;
}
