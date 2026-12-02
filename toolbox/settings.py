"""Persistent, per-user application settings."""

from __future__ import annotations

import json
import os
from dataclasses import dataclass
from pathlib import Path

VALID_DELIMITERS = {"tab", "comma", "space"}


def default_config_dir() -> Path:
    base = os.environ.get("APPDATA") or str(Path.home())
    return Path(base) / "ToolBox"


@dataclass
class Settings:
    enabled: bool = False
    delimiter: str = "tab"
    compact: bool = False

    def normalized(self) -> "Settings":
        return Settings(
            enabled=bool(self.enabled),
            delimiter=self.delimiter if self.delimiter in VALID_DELIMITERS else "tab",
            compact=bool(self.compact),
        )


class SettingsStore:
    def __init__(self, path: Path | None = None) -> None:
        self.path = path or (default_config_dir() / "settings.json")

    def load(self) -> Settings:
        try:
            data = json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, ValueError, TypeError):
            return Settings()
        if not isinstance(data, dict):
            return Settings()
        return Settings(
            enabled=bool(data.get("enabled", False)),
            delimiter=str(data.get("delimiter", "tab")),
            compact=bool(data.get("compact", False)),
        ).normalized()

    def save(self, settings: Settings) -> None:
        settings = settings.normalized()
        try:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            temporary = self.path.with_suffix(".tmp")
            temporary.write_text(
                json.dumps(
                    {
                        "enabled": settings.enabled,
                        "delimiter": settings.delimiter,
                        "compact": settings.compact,
                    },
                    ensure_ascii=False,
                    indent=2,
                )
                + "\n",
                encoding="utf-8",
            )
            os.replace(temporary, self.path)
        except OSError:
            # A settings write must never take the main feature down.
            pass
