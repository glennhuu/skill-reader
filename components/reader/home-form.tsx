"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";

import { getMessages } from "../../lib/i18n";
import { type UiLocale } from "../../lib/i18n/locale";
import { parseGitHubInput } from "../../lib/routing/input";
import { mirrorUrlForTarget } from "../../lib/routing/paths";
import type { MirrorTarget } from "../../lib/routing/resolution";
import { useAnalysisNavigation } from "./analysis-navigation";
import { Icon } from "./icon";
import { clearInApp, setPreferredContentLang, setUiLocale } from "./navigation";

const unchanged = () => () => {};

export function HomeForm({ locale }: { locale: UiLocale }) {
  const [error, setError] = useState<"empty" | "invalid">();
  const enabled = useSyncExternalStore(unchanged, () => true, () => false);
  const field = useRef<HTMLInputElement>(null);
  const { navigate, preview } = useAnalysisNavigation();
  const copy = getMessages(locale).home.form;
  useEffect(() => {
    clearInApp();
    const url = new URLSearchParams(window.location.search).get("url");
    if (url && field.current && !field.current.value) field.current.value = url.slice(0, 4096);
  }, []);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = event.currentTarget.elements.namedItem("url") as HTMLInputElement;
    const target = parseGitHubInput(input.value);
    if (!target) {
      clearInApp();
      setError(input.value.trim() ? "invalid" : "empty");
      input.focus();
      return;
    }
    setUiLocale(locale);
    setPreferredContentLang(locale);
    setError(undefined);
    const mirror: MirrorTarget = target.kind === "directory" ? {
      kind: "tree", owner: target.owner, repo: target.repo, segments: ["HEAD", ...target.path.split("/")],
    } : "segments" in target ? target : { kind: "repo", owner: target.owner, repo: target.repo };
    navigate(mirrorUrlForTarget(target), mirror, input.value);
  }

  return <form noValidate onSubmit={submit} className="home-form" aria-busy={Boolean(preview)}>
    <div className="input-shell" data-slot="card" aria-invalid={Boolean(error)}>
      <Icon name="link" className="home-link-icon" />
      <label htmlFor="skill-url-input" className="sr-only">{copy.label}</label>
      <input ref={field} id="skill-url-input" name="url" type="text" inputMode="url" autoComplete="off" spellCheck={false}
        placeholder={copy.placeholder} aria-describedby="url-error-msg"
        aria-invalid={Boolean(error)} onChange={() => setError(undefined)} maxLength={4096} />
      <button type="submit" className="home-submit" disabled={!enabled || Boolean(preview)}>
        {copy.submit}<Icon name="arrow" />
      </button>
    </div>
    {!enabled && <p className="home-noscript">{copy.javascript}</p>}
    <p id="url-error-msg" role="alert" hidden={!error}>{error ? copy[error] : ""}</p>
    {preview}
  </form>;
}
