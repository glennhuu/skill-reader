import { fetch as undiciFetch, ProxyAgent } from "undici";

import { parseEnv } from "../env";
import { encodePath } from "../routing/paths";
import type { Repository } from "../routing/input";
import { RequestError } from "./error";

export type GitHubConfig = Pick<ReturnType<typeof parseEnv>,
  "GITHUB_API_BASE_URL" | "GITHUB_RAW_BASE_URL" | "GITHUB_CODELOAD_BASE_URL" | "GITHUB_TOKEN" | "GITHUB_TIMEOUT_MS"
> & Partial<Pick<ReturnType<typeof parseEnv>, "GITHUB_PROXY_URL">>;

const proxyRequests = new Map<string, typeof fetch>();

/** Returns a fetch that tunnels every request through an HTTP(S) proxy, or the global fetch when no proxy is set. */
export function createGitHubRequest(proxyUrl?: string): typeof fetch {
  if (!proxyUrl) return fetch;
  let request = proxyRequests.get(proxyUrl);
  if (!request) {
    // Node's built-in fetch rejects dispatchers from a separately installed undici, so proxied
    // requests must go through undici's own fetch.
    const dispatcher = new ProxyAgent(proxyUrl);
    request = (input, init) => undiciFetch(input as string, { ...init, dispatcher } as Parameters<typeof undiciFetch>[1]) as unknown as Promise<Response>;
    proxyRequests.set(proxyUrl, request);
  }
  return request;
}

// Logs the proxy without any credentials embedded in its URL.
function proxyLabel(proxyUrl?: string) {
  if (!proxyUrl) return "";
  const { protocol, host } = new URL(proxyUrl);
  return `，经代理 ${protocol}//${host} 访问`;
}

const responseUrls = new WeakMap<Response, string>();

export async function readGitHubResponse<T>(response: Response, read: (url: string) => Promise<T>, signal?: AbortSignal): Promise<T> {
  const url = responseUrls.get(response) ?? response.url;
  try {
    signal?.throwIfAborted();
    const result = await read(url);
    signal?.throwIfAborted();
    return result;
  } catch (cause) {
    signal?.throwIfAborted();
    if (cause instanceof RequestError) throw cause;
    throw new RequestError("GITHUB_UNAVAILABLE", "GitHub is temporarily unavailable. Please try again.", 502, {
      detail: `读取 GitHub 响应失败（${url}）`,
      cause,
    });
  }
}

export class GitHubClient {
  constructor(private readonly config: GitHubConfig = parseEnv(process.env),
    private readonly request: typeof fetch = createGitHubRequest(config.GITHUB_PROXY_URL)) {}

  cacheKey(repository: Repository) {
    return JSON.stringify([this.config.GITHUB_API_BASE_URL, repository.owner.toLowerCase(), repository.repo.toLowerCase()]);
  }

  private repo({ owner, repo }: Repository) {
    return encodePath(`${owner}/${repo}`);
  }

  private async get(base: string, path: string, api: boolean, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const timeout = AbortSignal.timeout(this.config.GITHUB_TIMEOUT_MS);
    const headers: Record<string, string> = { "User-Agent": "Skill-Reader" };
    if (api) {
      headers.Accept = "application/vnd.github+json";
      if (this.config.GITHUB_TOKEN) headers.Authorization = `Bearer ${this.config.GITHUB_TOKEN}`;
    }
    const url = base.replace(/\/+$/, "") + path;
    let response: Response;
    try {
      response = await this.request(url, {
        cache: "no-store",
        headers,
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
    } catch (cause) {
      signal?.throwIfAborted();
      throw new RequestError("GITHUB_UNAVAILABLE", "GitHub is temporarily unavailable. Please try again.", 502, {
        detail: `请求 GitHub 接口失败（${url}）${proxyLabel(this.config.GITHUB_PROXY_URL)}`,
        cause,
      });
    }
    responseUrls.set(response, url);
    if (!response.ok) {
      const remaining = response.headers.get("x-ratelimit-remaining");
      const body = await response.text().catch(() => "");
      signal?.throwIfAborted();
      const snippet = body.replace(/\s+/g, " ").trim().slice(0, 300);
      const suffix = snippet ? `，上游返回：${snippet}` : "";
      if (response.status === 404 || response.status === 422) {
        throw new RequestError("GITHUB_NOT_FOUND", "GitHub could not find this public repository, version, or file.", 404, {
          detail: `GitHub 返回 HTTP ${response.status}（${url}），仓库、提交或文件不存在，或为私有仓库${suffix}`,
        });
      }
      if (response.status === 403 || response.status === 429) {
        const reason = remaining === "0"
          ? `GitHub 返回 HTTP ${response.status}（${url}），API 速率限制已耗尽，建议配置有效的 GITHUB_TOKEN${suffix}`
          : `GitHub 返回 HTTP ${response.status}（${url}），请求被拒绝或触发限流${suffix}`;
        throw new RequestError("GITHUB_LIMIT", "GitHub has limited requests. Please try again shortly.", 503, { detail: reason });
      }
      throw new RequestError("GITHUB_UNAVAILABLE", "GitHub is temporarily unavailable. Please try again.", 502, {
        detail: `GitHub 返回异常状态码 HTTP ${response.status}（${url}）${suffix}`,
      });
    }
    return response;
  }

  async api<T>(repository: Repository, suffix = "", signal?: AbortSignal): Promise<T> {
    const response = await this.get(this.config.GITHUB_API_BASE_URL, `/repos/${this.repo(repository)}${suffix}`, true, signal);
    return readGitHubResponse(response, () => response.json(), signal);
  }

  raw(repository: Repository, commitSha: string, path: string, signal?: AbortSignal) {
    return this.get(this.config.GITHUB_RAW_BASE_URL, `/${this.repo(repository)}/${commitSha}/${encodePath(path)}`, false, signal);
  }

  tarball(repository: Repository, commitSha: string, signal?: AbortSignal) {
    return this.get(this.config.GITHUB_CODELOAD_BASE_URL, `/${this.repo(repository)}/tar.gz/${commitSha}`, false, signal);
  }
}

export class ExpiringCache<T> {
  private readonly entries = new Map<string, { expiry: number; value: Promise<T> }>();

  constructor(private readonly ttl: number, private readonly capacity: number) {}

  peek(key: string) {
    const current = this.entries.get(key);
    if (current && current.expiry > Date.now()) return current.value;
    this.entries.delete(key);
  }

  get(key: string, load: () => Promise<T>): Promise<T> {
    const current = this.peek(key);
    if (current) return current;
    if (this.entries.size >= this.capacity) {
      const oldest = this.entries.keys().next().value;
      if (oldest !== undefined) this.entries.delete(oldest);
    }
    const entry = { expiry: Date.now() + this.ttl, value: load() };
    this.entries.set(key, entry);
    void entry.value.catch(() => {
      if (this.entries.get(key) === entry) this.entries.delete(key);
    });
    return entry.value;
  }
}
