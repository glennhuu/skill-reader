import { randomUUID } from "node:crypto";
import { unstable_cache } from "next/cache";
import Link from "next/link";

import { featuredResults, getDatabase } from "@/lib/db/results";
import { getMessages } from "@/lib/i18n";
import { homePathFor, type UiLocale } from "@/lib/i18n/locale";
import { Brand } from "./brand";
import { HomeForm, LanguageSwitch } from "./home-form";
import { HomeTour } from "./home-tour";
import { Icon } from "./icon";

const cacheGeneration = randomUUID();
const projectUrl = "https://github.com/GlennHuu/skill-reader";
const sampleRepository = "/github/anthropics/skills";
const sampleArt = [
  <><span className="sample-sheet" /><span className="sample-comment" /></>,
  <><span className="sample-table" /><Icon name="arrow" /><span className="sample-rows" /></>,
  <><span className="sample-leaf" /><span className="sample-leaf" /><span className="sample-leaf" />
    <span className="sample-bookmark" /></>,
  <><span className="sample-node" /><span className="sample-branch" /><span className="sample-node-sub" /></>,
  <><span className="sample-terminal" /><span className="sample-check" /></>,
  <><span className="sample-swatch" /><span className="sample-swatch" /><span className="sample-swatch" /></>,
];

export function diversifyFeatured<T extends { path: string }>(items: T[], limit: number) {
  const buckets = new Map<string, T[]>();
  for (const item of items) {
    const repo = item.path.split("/").slice(2, 4).join("/").toLowerCase();
    const list = buckets.get(repo);
    if (list) list.push(item);
    else buckets.set(repo, [item]);
  }
  const result: T[] = [];
  let round = 0;
  while (result.length < limit) {
    let added = false;
    for (const list of buckets.values()) {
      if (round < list.length) {
        result.push(list[round]);
        added = true;
        if (result.length >= limit) break;
      }
    }
    if (!added) break;
    round++;
  }
  return result;
}

async function listHomeSkills() {
  return diversifyFeatured(featuredResults(24), 6);
}

function homeResults() {
  const { $client } = getDatabase();
  // SQLite data_version tracks writers in other processes, including seed and reanalyze.
  const external = $client.pragma("data_version", { simple: true });
  const local = $client.prepare("SELECT total_changes() AS count").pluck().get();
  return unstable_cache(listHomeSkills, ["home-skills", `${cacheGeneration}:${external}:${local}`],
    { revalidate: 3600, tags: ["home-skills"] })();
}

export async function Home({ locale }: { locale: UiLocale }) {
  const m = getMessages(locale);
  const copy = m.home;
  const choices = await homeResults();
  const firstExample = choices[0];
  return <div className="home-page">
    <header className="home-bar">
      <div className="home-wrap home-bar-inner">
        <Link href={homePathFor(locale)}><Brand /></Link>
        <nav aria-label={copy.navigation}>
          <LanguageSwitch locale={locale} />
          <a className="home-github" href={projectUrl} aria-label={copy.project} title={copy.project}
            rel="noopener noreferrer nofollow">
            <Icon name="github" />
          </a>
        </nav>
      </div>
    </header>
    <main>
      <section className="home-canvas" aria-labelledby="home-heading">
        <div className="home-content">
          <div className="home-route" aria-hidden="true">
            <span /><Icon name="flow" /><span />
          </div>
          <h1 id="home-heading">{copy.heading}</h1>
          <p className="home-intro">{copy.intro}</p>
          <HomeForm locale={locale} />
          <Link className="home-trial" href={firstExample?.path ?? sampleRepository}
            prefetch={false} rel={firstExample ? undefined : "nofollow"}>
            {firstExample ? copy.trial : copy.sample} <Icon name="arrow" />
          </Link>
        </div>
      </section>
      {firstExample && <section className="home-wrap home-samples" aria-labelledby="home-samples-heading">
        <h2 id="home-samples-heading">{copy.samples}</h2>
        <div className="home-sample-grid">
          {choices.map(({ path, name }, index) => (
            <a className="home-sample" key={path} href={path}>
              <div className="home-sample-art" aria-hidden="true">{sampleArt[index % sampleArt.length]}</div>
              <div className="home-sample-text">
                <code>{path.split("/").slice(2, 4).join("/")}</code>
                <h3>{name}</h3>
              </div>
              <Icon name="arrowUpRight" className="home-sample-arrow" />
            </a>
          ))}
        </div>
      </section>}
      <HomeTour locale={locale} />
    </main>
    <footer className="home-wrap home-footer">
      <span>Skill Reader</span>
      <a href={projectUrl + "/issues/new"} target="_blank" rel="noopener noreferrer nofollow"
        aria-label={m.common.bugReport} title={m.common.bugReport}>
        <Icon name="bug" />Bug Report
      </a>
    </footer>
  </div>;
}
