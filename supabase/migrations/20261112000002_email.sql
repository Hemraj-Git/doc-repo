-- =============================================================================
-- Email: an outbox on notifications, and rate limits for "Forgot password".
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Outbox. Notifications of the types below are queued for email when they are
--    created; the app (server role) claims and sends them. Older notifications
--    keep email_state null and are never emailed.
-- -----------------------------------------------------------------------------
alter table public.notifications
  add column if not exists email_state text
    check (email_state in ('pending', 'sending', 'sent', 'failed', 'skipped')),
  add column if not exists email_attempts int not null default 0,
  add column if not exists emailed_at timestamptz,
  add column if not exists email_error text;

create index if not exists notifications_email_queue_idx
  on public.notifications (created_at) where email_state in ('pending', 'sending');

-- Assignments, review requests and send-backs, for documents and KPIs.
create or replace function public.notification_emails_by_default(p_type text)
returns boolean
language sql
immutable
set search_path = public
as $$
  select p_type in (
    'upload_requested',   -- a document to upload was assigned
    'review_requested',   -- a document is waiting for your review
    'changes_requested',  -- a document or KPI period was sent back
    'kpi_to_fill',        -- a KPI was assigned
    'kpi_to_review',      -- a KPI period is waiting for your review
    'kpi_to_score'        -- a KPI period is waiting for your score
  );
$$;

create or replace function public.notifications_queue_email()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if public.notification_emails_by_default(new.type) then
    new.email_state := 'pending';
  end if;
  return new;
end;
$$;

drop trigger if exists notifications_queue_email on public.notifications;
create trigger notifications_queue_email before insert on public.notifications
  for each row execute function public.notifications_queue_email();

-- Claims up to p_limit queued emails for sending (server role only). Safe to run
-- from several places at once: claimed rows are locked and marked 'sending'.
create or replace function public.claim_notification_emails(p_limit int default 25)
returns table (
  id uuid,
  email text,
  full_name text,
  type text,
  title text,
  body text,
  link text,
  actor_name text
)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
begin
  -- A sender that stopped mid-way: try those again.
  update public.notifications n
     set email_state = 'pending'
   where n.email_state = 'sending' and n.emailed_at < now() - interval '10 minutes';

  -- Never email deactivated people, and drop anything older than a day
  -- (e.g. queued while email was not set up yet).
  update public.notifications n
     set email_state = 'skipped', email_error = 'Recipient is deactivated'
    from public.profiles p
   where n.email_state = 'pending' and p.id = n.user_id and not p.is_active;
  update public.notifications n
     set email_state = 'skipped', email_error = 'Older than a day when email was sent'
   where n.email_state = 'pending' and n.created_at < now() - interval '1 day';

  return query
  with picked as (
    select n.id
      from public.notifications n
     where n.email_state = 'pending'
     order by n.created_at
     limit greatest(1, least(p_limit, 100))
       for update skip locked
  ), claimed as (
    update public.notifications n
       set email_state = 'sending', email_attempts = n.email_attempts + 1, emailed_at = now()
      from picked
     where n.id = picked.id
    returning n.id, n.user_id, n.type, n.title, n.body, n.link, n.actor_id
  )
  select c.id, p.email, p.full_name, c.type, c.title, c.body, c.link, a.full_name
    from claimed c
    join public.profiles p on p.id = c.user_id
    left join public.profiles a on a.id = c.actor_id;
end;
$$;

-- Records the outcome of one email. Failures are retried up to 5 times.
create or replace function public.finish_notification_email(p_id uuid, p_ok boolean, p_error text default null)
returns void
language sql
security definer
set search_path = public
as $$
  update public.notifications
     set email_state = case when p_ok then 'sent' when email_attempts >= 5 then 'failed' else 'pending' end,
         emailed_at = now(),
         email_error = case when p_ok then null else left(p_error, 500) end
   where id = p_id and email_state = 'sending';
$$;

revoke execute on function public.claim_notification_emails(int) from public, anon, authenticated;
revoke execute on function public.finish_notification_email(uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.claim_notification_emails(int) to service_role;
grant execute on function public.finish_notification_email(uuid, boolean, text) to service_role;

-- -----------------------------------------------------------------------------
-- 2. "Forgot password" requests, for rate limiting. Email and IP are stored only
--    as keyed hashes. No policies: only the server role can read or write.
-- -----------------------------------------------------------------------------
create table if not exists public.password_reset_requests (
  id          bigint generated always as identity primary key,
  email_hash  text not null,
  ip_hash     text not null,
  created_at  timestamptz not null default now()
);
create index if not exists password_reset_requests_email_idx on public.password_reset_requests (email_hash, created_at);
create index if not exists password_reset_requests_ip_idx on public.password_reset_requests (ip_hash, created_at);
alter table public.password_reset_requests enable row level security;
revoke all on public.password_reset_requests from anon, authenticated;

