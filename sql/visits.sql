-- Run once in the Supabase dashboard: SQL Editor -> New query -> Run
create table if not exists public.visits (
    id          bigint generated always as identity primary key,
    created_at  timestamptz not null default now(),
    ip          text,
    country     text,
    region      text,
    city        text,
    isp         text,
    user_agent  text,
    visitor_id  text,
    path        text,
    referrer    text,
    language    text,
    timezone    text,
    screen      text
);

create index if not exists visits_created_at_idx on public.visits (created_at desc);

-- No policies on purpose: only the service role key can read or write.
alter table public.visits enable row level security;
