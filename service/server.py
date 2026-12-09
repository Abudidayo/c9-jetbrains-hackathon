import os

import uvicorn

from scouter.app import app

if __name__ == "__main__":
    uvicorn.run(
        app,
        host=os.environ.get("SCOUTER_HOST", "127.0.0.1"),
        port=int(os.environ.get("PORT", "8000")),
        access_log=False,
    )
