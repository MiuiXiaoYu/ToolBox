from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from toolbox.settings import Settings, SettingsStore


class SettingsTests(unittest.TestCase):
    def test_compact_defaults_to_off(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            store = SettingsStore(Path(temporary) / "settings.json")
            settings = store.load()
            self.assertFalse(settings.compact)
            self.assertFalse(settings.enabled)
            self.assertEqual(settings.delimiter, "tab")

    def test_compact_state_round_trips(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            path = Path(temporary) / "settings.json"
            store = SettingsStore(path)
            store.save(Settings(enabled=True, delimiter="comma", compact=True))
            loaded = store.load()
            self.assertTrue(loaded.enabled)
            self.assertEqual(loaded.delimiter, "comma")
            self.assertTrue(loaded.compact)
            self.assertTrue(json.loads(path.read_text(encoding="utf-8"))["compact"])

    def test_old_settings_without_compact_key_still_load(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            path = Path(temporary) / "settings.json"
            path.write_text(
                json.dumps({"enabled": True, "delimiter": "space"}),
                encoding="utf-8",
            )
            loaded = SettingsStore(path).load()
            self.assertTrue(loaded.enabled)
            self.assertEqual(loaded.delimiter, "space")
            self.assertFalse(loaded.compact)

    def test_invalid_delimiter_falls_back_to_tab(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            path = Path(temporary) / "settings.json"
            path.write_text(
                json.dumps({"delimiter": "unknown", "compact": True}),
                encoding="utf-8",
            )
            loaded = SettingsStore(path).load()
            self.assertEqual(loaded.delimiter, "tab")
            self.assertTrue(loaded.compact)


if __name__ == "__main__":
    unittest.main()
