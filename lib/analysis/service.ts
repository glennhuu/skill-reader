import { randomUUID } from "node:crypto";
import { refreshPublishedResult } from "../publish";
import { logAnalysisError, logAnalysisWarning } from "./log";
import { progressBus, type Stage } from "./progress";
import { runPipeline } from "./pipeline";
import { addAlias, findAlias, findVersion, getDatabase, knownRepository, loadSavedFiles, saveFailure, saveJob, saveResult, type DatabaseConnection } from "../db/results";
import { discoverDirectories, fallbackName } from "../discover";
import { parseEnv } from "../env";
import { GitHubClient } from "../github/client";
import { RequestError } from "../github/error";
import { ingestSkill, skillEntryPath } from "../ingest/files";
import { getRepositoryTree } from "../ingest/tree";
import { type ContentLanguage, defaultContentLanguage } from "../lang";
import { createProvider, type LLMProvider } from "../llm/provider";
import { canonicalRepository } from "../routing/github";
import type { Repository } from "../routing/input";
import { treeUrl } from "../routing/paths";

export type AnalysisTarget = Repository & { commitSha: string; skillPath: string };
type Response = { analysisId: string; status: "done" | "queued" | "running"; canonicalUrl: string };
type Running = { response: Response; promise: Promise<Response> };
const jobs = globalThis as typeof globalThis & { skillReaderM2Jobs?: {
  inFlight: Map<string, Running>; active: number; waiting: (() => void)[];
} };
const queue = jobs.skillReaderM2Jobs ??= { inFlight: new Map<string, Running>(), active: 0, waiting: [] };

export async function analyze(input: AnalysisTarget, retry: boolean, client = new GitHubClient(),
  config: { background?: boolean; provider?: LLMProvider | null; db?: DatabaseConnection; requireFull?: boolean; lang?: ContentLanguage; force?: boolean } = {}) {
  const options = parseEnv(process.env);
  const db = config.db ?? getDatabase();
  const provider = config.provider !== undefined ? config.provider : createProvider(options);
  const background = Boolean(config.background);
  const repo = knownRepository(input, db) ?? await canonicalRepository(client, input);
  const target = { ...input, owner: repo.owner, repo: repo.repo };
  const cached = (row: ReturnType<typeof findVersion>) => row?.status === "done" && row.result &&
    !config.force &&
    (!row.degraded || (!config.requireFull && (!retry || !provider))) ? {
      analysisId: row.id, status: "done" as const, canonicalUrl: row.result.canonicalUrl,
    } : null;
  const alias = findAlias(target, db);
  const existing = cached(alias);
  if (existing) return existing;

  const skill = alias ? undefined : discoverDirectories(
    await getRepositoryTree(client, target, target.commitSha, target.skillPath),
  ).find(({ skillPath }) => skillPath === target.skillPath);
  if (!skill && !alias) {
    throw new RequestError("SKILL_NOT_FOUND", "No SKILL.md was found in this directory.", 404, {
      detail: `在 ${target.owner}/${target.repo}@${target.commitSha.slice(0, 7)} 的目录 ${target.skillPath || "根目录"} 中未发现 SKILL.md`,
    });
  }
  const identity = { owner: target.owner, repo: target.repo, skillPath: target.skillPath, treeSha: alias?.treeSha ?? skill!.treeSha };
  const key = JSON.stringify([options.DATABASE_URL, ...Object.values(identity)]);
  const current = queue.inFlight.get(key);
  if (current) {
    addAlias(target, { id: current.response.analysisId, treeSha: identity.treeSha }, db);
    return background ? { ...current.response } : current.promise;
  }
  const previous = alias ?? findVersion(identity, db);
  const priorResult = cached(previous);
  if (previous && priorResult) {
    addAlias(target, previous, db);
    return priorResult;
  }
  if ((config.requireFull || (config.force && previous?.result && !previous.degraded)) && !provider) {
    throw new RequestError("LLM_REQUIRED", "Analyzing new results requires an LLM provider API key.", 503, {
      detail: `当前 LLM_PROVIDER=${options.LLM_PROVIDER} 未配置对应的 API Key`,
    });
  }
  if (config.requireFull && (previous?.status === "queued" || previous?.status === "running")) {
    throw new RequestError("JOB_ACTIVE", "This version already has a running analysis job.", 409, { detail: `已有进行中的任务 ${previous.id}` });
  }
  if (previous?.status === "failed" && !retry) {
    throw new RequestError(previous.error?.code ?? "ANALYSIS_FAILED", previous.error?.message ?? "Analysis failed. Please try again.", 422, {
      detail: `历史任务 ${previous.id} 已失败，需传入 retry=true 才允许重试`,
    });
  }
  const waiting = queue.active >= options.JOB_CONCURRENCY;
  if (waiting && queue.waiting.length >= options.MAX_QUEUE_LENGTH) {
    throw new RequestError("QUEUE_FULL", "The analysis queue is full. Please try again shortly.", 503, {
      detail: `当前并发 ${queue.active}/${options.JOB_CONCURRENCY}，等待队列已达上限 ${options.MAX_QUEUE_LENGTH}`,
    });
  }
  const id = previous?.id ?? "ana_" + randomUUID();
  const canonicalCommitSha = previous?.canonicalCommitSha ?? target.commitSha;
  const canonicalUrl = previous?.result?.canonicalUrl ?? treeUrl(repo.owner, repo.repo, canonicalCommitSha, target.skillPath);
  const response: Response = { analysisId: id, status: waiting ? "queued" : "running", canonicalUrl };
  const lang = config.lang ?? defaultContentLanguage;
  const details = { id, name: fallbackName(repo, target.skillPath), lang, pipelineVersion: options.PIPELINE_VERSION };
  saveJob(target, identity, details, "queued", db);
  progressBus.open(id);
  progressBus.emit(id, {
    event: "stage",
    data: { stage: "queued", status: "queued", message: waiting ? "当前任务较多，正在排队等待…" : "任务已创建，准备开始解析…" },
  });
  const admitted = waiting ? new Promise<void>((resolve) => queue.waiting.push(resolve)) : Promise.resolve();
  if (!waiting) queue.active++;
  const promise = admitted.then(async () => {
    const started = new Date();
    const signal = AbortSignal.timeout(options.JOB_TIMEOUT_MS);
    let currentStage: Stage = "repository";
    let llmTotal = 0;
    response.status = "running";
    try {
      saveJob(target, identity, details, "running", db);
      progressBus.emit(id, {
        event: "stage",
        data: { stage: "repository", status: "done", message: `已定位 ${repo.owner}/${repo.repo} @${target.commitSha.slice(0, 7)}` },
      });
      currentStage = "discover";
      let fs = previous && loadSavedFiles(previous.id, db);
      let entry = fs && skillEntryPath(fs);
      if (!fs || !entry) {
        if (!skill) {
          progressBus.emit(id, { event: "stage", data: { stage: "discover", status: "running", message: "正在扫描仓库目录树…" } });
        }
        const discovered = skill ?? discoverDirectories(
          await getRepositoryTree(client, target, target.commitSha, target.skillPath, signal),
        ).find(({ skillPath }) => skillPath === target.skillPath);
        if (!discovered || discovered.treeSha !== identity.treeSha) {
          throw new RequestError("SKILL_NOT_FOUND", "The source for this Skill version was not found.", 404, {
            detail: `仓库 ${target.owner}/${target.repo}@${target.commitSha.slice(0, 7)} 中目录树哈希已变化或 SKILL.md 已不存在`,
          });
        }
        progressBus.emit(id, {
          event: "stage",
          data: { stage: "discover", status: "done", message: `已定位 ${target.skillPath || "仓库根目录"}（共 ${discovered.files.length} 个文件）` },
        });
        currentStage = "ingest";
        let ingestProgress = { done: 0, total: 0 };
        fs = await ingestSkill(client, repo, target.commitSha, target.skillPath, discovered.files, discovered.nestedPaths, options, signal,
          ({ done, total, file }) => {
            ingestProgress = { done, total };
            progressBus.emit(id, {
              event: "stage",
              data: {
                stage: "ingest",
                status: "running",
                progress: ingestProgress,
                message: total === 0 ? "正在复用入口缓存…" : `正在拉取代码文件（${done}/${total}${file ? ` · ${file}` : ""}）`,
              },
            });
          }, id);
        progressBus.emit(id, {
          event: "stage",
          data: {
            stage: "ingest", status: "done", progress: ingestProgress,
            message: ingestProgress.total === 0 ? "已复用入口缓存" : `已处理 ${ingestProgress.total} 个待拉取文件`,
          },
        });
        entry = discovered.entry.path.split("/").at(-1)!;
      } else {
        progressBus.emit(id, {
          event: "stage",
          data: { stage: "discover", status: "done", message: `已定位 ${target.skillPath || "仓库根目录"}` },
        });
        progressBus.emit(id, {
          event: "stage",
          data: { stage: "ingest", status: "done", message: `已复用缓存的文件信息（${fs.files.size} 个文件）` },
        });
      }
      signal.throwIfAborted();
      currentStage = "structure";
      progressBus.emit(id, { event: "stage", data: { stage: "structure", status: "running", message: "正在解析文档结构与静态风险规则…" } });
      const updatedAt = new Date();
      const entryFile = fs.files.get(entry);
      const content = entryFile?.content ?? "";
      const result = await runPipeline(fs, entry, { ...identity, canonicalCommitSha }, {
        ...details, createdAt: previous?.createdAt ?? started, updatedAt, durationMs: updatedAt.getTime() - started.getTime(),
      }, provider, signal, {
        structure: ({ graph }) => {
          const detail = { files: graph.files.length,
            references: graph.files.filter((file) => file.referenced && file.category === "doc").length,
            scripts: graph.files.filter((file) => file.category === "script").length };
          progressBus.emit(id, { event: "stage", data: { stage: "structure", status: "done", detail, message: "结构解析完成" } });
          progressBus.emit(id, { event: "partial", data: {
            overview: { name: graph.overview.name, description: graph.overview.description }, files: graph.files,
            entry: { path: graph.main.file, content: content.slice(0, 16_384), truncated: Boolean(entryFile?.truncated || content.length > 16_384) },
          } });
          if (!provider) {
            currentStage = "graph";
            progressBus.emit(id, { event: "stage", data: { stage: "graph", status: "running", message: "正在生成基础结构流程图并保存…" } });
          }
        },
        llm: (done, total, info) => {
          currentStage = "llm";
          llmTotal = total;
          progressBus.emit(id, {
            event: "stage",
            data: { stage: "llm", status: "running", progress: { done, total }, message: info?.message ?? `正在分析文档（${done}/${total}）` },
          });
        },
        llmDone: () => {
          progressBus.emit(id, {
            event: "stage",
            data: {
              stage: "llm",
              status: "done",
              ...(llmTotal ? { progress: { done: llmTotal, total: llmTotal } } : {}),
              message: "AI 理解流程完成",
            },
          });
        },
        validate: () => {
          currentStage = "validate";
          progressBus.emit(id, { event: "stage", data: { stage: "validate", status: "running", message: "正在校验原文引用与行号依据…" } });
        },
        validateDone: () => {
          progressBus.emit(id, { event: "stage", data: { stage: "validate", status: "done", message: "原文依据校验完成" } });
        },
        graph: () => {
          currentStage = "graph";
          progressBus.emit(id, { event: "stage", data: { stage: "graph", status: "running", message: "正在构建流程图并保存结果…" } });
        },
        subflowError: (file, error) => {
          logAnalysisWarning({
            analysisId: id,
            target,
            stage: "llm",
            provider: provider?.name,
            model: provider?.model,
            file,
            note: "该引用文档已跳过子流程提取",
          }, error);
        },
        error: (code) => progressBus.emit(id, { event: "error", data: { code, degraded: true } }),
      });
      signal.throwIfAborted();
      if (result.meta.degraded) {
        currentStage = "graph";
        progressBus.emit(id, { event: "stage", data: { stage: "graph", status: "running", message: "正在生成基础结构流程图并保存…" } });
      }
      const keepPrevious = Boolean(previous?.result && result.meta.degraded &&
        (!config.force || !previous.degraded || Boolean(provider)));
      if (keepPrevious) {
        saveFailure(target, identity, { code: "LLM_EXTRACTION_FAILED", message: "当前解析未生成新结果。" }, details, db);
      }
      const saved = keepPrevious ? previous!.result! : saveResult(target, result, fs, db);
      refreshPublishedResult(saved, Boolean(previous?.featured));
      const terminal = { analysisId: saved.analysisId, canonicalUrl: saved.canonicalUrl };
      progressBus.emit(id, { event: "stage", data: { stage: "graph", status: "done", message: "流程图已生成" } });
      progressBus.emit(id, { event: "done", data: terminal });
      return { ...terminal, status: "done" as const };
    } catch (error) {
      const failure = signal.aborted
        ? new RequestError("JOB_TIMEOUT", "Analysis timed out. Please try again.", 504, { detail: `作业执行耗时超过上限 ${options.JOB_TIMEOUT_MS}ms` })
        : error;
      logAnalysisError({ analysisId: id, target, stage: currentStage }, failure);
      const data = {
        code: failure instanceof RequestError ? failure.code : "ANALYSIS_FAILED",
        message: failure instanceof RequestError ? failure.message : "解析失败，请重试。",
      };
      saveFailure(target, identity, data, details, db);
      progressBus.emit(id, { event: "error", data });
      throw failure;
    } finally {
      queue.inFlight.delete(key);
      const next = queue.waiting.shift();
      if (next) next();
      else queue.active--;
    }
  });
  queue.inFlight.set(key, { response, promise });
  if (!background) return promise;
  void promise.catch(() => {});
  return { ...response };
}
