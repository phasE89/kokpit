-- 027: a project's symbol icon and who set its logo (owner, 9. 12. 2026: "look what a dumb icon it picked" — a new
-- project showed only the first letter of its name).
--
-- `projects.icon` = one emoji chosen by the project's session in its first setup (`PATCH /api/v1/project {icon}`) or by
-- the owner (Nastavení → Upravit projekt). Validated in src/lib/icon.ts (one grapheme, ≤ 16 UTF-16 units, a pictograph,
-- a flag or a keycap — no letters, digits, markup or control characters); the check below is only a coarse backstop.
-- Shown on the project's colour when there is no logo; always rendered as text, never as HTML.
--
-- `projects.logo_by` = who set the current logo: 'owner' (Nastavení, scripts/set-logo.ts), 'folder' (the page found
-- it in the folder at pick time), 'session' (`POST /api/v1/project/logo`). The owner's logo wins: a session may set
-- a logo only while there is none or the current one is 'folder' or 'session'. Existing logos count as the owner's;
-- a logo written without the column (an older script) is read as the owner's too.
alter table projects
  add column icon text check (icon is null or (octet_length(icon) between 1 and 64 and icon !~ '[[:cntrl:][:space:]<>&"''`\\A-Za-z]')),
  add column logo_by text check (logo_by in ('owner', 'folder', 'session'));
update projects set logo_by = 'owner' where logo is not null;
