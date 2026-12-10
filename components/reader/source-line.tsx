import { syntaxTokens } from "./syntax";

export function SourceLine({ path, line, number, highlighted = false }: {
  path: string; line: string; number: number; highlighted?: boolean;
}) {
  return <div className={highlighted ? "src-line highlight" : "src-line"} data-line={number}
    data-highlighted={highlighted || undefined}>
    <span className="line-number" aria-hidden="true">{String(number).padStart(2, "0")}</span>
    <code>{line ? syntaxTokens(path, line).map(({ kind, text }, index) =>
      <span className={`syntax-${kind}`} key={index}>{text}</span>) : " "}</code>
  </div>;
}
