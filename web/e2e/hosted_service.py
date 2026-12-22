"""The hosted sample site's service for the browser checks, set up for judges to ask little homie.

Run by `playwright.config.ts`. It is the hosted app as Render runs it, on the invented sample alone, except that the
stand-ins in `local_service.py` take the place of Auth0 and OpenAI. Nothing is sent to either.
"""

import os

import uvicorn
from local_service import EMAIL, StandInAuth0, StandInModel

from scouter.app import create_app


def main():
    # The route needs both settings. The key is never used: the stand-in model answers.
    os.environ.update(OPENAI_API_KEY="invented-openai-key", SCOUTER_ASK_EMAILS=EMAIL)
    os.environ.pop("SCOUTER_ASK_DAILY_LIMIT", None)
    app = create_app(hosted=True, auth0=StandInAuth0(), model=StandInModel())
    uvicorn.run(app, host="127.0.0.1", port=int(os.environ["PORT"]), access_log=False, log_level="warning")


if __name__ == "__main__":
    main()
