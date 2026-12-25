-- One small table holds the whole trial. Only the game server can touch it:
-- row level security is on with no policies, so phones can't read or write it directly.
create table if not exists public.btc_rows (
  scope      text not null,
  kind       text not null,
  key        text not null,
  data       jsonb not null,
  updated_at timestamptz not null default clock_timestamp(),
  primary key (scope, kind, key)
);
create index if not exists btc_rows_changed on public.btc_rows (scope, updated_at);
alter table public.btc_rows enable row level security;
revoke all on public.btc_rows from public, anon, authenticated;
grant select, insert, update on public.btc_rows to service_role;

create or replace function public.btc_touch() returns trigger
language plpgsql set search_path = '' as $$
begin new.updated_at := clock_timestamp(); return new; end $$;
revoke all on function public.btc_touch() from public, anon, authenticated;
drop trigger if exists btc_touch on public.btc_rows;
create trigger btc_touch before insert or update on public.btc_rows
  for each row execute function public.btc_touch();
