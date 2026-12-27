import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock

from capture_ready import capture


class CaptureTests(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.output = Path(folder.name) / "screen.png"
        self.output.write_bytes(b"stale")

    def test_only_consecutive_matches_after_destination(self):
        ready = Mock(side_effect=[False, False, True, True, True, True])
        frame = Mock(side_effect=[b"a", b"b", b"a", b"a"])
        capture(self.output, ready, frame, pause=lambda: None)
        self.assertEqual(frame.call_count, 4)
        self.assertEqual(self.output.read_bytes(), b"a")

    def test_missing_destination_or_moving_screen_leaves_no_picture(self):
        for visible in (False, True):
            with self.subTest(visible=visible):
                ticks = iter(range(100))
                frame = Mock(side_effect=lambda remaining: str(remaining).encode())
                with self.assertRaises(TimeoutError):
                    capture(self.output, lambda: visible, frame, clock=lambda: next(ticks), pause=lambda: None)
                self.assertFalse(self.output.exists())
                if not visible:
                    frame.assert_not_called()

    def test_lost_destination_resets_previous_frame(self):
        ready = Mock(side_effect=[True, False, True, True])
        frame = Mock(return_value=b"same")
        capture(self.output, ready, frame, pause=lambda: None)
        self.assertEqual(frame.call_count, 3)

    def test_stable_frame_arriving_after_deadline_is_rejected(self):
        ticks = iter([0, 1, 2, 3, 4, 41, 42])
        with self.assertRaises(TimeoutError):
            capture(self.output, lambda: True, lambda remaining: b"same",
                    clock=lambda: next(ticks), pause=lambda: None)
        self.assertFalse(self.output.exists())


if __name__ == "__main__":
    unittest.main()
