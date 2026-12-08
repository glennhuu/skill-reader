import { randomUUID } from "node:crypto";
import { unstable_cache } from "next/cache";
import Image from "next/image";
import Link from "next/link";

import { featuredResults, getDatabase } from "@/lib/db/results";
import { Brand } from "./brand";
import { homeCopy, type HomeLanguage } from "./home-copy";
import { HomeForm, LanguageSwitch, type HomeError } from "./home-form";

const cacheGeneration = randomUUID();
const errors = new Set(["empty", "invalid", "missing", "upstream"]);
const illustrations = ["io", "flow", "evidence", "risk"];

async function listHomeSkills() {
  return featuredResults(3);
}

function homeResults() {
  const { $client } = getDatabase();
  // SQLite data_version tracks writers in other processes, including seed and reanalyze.
  const external = $client.pragma("data_version", { simple: true });
  const local = $client.prepare("SELECT total_changes() AS count").pluck().get();
  return unstable_cache(listHomeSkills, ["home-skills", `${cacheGeneration}:${external}:${local}`],
    { revalidate: 3600, tags: ["home-skills"] })();
}

export type HomeProps = { searchParams: Promise<{ error?: string }> };

export async function Home({ lang, searchParams }: HomeProps & { lang: HomeLanguage }) {
  const { error } = await searchParams;
  const copy = homeCopy[lang];
  const choices = await homeResults();
  return <>
    <header className="home-bar">
      <LanguageSwitch lang={lang} />
    </header>
    <main>
      <section className="home-canvas" aria-labelledby="home-heading">
        <div className="home-main">
          <div className="home-content">
            <div className="home-identity">
              <h1 id="home-heading"><Brand /></h1>
              <p>{copy.tagline}</p>
            </div>
            <HomeForm lang={lang} initialError={error && errors.has(error) ? error as HomeError : undefined} />
            <div className="home-help">
              <p>{copy.try} <span aria-hidden="true">·</span> {choices.length ? choices.map(({ path, name }) =>
                <a key={path} href={path}>{name}</a>) :
                <Link href="/github/anthropics/skills" prefetch={false} rel="nofollow">{copy.sample}</Link>}</p>
              <p>{copy.safety}</p>
            </div>
          </div>
        </div>
      </section>
      <div className="home-sections reader-wrap">
        <section aria-labelledby="home-features">
          <h2 id="home-features">{copy.featuresTitle}</h2>
          <div className="home-feature-grid">{copy.features.map(([title, description, alt], index) =>
            <article className="reader-card home-feature" key={title}>
              <Image src={`/home/${illustrations[index]}.svg`} alt={alt} width={320} height={144} unoptimized />
              <div className="padded"><h3>{title}</h3><p>{description}</p></div>
            </article>)}</div>
        </section>
      </div>
    </main>
    <footer className="reader-wrap home-footer">
      <section><h2>{copy.about}</h2><p>{copy.aboutText}</p></section>
      <section><h2>{copy.privacy}</h2><p>{copy.privacyText}</p></section>
      <nav aria-label={lang === "zh" ? "页脚导航" : "Footer navigation"}>
        <a href="https://github.com/GlennHuu/skill-reader" rel="noopener noreferrer nofollow">{copy.project}</a>
      </nav>
    </footer>
  </>;
}
