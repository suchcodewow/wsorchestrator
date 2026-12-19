import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // `next dev` otherwise writes Next.js blocks into frontend/AGENTS.md; CLAUDE.md is where agent guidance lives here.
  agentRules: false,
  // Cloud Run: emit a standalone server bundle for a small runtime image.
  output: "standalone",
  experimental: {
    agentUpgrade: false,
    // next-auth v5 + server actions read these from the request.
    serverActions: {
      allowedOrigins: ["localhost:3000"],
    },
  },
};

export default nextConfig;
