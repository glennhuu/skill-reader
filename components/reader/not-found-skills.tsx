import { featuredResults } from "@/lib/db/results";

export function NotFoundSkills() {
  const skills = featuredResults(6);
  if (!skills.length) return null;
  return <section>
    <h2>热门 skill 解析</h2>
    <ul>{skills.map(({ path, name }) => <li key={path}><a href={path}>{name}</a></li>)}</ul>
  </section>;
}
