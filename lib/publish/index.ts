import { revalidatePath, revalidateTag } from "next/cache";

import { repoUrl } from "../routing/paths";
import type { AnalysisResult } from "../schema/analysis";

export function refreshPublishedResult(result: AnalysisResult, refreshHome = false) {
  const repository = repoUrl(result.source.owner, result.source.repo);
  try {
    const paths = [repository, result.canonicalUrl];
    if (refreshHome) paths.push("/", "/zh-CN");
    for (const path of paths) revalidatePath(path);
    if (refreshHome) revalidateTag("home-skills", "max");
    revalidateTag("analysis:" + result.analysisId, "max");
    revalidateTag("repo:" + result.source.owner + "/" + result.source.repo, "max");
  } catch (error) {
    // The CLI runs outside Next. The web process also tracks SQLite changes from other connections.
    if (!(error instanceof Error && /static generation store|request scope/i.test(error.message))) {
      console.warn("解析已保存，刷新页面缓存失败", error);
    }
  }
}
