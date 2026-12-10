import Link from "next/link";

import { NotFoundSkills } from "@/components/reader/not-found-skills";
import { ReaderShell } from "@/components/reader/shell";

export default function NotFound() {
  return <ReaderShell page="missing">
    <div className="wrap run">
      <div className="page-head"><h1>找不到请求的页面</h1></div>
      <section className="reader-card padded missing-card">
        <p>请检查公开 GitHub 仓库或 Skill 的链接。</p>
        <Link className="btn light" href="/">返回首页</Link>
        <NotFoundSkills />
      </section>
    </div>
  </ReaderShell>;
}
