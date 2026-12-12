/**
 * The served build (`process.env.KOKPIT_BUILD`, a 12-character hash fixed at build time): an open page compares it with
 * its own and loads the new version (`src/lib/version.ts`). Behind the session like every page (proxy), nothing else
 * in the body; static per deployment, so asking costs no function run.
 */
export const dynamic = "force-static";

export function GET() {
  return Response.json({ build: process.env.KOKPIT_BUILD ?? "dev" });
}
