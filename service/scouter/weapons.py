"""The gun a player carries, from the items the match data lists for them."""

from .agents import name_key

# Riot's guns in game version 13.11 (https://valorant-api.com/v1/weapons), main guns before sidearms. A player carries
# at most one of each, and a coach names the main gun.
GUNS = (
    *("Ares", "Bucky", "Bulldog", "Guardian", "Judge", "Marshal", "Odin", "Operator", "Outlaw", "Phantom"),
    *("Spectre", "Stinger", "Vandal", "Warden"),
    *("Bandit", "Classic", "Frenzy", "Ghost", "Sheriff", "Shorty"),
)


def carried_gun(inventory) -> str | None:
    """The main gun in a list of everything the player carries, or else the sidearm. None when it names neither."""
    items = inventory.get("items") if isinstance(inventory, dict) else None
    names = {
        name_key(text)
        for item in (items if isinstance(items, list) else [])
        if isinstance(item, dict)
        for text in (item.get("name"), item.get("id"))
        if isinstance(text, str)
    }
    return next((gun for gun in GUNS if name_key(gun) in names), None)
