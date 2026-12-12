import type { NextConfig } from "next";
import { execSync } from "node:child_process";
import { createHash } from "node:crypto";

/**
 * This build's identity, inlined into client and server bundles as `process.env.KOKPIT_BUILD` and served by `/verze`:
 * a page whose own value differs from the served one is an older build (`src/lib/version.ts`). Deterministic per build
 * (the config may be evaluated more than once): the Vercel deployment, else the git commit (local builds), else "dev".
 * Only a short hash leaves the server, not the deployment id itself.
 */
function buildId(): string {
  const from = ["KOKPIT_BUILD_ID", "VERCEL_DEPLOYMENT_ID", "VERCEL_GIT_COMMIT_SHA"].find((k) => process.env[k]);
  let raw = from ? (process.env[from] as string) : "";
  if (!raw) {
    try { raw = execSync("git rev-parse HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim(); } catch { /* no git */ }
  }
  const id = raw ? createHash("sha256").update(raw).digest("hex").slice(0, 12) : "dev";
  // in the build log: which source gave the identity ("dev" = new versions are not detected)
  if (process.argv.includes("build")) console.log(`Kokpit build ${id} (${from ?? (raw ? "git" : "none")})`);
  return id;
}

// Security headers that do not depend on the request. The CSP carries a per-request nonce, so it is set in
// `src/proxy.ts`; everything here is static and applies to every response, including API routes and assets.
const SECURITY_HEADERS = [
  { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive, nosnippet" },
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  env: { KOKPIT_BUILD: buildId() },
  // No image optimiser: /_next/image does not exist (decision images are data URIs, icons are static files).
  images: { unoptimized: true },
  devIndicators: false,
  // The public agent files (`src/lib/agentfiles.ts`) are read from the repository at run time: ship them with the routes.
  outputFileTracingIncludes: {
    "/napojeni": ["./client/CONNECT.md", "./client/NAPOJENI.md"],
    "/kokpit.py": ["./client/kokpit.py"],
  },
  // Next 16.4 would otherwise write AGENTS.md when `next dev` runs from an agent.
  agentRules: false,
  experimental: {
    // Otherwise `next build` started by an agent can exit 1 to show an upgrade recommendation.
    agentUpgrade: false,
    // Logo upload goes through a server action (built-in Origin check); Vercel itself caps bodies at 4.5 MB.
    serverActions: { bodySizeLimit: "4mb" },
  },
  async headers() {
    return [{ source: "/:path*", headers: SECURITY_HEADERS }];
  },
};

export default nextConfig;
