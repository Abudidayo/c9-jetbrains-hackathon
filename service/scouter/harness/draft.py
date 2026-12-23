"""The separate parts of an answer the model sends to the checker."""

from pydantic import BaseModel, Field

from .results import RoundMention


class Claim(BaseModel):
    text: str = Field(min_length=1)
    result: str = Field(min_length=1)
    rounds: list[RoundMention] = Field(default_factory=list)


class Option(BaseModel):
    agent: str = Field(min_length=1)
    ability: str = Field(min_length=1)
    text: str = Field(min_length=1)
    game_id: str | None = Field(None, min_length=1, description="The agent was played in the open game.")
    game_name: str | None = Field(None, description="The agent was played in the open game.")
    player_id: str | None = Field(None, description="The agent was played in the open game.")
    player_name: str | None = Field(None, description="The agent was played in the open game.")


class NotInData(BaseModel):
    item: str = Field(min_length=1)
    instead: str = Field(min_length=1)


class Draft(BaseModel):
    claims: list[Claim] = Field(default_factory=list)
    options: list[Option] = Field(default_factory=list)
    not_in_data: NotInData | None = None
