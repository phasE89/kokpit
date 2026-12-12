import { clientFile, serveAgentFile } from "@/lib/agentfiles";

export const dynamic = "force-dynamic";

/**
 * GET /kokpit.py — the session client as this deployment ships it (public, no login; `src/proxy.ts`). Its sha256 is
 * the ETag and `X-Kokpit-Client-Sha256`, so an agent can check what it downloaded. `.kokpit.json` points here (`klient`).
 */
function client(req: Request): Response {
  const f = clientFile();
  return serveAgentFile(req, f, "text/x-python; charset=utf-8", {
    "X-Kokpit-Client-Sha256": f.sha256,
    "Content-Disposition": 'inline; filename="kokpit.py"',
  });
}

export const GET = client;
export const HEAD = client;
