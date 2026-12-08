type Kind = "text" | "comment" | "heading" | "string" | "keyword" | "literal" | "markup";
type Token = { text: string; kind: Kind };

const languages = new Set(["py", "pyw", "sh", "bash", "zsh", "js", "cjs", "mjs", "jsx", "ts", "tsx", "json", "yaml", "yml", "fish"]);
const code = /(\/\/.*|#.*)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`[^`]*`)|(\b(?:def|class|from|import|as|return|raise|await|async|if|elif|else|then|fi|for|while|do|done|in|try|catch|except|finally|with|pass|function|export|const|let|var|type|interface|new|switch|case|break|echo|set|exit)\b)|(\b(?:true|false|null|True|False|None|\d+(?:\.\d+)?)\b)/g;
const markdown = /(^\s{0,3}#{1,6}\s.*)|(`[^`]*`)|(^\s*(?:```|~~~|>|[-+*]\s)|\[[^\]]*\]\([^)]*\)|\*\*[^*]+\*\*)/g;

export function syntaxTokens(path: string, line: string): Token[] {
  const extension = path.split(".").at(-1)?.toLowerCase() ?? "";
  const rule = extension === "md" || extension === "markdown" ? markdown : languages.has(extension) ? code : null;
  if (!rule) return [{ text: line, kind: "text" }];
  const kinds: Kind[] = rule === markdown ? ["heading", "string", "markup"] : ["comment", "string", "keyword", "literal"];
  const tokens: Token[] = [];
  let previous = 0;
  for (const match of line.matchAll(rule)) {
    const index = match.index;
    if (index > previous) tokens.push({ kind: "text", text: line.slice(previous, index) });
    const kind = kinds[match.slice(1).findIndex((group) => group !== undefined)] ?? "text";
    tokens.push({ kind, text: match[0] });
    previous = index + match[0].length;
  }
  if (previous < line.length) tokens.push({ kind: "text", text: line.slice(previous) });
  return tokens;
}

