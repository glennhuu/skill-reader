import type { NextConfig } from "next";

import { parseEnv } from "./lib/env";

parseEnv(process.env);

const config: NextConfig = {
  agentRules: false,
  htmlLimitedBots: /.*/,
  experimental: {
    agentUpgrade: false,
  },
  serverExternalPackages: ["better-sqlite3"],
};

export default config;
