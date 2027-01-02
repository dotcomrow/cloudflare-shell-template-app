import importlib.util
from collections import Counter
from pathlib import Path
import unittest
from unittest.mock import patch


spec = importlib.util.spec_from_file_location(
    "warm_cache", Path(__file__).with_name("prime-public-html-cache.py"),
)
warm_cache = importlib.util.module_from_spec(spec)
spec.loader.exec_module(warm_cache)


class DeployCacheWarmerTest(unittest.TestCase):
    def test_rechecks_only_cold_paths_through_the_scheduled_refresh(self):
        elapsed = 0
        calls = Counter()

        def sleep(seconds):
            nonlocal elapsed
            elapsed += seconds

        def prime_page(origin, path, build_marker, deadline):
            calls[path] += 1
            return {
                "/": "failed" if elapsed < 300 else "snapshot",
                "/updates": "hit",
                "/private": "skipped",
            }[path]

        with (patch.object(warm_cache.time, "monotonic", lambda: elapsed),
              patch.object(warm_cache.time, "sleep", sleep),
              patch.object(warm_cache, "prime_page", prime_page)):
            results = warm_cache.prime_paths("https://example.test", ["/", "/updates", "/private"], b"build")

        self.assertEqual(results, ["snapshot", "hit", "skipped"])
        self.assertEqual(elapsed, 300)
        self.assertGreater(calls["/"], 1)
        self.assertEqual(calls["/updates"], 1)
        self.assertEqual(calls["/private"], 1)

    def test_stops_at_the_deadline_when_a_path_never_warms(self):
        elapsed = 0

        def sleep(seconds):
            nonlocal elapsed
            elapsed += seconds

        with (patch.object(warm_cache.time, "monotonic", lambda: elapsed),
              patch.object(warm_cache.time, "sleep", sleep),
              patch.object(warm_cache, "prime_page", return_value="failed") as attempt):
            results = warm_cache.prime_paths("https://example.test", ["/"], b"build")

        self.assertEqual(results, ["failed"])
        self.assertEqual(elapsed, warm_cache.WARM_WINDOW_SECONDS)
        self.assertGreater(attempt.call_count, 1)


if __name__ == "__main__":
    unittest.main()
