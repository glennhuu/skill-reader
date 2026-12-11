import Link from "next/link";

import { NotFoundSkills } from "@/components/reader/not-found-skills";
import { ReaderShell } from "@/components/reader/shell";
import { getMessages } from "@/lib/i18n";
import { homePathFor } from "@/lib/i18n/locale";
import { requestUiLocale } from "@/lib/i18n/request";

export default async function NotFound() {
  const locale = await requestUiLocale();
  const m = getMessages(locale);
  return <ReaderShell page="missing" locale={locale}>
    <div className="wrap run">
      <div className="page-head"><h1>{m.notFound.title}</h1></div>
      <section className="reader-card padded missing-card">
        <p>{m.notFound.body}</p>
        <Link className="btn light" href={homePathFor(locale)}>{m.notFound.home}</Link>
        <NotFoundSkills locale={locale} />
      </section>
    </div>
  </ReaderShell>;
}
