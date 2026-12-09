import type { ContentLanguage } from "@/lib/lang";
import type { AnalysisResult } from "@/lib/schema/analysis";

type File = AnalysisResult["graph"]["files"][number];
type Directory = { directories: Map<string, Directory>; files: File[] };
const directory = (): Directory => ({ directories: new Map(), files: [] });
export const fileCategories = { entry: "入口", doc: "文档", script: "脚本", config: "配置", asset: "资源", binary: "二进制" };
const englishCategories = { entry: "Entry", doc: "Document", script: "Script", config: "Config", asset: "Asset", binary: "Binary" };

export function FileTree({ files, active, choose, language = "zh-CN" }: {
  files: File[]; active: string; choose: (path: string) => void; language?: ContentLanguage;
}) {
  const english = language === "en";
  const categories = english ? englishCategories : fileCategories;
  const label = english ? "Skill file tree" : "Skill 目录文件树";
  const root = directory();
  for (const file of files) {
    let branch = root;
    for (const part of file.path.split("/").slice(0, -1)) {
      if (!branch.directories.has(part)) branch.directories.set(part, directory());
      branch = branch.directories.get(part)!;
    }
    branch.files.push(file);
  }
  function render(branch: Directory, prefix = "") {
    return <ul>{[...branch.directories].map(([name, child]) => <li key={name}>
      <details open={active.startsWith(prefix + name + "/") || undefined}>
        <summary className="mono">{name}/</summary>{render(child, prefix + name + "/")}
      </details>
    </li>)}{branch.files.map((file) => <li key={file.path}>
      <button type="button" aria-current={file.path === active ? "true" : undefined} title={file.path}
        onClick={() => choose(file.path)}>
        <span className="mono">{file.path.split("/").at(-1)}</span>
        <small>{categories[file.category]}{file.referenced ? (english ? " · Referenced" : " · 已引用") : ""}
          {file.truncated ? (english ? " · Truncated" : " · 截断") : ""}</small>
      </button>
    </li>)}</ul>;
  }
  return <details className="file-tree" open>
    <summary>{label}</summary>
    <nav aria-label={label}>{render(root)}</nav>
  </details>;
}

