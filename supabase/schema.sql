-- Run once in your Supabase project's SQL editor (Dashboard → SQL Editor → New query).
-- Re-running this file is safe — every statement is idempotent (if not exists / create or replace).
-- Stores bookings and email sign-ups for the Holiday Lites on the Hoan listen-along.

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

-- Each specific night+time slot can only be reserved once, first come first served.
-- The same person CAN book multiple different slots — only the (date, time) pair has
-- to be unique. A duplicate insert fails with Postgres error 23505, which the front
-- end turns into a "that slot is already booked" message.
drop index if exists bookings_one_per_person; -- old rule: 1 person, 1 slot total (replaced below)
create unique index if not exists bookings_one_per_slot on bookings (show_date, show_time);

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

-- Reminder emails are sent by api/send-reminders.js, a Vercel Cron Job (see
-- vercel.json) that reads this table with the service_role key (bypassing RLS)
-- and sets reminder_sent = true once it's mailed each booking via Resend.

-- ---------------------------------------------------------------------------
-- Email sign-ups ("Stay in the loop")
-- ---------------------------------------------------------------------------
create table if not exists email_signups (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  created_at timestamptz not null default now()
);

create unique index if not exists email_signups_unique on email_signups (lower(email));

alter table email_signups enable row level security;

create policy "public can sign up"
  on email_signups for insert
  to anon
  with check (true);
-- No SELECT policy here either — same reasoning as bookings above.
