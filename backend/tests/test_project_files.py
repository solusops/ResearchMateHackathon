import pytest

from app.rag.chromadb_client import ChromaDBClient


@pytest.mark.asyncio
async def test_remove_file_uses_chromadb_wrapper_delete_where(monkeypatch, tmp_path):
    import app.rag.chromadb_client as chroma_module
    import app.services.project_files as project_files
    from app.services.student_memory import StudentMemoryService

    calls = []

    class FakeChromaDBClient:
        file_hash = staticmethod(ChromaDBClient.file_hash)

        def delete_where(self, collection, where):
            calls.append((collection, where))

    async def fake_forget(self, project_id, document_id):
        calls.append(("forget", project_id, document_id))
        return {"ok": True}

    project_id = "project-1"
    upload_dir = tmp_path / project_id
    upload_dir.mkdir()
    file_path = upload_dir / "paper.pdf"
    file_path.write_bytes(b"paper bytes")
    file_id = ChromaDBClient.file_hash(b"paper bytes")

    monkeypatch.setattr(project_files, "project_upload_dir", lambda _: str(upload_dir))
    monkeypatch.setattr(chroma_module, "ChromaDBClient", FakeChromaDBClient)
    monkeypatch.setattr(StudentMemoryService, "forget_project_document", fake_forget)

    assert await project_files.remove_file_from_project(project_id, "paper.pdf") is True
    assert not file_path.exists()
    assert calls[0] == (
        "library",
        {"$and": [{"project_id": project_id}, {"document_id": file_id}]},
    )
    assert calls[1] == ("forget", project_id, file_id)


@pytest.mark.asyncio
async def test_remove_file_triggers_project_memory_reset_even_when_sha_is_not_uuid(monkeypatch, tmp_path):
    import app.rag.chromadb_client as chroma_module
    import app.services.project_files as project_files
    from app.services.student_memory import StudentMemoryService

    calls = []

    class FakeChromaDBClient:
        file_hash = staticmethod(ChromaDBClient.file_hash)

        def delete_where(self, collection, where):
            calls.append(("chroma_delete", where))

    async def fake_forget(self, project_id, document_id):
        calls.append(("memory_reset", project_id, document_id))
        assert len(document_id) == 64
        return {"ok": True, "mode": "reset"}

    project_id = "project-1"
    upload_dir = tmp_path / project_id
    upload_dir.mkdir()
    file_path = upload_dir / "paper.pdf"
    file_path.write_bytes(b"paper bytes")

    monkeypatch.setattr(project_files, "project_upload_dir", lambda _: str(upload_dir))
    monkeypatch.setattr(chroma_module, "ChromaDBClient", FakeChromaDBClient)
    monkeypatch.setattr(StudentMemoryService, "forget_project_document", fake_forget)

    assert await project_files.remove_file_from_project(project_id, "paper.pdf") is True
    assert calls[-1][0] == "memory_reset"
