import Script from "next/script";

import { parseEnv } from "@/lib/env";

export function GoogleAnalytics() {
  if (process.env.NODE_ENV !== "production") return null;

  const { GA_MEASUREMENT_ID: id } = parseEnv(process.env);
  if (!id) return null;

  return (
    <>
      <Script id="google-analytics" strategy="afterInteractive">
        {`
          window.dataLayer = window.dataLayer || [];
          function gtag(){window.dataLayer.push(arguments);}
          gtag('js', new Date());
          gtag('config', '${id}');
        `}
      </Script>
      <Script
        src={`https://www.googletagmanager.com/gtag/js?id=${id}`}
        strategy="afterInteractive"
      />
    </>
  );
}
