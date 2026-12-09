import { createServer } from "node:http";
import { replyLLM } from "./llm-mock.mjs";

const primary = "abc1234" + "a".repeat(33);
const duplicate = "def5678" + "b".repeat(33);
const changed = "caf2345" + "c".repeat(33);
const versions = new Set([primary, duplicate, changed]);
const scriptReads = new Map();
const githubCalls = new Map();
const rootSkill = "---\nname: Root Skill\ndescription: Read the root guide.\n---\n# Start\nRead the guide.";
let llmCalls = 0;
let m4Calls = 0;
const text = new Map(Object.entries({
  "Skills/PDF Pack/SKILL.md": [
    "---", "name: PDF Reader", "description: Read scanned reports and fill forms.", "allowed-tools: Read Bash", "---",
    "# Read PDF", "If a report is scanned, check the OCR notes.", "", "## Fill forms", "[Forms](references/forms.md)",
    "", "```bash", "python scripts/fill.py", "```",
  ].join("\n"),
  "Skills/PDF Pack/references/forms.md": "# Prepare fields\nSet only fields that are present.\n## Validate output\nUse the field list.",
  "Skills/PDF Pack/scripts/fill.py": "import pypdf\nimport os\nshutil.rmtree('scratch')\nopen('output.txt', 'w')\n# ORIGINAL_FILE_API_ONLY_LINE",
  "Skills/PDF Pack/Nested/skill.md": "---\nname: OCR Add-on\ndescription: Recognize scanned pages.\n---\n# Rasterize",
  "Skills/Text/SKILL.md": "---\nname: Text Reader\ndescription: Extract plain text notes.\n---\n# Normalize\nUse plain text.",
  "Empty/Sub/README.md": "# No SKILL.md here",
  "Empty/Other/README.md": "# Empty directory",
}));
const commits = new Map([["main", primary], ["feature", primary], ["feature/scan", primary], ["release/one", primary]]);
const directory = (path, sha) => ({ path, sha: sha.repeat(40), type: "tree", mode: "040000" });
const blob = (path, value) => ({ path, sha: "d".repeat(40), type: "blob", mode: "100644", size: Buffer.byteLength(value) });
const milestoneText = new Map([...text].map(([path, value]) => [
  path, path === "Skills/PDF Pack/SKILL.md" || path.endsWith("/references/forms.md") ? value + "\n\nM3_READER_FIXTURE" : value,
]));
const seoText = new Map([...text].map(([path, value]) => [path,
  path === "Skills/PDF Pack/SKILL.md" || path.endsWith("/references/forms.md")
    ? value + "\n\nM4_SEO_FIXTURE\nVisit [an external site](https://spam.example/offer)." : value,
]));
for (let index = 1; index <= 11; index++) {
  const degraded = index === 2 ? "\nM3_DEGRADED_FIXTURE" : "";
  milestoneText.set(`Examples/Skill${index}/SKILL.md`,
    `---\nname: Example Skill ${index}\ndescription: Review example notes ${index}.\n---\n# Read notes\nM3_READER_FIXTURE${degraded}`);
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url, "http://127.0.0.1");
  const json = (body, status = 200) => {
    response.writeHead(status, { "Content-Type": "application/json" });
    response.end(JSON.stringify(body));
  };
  const [, type, group, owner, repo, ...extra] = url.pathname.split("/");
  if (url.pathname === "/health") return json({ ready: true });
  if (type === "api" || type === "raw") githubCalls.set(url.pathname, (githubCalls.get(url.pathname) ?? 0) + 1);
  if (url.pathname === "/github-stats") return json(Object.fromEntries(githubCalls));
  if (url.pathname === "/stats") return json(Object.fromEntries(scriptReads));
  if (url.pathname === "/llm/stats") return json({ calls: llmCalls });
  if (url.pathname === "/llm/m4-stats") return json({ calls: m4Calls });
  if (url.pathname === "/llm/chat/completions") {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const payload = JSON.parse(Buffer.concat(chunks));
    const prompt = payload.messages.at(-1).content;
    const milestone = prompt.includes("M3_READER_FIXTURE");
    const seo = prompt.includes("M4_SEO_FIXTURE");
    if (prompt.includes("M3_DEGRADED_FIXTURE")) return json({ error: { message: "Fixture extraction failed" } }, 400);
    if (seo) m4Calls++;
    else if (!milestone) llmCalls++;
    setTimeout(() => json(replyLLM(payload, milestone || seo)), milestone ? 1200 : 450);
    return;
  }
  if (type === "api" && group === "repos" && owner?.toLowerCase() === "exampleorg" &&
    ["skillbox", "milestones", "seofixture", "rootskill", "blobfixture"].includes(repo?.toLowerCase())) {
    const milestone = repo.toLowerCase() === "milestones";
    const seo = repo.toLowerCase() === "seofixture";
    const root = repo.toLowerCase() === "rootskill";
    const casing = seo ? "SeoFixture" : milestone ? "Milestones" : root ? "RootSkill" :
      repo.toLowerCase() === "blobfixture" ? "BlobFixture" : "SkillBox";
    if (!extra.length) return json({ full_name: `ExampleOrg/${casing}`, default_branch: "main" });
    if (extra[0] === "branches") return json([{ name: "main" }, { name: "feature" }, { name: "feature/scan" }]);
    if (extra[0] === "tags") return json([{ name: "release/one" }]);
    if (extra[0] === "commits") {
      const ref = decodeURIComponent(extra[1]);
      const sha = commits.get(ref) ?? [...versions].find((version) => version.startsWith(ref));
      return sha ? json({ sha }) : json({}, 404);
    }
    if (extra[0] === "git" && extra[1] === "trees" && versions.has(extra[2])) {
      if (root) return json({ sha: extra[2], truncated: false, tree: [blob("SKILL.md", rootSkill)] });
      return json({ sha: extra[2], truncated: false, tree: [
        directory("Skills", "1"), directory("Skills/PDF Pack", extra[2] === changed ? "8" : "2"),
        directory("Skills/PDF Pack/references", "3"), directory("Skills/PDF Pack/scripts", "4"),
        directory("Skills/PDF Pack/Nested", "5"), directory("Skills/Text", "6"), directory("Empty", "7"),
        directory("Empty/Sub", "9"), directory("Empty/Other", "0"),
        ...(milestone ? [directory("Examples", "a"), ...Array.from({ length: 11 }, (_, index) =>
          directory(`Examples/Skill${index + 1}`, index === 0 && extra[2] === changed ? "f" : index.toString(16)))] : []),
        ...[...(seo ? seoText : milestone ? milestoneText : text)].map(([path, value]) => blob(path, value)),
      ] });
    }
  }
  if (type === "raw" && group === "ExampleOrg" && ["SkillBox", "Milestones", "SeoFixture", "RootSkill", "BlobFixture"].includes(owner) && versions.has(repo)) {
    const path = extra.map(decodeURIComponent).join("/");
    const source = owner === "RootSkill" ? (path === "SKILL.md" ? rootSkill : undefined) :
      (owner === "SeoFixture" ? seoText : owner === "Milestones" ? milestoneText : text).get(path);
    if (source !== undefined) {
      if (owner === "SkillBox" && path.endsWith("/scripts/fill.py")) scriptReads.set(repo, (scriptReads.get(repo) ?? 0) + 1);
      response.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
      return response.end(source);
    }
  }
  return json({ message: "Mock resource not found" }, 404);
});

server.listen(Number(process.argv[2]), "127.0.0.1");
