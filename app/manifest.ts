import type { MetadataRoute } from "next";

import { messages } from "@/lib/i18n";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Skill Reader", short_name: "Skill Reader", description: messages.en.meta.manifestDescription,
    start_url: "/", scope: "/", display: "standalone", background_color: "#f7fafa", theme_color: "#007d79",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
