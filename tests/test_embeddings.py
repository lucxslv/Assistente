from types import SimpleNamespace

from memory import embeddings


def test_generate_embedding_requests_pgvector_dimension(monkeypatch):
    request = {}

    class FakeModels:
        def embed_content(self, **kwargs):
            request.update(kwargs)
            return SimpleNamespace(
                embeddings=[SimpleNamespace(values=[0.25] * embeddings.EMBEDDING_DIMENSIONS)]
            )

    monkeypatch.setattr(embeddings, "_get_client", lambda: SimpleNamespace(models=FakeModels()))

    result = embeddings.generate_embedding("Charlie memory")

    assert result is not None
    assert len(result) == 768
    assert request["model"] == embeddings.EMBEDDING_MODEL
    assert request["config"].output_dimensionality == 768


def test_generate_embedding_rejects_unexpected_dimensions(monkeypatch):
    class FakeModels:
        def embed_content(self, **kwargs):
            return SimpleNamespace(embeddings=[SimpleNamespace(values=[0.25] * 3072)])

    monkeypatch.setattr(embeddings, "_get_client", lambda: SimpleNamespace(models=FakeModels()))

    assert embeddings.generate_embedding("Charlie memory") is None
