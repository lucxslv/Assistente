-- Sessões do Charlie criadas por login no Supabase reconferem a conta a cada hora
-- (auth.users: excluída ou banida => todas as sessões do usuário são revogadas).
-- Mesmo DDL do bootstrap em api/db.py.
ALTER TABLE public.auth_sessions ADD COLUMN IF NOT EXISTS auth_provider TEXT;
ALTER TABLE public.auth_sessions ADD COLUMN IF NOT EXISTS upstream_checked_at TIMESTAMPTZ;
