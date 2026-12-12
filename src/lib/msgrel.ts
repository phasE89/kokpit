/** The chip of a message about an item: a ticket's Jira key, else the item's title cut to 32 characters. */
export function relLabel(rel: { title?: unknown; jira?: unknown }): string {
  if (typeof rel.jira === "string" && rel.jira) return rel.jira;
  const t = typeof rel.title === "string" ? rel.title : "";
  return t.length > 32 ? `${t.slice(0, 31).trimEnd()}…` : t;
}
