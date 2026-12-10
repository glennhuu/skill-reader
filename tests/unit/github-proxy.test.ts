import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";

import { createGitHubRequest, GitHubClient } from "../../lib/github/client";
import { RequestError } from "../../lib/github/error";

const repository = { owner: "Example", repo: "Proxy" };
const sha = "a".repeat(40);
const base = {
  GITHUB_API_BASE_URL: "http://api.github.test", GITHUB_RAW_BASE_URL: "http://raw.github.test",
  GITHUB_CODELOAD_BASE_URL: "http://codeload.github.test", GITHUB_TIMEOUT_MS: 5000,
};

const started: Server[] = [];
afterEach(async () => {
  await Promise.all(started.splice(0).map((server) => new Promise<void>((done) => {
    server.closeAllConnections();
    server.close(() => done());
  })));
});

async function listen(server: Server) {
  started.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

describe("GitHub proxy", () => {
  it("sends GitHub requests through the configured proxy", async () => {
    const forwarded: string[] = [];
    // Plain-HTTP origins reach an HTTP proxy as an absolute-URL request; HTTPS ones use a CONNECT tunnel.
    const proxyUrl = await listen(createServer((request, response) => {
      forwarded.push(request.url ?? "");
      response.writeHead(200, { "content-type": "text/plain" });
      response.end("# via proxy");
    }));
    const origin = await listen(createServer((_request, response) => { response.end("# from origin"); }));
    const client = new GitHubClient({ ...base, GITHUB_RAW_BASE_URL: origin, GITHUB_PROXY_URL: proxyUrl });

    expect(await (await client.raw(repository, sha, "SKILL.md")).text()).toBe("# via proxy");
    expect(forwarded).toEqual([`${origin}/Example/Proxy/${sha}/SKILL.md`]);
  });

  it("connects directly when no proxy is configured", async () => {
    const origin = await listen(createServer((_request, response) => { response.end("# from origin"); }));
    const client = new GitHubClient({ ...base, GITHUB_RAW_BASE_URL: origin });

    expect(await (await client.raw(repository, sha, "SKILL.md")).text()).toBe("# from origin");
    expect(createGitHubRequest()).toBe(fetch);
  });

  it("reuses one proxied fetch per proxy URL", () => {
    const first = createGitHubRequest("http://127.0.0.1:7890");
    expect(createGitHubRequest("http://127.0.0.1:7890")).toBe(first);
    expect(createGitHubRequest("http://127.0.0.1:7891")).not.toBe(first);
  });

  it("reports an unreachable proxy without its credentials", async () => {
    const reserved = createServer();
    const closedPort = await new Promise<number>((resolve) => {
      reserved.listen(0, "127.0.0.1", () => {
        const { port } = reserved.address() as AddressInfo;
        reserved.close(() => resolve(port));
      });
    });
    const client = new GitHubClient({ ...base, GITHUB_PROXY_URL: `http://user:secret@127.0.0.1:${closedPort}` });

    const failure = await client.raw(repository, sha, "SKILL.md").catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(RequestError);
    expect(failure).toMatchObject({ code: "GITHUB_UNAVAILABLE" });
    expect(String((failure as RequestError).detail)).toContain(`经代理 http://127.0.0.1:${closedPort} 访问`);
    expect(String((failure as RequestError).detail)).not.toContain("secret");
  });
});
