-- 020: connecting a project from its folder. The client (kokpit.py connect) makes the project's token on the owner's
-- computer and sends only its sha256 with a name; the owner confirms the request in Kokpit with one tap and only then
-- the project exists. The server never sees the token. `poll_hash` = sha256 of a separate secret with which the client
-- asks how the request stands; `code` is for people to compare (it grants nothing). Rows live for 15 minutes.
create table connect_requests (
  id          text primary key check (id ~ '^[A-Za-z0-9_-]{22}$'),
  code        text not null check (code ~ '^[A-Z2-9]{8}$'),
  name        text not null check (char_length(name) between 1 and 80),
  token_hash  text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  token_hint  text not null check (char_length(token_hint) = 4),
  poll_hash   text not null check (poll_hash ~ '^[0-9a-f]{64}$'),
  status      text not null default 'pending' check (status in ('pending', 'approved', 'refused')),
  slug        text,
  ip          text,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null default now() + interval '15 minutes'
);
create index connect_requests_expires on connect_requests (expires_at);
