"""The local FastAPI app. Run it with ``uv run motif-api``; it listens on 127.0.0.1 only."""

from __future__ import annotations

import os
from typing import Any

import uvicorn
from fastapi import FastAPI, HTTPException

from motif_api.store import DataPaths, DataUnavailable, ScoutStore
from stl_research import config

HOST = "127.0.0.1"
DEFAULT_PORT = 8000


def create_app(store: ScoutStore | None = None) -> FastAPI:
    """The app over ``store``; by default over the extracts in the configured derived-data folder."""
    scout = store or ScoutStore(DataPaths(derived=config.DERIVED_DIR))
    app = FastAPI(title="Motif Scout local API", version="0.1.0", docs_url="/api/docs", openapi_url="/api/openapi.json")

    def unavailable(error: DataUnavailable) -> HTTPException:
        return HTTPException(status_code=503, detail={"code": "data_unavailable", "message": str(error)})

    @app.get("/api/v1/health")
    def health() -> dict[str, Any]:
        """Whether the server is up and whether it has data to serve."""
        try:
            teams = len(scout.teams())
        except DataUnavailable as error:
            return {"status": "no_data", "mode": "local", "message": str(error)}
        return {"status": "ok", "mode": "local", "teams": teams}

    @app.get("/api/v1/scout/teams")
    def teams() -> dict[str, Any]:
        """Teams in the local data, each with the maps it has games on."""
        try:
            return {"teams": scout.teams()}
        except DataUnavailable as error:
            raise unavailable(error) from error

    @app.get("/api/v1/scout/utility")
    def utility(team_id: str, map: str) -> dict[str, Any]:
        """Every cast by one team on one map, with its rounds and games. Filtering happens in the browser."""
        try:
            dataset = scout.utility(team_id, map)
        except DataUnavailable as error:
            raise unavailable(error) from error
        if dataset is None:
            raise HTTPException(
                status_code=404,
                detail={"code": "no_games", "message": f"No games for team {team_id} on {map}."},
            )
        return dataset

    return app


def main() -> None:
    """Serve on 127.0.0.1. The host is fixed: this API serves restricted data and must not face a network."""
    port = int(os.environ.get("MOTIF_API_PORT", DEFAULT_PORT))
    uvicorn.run(create_app(), host=HOST, port=port, log_level="info")


if __name__ == "__main__":
    main()
