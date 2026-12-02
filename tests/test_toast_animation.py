from __future__ import annotations

import unittest

from toolbox.toast import (
    AREA_HEIGHT,
    ENTER_MS,
    EXIT_MS,
    HOLD_MS,
    TOAST_HEIGHT,
    TOTAL_MS,
    _ease_in_cubic,
    _ease_out_cubic,
    _enter_card_y,
    _exit_card_y,
)


class ToastGeometryTests(unittest.TestCase):
    def test_the_animation_area_is_three_toast_heights(self) -> None:
        self.assertEqual(AREA_HEIGHT, TOAST_HEIGHT * 3)

    def test_the_full_sequence_lasts_one_second(self) -> None:
        self.assertEqual(ENTER_MS + HOLD_MS + EXIT_MS, 1000)
        self.assertEqual(TOTAL_MS, 1000)

    def test_entry_starts_bottom_and_finishes_in_middle(self) -> None:
        self.assertAlmostEqual(_enter_card_y(0.0), TOAST_HEIGHT * 2)
        self.assertAlmostEqual(_enter_card_y(1.0), TOAST_HEIGHT)

    def test_normal_exit_moves_middle_to_top(self) -> None:
        self.assertAlmostEqual(
            _exit_card_y(TOAST_HEIGHT, 0.0, forced=False), TOAST_HEIGHT
        )
        self.assertAlmostEqual(_exit_card_y(TOAST_HEIGHT, 1.0, forced=False), 0.0)

    def test_easing_endpoints_and_direction(self) -> None:
        self.assertEqual(_ease_out_cubic(0.0), 0.0)
        self.assertEqual(_ease_out_cubic(1.0), 1.0)
        self.assertEqual(_ease_in_cubic(0.0), 0.0)
        self.assertEqual(_ease_in_cubic(1.0), 1.0)
        self.assertGreater(_ease_out_cubic(0.25), _ease_in_cubic(0.25))


if __name__ == "__main__":
    unittest.main()
