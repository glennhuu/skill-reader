import type { ReaderResult } from "./data";
import { Icon } from "./icon";
import { githubSource } from "./shell";

export function FileList({ files, source, active, choose }: {
  files: ReaderResult["graph"]["files"]; source: ReaderResult["source"];
  active: string | undefined; choose: (path: string) => void;
}) {
  return <ul className="file-list">
    {files.map(({ path }) => <li key={path}>
      <a href={githubSource(source, "blob", source.canonicalCommitSha, [source.skillPath, path].filter(Boolean).join("/"))}
        target="_blank" rel="noopener noreferrer nofollow" aria-current={path === active ? "true" : undefined}
        onClick={(event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          choose(path);
        }}>
        <Icon name="file" /><code>{path}</code>
      </a>
    </li>)}
  </ul>;
}
