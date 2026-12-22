"""Standard local ports or the isolated onboarding profile."""
from pathlib import Path
import os

box = Path(os.environ["BOX"]).resolve()
profiles = {"standard": (3306, 27017, 8000, 5001, 4000, 5173),
            "isolated": (13306, 37017, 18000, 15001, 14000, 15173)}
profile = os.environ.get("PROFILE", "isolated")
sql_port, mongo_port, ml_port, core_port, market_port, web_port = profiles[profile]
