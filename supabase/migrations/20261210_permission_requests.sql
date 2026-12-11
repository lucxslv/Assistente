-- Aprovações de ferramentas de risco visíveis para todas as instâncias serverless.
-- O chat que espera a aprovação roda numa instância; o clique em "Permitir" pode
-- chegar em outra. Mesmo DDL do bootstrap em api/db.py.
CREATE TABLE IF NOT EXISTS public.permission_requests (
    id TEXT PRIMARY KEY,
    user_id TEXT,
    tool TEXT NOT NULL,
    arguments JSONB,
    risk_level TEXT,
    description TEXT,
    status TEXT NOT NULL DEFAULT 'pending',   -- pending | approved | denied | expired
    reason TEXT,
    resolved_by TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL,
    resolved_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_permission_requests_user_status
    ON public.permission_requests(user_id, status);
