import pytest


@pytest.fixture(autouse=True)
def isolated_library(tmp_path, monkeypatch):
    monkeypatch.setenv("SCOUTER_LIBRARY_DIR", str(tmp_path / "added-games"))
    monkeypatch.setenv("SCOUTER_STORE_DIR", str(tmp_path / "coach-work"))
    # A developer's own settings must not open the hosted ask route in a test.
    # Nor may they send an email, or sign with a real secret.
    settings = (
        "OPENAI_API_KEY SCOUTER_ASK_EMAILS SCOUTER_ASK_DAILY_LIMIT SCOUTER_OPENAI_MODEL SCOUTER_OPENAI_REASONING "
        "BREVO_API_KEY SCOUTER_MAIL_FROM SCOUTER_SECRET SCOUTER_PUBLIC_URL RENDER_EXTERNAL_HOSTNAME"
    )
    for name in settings.split():
        monkeypatch.delenv(name, raising=False)
