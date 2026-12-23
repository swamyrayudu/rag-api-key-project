-- RAGFlow: the complete Supabase database, in one file.
--
-- How to run: Supabase > SQL Editor > New query > paste everything > Run.
--
-- "npm run setup" creates exactly the same things, so you need only ONE of the two.
-- This file never deletes or changes your data. Anything that already exists is skipped.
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
  constraint users_google_id_unique unique (google_id)
);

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

-- 5. Security ----------------------------------------------------------------------------------
-- Row Level Security with no policies blocks Supabase's public API from these tables completely.
-- Only our own server can read them. Supabase may suggest adding policies: that is not needed here.

alter table public.users enable row level security;
alter table public.knowledge_bases enable row level security;
alter table public.documents enable row level security;
alter table public.document_chunks enable row level security;
alter table public.conversations enable row level security;
alter table public.messages enable row level security;

-- 6. Private storage bucket for the PDF files (PDF only, 20 MB each) ---------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('rag-documents', 'rag-documents', false, 20971520, array['application/pdf'])
on conflict (id) do nothing;

commit;

-- Shows the result: 6 tables, each with row_level_security = true.
select relname as table_name, relrowsecurity as row_level_security
from pg_class
where relnamespace = 'public'::regnamespace and relkind = 'r'
order by relname;
