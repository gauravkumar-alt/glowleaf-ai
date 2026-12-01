-- Glowleaf AI — database schema.
-- Run once in Supabase: Dashboard → SQL Editor → New query → paste this whole file → Run.
-- Safe to run again (idempotent).
--
-- Design: each row keeps the full domain object in a `data` jsonb column, plus a few
-- mirrored columns used for lookups, ordering and concurrency control.
-- Multi-row writes go through the functions below so they are atomic (one transaction).

-- ---------------------------------------------------------------- tables

create table if not exists public.glowleaf_campaigns (
  id          text primary key,
  start_key   text not null unique,          -- idempotency key of the "start campaign" request
  name        text not null,
  status      text not null check (status in ('ACTIVE', 'COMPLETED')),
  created_at  timestamptz not null,
  seq         bigserial,                     -- creation order ("latest campaign")
  data        jsonb not null
);

create table if not exists public.glowleaf_invitations (
  campaign_id text not null references public.glowleaf_campaigns (id) on delete cascade,
  invite_id   text not null,
  status      text not null check (status in ('PENDING', 'NEGOTIATING', 'CONFIRMED', 'DECLINED', 'NO_RESPONSE', 'ESCALATED')),
  version     integer not null,              -- optimistic concurrency: bumped on every save
  updated_at  timestamptz not null,
  data        jsonb not null,
  primary key (campaign_id, invite_id)
);
create index if not exists glowleaf_invitations_status_idx on public.glowleaf_invitations (status);

create table if not exists public.glowleaf_outbox (
  key           text primary key,            -- email idempotency key: an email can only exist once
  campaign_id   text not null references public.glowleaf_campaigns (id) on delete cascade,
  invite_id     text not null,
  status        text not null check (status in ('PENDING', 'SENDING', 'SENT', 'FAILED')),
  claimed_until timestamptz,                 -- lease while one server instance is sending it
  created_at    timestamptz not null,
  seq           bigserial,
  data          jsonb not null
);
create index if not exists glowleaf_outbox_status_idx on public.glowleaf_outbox (status, seq);
create index if not exists glowleaf_outbox_campaign_idx on public.glowleaf_outbox (campaign_id, seq);

-- Row Level Security on, with no policies: the public "anon" key can read/write nothing.
-- The app uses the secret (service role) key on the server only, which bypasses RLS.
alter table public.glowleaf_campaigns   enable row level security;
alter table public.glowleaf_invitations enable row level security;
alter table public.glowleaf_outbox      enable row level security;

-- ---------------------------------------------------------------- functions

-- Creates a campaign, all its invitation records and their first emails in one transaction.
-- Raises unique_violation (23505) if the campaign or its start key already exists.
create or replace function public.glowleaf_create_campaign(p_campaign jsonb, p_records jsonb, p_outbox jsonb)
returns void
language plpgsql
set search_path = public
as $$
begin
  insert into glowleaf_campaigns (id, start_key, name, status, created_at, data)
  values (p_campaign->>'id', p_campaign->>'startKey', p_campaign->>'name', p_campaign->>'status',
          (p_campaign->>'createdAt')::timestamptz, p_campaign);

  insert into glowleaf_invitations (campaign_id, invite_id, status, version, updated_at, data)
  select p_campaign->>'id', r->>'inviteId', r->>'status', 1, (r->>'updatedAt')::timestamptz,
         jsonb_set(r, '{version}', '1'::jsonb)
  from jsonb_array_elements(p_records) as r;

  insert into glowleaf_outbox (key, campaign_id, invite_id, status, created_at, data)
  select o->>'key', o->>'campaignId', o->>'inviteId', o->>'status', (o->>'createdAt')::timestamptz, o
  from jsonb_array_elements(p_outbox) with ordinality as t(o, n)
  order by n
  on conflict (key) do nothing;
end;
$$;

-- Saves one invitation only if nobody else changed it since it was read (version check),
-- together with the emails that decision produced. Returns the saved record.
-- Errors: GL409 = version conflict (caller re-reads and retries), GL404 = unknown invitation.
create or replace function public.glowleaf_save_record(p_record jsonb, p_expected_version integer, p_outbox jsonb)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_saved jsonb := jsonb_set(p_record, '{version}', to_jsonb(p_expected_version + 1));
  v_rows  integer;
begin
  update glowleaf_invitations
     set data = v_saved,
         status = p_record->>'status',
         version = p_expected_version + 1,
         updated_at = (p_record->>'updatedAt')::timestamptz
   where campaign_id = p_record->>'campaignId'
     and invite_id = p_record->>'inviteId'
     and version = p_expected_version;
  get diagnostics v_rows = row_count;

  if v_rows = 0 then
    if exists (select 1 from glowleaf_invitations
                where campaign_id = p_record->>'campaignId' and invite_id = p_record->>'inviteId') then
      raise exception 'invitation % was changed by another request', p_record->>'inviteId' using errcode = 'GL409';
    else
      raise exception 'invitation % not found', p_record->>'inviteId' using errcode = 'GL404';
    end if;
  end if;

  insert into glowleaf_outbox (key, campaign_id, invite_id, status, created_at, data)
  select o->>'key', o->>'campaignId', o->>'inviteId', o->>'status', (o->>'createdAt')::timestamptz, o
  from jsonb_array_elements(p_outbox) with ordinality as t(o, n)
  order by n
  on conflict (key) do nothing;

  return v_saved;
end;
$$;

-- Atomically claims up to p_limit emails that are ready to send, so that two server instances
-- can never send the same email. A claim expires after p_lease_seconds (crash recovery).
create or replace function public.glowleaf_claim_outbox(p_limit integer, p_lease_seconds integer, p_now timestamptz default now())
returns setof jsonb
language plpgsql
set search_path = public
as $$
begin
  return query
  with ready as (
    select key
      from glowleaf_outbox
     where status = 'PENDING'
        or (status = 'SENDING' and claimed_until < p_now)
     order by seq
     limit p_limit
     for update skip locked
  )
  update glowleaf_outbox o
     set status = 'SENDING',
         claimed_until = p_now + make_interval(secs => p_lease_seconds),
         data = jsonb_set(jsonb_set(o.data, '{status}', '"SENDING"'),
                          '{claimedUntil}', to_jsonb(p_now + make_interval(secs => p_lease_seconds)))
    from ready
   where o.key = ready.key
  returning o.data;
end;
$$;

-- Only the server (service role) may call these functions. The role checks keep this file
-- runnable on plain Postgres too (used by the automated tests).
do $$
begin
  revoke all on function public.glowleaf_create_campaign(jsonb, jsonb, jsonb) from public;
  revoke all on function public.glowleaf_save_record(jsonb, integer, jsonb) from public;
  revoke all on function public.glowleaf_claim_outbox(integer, integer, timestamptz) from public;
  -- Supabase grants new functions to its public roles by default; take that back explicitly.
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on function public.glowleaf_create_campaign(jsonb, jsonb, jsonb) from anon;
    revoke all on function public.glowleaf_save_record(jsonb, integer, jsonb) from anon;
    revoke all on function public.glowleaf_claim_outbox(integer, integer, timestamptz) from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on function public.glowleaf_create_campaign(jsonb, jsonb, jsonb) from authenticated;
    revoke all on function public.glowleaf_save_record(jsonb, integer, jsonb) from authenticated;
    revoke all on function public.glowleaf_claim_outbox(integer, integer, timestamptz) from authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.glowleaf_create_campaign(jsonb, jsonb, jsonb) to service_role;
    grant execute on function public.glowleaf_save_record(jsonb, integer, jsonb) to service_role;
    grant execute on function public.glowleaf_claim_outbox(integer, integer, timestamptz) to service_role;
  end if;
end;
$$;

-- Tell Supabase's API layer to pick up the new tables and functions immediately.
notify pgrst, 'reload schema';
