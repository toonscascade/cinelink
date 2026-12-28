-- CineLink initial schema: devices, pairing sessions and playback history.
-- The backend talks to these tables with the service role; clients can only read
-- their own devices/history (and delete them) through RLS. Pairing sessions are
-- never exposed to client roles at all.

create table public.devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  token_hash text not null unique check (token_hash ~ '^[a-f0-9]{64}$'),
  playback_state jsonb,
  last_seen_at timestamptz,
  created_at timestamptz not null default now()
);

create index devices_user_id_idx on public.devices (user_id);

create table public.pairing_sessions (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z0-9]{6}$'),
  device_name text not null check (char_length(device_name) between 1 and 60),
  device_token_hash text not null check (device_token_hash ~ '^[a-f0-9]{64}$'),
  status text not null default 'pending' check (status in ('pending', 'claimed', 'expired')),
  user_id uuid references auth.users (id) on delete set null,
  device_id uuid references public.devices (id) on delete set null,
  expires_at timestamptz not null,
  claimed_at timestamptz,
  created_at timestamptz not null default now()
);

create index pairing_sessions_expires_at_idx on public.pairing_sessions (expires_at);

create table public.history (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  device_id uuid references public.devices (id) on delete set null,
  url text not null,
  url_hash text not null,
  title text,
  position_ms bigint not null default 0 check (position_ms >= 0),
  duration_ms bigint not null default 0 check (duration_ms >= 0),
  last_played_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (user_id, url_hash)
);

create index history_user_last_played_idx on public.history (user_id, last_played_at desc);

alter table public.devices enable row level security;
alter table public.pairing_sessions enable row level security;
alter table public.history enable row level security;

create policy devices_select_own on public.devices
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy devices_delete_own on public.devices
  for delete to authenticated
  using ((select auth.uid()) = user_id);

create policy history_select_own on public.history
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy history_delete_own on public.history
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- No policies on pairing_sessions: only the service role (which bypasses RLS) can touch it.
revoke all on table public.devices from anon, authenticated;
revoke all on table public.pairing_sessions from anon, authenticated;
revoke all on table public.history from anon, authenticated;
grant select, delete on table public.devices to authenticated;
grant select, delete on table public.history to authenticated;

-- Atomically exchange a pending pairing code for a device owned by p_user_id.
-- The TV's device token never travels through this function; only its hash does.
create or replace function public.claim_pairing(p_code text, p_user_id uuid)
returns table (device_id uuid, device_name text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session public.pairing_sessions;
  v_device public.devices;
begin
  select * into v_session
  from public.pairing_sessions
  where code = upper(trim(p_code))
  for update;

  if not found then
    return;
  end if;

  if v_session.status <> 'pending' or v_session.expires_at <= now() then
    if v_session.status = 'pending' then
      update public.pairing_sessions set status = 'expired' where id = v_session.id;
    end if;
    return;
  end if;

  select * into v_device
  from public.devices
  where token_hash = v_session.device_token_hash;

  if found then
    -- Same TV paired again by its owner: reuse the existing device row.
    if v_device.user_id <> p_user_id then
      return;
    end if;
  else
    insert into public.devices (user_id, name, token_hash)
    values (p_user_id, v_session.device_name, v_session.device_token_hash)
    returning * into v_device;
  end if;

  update public.pairing_sessions
  set status = 'claimed', user_id = p_user_id, device_id = v_device.id, claimed_at = now()
  where id = v_session.id;

  device_id := v_device.id;
  device_name := v_device.name;
  return next;
end;
$$;

revoke all on function public.claim_pairing(text, uuid) from public, anon, authenticated;
grant execute on function public.claim_pairing(text, uuid) to service_role;
