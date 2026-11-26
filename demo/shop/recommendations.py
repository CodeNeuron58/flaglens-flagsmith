"""Python example for the FlagLens demo: hovers, warnings and wrap work in Python too.

Not run by the demo shop; open it in VS Code to see FlagLens on Python code.
Requires `pip install flagsmith` to actually run.
"""

import os

from flagsmith import Flagsmith

flagsmith = Flagsmith(
    environment_key=os.environ.get("FLAGSMITH_ENVIRONMENT_KEY", ""),
    api_url=os.environ.get("FLAGSMITH_URL", "http://localhost:8000") + "/api/v1/",
)


def recommendations(user_id: str) -> list[str]:
    flags = flagsmith.get_identity_flags(user_id)

    items = ["FlagLens hoodie", "Toggle mug"]
    if flags.is_feature_enabled("free_shipping"):
        items.append("Free shipping on everything")

    if flags.is_feature_enabled("dark_mode"):
        items.append("Night-owl sticker pack")

    return items
