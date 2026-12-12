/**
 * Converts a daily history export (src/lib/history.ts) into a file for `kokpit.py metrics` (body of PUT /api/v1/metrics).
 *   node scripts/history-to-metrics.ts export.json > metrics.json
 *   python3 -I client/kokpit.py -p <projekt> metrics metrics.json
 */
import { readFileSync } from "node:fs";
import { historyToMetrics, type HistoryRow } from "../src/lib/history.ts";

const path = process.argv[2] ?? process.env.KOKPIT_HISTORY;
if (!path) {
  console.error("node scripts/history-to-metrics.ts SOUBOR.json > metrics.json");
  process.exit(1);
}
const rows = JSON.parse(readFileSync(path, "utf8")) as HistoryRow[];
if (!Array.isArray(rows) || !rows.length) {
  console.error("Soubor má být neprázdný seznam řádků {day, cz, sk, at_, …}.");
  process.exit(1);
}
const out = historyToMetrics(rows);
process.stdout.write(JSON.stringify(out) + "\n");
console.error(`čísla: ${out.metrics.length}, body historie: ${out.points.length} (${rows.length} dní)`);
