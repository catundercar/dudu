"""Exercise a cold pm-project pane and every prepared history page in private QuickJS hosts."""
import json
import os
from pathlib import Path
import re
import shutil
import statistics
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]


@unittest.skipUnless(shutil.which("herdr-app"), "requires the Herdr native check host")
class NativeConversationPages(unittest.TestCase):
    def test_cold_and_every_history_page(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            mod = root / "mod"
            shutil.copytree(ROOT / "mods" / "pm-project", mod)
            (mod / "main.js").rename(mod / "project.js")
            for name in ("agent-ref-native.js", "agent-ref-load.js"):
                shutil.copyfile(ROOT / "tests" / "fixtures" / name, mod / name)
            env = os.environ.copy()
            for key in ("HOME", "USERPROFILE", "HERDR_APP_HOME", "PM_HOME"):
                path = root / key
                path.mkdir()
                env[key] = str(path)

            def check(end, scenario='', inner_page=0):
                (mod / "main.js").write_text(
                    "import {createAgentRefProbe} from './agent-ref-native.js';\n"
                    f"export default createAgentRefProbe({json.dumps(end)}, {json.dumps(scenario)}, {inner_page});\n", encoding="utf8")
                result = subprocess.run(["herdr-app", "check", str(mod)], env=env, capture_output=True,
                                        text=True, timeout=30)
                log = result.stderr + result.stdout
                self.assertEqual(result.returncode, 0, f"page end {end}\n{log}")
                match = re.search(r"Rendered (\{[^\n]+\})", log)
                self.assertIsNotNone(match, log)
                batch = re.search(r"callbacks, max (\d+) ms", log)
                return json.loads(match[1]), int(batch[1]) if batch else 0

            cold, _ = check(None)
            first = [int(i) for i in cold["messages"]]
            self.assertEqual(first, list(range(first[0], 512)))
            self.assertLess(len(first), 512)
            end = 513  # one day divider plus 512 replies
            seen, elapsed, longest_batch = [], [], 0
            while end > 1:
                page, batch = check(end)
                ids = [int(i) for i in page["messages"]]
                self.assertTrue(ids)
                self.assertEqual(page["chips"], len(ids))
                self.assertEqual(ids, list(range(end - 1 - len(ids), end - 1)))
                seen[:0] = ids
                end -= len(ids)
                elapsed.append(page["elapsed"])
                longest_batch = max(longest_batch, batch)
            self.assertEqual(seen, list(range(512)))
            print(f"Native conversation: cold {cold['elapsed']} ms, {len(elapsed)} pages, "
                  f"median {statistics.median(elapsed)} ms, max {max(elapsed)} ms, "
                  f"max preparation callback {longest_batch} ms", flush=True)
            self.assertLess(max(cold["elapsed"], max(elapsed), longest_batch), 50)

            # Same shapes as the independent review, including the original first paragraph.
            for scenario, size, count in (("paragraphs", 4, 65), ("threads", 8, 512)):
                cold, _ = check(None, scenario)
                pages = (count + size - 1) // size
                times = [cold["elapsed"]]
                for page_no in (0, pages // 2, pages - 1):
                    page, batch = check(9999, scenario, page_no)
                    times.append(page["elapsed"])
                    if scenario == "threads":
                        stop = count - page_no * size
                        ids = [int(key.split("-")[1]) for key in page["threads"]]
                        self.assertEqual(ids, list(range(max(0, stop - size), stop)))
                    else:
                        start = page_no * size
                        self.assertEqual(page["paragraphs"], list(range(start, min(count, start + size))))
                    self.assertLess(batch, 50)
                print(f"Native {scenario}: cold/first/middle/last {times} ms", flush=True)
                self.assertLess(max(times), 50)
