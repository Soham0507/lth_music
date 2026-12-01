-- Run once in your Supabase project's SQL editor (Dashboard → SQL Editor → New query).
-- Stores one "reserve a spot" booking per person for the Holidays at the Hoan listen-along.

create table if not exists bookings (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  email text not null,
  show_date date not null,
  show_time text not null,        -- 24h "HH:MM", matches the site's CONFIG.schedule values (e.g. '19:00')
  reminder_sent boolean not null default false,
  created_at timestamptz not null default now(),
  constraint show_time_format check (show_time ~ '^[0-2][0-9]:[0-5][0-9]$')
);

-- One active reservation per person across the whole event (case-insensitive email match).
-- This is what enforces "1 person, 1 slot" — a second insert with the same email fails
-- with Postgres error 23505, which the front end turns into a friendly message.
create unique index if not exists bookings_one_per_person on bookings (lower(email));

alter table bookings enable row level security;

-- The public site can create bookings...
create policy "public can reserve a spot"
  on bookings for insert
  to anon
  with check (true);

-- ...but cannot read the table back (keeps every attendee's name/email private from
-- other visitors). There is intentionally no SELECT policy for anon here.
--
-- Anything that needs to read bookings — an admin dashboard, or the reminder-email
-- job described below — should use the Supabase service_role key, which bypasses
-- RLS by default, server-side only. Never ship the service_role key to the browser.

-- ---------------------------------------------------------------------------
-- NOT built yet: reminder emails ("reserve + reminds you before it starts").
-- That needs two more pieces beyond this table:
--   1. A transactional email provider (e.g. Resend/SendGrid/Postmark) + API key.
--   2. A scheduled job (Supabase Edge Function on pg_cron, or a Vercel Cron Job
--      calling a serverless API route) that runs every few minutes, selects
--      bookings whose show_date/show_time is coming up and reminder_sent = false,
--      sends the email, then sets reminder_sent = true.
-- Flagging this so it isn't mistaken for already working — see the chat for the
-- full resource list.
-- ---------------------------------------------------------------------------
