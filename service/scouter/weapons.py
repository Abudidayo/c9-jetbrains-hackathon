"""The gun a player carries, from the items the match data lists for them."""

from .agents import name_key

# Riot's guns in game version 13.11 (https://valorant-api.com/v1/weapons). A player carries at most one main gun and one
# sidearm, and a coach names the main gun.
MAIN_GUNS = (
    *("Ares", "Bucky", "Bulldog", "Guardian", "Judge", "Marshal", "Odin", "Operator", "Outlaw", "Phantom"),
    *("Spectre", "Stinger", "Vandal", "Warden"),
)
SIDEARMS = ("Bandit", "Classic", "Frenzy", "Ghost", "Sheriff", "Shorty")
# Everything else the match data lists in an inventory ("melee", "spike", "lightshield", "heavyshield"). None is a gun.
GEAR = ("Melee", "Spike", "Light Shield", "Heavy Shield")


def carried_gun(items: list) -> str | None:
    """Prefer a main gun to a sidearm on replay."""
    return next(iter(carried_guns(items)), None)


def held_items(items: list) -> list[dict]:
    """The items a list says the player holds. The match data can give a quantity with each item. At 0, the player has
    none of it."""
    return [item for item in items if isinstance(item, dict) and item.get("quantity") != 0]


def item_keys(item: dict) -> set[str]:
    return {name_key(text) for text in (item.get("name"), item.get("id")) if isinstance(text, str)}


def carried_guns(items: list) -> list[str]:
    """All recognised guns, with the main gun first."""
    names = {key for item in held_items(items) for key in item_keys(item)}
    return [gun for gun in MAIN_GUNS + SIDEARMS if name_key(gun) in names]


KNOWN = {name_key(name) for name in MAIN_GUNS + SIDEARMS + GEAR}


def listed_guns(items: list) -> list[str]:
    """The guns a loadout shows: the recognised ones, main gun first, then any item the app doesn't know, by the name
    the match data gives it. A gun added to the game after this list is still shown, as the data names it."""
    unknown = {}
    for item in held_items(items):
        texts = [text.strip() for text in (item.get("name"), item.get("id")) if isinstance(text, str) and text.strip()]
        if texts and not item_keys(item) & KNOWN:
            unknown.setdefault(name_key(texts[0]), texts[0])
    return carried_guns(items) + list(unknown.values())
