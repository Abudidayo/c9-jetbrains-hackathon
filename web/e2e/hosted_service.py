"""The hosted sample site's service for the browser checks, set up for judges to ask little homie.

Run by `playwright.config.ts`. It is the hosted app as Render runs it, on the invented sample alone, except that the
stand-ins in `local_service.py` take the place of Auth0 and OpenAI. Nothing is sent to either, and no email is sent.
"""

import os

from local_service import ANALYST_EMAIL, EMAIL, OUTSIDE_SETTINGS, SCOUT_EMAIL, StandInAuth0, StandInModel, serve

from scouter.app import create_app


def main():
    # The route needs both settings. The key is never used: the stand-in model answers. Only the coach,
    # the analyst and the scout ask, as only the judges do on the real site; the assistant signs in to work on a game
    # together.
    asks = ",".join((EMAIL, ANALYST_EMAIL, SCOUT_EMAIL))
    os.environ.update(OPENAI_API_KEY="invented-openai-key", SCOUTER_ASK_EMAILS=asks)
    os.environ.pop("SCOUTER_ASK_DAILY_LIMIT", None)
    # Without mail settings no email is sent, and the invite's link is given back instead.
    for name in OUTSIDE_SETTINGS:
        os.environ.pop(name, None)
    # As on Render, where sessions and shared games are signed with a secret that outlives a restart.
    if secret := os.environ.get("SCOUTER_E2E_SECRET"):
        os.environ["SCOUTER_SECRET"] = secret
    app = create_app(hosted=True, auth0=StandInAuth0(), model=StandInModel())
    serve(app)


if __name__ == "__main__":
    main()
