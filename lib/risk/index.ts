import type { z } from "zod";

import { splitLines, type Frontmatter } from "../discover";
import type { VirtualFS } from "../ingest/files";
import type { ResolvedCitation, ResolvedOverviewItem, RiskTag } from "../schema/analysis";
import { citation, type SkillStructure } from "../structure";

type Evidence = z.infer<typeof ResolvedCitation>;
type OverviewItem = z.infer<typeof ResolvedOverviewItem>;
type Risk = z.infer<typeof RiskTag>;
type Rule = { id: string; level: Risk["level"]; label: string; pattern: RegExp };

const network = /\b(?:curl|wget|requests\.|fetch\s*\(|httpx\.|urllib\.request|Invoke-(?:WebRequest|RestMethod)|axios\.)/i;
const credential = /\b(?:[A-Z][A-Z0-9_]*_(?:API_KEY|TOKEN|SECRET)|API_KEY|TOKEN|SECRET)\b/;
const installer = /\b(?:pip3?\s+install|npm\s+(?:install|i|add)|pnpm\s+(?:add|install|i)|yarn\s+add|brew\s+install|apt(?:-get)?\s+install)\b/;
const script = /(?:^|[\s"'\x60/(])scripts\/[\w./-]+/i;

const rules: Rule[] = [
  { id: "delete-files", level: "high", label: "Deletes files",
    pattern: /\brm\s+(?:-[a-z]*[rRf][a-z]*\s+|--recursive\b)|\b(?:shutil\.rmtree|os\.(?:remove|unlink)|Remove-Item|fs\.(?:rm|unlink)(?:Sync)?)\s*\(?/ },
  { id: "sudo", level: "high", label: "Runs with elevated privileges", pattern: /(?:^|[\s;|&])sudo\b/ },
  { id: "sensitive-paths", level: "high", label: "Accesses sensitive credentials",
    pattern: /(?:~|\$HOME|\$\{HOME\})\/(?:\.ssh|\.aws)\b|(?:^|[\s/"'=])\.env\b(?!\.)/ },
  { id: "pipe-to-shell", level: "high", label: "Downloads and executes code",
    pattern: /\b(?:curl|wget)\b.*\|\s*(?:sudo\s+)?(?:\S*\/)?(?:ba|z|fi)?sh\b/ },
  { id: "dynamic-execution", level: "high", label: "Executes code dynamically", pattern: /\b(?:eval|exec)\s*\(|(?:^|[;&|]\s*)(?:eval|exec)\s+|\bInvoke-Expression\b/ },
  { id: "upload", level: "high", label: "Sends data externally",
    pattern: /\bcurl\b.*(?:--upload-file|--form\b|--json\s|-T\s|-F\s|--data(?:-[a-z]+)?\s|-d\s)|\b(?:requests|httpx|axios)\.post\b.*(?:files\s*=|data\s*=|open\s*\(|body)|\bfetch\s*\(.*\bmethod\s*:\s*["'](?:POST|PUT|PATCH)["']/i },
  { id: "local-script", level: "medium", label: "Runs local scripts", pattern: script },
  { id: "write-files", level: "medium", label: "Writes files",
    pattern: /\b(?:writeFile(?:Sync)?|write_text|write_bytes|Set-Content|Add-Content|Path\.touch)\s*\(?|\bopen\s*\(.*?,\s*["'][wax][bt+]*["']|(?:^|\s)>{1,2}\s*[^>=]/ },
  { id: "network", level: "medium", label: "Makes network requests", pattern: network },
  { id: "install", level: "medium", label: "Installs dependencies", pattern: installer },
  { id: "executable", level: "medium", label: "Changes file execute permissions", pattern: /\bchmod\s+(?:[ugoa]*\+x|[0-7]{3,4})\b/ },
  { id: "subprocess", level: "medium", label: "Spawns subprocesses",
    pattern: /\b(?:subprocess\.|child_process\b|os\.(?:system|popen)\s*\(|Start-Process\b|spawn(?:Sync)?\s*\()/ },
  { id: "runtime", level: "info", label: "Requires a runtime",
    pattern: /\b(?:python[23]?|node(?:\.js)?|ruby|libreoffice|powershell|pwsh|deno|bun)\b/i },
  { id: "api-key", level: "info", label: "Needs an external API key", pattern: credential },
];

const networkCredentials: Rule = { id: "network-credentials", level: "high", label: "Credentials with network requests", pattern: credential };
const allowedTools: Rule = { id: "allowed-tools", level: "info", label: "Declares allowed tools", pattern: /allowed-tools/ };
const uploadRule = rules.find(({ id }) => id === "upload")!;
const localScriptRule = rules.find(({ id }) => id === "local-script")!;

function commandGroups(lines: string[]) {
  const groups: { start: number; end: number; text: string }[] = [];
  let parts: string[] = [];
  let start = 0;
  for (const [index, line] of lines.entries()) {
    if (!parts.length) start = index;
    parts.push(line.trim().replace(/[\\`]$/, "").trimEnd());
    if (/[\\`]\s*$/.test(line) && index < lines.length - 1) continue;
    groups.push({ start, end: index, text: parts.join(" ") });
    parts = [];
  }
  return groups;
}

function packageNames(command: string) {
  const match = installer.exec(command);
  if (!match) return [];
  const tail = command.slice(match.index + match[0].length).trim().split(/[;&|]/, 1)[0];
  const tokens = tail.match(/"[^"]+"|'[^']+'|\S+/g) ?? [];
  const names: string[] = [];
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index].replace(/^["']|["']$/g, "");
    if (/^(?:-r|-c|-i|--requirement|--constraint|--index-url|--extra-index-url|--prefix)$/.test(token)) {
      index++;
      continue;
    }
    if (token.startsWith("-") || token.startsWith(".") || token.includes("://")) continue;
    const name = token.match(/^(?:@[a-z0-9_.-]+\/)?[a-z0-9_][a-z0-9_.-]*/i)?.[0];
    if (name) names.push(name);
  }
  return names;
}

export function scanRisk(fs: VirtualFS, structure: SkillStructure, entry: string, frontmatter: Frontmatter) {
  const risks = new Map<string, Risk>();
  const dependencies = new Map<string, OverviewItem>();
  const tools = new Map<string, OverviewItem>();
  const ruleHits = new Set<string>();
  const itemHits = new Set<string>();
  const filesByPath = new Map(structure.files.map((file) => [file.path, file]));
  const linesByPath = new Map([...fs.files.values()].filter((file) => file.content !== undefined)
    .map((file) => [file.path, splitLines(file.content!)]));
  const at = (file: string, start: number, end = start) => citation(file, linesByPath.get(file) ?? [], start, end);
  const addHit = (rule: Rule, hit: Evidence) => {
    const key = JSON.stringify([rule.id, hit.file, hit.startLine, hit.endLine]);
    if (ruleHits.has(key)) return;
    ruleHits.add(key);
    if (!risks.has(rule.id)) risks.set(rule.id, {
      id: rule.id, level: rule.level, label: rule.label, source: "rule", ruleId: rule.id, reason: null, hits: [],
    });
    risks.get(rule.id)!.hits.push(hit);
  };
  const addItem = (items: Map<string, OverviewItem>, name: string, description: string, hit: Evidence) => {
    const key = JSON.stringify([items === tools, name, hit.file, hit.startLine]);
    if (itemHits.has(key)) return;
    itemHits.add(key);
    if (!items.has(name)) items.set(name, { name, description, required: null, form: null, citations: [] });
    items.get(name)!.citations.push(hit);
  };
  const scan = (file: string, source: string[], firstLine: number, python: boolean) => {
    const hasNetwork = source.some((line) => network.test(line));
    for (const group of commandGroups(source)) {
      let evidence: Evidence | undefined;
      const hit = () => evidence ??= at(file, firstLine + group.start, firstLine + group.end);
      for (const rule of rules) {
        if (rule.pattern.test(group.text)) addHit(rule, hit());
      }
      if (!uploadRule.pattern.test(group.text) && /\b(?:(?:requests|httpx|axios)\.post|fetch)\s*\([^)]*$/.test(group.text)) {
        let continued = group.text;
        const limit = Math.min(source.length, group.end + 13);
        for (let end = group.end + 1; end < limit; end++) {
          continued += " " + source[end].trim();
          if (uploadRule.pattern.test(continued)) {
            addHit(uploadRule, at(file, firstLine + group.start, firstLine + end));
            break;
          }
          if (/^\s*\)/.test(source[end])) break;
        }
      }
      if (hasNetwork && credential.test(group.text)) addHit(networkCredentials, hit());
      for (const name of packageNames(group.text)) addItem(dependencies, name, "install command", hit());
      if (python) {
        const imports = group.text.match(/^from\s+([\w.]+)\s+import\b/)?.[1] ??
          group.text.match(/^import\s+([^#;]+)/)?.[1];
        for (const name of imports?.split(",") ?? []) {
          const imported = name.trim().match(/^\w+/)?.[0];
          if (imported) addItem(dependencies, imported, "Python import", hit());
        }
      }
    }
  };
  for (const file of structure.files) {
    const lines = linesByPath.get(file.path);
    if (!lines) continue;
    if (file.category === "script") {
      scan(file.path, lines, 1, /\.pyw?$/i.test(file.path) || /^#!.*\bpython/.test(lines[0]));
    }
    for (const block of structure.documents.get(file.path)?.code ?? []) {
      scan(file.path, splitLines(block.value), block.contentStart, /^(?:py|python)/i.test(block.language ?? ""));
    }
    if (/(?:^|\/)requirements(?:[-.][\w-]+)?\.txt$/i.test(file.path)) {
      for (const [index, line] of lines.entries()) {
        const name = line.trim().match(/^[a-z0-9][\w.-]*/i)?.[0];
        if (name && !line.includes("://")) addItem(dependencies, name, "requirements.txt", at(file.path, index + 1));
      }
    }
    if (/(?:^|\/)package\.json$/.test(file.path)) {
      try {
        const pkg = JSON.parse(lines.join("\n"));
        for (const field of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) {
          for (const name of Object.keys(pkg?.[field] ?? {})) {
            const index = lines.findIndex((line) => line.includes(`${JSON.stringify(name)}:`));
            addItem(dependencies, name, `package.json · ${field}`, at(file.path, Math.max(0, index) + 1));
          }
        }
      } catch {
        // A malformed package manifest contributes no dependencies.
      }
    }
  }
  const declared = frontmatter.fields["allowed-tools"];
  if (frontmatter.toolsRange && (typeof declared === "string" || Array.isArray(declared))) {
    const hit = at(entry, ...frontmatter.toolsRange);
    addHit(allowedTools, hit);
    const values = Array.isArray(declared) ? declared : declared.match(/[^\s,()]+(?:\([^)]*\))?/g) ?? [];
    for (const value of values) {
      if (typeof value === "string" && value.trim()) addItem(tools, value.trim(), "frontmatter · allowed-tools", hit);
    }
  }
  for (const ref of structure.referenceGraph) {
    if (filesByPath.get(ref.to)?.category !== "script") continue;
    const hit = at(ref.from, ref.line);
    addItem(tools, ref.to, "referenced script", hit);
    if (ref.kind === "command" || script.test(hit.quote)) addHit(localScriptRule, hit);
  }
  const order: Record<Risk["level"], number> = { high: 0, medium: 1, info: 2 };
  return {
    risks: [...risks.values()].sort((left, right) => order[left.level] - order[right.level]),
    dependencies: [...dependencies.values()],
    tools: [...tools.values()],
  };
}
