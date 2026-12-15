-- Complete database schema for mavlono.net (PostgreSQL / Supabase).
-- Run once on an empty project: Supabase dashboard -> SQL Editor -> New query -> paste -> Run.
--
-- Row level security is ON for every table and no policies exist on purpose: the backend
-- connects with the service role key (SUPABASE_SERVICE_KEY), which bypasses RLS, while the
-- public anon key cannot read or write anything.

create table if not exists public.users (
    id                 bigint generated always as identity primary key,
    name               varchar(255) not null,
    email              varchar(255) not null unique,
    email_verified_at  timestamptz,
    password           varchar(255) not null,      -- bcrypt hash
    role               varchar(255),
    remember_token     varchar(100),
    created_at         timestamptz default now(),
    updated_at         timestamptz default now()
);

create table if not exists public.poets (
    id          bigint generated always as identity primary key,
    name        varchar(255) not null,
    category    varchar(255),
    avatar      varchar(255),                      -- image URL (Cloudinary)
    lifetime    varchar(255),
    bio         text,
    created_at  timestamptz default now(),
    updated_at  timestamptz default now()
);

create table if not exists public.poems (
    id          bigint generated always as identity primary key,
    poet_id     bigint references public.poets(id) on delete set null,
    user_id     bigint references public.users(id) on delete set null,
    content     text not null,
    genre       varchar(255),
    tags        varchar(255),                      -- comma separated
    created_at  timestamptz default now(),
    updated_at  timestamptz default now()
);
create index if not exists poems_created_at_idx on public.poems (created_at desc);
create index if not exists poems_poet_id_idx on public.poems (poet_id);
create index if not exists poems_user_id_idx on public.poems (user_id);

create table if not exists public.comments (
    id          bigint generated always as identity primary key,
    user_id     bigint not null references public.users(id) on delete cascade,
    poem_id     bigint not null references public.poems(id) on delete cascade,
    text        text not null,
    created_at  timestamptz default now(),
    updated_at  timestamptz default now()
);
create index if not exists comments_poem_id_idx on public.comments (poem_id);
create index if not exists comments_user_id_idx on public.comments (user_id);

create table if not exists public.likes (
    id          bigint generated always as identity primary key,
    user_id     bigint not null references public.users(id) on delete cascade,
    poem_id     bigint not null references public.poems(id) on delete cascade,
    created_at  timestamptz default now()
);
create index if not exists likes_poem_id_idx on public.likes (poem_id);
create index if not exists likes_user_id_idx on public.likes (user_id);

create table if not exists public.subscriptions (
    id          bigint generated always as identity primary key,
    poet_id     bigint not null references public.poets(id) on delete cascade,
    user_id     bigint not null references public.users(id) on delete cascade,
    created_at  timestamptz default now()
);
create index if not exists subscriptions_poet_id_idx on public.subscriptions (poet_id);
create index if not exists subscriptions_user_id_idx on public.subscriptions (user_id);

create table if not exists public.views (
    id          bigint generated always as identity primary key,
    user_id     bigint references public.users(id) on delete set null,
    poem_id     bigint references public.poems(id) on delete set null,
    poet_id     bigint references public.poets(id) on delete set null,
    created_at  timestamptz default now(),
    updated_at  timestamptz default now()
);
create index if not exists views_poem_id_idx on public.views (poem_id);
create index if not exists views_poet_id_idx on public.views (poet_id);
create index if not exists views_user_id_idx on public.views (user_id);

-- Pieces of poems that readers saved as quotes (shown on their profile).
create table if not exists public.quotes (
    id          bigint generated always as identity primary key,
    created_at  timestamptz not null default now(),
    user_id     bigint not null references public.users(id) on delete cascade,
    poem_id     bigint not null references public.poems(id) on delete cascade,
    text        text not null
);
create index if not exists quotes_user_idx on public.quotes (user_id, created_at desc);

-- A reader's private collection of saved poems.
create table if not exists public.saved_poems (
    id          bigint generated always as identity primary key,
    created_at  timestamptz not null default now(),
    user_id     bigint not null references public.users(id) on delete cascade,
    poem_id     bigint not null references public.poems(id) on delete cascade,
    unique (user_id, poem_id)
);
create index if not exists saved_poems_user_idx on public.saved_poems (user_id, created_at desc);

-- Visit log shown in the admin panel (contains IP addresses, so it stays private).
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

-- Lock every table: only the service role key can reach them.
alter table public.users          enable row level security;
alter table public.poets          enable row level security;
alter table public.poems          enable row level security;
alter table public.comments       enable row level security;
alter table public.likes          enable row level security;
alter table public.subscriptions  enable row level security;
alter table public.views          enable row level security;
alter table public.quotes         enable row level security;
alter table public.saved_poems    enable row level security;
alter table public.visits         enable row level security;
