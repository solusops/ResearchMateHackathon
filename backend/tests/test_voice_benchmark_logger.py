from app.services.voice_benchmark_logger import git_dirty


def test_git_dirty_returns_a_boolean_in_a_real_git_checkout():
    result = git_dirty()

    assert result in (True, False)


def test_git_dirty_returns_none_when_git_is_unavailable(monkeypatch):
    import subprocess

    def fake_run(*args, **kwargs):
        raise FileNotFoundError("git not found")

    monkeypatch.setattr(subprocess, "run", fake_run)

    assert git_dirty() is None
