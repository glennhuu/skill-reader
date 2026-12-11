import { featuredResults } from "@/lib/db/results";
import { getMessages } from "@/lib/i18n";
import type { UiLocale } from "@/lib/i18n/locale";

export function NotFoundSkills({ locale = "en" }: { locale?: UiLocale }) {
  const skills = featuredResults(6);
  if (!skills.length) return null;
  const m = getMessages(locale);
  return <section>
    <h2>{m.skills.popular}</h2>
    <ul>{skills.map(({ path, name }) => <li key={path}><a href={path}>{name}</a></li>)}</ul>
  </section>;
}
