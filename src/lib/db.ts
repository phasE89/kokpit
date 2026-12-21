/**
 * Postgres connection — lazy, so `next build` never needs DATABASE_URL. Works with plain Postgres and with Neon's
 * pooler (PgBouncer transaction mode: `prepare: false`). Timestamps come back as ISO strings with microseconds (UTC),
 * dates as `YYYY-MM-DD` — the page sends `updated_at` back verbatim and the server compares it exactly.
 * `KOKPIT_DATABASE_URL` wins over `DATABASE_URL`: a database of one's own (Supabase, say) where a Marketplace
 * integration keeps `DATABASE_URL` pointed at its own.
 */
import postgres from "postgres";

export type Sql = postgres.Sql<Record<string, never>>;
/** A connection or a transaction — anything that runs a query. */
export type Q = Sql | postgres.TransactionSql<Record<string, never>>;

const g = globalThis as unknown as { __kokpitSql?: Sql };

/**
 * Postgres text of a timestamptz ("2026-11-27 10:00:00.123456+00", "…+01", "…+05:30") → ISO UTC with the
 * original fraction ("2026-11-27T10:00:00.123456Z"). Exported for tests.
 */
export function pgTimestamp(raw: string): string {
  const m = /^(\d{4,}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(\.\d+)?([+-]\d{2})(?::?(\d{2}))?(?::?(\d{2}))?$/.exec(raw.trim());
  if (!m) {
    const t = Date.parse(raw);
    return Number.isFinite(t) ? new Date(t).toISOString() : raw;
  }
  const [, d, t, frac, oh, om, os] = m;
  const off = `${oh}:${om ?? "00"}`;
  const base = new Date(`${d}T${t}${off}`);
  const secOff = os ? Number(os) * (oh.startsWith("-") ? -1 : 1) : 0;
  const iso = new Date(base.getTime() - secOff * 1000).toISOString().slice(0, 19);
  const f = (frac ?? ".0").slice(1).padEnd(6, "0").slice(0, 6);
  return `${iso}.${f}Z`;
}

export function getSql(): Sql {
  if (g.__kokpitSql) return g.__kokpitSql;
  const url = process.env.KOKPIT_DATABASE_URL || process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL není nastavená.");
  const local = /@(localhost|127\.0\.0\.1)(:\d+)?\//.test(url);
  const sql = postgres(url, {
    max: Number(process.env.KOKPIT_DB_POOL ?? 5),
    idle_timeout: 20,
    connect_timeout: 10,
    prepare: false,
    ssl: local ? false : "require",
    onnotice: () => {},
    types: {
      // timestamptz (1184) as ISO strings with microseconds; date (1082) as YYYY-MM-DD.
      tstz: { to: 1184, from: [1184], serialize: (x: string) => x, parse: (x: string) => pgTimestamp(x) },
      day: { to: 1082, from: [1082], serialize: (x: string) => x, parse: (x: string) => x },
    },
  }) as unknown as Sql;
  g.__kokpitSql = sql;
  return sql;
}
