import { getDatabase } from "@/lib/db/results";
import { noStoreJson } from "@/lib/http/api";

export const dynamic = "force-dynamic";

export function GET() {
  try {
    const { $client } = getDatabase();
    $client.transaction(() => {
      $client.prepare("SELECT id FROM analyses LIMIT 1").get();
      // Exercise the write connection without altering analysis data.
      $client.exec("UPDATE analyses SET id = id WHERE 0");
    }).immediate();
    return noStoreJson({ ok: true });
  } catch {
    return noStoreJson({ ok: false }, 503);
  }
}
