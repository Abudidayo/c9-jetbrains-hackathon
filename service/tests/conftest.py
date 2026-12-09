import pytest


@pytest.fixture(autouse=True)
def isolated_library(tmp_path, monkeypatch):
    monkeypatch.setenv("SCOUTER_LIBRARY_DIR", str(tmp_path / "added-games"))
    monkeypatch.setenv("SCOUTER_STORE_DIR", str(tmp_path / "coach-work"))
