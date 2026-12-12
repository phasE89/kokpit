-- 003: project logo. Stored processed (square, ≤ 256 px, WebP or PNG, ≤ 64 kB) by src/lib/images.ts; never SVG.
-- Served to the signed-in owner by /media/logo/<slug> with a private cache and an ETag (logo_hash), so the logo is
-- not part of the page data.
alter table projects
  add column logo bytea check (logo is null or octet_length(logo) <= 65536),
  add column logo_type text check (logo_type in ('image/webp', 'image/png')),
  add column logo_hash text check (logo_hash ~ '^[0-9a-f]{16}$'),
  add constraint projects_logo_complete check ((logo is null) = (logo_type is null) and (logo is null) = (logo_hash is null));
