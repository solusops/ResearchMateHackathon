"""Persistent project registry: one JSON per project.

A Project is the durable, growable unit (replaces the throwaway session UUID).
document_id is NOT stored -> it is derived from the current file set on demand
(derive_document_id) and used only as a curriculum-cache key.
"""
import hashlib
import asyncio
import json
import os
import threading
import time
import uuid
from contextlib import asynccontextmanager, contextmanager

from app.schemas.project import Project

_DEFAULT_ROOT = os.path.expanduser("~/.studybuddy/projects/registry")


class ProjectService:
    _mutation_locks: dict[str, threading.Lock] = {}
    _mutation_users: dict[str, int] = {}
    _mutation_guard = threading.Lock()

    def __init__(self, root: str | None = None):
        self.root = root or _DEFAULT_ROOT
        os.makedirs(self.root, exist_ok=True)

    def _path(self, project_id: str) -> str:
        return os.path.join(self.root, f"{project_id}.json")

    @classmethod
    def _register_lock(cls, project_id: str) -> threading.Lock:
        with cls._mutation_guard:
            lock = cls._mutation_locks.setdefault(project_id, threading.Lock())
            cls._mutation_users[project_id] = cls._mutation_users.get(project_id, 0) + 1
            return lock

    @classmethod
    def _unregister_lock(cls, project_id: str, lock: threading.Lock) -> None:
        with cls._mutation_guard:
            remaining = cls._mutation_users.get(project_id, 1) - 1
            if remaining <= 0:
                cls._mutation_users.pop(project_id, None)
                if cls._mutation_locks.get(project_id) is lock:
                    cls._mutation_locks.pop(project_id, None)
            else:
                cls._mutation_users[project_id] = remaining

    @asynccontextmanager
    async def mutation(self, project_id: str):
        lock = self._register_lock(project_id)
        acquired = False
        try:
            while not lock.acquire(blocking=False):
                await asyncio.sleep(0.02)
            acquired = True
            yield
        finally:
            if acquired:
                lock.release()
            self._unregister_lock(project_id, lock)

    @contextmanager
    def mutation_sync(self, project_id: str):
        lock = self._register_lock(project_id)
        acquired = False
        try:
            lock.acquire()
            acquired = True
            yield
        finally:
            if acquired:
                lock.release()
            self._unregister_lock(project_id, lock)

    @staticmethod
    def file_id_for(content: bytes) -> str:
        return hashlib.sha256(content).hexdigest()

    def create(self, name: str, intention: str = "learn") -> Project:
        now = time.time()
        p = Project(
            project_id=str(uuid.uuid4()),
            name=name or "Untitled Project",
            created_at=now,
            updated_at=now,
            intention=intention,
        )
        self.save(p)
        return p

    def load(self, project_id: str) -> Project | None:
        path = self._path(project_id)
        if not os.path.exists(path):
            return None
        try:
            with open(path, encoding="utf-8") as f:
                return Project(**json.load(f))
        except Exception:
            return None

    def save(self, project: Project) -> None:
        with open(self._path(project.project_id), "w", encoding="utf-8") as f:
            json.dump(project.model_dump(), f, indent=2)

    def list(self) -> list[Project]:
        out: list[Project] = []
        for name in os.listdir(self.root):
            if not name.endswith(".json"):
                continue
            p = self.load(name[: -len(".json")])
            if p is not None:
                out.append(p)
        out.sort(key=lambda p: p.updated_at, reverse=True)
        return out

    def delete(self, project_id: str) -> None:
        path = self._path(project_id)
        if os.path.exists(path):
            os.remove(path)

    def update(
        self,
        project_id: str,
        *,
        name: str | None = None,
        intention: str | None = None,
        title: str | None = None,
    ) -> Project | None:
        with self.mutation_sync(project_id):
            project = self.load(project_id)
            if project is None:
                return None
            if name is not None:
                project.name = name.strip() or "Untitled Project"
            if intention is not None:
                project.intention = intention
            if title is not None:
                project.title = title.strip()
            project.updated_at = time.time()
            self.save(project)
            return project

    def derive_document_id(self, project: Project) -> str:
        file_ids = sorted(f.file_id for f in project.files)
        if not file_ids:
            return ""
        return hashlib.sha256("".join(file_ids).encode()).hexdigest()
