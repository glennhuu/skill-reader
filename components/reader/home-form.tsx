"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";

import type { ContentLanguage } from "../../lib/lang";
import { parseGitHubInput } from "../../lib/routing/input";
import { mirrorUrlForTarget } from "../../lib/routing/paths";
import type { MirrorTarget } from "../../lib/routing/resolution";
import { useAnalysisNavigation } from "./analysis-navigation";
import type { HomeLanguage } from "./home-copywriting";
import { Icon } from "./icon";
import { clearInApp, setPreferredContentLang } from "./navigation";

const strings = {
  zh: {
    label: "GitHub 仓库或 Skill 链接", submit: "开始解析",
    placeholder: "粘贴 GitHub 仓库或 Skill 链接", switchLanguage: "切换语言",
    empty: "请输入一个 GitHub 仓库或 Skill 链接", invalid: "这不像一个 GitHub 仓库链接",
    javascript: "请启用 JavaScript 以解析 GitHub Skill 链接。",
  },
  en: {
    label: "GitHub repository or Skill URL", submit: "Analyze",
    placeholder: "Paste a GitHub link", switchLanguage: "Switch language",
    empty: "Enter a GitHub repository or Skill URL", invalid: "This does not look like a GitHub repository URL",
    javascript: "Enable JavaScript to analyze a GitHub Skill URL.",
  },
};
const languageOptions: { code: HomeLanguage; label: string; href: string; hrefLang: ContentLanguage }[] = [
  { code: "zh", label: "简体中文", href: "/", hrefLang: "zh-CN" },
  { code: "en", label: "English", href: "/en", hrefLang: "en" },
];
const unchanged = () => () => {};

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
    <summary className="language-trigger" aria-label={strings[lang].switchLanguage} title={strings[lang].switchLanguage}>
      <Icon name="language" />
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

export function HomeForm({ lang }: { lang: HomeLanguage }) {
  const [error, setError] = useState<"empty" | "invalid">();
  const enabled = useSyncExternalStore(unchanged, () => true, () => false);
  const field = useRef<HTMLInputElement>(null);
  const { navigate, preview } = useAnalysisNavigation();
  const copy = strings[lang];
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
    setPreferredContentLang(lang === "en" ? "en" : "zh-CN");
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
