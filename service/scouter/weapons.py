"""The gun a player carries, from the items the match data lists for them."""

from .agents import name_key

# Riot's guns in game version 13.11 (https://valorant-api.com/v1/weapons). A player carries at most one main gun and one
# sidearm, and a coach names the main gun.
MAIN_GUNS = (
    *("Ares", "Bucky", "Bulldog", "Guardian", "Judge", "Marshal", "Odin", "Operator", "Outlaw", "Phantom"),
    *("Spectre", "Stinger", "Vandal", "Warden"),
)
SIDEARMS = ("Bandit", "Classic", "Frenzy", "Ghost", "Sheriff", "Shorty")


def carried_gun(items: list) -> str | None:
    """The main gun in a list of everything the player carries, or else the sidearm. None when it names neither.

    The match data can give a quantity with each item. At 0, the player has none of it.
    """
    names = {
        name_key(text)
        for item in items
        if isinstance(item, dict) and item.get("quantity") != 0
        for text in (item.get("name"), item.get("id"))
        if isinstance(text, str)
    }
    return next((gun for gun in MAIN_GUNS + SIDEARMS if name_key(gun) in names), None)
