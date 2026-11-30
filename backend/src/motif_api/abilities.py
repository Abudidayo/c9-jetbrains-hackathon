"""Display names and scouting categories for GRID ability ids.

The agent of a cast is read from the data (the caster's character in that game), never from this table. This table only
adds what the data does not carry: a readable name and the category a coach filters by. The categories follow the
hackathon brief's priority order: placeable utility first, then recon, smokes, stall and flashes.

An id that is missing here is still served, with a name made from the id and the category ``other``. Categories are a
display choice, not methodology: correcting one changes a filter chip, not a statistic.
"""

from __future__ import annotations

from typing import Literal

Category = Literal["placeable", "recon", "smoke", "stall", "flash", "movement", "support", "ultimate", "other"]

CATEGORY_ORDER: tuple[Category, ...] = (
    "placeable",
    "recon",
    "smoke",
    "stall",
    "flash",
    "movement",
    "support",
    "ultimate",
    "other",
)

# Names that title-casing the id gets wrong.
_NAMES: dict[str, str] = {
    "flash-drive": "FLASH/drive",
    "zero-point": "ZERO/point",
    "frag-ment": "FRAG/ment",
    "null-cmd": "NULL/cmd",
    "hunter's-fury": "Hunter's Fury",
    "viper's-pit": "Viper's Pit",
    "tour-de-force": "Tour De Force",
    "not-dead-yet": "Not Dead Yet",
    "from-the-shadows": "From the Shadows",
    "pick-me-up": "Pick-Me-Up",
    "nebula-dissipate": "Nebula / Dissipate",
    "m-pulse": "M-Pulse",
}

_CATEGORIES: dict[str, Category] = {
    # Placeable: stays where it is put and holds or watches a place.
    "trapwire": "placeable",
    "spycam": "placeable",
    "cyber-cage": "placeable",
    "alarmbot": "placeable",
    "turret": "placeable",
    "nanoswarm": "placeable",
    "trademark": "placeable",
    "rendezvous": "placeable",
    "razorvine": "placeable",
    "shear": "placeable",
    "arc-rose": "placeable",
    "sonic-sensor": "placeable",
    "barrier-mesh": "placeable",
    "barrier-orb": "placeable",
    "gatecrash": "placeable",
    "fakeout": "placeable",
    "interceptor": "placeable",
    # Recon: finds or reveals players.
    "recon-bolt": "recon",
    "owl-drone": "recon",
    "haunt": "recon",
    "prowler": "recon",
    "trailblazer": "recon",
    "boom-bot": "recon",
    "wingman": "recon",
    "stealth-drone": "recon",
    "zero-point": "recon",
    # Smoke: blocks vision.
    "dark-cover": "smoke",
    "sky-smoke": "smoke",
    "cloudburst": "smoke",
    "poison-cloud": "smoke",
    "toxic-screen": "smoke",
    "nebula-dissipate": "smoke",
    "ruse": "smoke",
    "cove": "smoke",
    "cascade": "smoke",
    "high-tide": "smoke",
    "blaze": "smoke",
    "fast-lane": "smoke",
    "storm-surge": "smoke",
    # Stall: slows, damages or denies an area.
    "incendiary": "stall",
    "snake-bite": "stall",
    "hot-hands": "stall",
    "mosh-pit": "stall",
    "slow-orb": "stall",
    "gravnet": "stall",
    "seize": "stall",
    "meddle": "stall",
    "undercut": "stall",
    "contingency": "stall",
    "relay-bolt": "stall",
    "aftershock": "stall",
    "fault-line": "stall",
    "gravity-well": "stall",
    "nova-pulse": "stall",
    "frag-ment": "stall",
    "paint-shells": "stall",
    "shock-bolt": "stall",
    "special-delivery": "stall",
    "guided-salvo": "stall",
    "saturate": "stall",
    "chokehold": "stall",
    # Flash: blinds.
    "flashpoint": "flash",
    "flash-drive": "flash",
    "curveball": "flash",
    "leer": "flash",
    "guiding-light": "flash",
    "paranoia": "flash",
    "blindside": "flash",
    "dizzy": "flash",
    # Movement: moves the caster.
    "tailwind": "movement",
    "updraft": "movement",
    "shrouded-step": "movement",
    "blast-pack": "movement",
    "high-gear": "movement",
    "light-speed": "movement",
    "refract": "movement",
    "crosscut": "movement",
    # Support: heals or buffs.
    "healing-orb": "support",
    "regrowth": "support",
    "stim-beacon": "support",
    "pick-me-up": "support",
    "devour": "support",
    "double-tap": "support",
    "headhunter": "support",
    # Ultimates.
    "orbital-strike": "ultimate",
    "rolling-thunder": "ultimate",
    "tour-de-force": "ultimate",
    "not-dead-yet": "ultimate",
    "neural-theft": "ultimate",
    "annihilation": "ultimate",
    "nightfall": "ultimate",
    "thrash": "ultimate",
    "reckoning": "ultimate",
    "kill-contract": "ultimate",
    "null-cmd": "ultimate",
    "lockdown": "ultimate",
    "from-the-shadows": "ultimate",
    "showstopper": "ultimate",
    "resurrection": "ultimate",
    "seekers": "ultimate",
    "hunter's-fury": "ultimate",
    "armageddon": "ultimate",
    "viper's-pit": "ultimate",
    "steel-garden": "ultimate",
    "convergent-paths": "ultimate",
    "dimensional-drift": "ultimate",
}


def ability_name(ability_id: str) -> str:
    """A readable name for a GRID ability id."""
    return _NAMES.get(ability_id) or " ".join(part.capitalize() for part in ability_id.split("-"))


def ability_category(ability_id: str) -> Category:
    """The scouting category of an ability; ``other`` when this table does not know it."""
    return _CATEGORIES.get(ability_id, "other")
