-- pgvector adds the "vector" column type and similarity search.
-- Supabase recommends keeping extensions out of the public schema.
CREATE SCHEMA IF NOT EXISTS extensions;
--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions;
