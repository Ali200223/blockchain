"""Exercise the acquisition path offline without shipping any market observations."""
from pathlib import Path
import runpy
import unittest
from unittest.mock import patch

fetch = runpy.run_path(str(Path(__file__).with_name("fetch-history.py")))
t = fetch["BOUNDARY"]
step = fetch["HOUR"]


def fixture(ts):
    return [ts, "2", "3", "1", "2", "5", ts+step-1, "10", 2]


class Checks(unittest.TestCase):
    def test_alignment(self):
        rows = list(fetch["normalize"]("BTCUSDT", [fixture(t), fixture(t+step)], t, 2))
        self.assertEqual(rows[1]["openTime"], rows[0]["closeTime"] + 1)

    def test_reject_bad_panels(self):
        invalid = fixture(t)
        invalid[4] = "nan"
        for data in [[], [fixture(t), fixture(t)], [fixture(t+step)], [invalid]]:
            with self.assertRaises(ValueError):
                list(fetch["normalize"]("BTCUSDT", data, t, max(1, len(data))))

    def test_disagreeing_sources(self):
        from io import BytesIO
        import json
        replies = iter(BytesIO(json.dumps([fixture(ts)]).encode()) for ts in (t, t+step))
        collect = fetch["collect"]
        with patch.dict(collect.__globals__, urlopen=lambda *a, **k: next(replies)), patch("time.sleep"):
            with self.assertRaisesRegex(ValueError, "disagree"):
                list(collect("BTCUSDT", t, 1, []))


if __name__ == "__main__":
    unittest.main()
