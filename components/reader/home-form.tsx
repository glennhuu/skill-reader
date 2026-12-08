"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";

import type { ContentLanguage } from "../../lib/lang";
import { parseGitHubInput } from "../../lib/routing/input";
import type { HomeLanguage } from "./home-copy";
import { Icon } from "./icon";
import { clearInApp, markInApp, setPreferredContentLang } from "./navigation";

const strings = {
  zh: {
    label: "GitHub Skill 链接", submit: "分析", submitting: "定位中…", action: "分析 Skill 链接",
    locating: "正在定位 GitHub 仓库与提交版本，随后进入解析…",
    empty: "请输入一个 GitHub 仓库或 Skill 链接", invalid: "这不像一个 GitHub 仓库链接",
    missing: "找不到该公开 GitHub 仓库、版本或文件", upstream: "暂时无法连接 GitHub，请稍后重试",
  },
  en: {
    label: "GitHub Skill URL", submit: "Analyze", submitting: "Locating…", action: "Analyze Skill link",
    locating: "Locating GitHub repository and commit before analysis…",
    empty: "Enter a GitHub repository or Skill URL", invalid: "This does not look like a GitHub repository URL",
    missing: "The public GitHub repository, version, or file could not be found", upstream: "GitHub is temporarily unavailable. Please try again.",
  },
};
const languageOptions: { code: HomeLanguage; label: string; href: string; hrefLang: ContentLanguage }[] = [
  { code: "zh", label: "简体中文", href: "/", hrefLang: "zh-CN" },
  { code: "en", label: "English", href: "/en", hrefLang: "en" },
];
export type HomeError = "empty" | "invalid" | "missing" | "upstream";

export function LanguageSwitch({ lang }: { lang: HomeLanguage }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const current = languageOptions.find((option) => option.code === lang) ?? languageOptions[0];

  useEffect(() => {
    setPreferredContentLang(current.hrefLang);
  }, [current.hrefLang]);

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

  return <details ref={ref} className="language-switch" aria-label="切换语言 / Switch language"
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
    <summary className="language-pill">
      <Icon name="globe" /><span>{current.label}</span><Icon name="down" className="language-caret" />
    </summary>
    <ul className="language-menu">
      {languageOptions.map((option) => {
        const active = option.code === lang;
        return <li key={option.code}>
          <a href={option.href} hrefLang={option.hrefLang} lang={option.hrefLang}
            aria-current={active ? "page" : undefined} className="language-option"
            onClick={(event) => {
              setPreferredContentLang(option.hrefLang);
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

export function HomeForm({ lang, initialError }: { lang: HomeLanguage; initialError?: HomeError }) {
  const [error, setError] = useState(initialError);
  const [submitting, setSubmitting] = useState(false);
  const copy = strings[lang];
  useEffect(() => {
    clearInApp();
    const reset = () => setSubmitting(false);
    window.addEventListener("pageshow", reset);
    return () => window.removeEventListener("pageshow", reset);
  }, []);

  function submit(event: FormEvent<HTMLFormElement>) {
    if (submitting) {
      event.preventDefault();
      return;
    }
    const input = event.currentTarget.elements.namedItem("url") as HTMLInputElement;
    if (!parseGitHubInput(input.value)) {
      event.preventDefault();
      clearInApp();
      setError(input.value.trim() ? "invalid" : "empty");
      input.focus();
      return;
    }
    setPreferredContentLang(lang === "en" ? "en" : "zh-CN");
    markInApp();
    setError(undefined);
    setSubmitting(true);
  }

  return <form method="get" action="/go" noValidate onSubmit={submit} className="home-form" aria-busy={submitting}>
    {lang === "en" && <input type="hidden" name="lang" value="en" />}
    <div className="input-shell" data-slot="card" aria-invalid={Boolean(error)}>
      <span className="home-link-icon"><Icon name="link" /></span>
      <label htmlFor="skill-url-input" className="sr-only">{copy.label}</label>
      <input id="skill-url-input" name="url" type="text" inputMode="url" autoComplete="off" spellCheck={false}
        placeholder="https://github.com/owner/repo/tree/main/..." aria-describedby="url-error-msg"
        aria-invalid={Boolean(error)} onChange={() => setError(undefined)} maxLength={4096} />
      <button type="submit" className="primary-button" aria-label={copy.action} disabled={submitting}>
        <Icon name={submitting ? "refresh" : "search"} />{submitting ? copy.submitting : copy.submit}
      </button>
    </div>
    {submitting && <p className="home-status" role="status" aria-live="polite">{copy.locating}</p>}
    <p id="url-error-msg" role="alert" hidden={!error}>{error ? copy[error] : ""}</p>
  </form>;
}
