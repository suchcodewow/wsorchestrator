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
  // Cohorts, Cohort Settings and Logistics settings → Superlatives were split between the active bootcamp's tabs and Admin Settings; old
  // bookmarks, and links in messages already sent, land where each page went. /cohorts/name-cards stays.
  async redirects() {
    const to = (source: string, destination: string) => ({ source, destination, permanent: false });
    return [
      to("/cohorts", "/scheduler/active/cohort"),
      to("/cohorts/current", "/scheduler/active/cohort"),
      to("/cohorts/deferred", "/scheduler/active/cohort?deferred=show"),
      to("/cohorts/previous", "/scheduler/active/cohort"),
      to("/cohort-settings", "/admin-settings"),
      to("/cohort-settings/:tab(hibob|employees|workday|workday-employees|automation|organization)", "/admin-settings/:tab"),
      to("/cohort-settings/channel-contacts", "/scheduler/active/channel-contacts"),
      to("/cohort-settings/slack/:path*", "/scheduler/active/slack/:path*"),
      to("/logistics-settings/superlatives", "/scheduler/active/superlatives"),
      to("/survey-results", "/scheduler/active/survey-results"),
      to("/survey-results/:path*", "/scheduler/active/survey-results/:path*"),
      to("/events/:id/surveys", "/events/:id/survey-results"),
      to("/events/:id/surveys/:path*", "/events/:id/survey-results/:path*"),
    ];
  },
};

export default nextConfig;
