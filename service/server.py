import os

import uvicorn

from scouter.app import app

if __name__ == "__main__":
    uvicorn.run(
        app,
        host=os.environ.get("SCOUTER_HOST", "127.0.0.1"),
        port=int(os.environ.get("PORT", "8000")),
        access_log=False,
        # One process, one worker: shared games and live connections are kept in its memory (docs/LIVE_SHARING.md).
        workers=1,
        # The live connection takes messages up to 200 KB; a bigger one is refused before it is read.
        ws_max_size=256 * 1024,
    )
