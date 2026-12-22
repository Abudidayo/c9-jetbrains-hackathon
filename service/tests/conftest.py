import pytest


@pytest.fixture(autouse=True)
def isolated_library(tmp_path, monkeypatch):
    monkeypatch.setenv("SCOUTER_LIBRARY_DIR", str(tmp_path / "added-games"))
    monkeypatch.setenv("SCOUTER_STORE_DIR", str(tmp_path / "coach-work"))
    # A developer's own settings must not open the hosted ask route in a test.
    settings = "OPENAI_API_KEY SCOUTER_ASK_EMAILS SCOUTER_ASK_DAILY_LIMIT SCOUTER_OPENAI_MODEL SCOUTER_OPENAI_REASONING"
    for name in settings.split():
        monkeypatch.delenv(name, raising=False)
