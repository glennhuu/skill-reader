"use client";

import { useEffect, useRef } from "react";

import { getMessages } from "@/lib/i18n";
import { homePathFor, localeLabels, UI_LOCALES, type UiLocale } from "@/lib/i18n/locale";
import { Icon } from "./icon";
import { setPreferredContentLang, setUiLocale } from "./navigation";

const languageOptions = UI_LOCALES.map((code) => ({
  code, label: localeLabels[code], href: homePathFor(code),
}));

export function LanguageSwitch({ locale, language = locale, onChange }: {
  locale: UiLocale; language?: UiLocale; onChange?: (language: UiLocale) => void;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  const m = getMessages(locale);
  const home = !onChange;

  useEffect(() => {
    if (!home) return;
    setPreferredContentLang(locale);
    setUiLocale(locale);
  }, [home, locale]);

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
      const items = Array.from(root.querySelectorAll<HTMLElement>(".language-option"));
      if (!items.length) return;
      event.preventDefault();
      if (!root.open) {
        root.open = true;
        items[event.key === "ArrowUp" ? items.length - 1 : 0]?.focus();
        return;
      }
      const index = items.indexOf(document.activeElement as HTMLElement);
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
        const active = option.code === language;
        const content = <><span>{option.label}</span>{active && <Icon name="check" />}</>;
        function select() {
          if (ref.current) ref.current.open = false;
          if (active) return;
          setUiLocale(option.code);
          setPreferredContentLang(option.code);
          onChange?.(option.code);
        }
        return <li key={option.code}>
          {onChange ? <button type="button" lang={option.code} aria-pressed={active}
            className="language-option" onClick={select}>{content}</button>
            : <a href={option.href} hrefLang={option.code} lang={option.code}
              aria-current={active ? "page" : undefined} className="language-option"
              onClick={(event) => {
                if (active) event.preventDefault();
                select();
              }}>{content}</a>}
        </li>;
      })}
    </ul>
  </details>;
}
