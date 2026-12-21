"""The gun a player carries, from the items the match data lists for them."""

from .agents import name_key

# Riot's guns in game version 13.11 (https://valorant-api.com/v1/weapons). A player carries at most one main gun and one
# sidearm, and a coach names the main gun.
MAIN_GUNS = (
    *("Ares", "Bucky", "Bulldog", "Guardian", "Judge", "Marshal", "Odin", "Operator", "Outlaw", "Phantom"),
    *("Spectre", "Stinger", "Vandal", "Warden"),
)
SIDEARMS = ("Bandit", "Classic", "Frenzy", "Ghost", "Sheriff", "Shorty")
GEAR = (
    "Melee",
    "Knife",
    "Spike",
    "Light Shield",
    "Heavy Shield",
    "Regen Shield",
    "Light Armor",
    "Heavy Armor",
    "Regen Armor",
)


GUNS_BY_KEY = {name_key(gun): gun for gun in MAIN_GUNS + SIDEARMS}


def carried_gun(items: list) -> str | None:
    """Prefer a main gun to a sidearm on replay."""
    gun = next(iter(carried_guns(items)), None)
    # An incomplete inventory cannot establish that the sidearm is the only gun.
    if gun in SIDEARMS and has_unidentified_item(items):
        return None
    return gun


def item_quantity(item: dict) -> int | None:
    """A listed item without a quantity is held. An invalid quantity leaves possession unknown."""
    quantity = item.get("quantity", 1)
    return quantity if type(quantity) is int and quantity >= 0 else None


def held_items(items: list) -> list[dict]:
    """The items a list says the player holds. The match data can give a quantity with each item. At 0, the player has
    none of it."""
    return [item for item in items if isinstance(item, dict) and item_quantity(item)]


def item_keys(item: dict) -> set[str]:
    return {name_key(text) for text in (item.get("name"), item.get("id")) if isinstance(text, str)}


def carried_guns(items: list) -> list[str]:
    """All recognised guns, with the main gun first."""
    names = {key for item in held_items(items) for key in item_keys(item)}
    return [gun for gun in MAIN_GUNS + SIDEARMS if name_key(gun) in names]


KNOWN = {name_key(name) for name in MAIN_GUNS + SIDEARMS + GEAR}


def has_unidentified_item(items: list) -> bool:
    """An unrecognised item might be a gun or other gear. Its label alone cannot establish which."""
    # Malformed entries are unknown too. A zero-quantity item is not held, even when unnamed.
    return any(not isinstance(item, dict) or item_quantity(item) is None for item in items) or any(
        not item_keys(item) & KNOWN for item in held_items(items)
    )
