"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";

import { getMessages } from "../../lib/i18n";
import { homePathFor, localeLabels, UI_LOCALES, type UiLocale } from "../../lib/i18n/locale";
import { parseGitHubInput } from "../../lib/routing/input";
import { mirrorUrlForTarget } from "../../lib/routing/paths";
import type { MirrorTarget } from "../../lib/routing/resolution";
import { useAnalysisNavigation } from "./analysis-navigation";
import { Icon } from "./icon";
import { clearInApp, setPreferredContentLang, setUiLocale } from "./navigation";

const languageOptions = UI_LOCALES.map((code) => ({
  code, label: localeLabels[code], href: homePathFor(code),
}));
const unchanged = () => () => {};

export function LanguageSwitch({ locale }: { locale: UiLocale }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const m = getMessages(locale);
  const current = languageOptions.find((option) => option.code === locale) ?? languageOptions[0];

  useEffect(() => {
    setPreferredContentLang(current.code);
    setUiLocale(current.code);
  }, [current.code]);

  useEffect(() => {
    function handlePointerDown(event: PointerEvent) {
      if (ref.current?.open && event.target instanceof Node && !ref.current.contains(event.target)) {
        ref.current.open = false;
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && ref.current?.open) {
        const inside = ref.current.contains(document.activeElement);
        ref.current.open = false;
        if (inside) ref.current.querySelector("summary")?.focus();
      }
    }
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  return <details ref={ref} className="language-switch" aria-label={m.home.languageSwitch.aria}
    onBlur={(event) => {
      if (ref.current?.open && event.relatedTarget instanceof Node && !ref.current.contains(event.relatedTarget)) {
        ref.current.open = false;
      }
    }}
    onKeyDown={(event) => {
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      const root = ref.current;
      if (!root) return;
      const items = Array.from(root.querySelectorAll<HTMLAnchorElement>(".language-option"));
      if (!items.length) return;
      event.preventDefault();
      if (!root.open) {
        root.open = true;
        items[event.key === "ArrowUp" ? items.length - 1 : 0]?.focus();
        return;
      }
      const index = items.indexOf(document.activeElement as HTMLAnchorElement);
      const next = index === -1
        ? (event.key === "ArrowUp" ? items.length - 1 : 0)
        : (index + (event.key === "ArrowUp" ? items.length - 1 : 1)) % items.length;
      items[next]?.focus();
    }}>
    <summary className="language-trigger" aria-label={m.home.form.switchLanguage} title={m.home.form.switchLanguage}>
      <Icon name="language" />
    </summary>
    <ul className="language-menu">
      {languageOptions.map((option) => {
        const active = option.code === locale;
        return <li key={option.code}>
          <a href={option.href} hrefLang={option.code} lang={option.code}
            aria-current={active ? "page" : undefined} className="language-option"
            onClick={(event) => {
              setUiLocale(option.code);
              setPreferredContentLang(option.code);
              if (active) event.preventDefault();
              if (ref.current) ref.current.open = false;
            }}>
            <span>{option.label}</span>
            {active && <Icon name="check" />}
          </a>
        </li>;
      })}
    </ul>
  </details>;
}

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
