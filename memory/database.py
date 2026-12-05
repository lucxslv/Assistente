"""Banco de Dados de Memória do Charlie integrado ao Supabase (PostgreSQL + pgvector).

Suporta Memória Semântica (fatos, preferências, regras), Memória Episódica (marcos e acontecimentos),
pesquisa vetorial com ordenação por relevância + importância, desduplicação e reforço contínuo.
"""

import json
import logging
import os
from typing import Any, Dict, List, Optional
import psycopg
import config as _config  # noqa: F401  (carrega o .env da raiz do projeto)
from memory.embeddings import generate_embedding

logger = logging.getLogger("charlie.memory.db")


def _memory_owner_ids(user_id: str, user_email: Optional[str] = None) -> List[str]:
    """Builds exact owner aliases without ever querying the shared placeholder tenant."""
    if not str(user_id or "").strip() or str(user_id).strip().lower() in {"default", "none", "null"}:
        return []
    return list(dict.fromkeys(
        owner for owner in (str(user_id).strip(), (user_email or "").strip().lower())
        if owner and owner.lower() not in {"default", "none", "null"}
    ))


class MemoryDatabase:
    """Gerenciador de Memória Duradoura, RAG Semântico e Memória Episódica no Supabase."""

    _instance = None

    def __new__(cls):
        if cls._instance is None:
            cls._instance = super().__new__(cls)
            cls._instance._init_config()
        return cls._instance

    def _init_config(self):
        from api.db import get_normalized_db_url
        self.db_url = get_normalized_db_url()

    def _get_connection(self):
        from api.db import open_sync_connection

        return open_sync_connection(self.db_url)

    # ================= Pipeline de Armazenamento, Desduplicação e Reforço =================

    def add_or_reinforce_memory(
        self,
        content: str,
        memory_type: str = "semantic_fact",
        importance: float = 0.5,
        confidence: float = 0.8,
        user_id: str = "default",
        metadata: Optional[Dict[str, Any]] = None,
        action: str = "reinforce",
        user_email: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Insere uma memória ou reforça uma similaridade existente (> 0.82) para evitar duplicatas."""
        content = content.strip()
        if not content:
            return {"action": "ignored", "reason": "empty_content"}
        if not str(user_id or "").strip() or str(user_id).strip().lower() in {"default", "none", "null"}:
            logger.warning("[MemoryDB] Escrita bloqueada: user_id real obrigatório.")
            return {"action": "error", "error": "user_id_required"}
        owner_ids = _memory_owner_ids(user_id, user_email)

        meta = metadata or {}
        embedding = generate_embedding(content)
        vec_str = "[" + ",".join(map(str, embedding)) + "]" if embedding else None

        try:
            with self._get_connection() as conn:
                with conn.cursor() as cur:
                    # 1. Verifica se já existe uma memória semanticamente idêntica ou muito próxima
                    if embedding:
                        similar = None
                        for owner_id in owner_ids:
                            cur.execute(
                                """
                                SELECT id, content, confidence, importance, metadata
                                FROM "UserMemory"
                                WHERE LOWER(user_id) = LOWER(%s)
                                  AND embedding IS NOT NULL
                                  AND (1 - (embedding <=> %s::vector)) > 0.82
                                ORDER BY embedding <=> %s::vector
                                LIMIT 1
                                """,
                                (owner_id, vec_str, vec_str),
                            )
                            similar = cur.fetchone()
                            if similar:
                                break
                        if similar:
                            sim_id, sim_content, old_conf, old_imp, sim_meta = similar
                            is_contradiction = (
                                action == "supersede"
                                or any(w in content.lower() for w in ["em vez de", "não prefere mais", "parou de usar", "mudou para", "agora prefere"])
                            )

                            if is_contradiction:
                                # Substitui memória antiga em caso de contradição ou evolução de preferência
                                cur.execute(
                                    """
                                    UPDATE "UserMemory"
                                    SET user_id = %s,
                                        content = %s,
                                        confidence = %s,
                                        importance = %s,
                                        metadata = %s,
                                        last_confirmed_at = NOW(),
                                        updated_at = NOW()
                                    WHERE id = %s
                                    """,
                                    (str(user_id), content, confidence, importance, json.dumps({**(sim_meta or {}), **meta, "superseded": True}), sim_id),
                                )
                                logger.info(
                                    f"[MemoryDB] Memória contraditória atualizada/superseded (ID={sim_id}): '{content[:40]}...'"
                                )
                                return {"action": "superseded", "id": str(sim_id)}

                            # Caso contrário, reforça memória existente aumentando confiança e renovando confirmação
                            new_conf = min(0.99, round(float(old_conf or 0.8) + 0.05, 3))
                            new_imp = max(float(old_imp or 0.5), round(importance, 3))
                            
                            updated_content = content if len(content) > len(sim_content) else sim_content
                            merged_meta = {**(sim_meta or {}), **meta, "reinforcement_count": (sim_meta or {}).get("reinforcement_count", 0) + 1}

                            cur.execute(
                                """
                                UPDATE "UserMemory"
                                SET user_id = %s,
                                    content = %s,
                                    confidence = %s,
                                    importance = %s,
                                    metadata = %s,
                                    last_confirmed_at = NOW(),
                                    updated_at = NOW()
                                WHERE id = %s
                                """,
                                (str(user_id), updated_content, new_conf, new_imp, json.dumps(merged_meta), sim_id),
                            )
                            logger.info(
                                f"[MemoryDB] Memória reforçada (ID={sim_id}): conf={new_conf}, imp={new_imp} -> '{updated_content[:40]}...'"
                            )
                            return {"action": "reinforced", "id": str(sim_id), "confidence": new_conf}

                    # 2. Se não encontrou similar, insere como nova memória
                    cur.execute(
                        """
                        INSERT INTO "UserMemory" (
                            user_id, content, category, memory_type,
                            confidence, importance, metadata, embedding,
                            last_confirmed_at, created_at, updated_at
                        )
                        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, NOW(), NOW(), NOW())
                        RETURNING id
                        """,
                        (
                            user_id,
                            content,
                            memory_type.split("_")[0] if "_" in memory_type else "fact",
                            memory_type,
                            confidence,
                            importance,
                            json.dumps(meta),
                            vec_str,
                        ),
                    )
                    new_id = cur.fetchone()[0]
                    logger.info(f"[MemoryDB] Nova memória criada ({memory_type}): '{content[:40]}...' (ID={new_id})")
                    return {"action": "created", "id": str(new_id)}
        except Exception as e:
            logger.error(f"[MemoryDB] Erro ao salvar/reforçar memória: {e}")
            return {"action": "error", "error": str(e)}

    def add_fact(
        self, fact: str, user_id: str = "default", user_email: Optional[str] = None
    ) -> Dict[str, Any]:
        """Compatibilidade reversa: adiciona fato genérico."""
        return self.add_or_reinforce_memory(
            content=fact,
            memory_type="semantic_fact",
            importance=0.6,
            confidence=0.85,
            user_id=user_id,
            user_email=user_email,
        )

    def add_memory(
        self,
        content: str,
        category: str = "fact",
        user_id: str = "default",
        user_email: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Compatibilidade reversa: adiciona memória por categoria."""
        m_type = "episodic_event" if category == "event" else f"semantic_{category}"
        return self.add_or_reinforce_memory(
            content=content,
            memory_type=m_type,
            importance=0.65,
            confidence=0.85,
            user_id=user_id,
            user_email=user_email,
        )

    def get_all_facts(self, user_id: str = "default", user_email: Optional[str] = None) -> List[str]:
        """Retorna todos os fatos conhecidos do usuário."""
        owner_ids = _memory_owner_ids(user_id, user_email)
        if not owner_ids:
            return []
        try:
            with self._get_connection() as conn:
                with conn.cursor() as cur:
                    cur.execute(
                        'SELECT COALESCE(fact, content) FROM "UserMemory" WHERE LOWER(user_id) = ANY(%s) ORDER BY importance DESC, created_at ASC',
                        (owner_ids,),
                    )
                    return [row[0] for row in cur.fetchall()]
        except Exception as e:
            logger.error("Erro ao buscar fatos no Supabase: %s", e)
            return []

    # ================= Busca Semântica & Recuperação com Score Ponderado =================

    def search_memories(
        self,
        query: str,
        limit: int = 6,
        threshold: float = 0.35,
        user_id: str = "default",
        user_email: Optional[str] = None,
    ) -> List[Dict[str, Any]]:
        """Busca memórias semanticamente relevantes usando pgvector com balanceamento relevância + importância."""
        owner_ids = _memory_owner_ids(user_id, user_email)
        if not owner_ids:
            return []
        query_emb = generate_embedding(query)
        if not query_emb:
            return []

        vec_str = "[" + ",".join(map(str, query_emb)) + "]"

        try:
            with self._get_connection() as conn:
                with conn.cursor() as cur:
                    rows = []
                    for owner_id in owner_ids:
                        cur.execute(
                            """
                            SELECT id, content, category, similarity, memory_type, confidence, importance, metadata, created_at
                            FROM (
                                SELECT id, content, category,
                                       (1 - (embedding <=> %s::vector))::FLOAT AS similarity,
                                       memory_type, confidence, importance, metadata, created_at
                                FROM "UserMemory"
                                WHERE LOWER(user_id) = LOWER(%s)
                                  AND embedding IS NOT NULL
                                  AND (1 - (embedding <=> %s::vector)) > %s
                                ORDER BY embedding <=> %s::vector
                                LIMIT %s
                            ) AS memory_matches
                            """,
                            (vec_str, owner_id, vec_str, threshold, vec_str, limit),
                        )
                        rows.extend(cur.fetchall())
                    rows.sort(key=lambda row: float(row[3] or 0), reverse=True)
                    results = []
                    matched_ids = []
                    seen_ids = set()
                    for r in rows:
                        row_id = str(r[0])
                        if row_id in seen_ids:
                            continue
                        seen_ids.add(row_id)
                        results.append(
                            {
                                "id": row_id,
                                "content": r[1],
                                "category": r[2],
                                "similarity": float(r[3]),
                                "memory_type": r[4] or "semantic_fact",
                                "confidence": float(r[5] or 0.8),
                                "importance": float(r[6] or 0.5),
                                "metadata": r[7] if isinstance(r[7], dict) else json.loads(r[7] or "{}"),
                                "created_at": r[8].isoformat() if hasattr(r[8], "isoformat") else str(r[8]),
                            }
                        )
                        matched_ids.append(r[0])
                        if len(results) >= limit:
                            break

                    # Registra acesso (last_used_at)
                    if matched_ids:
                        cur.execute(
                            """
                            UPDATE "UserMemory"
                            SET last_used_at = NOW()
                            WHERE id = ANY(%s)
                            """,
                            (matched_ids,),
                        )

                    return results
        except Exception as e:
            logger.error(f"[MemoryDB] Erro ao realizar busca semântica no Supabase: {e}")
            return []

    # ================= Preferências Chave-Valor =================

    def set_preference(
        self,
        key: str,
        value: str,
        user_id: str = "default",
        user_email: Optional[str] = None,
    ) -> bool:
        """Salva ou atualiza uma preferência rápida do usuário."""
        if not str(user_id or "").strip() or str(user_id).strip().lower() in {"default", "none", "null"}:
            logger.warning("[MemoryDB] Preferência bloqueada: user_id real obrigatório.")
            return False
        legacy_email = (user_email or "").strip().lower()
        try:
            with self._get_connection() as conn:
                with conn.cursor() as cur:
                    if legacy_email and legacy_email != str(user_id).strip().lower():
                        cur.execute(
                            """
                            UPDATE "UserPreference"
                            SET user_id = %s, value = %s, updated_at = CURRENT_TIMESTAMP
                            WHERE LOWER(user_id) = %s AND key = %s
                              AND NOT EXISTS (
                                  SELECT 1 FROM "UserPreference"
                                  WHERE user_id = %s AND key = %s
                              )
                            """,
                            (str(user_id), value, legacy_email, key, str(user_id), key),
                        )
                    cur.execute(
                        """
                        INSERT INTO "UserPreference" (user_id, key, value, updated_at)
                        VALUES (%s, %s, %s, CURRENT_TIMESTAMP)
                        ON CONFLICT (user_id, key) DO UPDATE 
                        SET value = EXCLUDED.value, updated_at = CURRENT_TIMESTAMP
                        """,
                        (user_id, key, value),
                    )
                    logger.info("Preferência atualizada: %s = %s", key, value)
                    return True
        except Exception as e:
            logger.error("Erro ao salvar preferência no Supabase: %s", e)
            return False

    def get_all_preferences(
        self, user_id: str = "default", user_email: Optional[str] = None
    ) -> Dict[str, str]:
        """Retorna todas as preferências salvas do usuário."""
        owner_ids = _memory_owner_ids(user_id, user_email)
        if not owner_ids:
            return {}
        try:
            with self._get_connection() as conn:
                with conn.cursor() as cur:
                    cur.execute(
                        'SELECT key, value FROM "UserPreference" WHERE LOWER(user_id) = ANY(%s) ORDER BY updated_at DESC',
                        (owner_ids,),
                    )
                    preferences = {}
                    for key, value in cur.fetchall():
                        preferences.setdefault(key, value)
                    return preferences
        except Exception as e:
            logger.error("Erro ao buscar preferências no Supabase: %s", e)
            return {}

    def clear_all_memories(
        self, user_id: str = "default", user_email: Optional[str] = None
    ) -> None:
        """Limpa todos os fatos, preferências e modelo do usuário."""
        owner_ids = _memory_owner_ids(user_id, user_email)
        if not owner_ids:
            logger.warning("[MemoryDB] Limpeza de memória bloqueada: user_id real obrigatório.")
            return
        try:
            with self._get_connection() as conn:
                with conn.cursor() as cur:
                    cur.execute('DELETE FROM "UserMemory" WHERE LOWER(user_id) = ANY(%s)', (owner_ids,))
                    cur.execute('DELETE FROM "UserPreference" WHERE LOWER(user_id) = ANY(%s)', (owner_ids,))
                    cur.execute('DELETE FROM "UserModel" WHERE user_id = %s', (user_id,))
                    try:
                        from brain.personality.user_model import user_model_manager
                        user_model_manager.invalidate_user(user_id)
                    except Exception:
                        pass
                    logger.info("Memórias limpas com sucesso no Supabase para user_id: %s", user_id)
        except Exception as e:
            logger.error("Erro ao limpar memórias no Supabase: %s", e)


# Instância global compartilhada
db = MemoryDatabase()
