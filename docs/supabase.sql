-- RAGFlow: the complete Supabase database, in one file.
--
-- How to run: Supabase > SQL Editor > New query > paste everything > Run.
--
-- "npm run setup" creates exactly the same things, so you need only ONE of the two.
-- This file never deletes or changes your data. Anything that already exists is skipped, so it also updates
-- a database that was set up with an older version of this file.
-- On a new project, do not run "npm run setup" after this file: it would report that the tables already exist.

begin;

-- 1. pgvector: stores embeddings and searches by meaning ---------------------------------------

create schema if not exists extensions;
create extension if not exists vector with schema extensions;

-- 2. Fixed lists of allowed values -------------------------------------------------------------

do $$ begin
  create type public.document_status as enum ('uploaded', 'processing', 'completed', 'failed');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.message_role as enum ('user', 'assistant');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.api_key_status as enum ('active', 'disabled', 'revoked');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.request_status as enum ('success', 'failed');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.user_role as enum ('user', 'admin');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.user_status as enum ('active', 'suspended');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.payment_mode as enum ('test', 'live');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.subscription_status as enum
    ('created', 'authenticated', 'active', 'pending', 'halted', 'paused', 'cancelled', 'completed', 'expired');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.webhook_status as enum ('received', 'processed', 'ignored', 'failed');
exception when duplicate_object then null; end $$;

-- 3. Tables ------------------------------------------------------------------------------------
-- "on delete cascade": deleting a user also deletes everything that belongs to them.

-- People who signed in with Google. No passwords are stored.
create table if not exists public.users (
  id            uuid primary key default gen_random_uuid() not null,
  name          varchar(100) not null,
  email         varchar(254) not null,
  google_id     varchar(255) not null,
  token_version integer default 0 not null, -- goes up on "sign out everywhere"
  created_at    timestamptz default now() not null,
  role          public.user_role default 'user' not null,
  status        public.user_status default 'active' not null, -- suspended people cannot sign in or use the API
  constraint users_google_id_unique unique (google_id)
);
alter table public.users add column if not exists role public.user_role default 'user' not null;
alter table public.users add column if not exists status public.user_status default 'active' not null;

create table if not exists public.knowledge_bases (
  id          uuid primary key default gen_random_uuid() not null,
  user_id     uuid not null,
  name        varchar(120) not null,
  description varchar(1000),
  created_at  timestamptz default now() not null,
  constraint knowledge_bases_id_user_unique unique (id, user_id),
  constraint knowledge_bases_user_id_users_id_fk
    foreign key (user_id) references public.users (id) on delete cascade
);

-- One row per PDF. The file itself is in Storage, at storage_path.
create table if not exists public.documents (
  id                uuid primary key default gen_random_uuid() not null,
  knowledge_base_id uuid not null,
  user_id           uuid not null,
  filename          varchar(255) not null,
  storage_path      text not null,
  file_size         bigint not null,
  status            public.document_status default 'uploaded' not null,
  error_message     text,
  created_at        timestamptz default now() not null,
  constraint documents_storage_path_unique unique (storage_path),
  constraint documents_id_kb_unique unique (id, knowledge_base_id),
  constraint documents_file_size_positive check (file_size > 0),
  -- Uses both columns, so a document can never be put in another user's knowledge base.
  constraint documents_kb_owner_fk
    foreign key (knowledge_base_id, user_id) references public.knowledge_bases (id, user_id) on delete cascade
);

-- The pieces of text that are searched. 768 is the size of the gemini-embedding-001 vectors we request.
create table if not exists public.document_chunks (
  id                uuid primary key default gen_random_uuid() not null,
  document_id       uuid not null,
  knowledge_base_id uuid not null,
  content           text not null,
  page_number       integer not null,
  chunk_index       integer not null,
  embedding         extensions.vector(768) not null,
  created_at        timestamptz default now() not null,
  constraint document_chunks_page_positive check (page_number > 0),
  constraint document_chunks_document_fk
    foreign key (document_id, knowledge_base_id) references public.documents (id, knowledge_base_id) on delete cascade
);

create table if not exists public.conversations (
  id                uuid primary key default gen_random_uuid() not null,
  user_id           uuid not null,
  knowledge_base_id uuid not null,
  title             varchar(200) not null,
  created_at        timestamptz default now() not null,
  constraint conversations_kb_owner_fk
    foreign key (knowledge_base_id, user_id) references public.knowledge_bases (id, user_id) on delete cascade
);

create table if not exists public.messages (
  id              uuid primary key default gen_random_uuid() not null,
  conversation_id uuid not null,
  role            public.message_role not null,
  content         text not null,
  sources         jsonb default '[]'::jsonb not null, -- file names, pages and excerpts behind the answer
  created_at      timestamptz default now() not null,
  constraint messages_conversation_id_conversations_id_fk
    foreign key (conversation_id) references public.conversations (id) on delete cascade
);

-- Keys for programs that use the API. A key is recognised by its hash.
create table if not exists public.api_keys (
  id           uuid primary key default gen_random_uuid() not null,
  user_id      uuid not null,
  name         varchar(80) not null,
  key_prefix   varchar(24) not null, -- the first characters, to tell keys apart
  key_hash     varchar(64) not null,
  status       public.api_key_status default 'active' not null,
  expires_at   timestamptz,
  last_used_at timestamptz,
  created_at   timestamptz default now() not null,
  updated_at   timestamptz default now() not null,
  -- Limits of this key on the Free plan. The limits of the account always apply as well.
  requests_per_minute integer,
  requests_per_week   integer,
  requests_per_month  integer,
  constraint api_keys_key_hash_unique unique (key_hash),
  constraint api_keys_user_id_users_id_fk
    foreign key (user_id) references public.users (id) on delete cascade
);
alter table public.api_keys add column if not exists requests_per_minute integer;
alter table public.api_keys add column if not exists requests_per_week integer;
alter table public.api_keys add column if not exists requests_per_month integer;

-- The full keys, encrypted by the server, so that their owner can copy them again. They cannot be read with SQL.
create table if not exists public.api_key_secrets (
  api_key_id uuid primary key not null,
  sealed_key text not null,
  constraint api_key_secrets_api_key_id_api_keys_id_fk
    foreign key (api_key_id) references public.api_keys (id) on delete cascade
);

-- One row per API request that was accepted for an answer. Deleting a key keeps its rows, because quotas count them.
create table if not exists public.api_usage (
  id                 uuid primary key default gen_random_uuid() not null,
  user_id            uuid not null,
  api_key_id         uuid,
  endpoint           varchar(100) not null,
  request_id         varchar(40) not null,
  status_code        integer, -- empty while the answer is being worked out
  processing_time_ms integer,
  usage_date         date not null, -- the day in UTC
  created_at         timestamptz default now() not null,
  counted            boolean default true not null, -- false: given back, or a repeat of the same request
  constraint api_usage_request_id_unique unique (request_id),
  constraint api_usage_user_id_users_id_fk
    foreign key (user_id) references public.users (id) on delete cascade,
  constraint api_usage_api_key_id_api_keys_id_fk
    foreign key (api_key_id) references public.api_keys (id) on delete set null
);
alter table public.api_usage add column if not exists counted boolean default true not null;

-- Every API request made with a working key, also the rejected ones. Never contains questions or answers.
create table if not exists public.request_logs (
  id          uuid primary key default gen_random_uuid() not null,
  user_id     uuid not null,
  api_key_id  uuid,
  request_id  varchar(40) not null,
  endpoint    varchar(100) not null,
  status      public.request_status not null,
  status_code integer not null,
  latency_ms  integer not null,
  error_code  varchar(50),
  created_at  timestamptz default now() not null,
  constraint request_logs_request_id_unique unique (request_id),
  constraint request_logs_user_id_users_id_fk
    foreign key (user_id) references public.users (id) on delete cascade,
  constraint request_logs_api_key_id_api_keys_id_fk
    foreign key (api_key_id) references public.api_keys (id) on delete set null
);

-- What the plans cost and allow. Administrators change these rows on the website.
create table if not exists public.plans (
  id                  uuid primary key default gen_random_uuid() not null,
  name                varchar(50) not null,
  slug                varchar(30) not null,
  price               integer, -- in paise. Empty = cannot be bought
  currency            varchar(3) default 'INR' not null,
  billing_interval    varchar(10) default 'monthly' not null,
  requests_per_minute integer not null,
  requests_per_week   integer not null,
  requests_per_month  integer not null,
  is_active           boolean default true not null,
  features            jsonb not null,
  created_at          timestamptz default now() not null,
  updated_at          timestamptz default now() not null,
  constraint plans_slug_unique unique (slug)
);

-- Razorpay plans cannot be edited, so every price a plan ever had gets its own row.
create table if not exists public.razorpay_plans (
  razorpay_plan_id varchar(40) primary key not null,
  plan_id          uuid not null,
  mode             public.payment_mode not null,
  amount           integer not null,
  currency         varchar(3) not null,
  billing_interval varchar(10) not null,
  created_at       timestamptz default now() not null,
  constraint razorpay_plans_price_unique unique (plan_id, mode, amount, currency, billing_interval),
  constraint razorpay_plans_plan_id_plans_id_fk
    foreign key (plan_id) references public.plans (id)
);

-- What Razorpay last told us about a subscription. What a customer may use is calculated from this.
create table if not exists public.subscriptions (
  id                       uuid primary key default gen_random_uuid() not null,
  user_id                  uuid not null,
  plan_id                  uuid not null,
  mode                     public.payment_mode not null,
  razorpay_subscription_id varchar(40) not null,
  razorpay_plan_id         varchar(40) not null,
  status                   public.subscription_status not null,
  paid_count               integer default 0 not null, -- the paid period only grows when this grows
  current_period_start     timestamptz,
  current_period_end       timestamptz,
  cancel_at_period_end     boolean default false not null,
  ended_at                 timestamptz,
  short_url                text, -- Razorpay's page for changing the card
  created_at               timestamptz default now() not null,
  updated_at               timestamptz default now() not null,
  constraint subscriptions_razorpay_subscription_id_unique unique (razorpay_subscription_id),
  constraint subscriptions_user_id_users_id_fk
    foreign key (user_id) references public.users (id) on delete cascade,
  constraint subscriptions_plan_id_plans_id_fk
    foreign key (plan_id) references public.plans (id),
  constraint subscriptions_razorpay_plan_id_razorpay_plans_razorpay_plan_id_fk
    foreign key (razorpay_plan_id) references public.razorpay_plans (razorpay_plan_id)
);

-- Kept when an account is deleted, for bookkeeping. Never contains card details.
create table if not exists public.payments (
  id                  uuid primary key default gen_random_uuid() not null,
  user_id             uuid,
  subscription_id     uuid,
  razorpay_payment_id varchar(40) not null,
  razorpay_order_id   varchar(40),
  razorpay_invoice_id varchar(40),
  amount              integer not null, -- in paise
  currency            varchar(3) not null,
  status              varchar(20) not null,
  failure_reason      varchar(300),
  paid_at             timestamptz,
  created_at          timestamptz default now() not null,
  constraint payments_razorpay_payment_id_unique unique (razorpay_payment_id),
  constraint payments_user_id_users_id_fk
    foreign key (user_id) references public.users (id) on delete set null,
  constraint payments_subscription_id_subscriptions_id_fk
    foreign key (subscription_id) references public.subscriptions (id) on delete set null
);

-- Messages from Razorpay. The unique id makes sure each one is handled once.
create table if not exists public.webhook_events (
  id                       uuid primary key default gen_random_uuid() not null,
  provider                 varchar(20) not null,
  provider_event_id        varchar(100) not null,
  event_type               varchar(60) not null,
  razorpay_subscription_id varchar(40),
  processing_status        public.webhook_status default 'received' not null,
  attempts                 integer default 1 not null,
  error                    varchar(300),
  received_at              timestamptz default now() not null,
  processed_at             timestamptz,
  constraint webhook_events_provider_event_unique unique (provider, provider_event_id)
);

-- Requests and tokens per day and model, website and API together.
create table if not exists public.gemini_usage (
  usage_date    date not null,
  model         varchar(100) not null,
  requests      integer default 0 not null,
  input_tokens  bigint default 0 not null,
  output_tokens bigint default 0 not null,
  constraint gemini_usage_usage_date_model_pk primary key (usage_date, model)
);

-- The two plans. Prices are in paise: 39900 = 399 rupees. Administrators change them on the website.
insert into public.plans (name, slug, price, requests_per_minute, requests_per_week, requests_per_month, features) values
  ('Free', 'free', 0, 5, 50, 500, '{"maxApiKeys": 3, "historyDays": 7, "prioritySupport": false, "graceDays": 0}'),
  ('Pro', 'pro', 39900, 30, 1000, 3000, '{"maxApiKeys": 20, "historyDays": 90, "prioritySupport": true, "graceDays": 3}')
on conflict (slug) do nothing;

-- 4. Indexes: keep lists and search fast -------------------------------------------------------

create index if not exists knowledge_bases_user_idx on public.knowledge_bases (user_id, created_at);
create index if not exists documents_kb_idx on public.documents (knowledge_base_id, created_at);
create index if not exists documents_user_idx on public.documents (user_id, created_at);
create index if not exists documents_pending_idx on public.documents (status)
  where status in ('uploaded', 'processing');
create unique index if not exists document_chunks_position_unique on public.document_chunks (document_id, chunk_index);
create index if not exists document_chunks_kb_idx on public.document_chunks (knowledge_base_id);
create index if not exists document_chunks_embedding_idx on public.document_chunks
  using hnsw (embedding extensions.vector_cosine_ops);
create index if not exists conversations_user_idx on public.conversations (user_id, created_at);
create index if not exists conversations_kb_idx on public.conversations (knowledge_base_id);
create index if not exists messages_conversation_idx on public.messages (conversation_id, created_at);
create index if not exists api_keys_user_idx on public.api_keys (user_id, created_at);
create index if not exists api_usage_user_idx on public.api_usage (user_id, created_at);
create index if not exists api_usage_key_idx on public.api_usage (api_key_id, created_at);
create index if not exists request_logs_user_idx on public.request_logs (user_id, created_at);
create index if not exists request_logs_key_idx on public.request_logs (api_key_id, created_at);
create index if not exists subscriptions_user_idx on public.subscriptions (user_id, created_at);
-- A double click cannot create two subscriptions.
create unique index if not exists subscriptions_one_open_unique on public.subscriptions (user_id, mode)
  where status in ('created', 'authenticated', 'active', 'pending', 'halted', 'paused');
create index if not exists payments_user_idx on public.payments (user_id, created_at);
create index if not exists payments_subscription_idx on public.payments (subscription_id);
create index if not exists payments_status_idx on public.payments (status, created_at);
create index if not exists webhook_events_status_idx on public.webhook_events (processing_status, received_at);

-- 5. Security ----------------------------------------------------------------------------------
-- Row Level Security with no policies blocks Supabase's public API from these tables completely.
-- Only our own server can read them. Supabase may suggest adding policies: that is not needed here.

alter table public.users enable row level security;
alter table public.knowledge_bases enable row level security;
alter table public.documents enable row level security;
alter table public.document_chunks enable row level security;
alter table public.conversations enable row level security;
alter table public.messages enable row level security;
alter table public.api_keys enable row level security;
alter table public.api_key_secrets enable row level security;
alter table public.api_usage enable row level security;
alter table public.request_logs enable row level security;
alter table public.plans enable row level security;
alter table public.razorpay_plans enable row level security;
alter table public.subscriptions enable row level security;
alter table public.payments enable row level security;
alter table public.webhook_events enable row level security;
alter table public.gemini_usage enable row level security;

-- 6. Private storage bucket for the PDF files (PDF only, 20 MB each) ---------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('rag-documents', 'rag-documents', false, 20971520, array['application/pdf'])
on conflict (id) do nothing;

commit;

-- Shows the result: 16 tables, each with row_level_security = true.
select relname as table_name, relrowsecurity as row_level_security
from pg_class
where relnamespace = 'public'::regnamespace and relkind = 'r'
order by relname;
