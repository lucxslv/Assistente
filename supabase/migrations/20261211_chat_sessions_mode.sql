-- Modo da conversa: 'chat' (conversa direta) ou 'work' (execução autônoma com ferramentas).
-- A API também cria a coluna na inicialização (chat_persistence.ensure_schema); esta
-- migração deixa o esquema explícito para ambientes gerenciados pelo Supabase.
ALTER TABLE public.chat_sessions
  ADD COLUMN IF NOT EXISTS mode TEXT NOT NULL DEFAULT 'chat';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chat_sessions_mode_check'
  ) THEN
    ALTER TABLE public.chat_sessions
      ADD CONSTRAINT chat_sessions_mode_check CHECK (mode IN ('chat', 'work'));
  END IF;
END $$;
