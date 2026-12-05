"""Tests for `scripts/sync_shared.py`, byte-for-byte mod helper parity, and the duplicate-export gate."""
from __future__ import annotations

import collections
from pathlib import Path
import re
import shutil
import sys
import tempfile
import unittest

REPO_ROOT = Path(__file__).resolve().parents[1]
SCRIPTS_DIR = REPO_ROOT / "scripts"
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

import sync_shared  # noqa: E402


# Matches top-level local export definitions (excluding re-exports with `from '...'`).
_LOCAL_DECL_EXPORT_RE = re.compile(
    r"^\s*export\s+(?:async\s+)?(?:function|const|let|var|class)\s+([A-Za-z0-9_$]+)",
    re.MULTILINE,
)
_LOCAL_LIST_EXPORT_RE = re.compile(
    r"^\s*export\s*\{([^}]+)\}(?!\s+from\b)",
    re.MULTILINE,
)


def collect_non_generated_mod_exports(root: Path = REPO_ROOT) -> dict[str, list[str]]:
    """Collect `{export_name: ['pm-foo/bar.js', ...]}` across non-generated mod JS files."""
    exports: dict[str, list[str]] = collections.defaultdict(list)
    mods_dir = root / "mods"
    for mod_dir in sorted(mods_dir.glob("pm-*")):
        if not mod_dir.is_dir():
            continue
        for js_file in sorted(mod_dir.rglob("*.js")):
            rel = js_file.relative_to(mod_dir)
            if rel.parts and rel.parts[0] in ("skill", "shared"):
                continue
            raw = js_file.read_bytes()
            if sync_shared.is_generated_content(raw):
                continue
            text = raw.decode("utf-8")
            loc = f"{mod_dir.name}/{rel.as_posix()}"
            seen_in_file: set[str] = set()
            for match in _LOCAL_DECL_EXPORT_RE.finditer(text):
                name = match.group(1)
                if name not in seen_in_file:
                    seen_in_file.add(name)
                    exports[name].append(loc)
            for match in _LOCAL_LIST_EXPORT_RE.finditer(text):
                for part in match.group(1).split(","):
                    cleaned = part.strip()
                    if not cleaned:
                        continue
                    name = cleaned.split(" as ")[-1].strip()
                    if name and name not in seen_in_file:
                        seen_in_file.add(name)
                        exports[name].append(loc)
    return exports


class SyncSharedGateTests(unittest.TestCase):
    def test_repo_sync_shared_check_passes(self):
        report = sync_shared.check_sync(REPO_ROOT)
        self.assertTrue(report["ok"], msg=f"sync_shared drift detected: {report}")
        self.assertGreater(report["matched_count"], 0)
        self.assertEqual(report["missing_sources"], [])
        self.assertEqual(report["missing_targets"], [])
        self.assertEqual(report["drifted"], [])
        self.assertEqual(report["extra"], [])

    def test_steps_python_and_error_log_byte_for_byte_equality(self):
        # steps.js across pm-dash and pm-project
        dash_steps = sync_shared.read_normalized_bytes(REPO_ROOT / "mods/pm-dash/steps.js")
        proj_steps = sync_shared.read_normalized_bytes(REPO_ROOT / "mods/pm-project/steps.js")
        self.assertEqual(dash_steps, proj_steps, "steps.js must be byte-for-byte identical")
        src_steps = sync_shared.read_normalized_bytes(REPO_ROOT / "mods/_shared/gpui/steps.js")
        self.assertEqual(dash_steps, sync_shared.render_generated("mods/_shared/gpui/steps.js", src_steps))

        # python.js across pm-dash, pm-list, pm-nav, pm-project
        src_py = sync_shared.read_normalized_bytes(REPO_ROOT / "mods/_shared/runtime/python.js")
        expected_py = sync_shared.render_generated("mods/_shared/runtime/python.js", src_py)
        for mod in ("pm-dash", "pm-list", "pm-nav", "pm-project"):
            self.assertEqual(sync_shared.read_normalized_bytes(REPO_ROOT / "mods" / mod / "python.js"), expected_py, mod)

        # error_log.js across pm-dash, pm-nav, pm-project
        src_err = sync_shared.read_normalized_bytes(REPO_ROOT / "mods/_shared/runtime/error_log.js")
        expected_err = sync_shared.render_generated("mods/_shared/runtime/error_log.js", src_err)
        for mod in ("pm-dash", "pm-nav", "pm-project"):
            self.assertEqual(sync_shared.read_normalized_bytes(REPO_ROOT / "mods" / mod / "error_log.js"), expected_err, mod)

    def test_zero_duplicate_exports_across_non_generated_mod_files(self):
        exports = collect_non_generated_mod_exports(REPO_ROOT)
        duplicates = {
            name: locs
            for name, locs in sorted(exports.items())
            if len({loc.split("/", 1)[0] for loc in locs}) >= 2
        }
        self.assertEqual(
            duplicates,
            {},
            msg=f"Non-generated mod files must not duplicate exports across >=2 mods: {duplicates}",
        )

    def test_duplicate_export_collector_flags_local_dups_and_ignores_reexports(self):
        with tempfile.TemporaryDirectory() as td:
            tmp = Path(td)
            (tmp / "mods/pm-a").mkdir(parents=True)
            (tmp / "mods/pm-b").mkdir(parents=True)
            (tmp / "mods/pm-a/model.js").write_text(
                "export { ok } from './shared/x.js';\n"
                "export function dupFn() {}\n"
                "const x = 1;\nexport { x as dupAlias };\n",
                encoding="utf-8",
            )
            (tmp / "mods/pm-b/model.js").write_text(
                "export { ok } from './shared/x.js';\n"
                "export const dupFn = () => {};\n"
                "const y = 2;\nexport { y as dupAlias };\n",
                encoding="utf-8",
            )
            exports = collect_non_generated_mod_exports(tmp)
            self.assertNotIn("ok", exports)
            self.assertEqual(exports["dupFn"], ["pm-a/model.js", "pm-b/model.js"])
            self.assertEqual(exports["dupAlias"], ["pm-a/model.js", "pm-b/model.js"])

    def test_zero_ts_or_npm_build_chain_in_repo(self):
        self.assertFalse((REPO_ROOT / "package.json").exists())
        self.assertFalse((REPO_ROOT / "tsconfig.json").exists())
        shared_ts = [p for p in (REPO_ROOT / "shared").rglob("*.ts") if not p.name.endswith(".d.ts")]
        self.assertEqual(shared_ts, [], f"dudu/shared must stay pure ESM JS (+ .d.ts only): {shared_ts}")

    def test_apply_detects_drift_and_prunes_stale_files_in_isolated_tree(self):
        with tempfile.TemporaryDirectory() as td:
            tmp = Path(td)
            shutil.copytree(REPO_ROOT / "shared", tmp / "shared")
            shutil.copytree(REPO_ROOT / "mods/_shared", tmp / "mods/_shared")
            for mod in sync_shared.MOD_TARGETS:
                (tmp / "mods" / mod).mkdir(parents=True, exist_ok=True)

            # Before apply: --check fails with missing targets
            before = sync_shared.check_sync(tmp)
            self.assertFalse(before["ok"])
            self.assertGreater(len(before["missing_targets"]), 0)

            # Dry-run writes nothing
            dry = sync_shared.apply_sync(tmp, dry_run=True)
            self.assertTrue(dry["ok"])
            self.assertGreater(len(dry["written"]), 0)
            self.assertFalse((tmp / "mods/pm-dash/steps.js").exists())

            # Real apply makes --check pass
            applied = sync_shared.apply_sync(tmp)
            self.assertTrue(applied["ok"])
            self.assertTrue(sync_shared.check_sync(tmp)["ok"])

            # Tampering with a generated file fails --check as DRIFTED
            target = tmp / "mods/pm-dash/shared/tokens/surfaces.js"
            target.write_text(target.read_text(encoding="utf-8") + "\n// local edit\n", encoding="utf-8")
            drifted = sync_shared.check_sync(tmp)
            self.assertFalse(drifted["ok"])
            self.assertEqual([d["path"] for d in drifted["drifted"]], ["mods/pm-dash/shared/tokens/surfaces.js"])

            # Dropping an extra stale file under mods/*/shared/ fails --check as EXTRA and is pruned on --apply
            stale = tmp / "mods/pm-dash/shared/stale_leftover.js"
            stale.write_text("// stale\n", encoding="utf-8")
            with_extra = sync_shared.check_sync(tmp)
            self.assertFalse(with_extra["ok"])
            self.assertEqual(with_extra["extra"], ["mods/pm-dash/shared/stale_leftover.js"])

            repaired = sync_shared.apply_sync(tmp)
            self.assertTrue(repaired["ok"])
            self.assertEqual(repaired["deleted"], ["mods/pm-dash/shared/stale_leftover.js"])
            self.assertFalse(stale.exists())
            self.assertTrue(sync_shared.check_sync(tmp)["ok"])

    def test_sync_replaces_or_prunes_only_the_link_entry(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td).resolve() / "repo"
            shutil.copytree(REPO_ROOT / "shared", root / "shared")
            shutil.copytree(REPO_ROOT / "mods/_shared", root / "mods/_shared")
            sync_shared.apply_sync(root)
            domain = root / "mods/_shared/domain"
            keep = root / "user-file"
            keep.write_text("keep")
            managed = domain / "quotes.js"
            managed.unlink()
            managed.symlink_to(keep)
            (domain / "obsolete.js").symlink_to(keep)
            (domain / "old-dir").symlink_to(keep.parent, target_is_directory=True)
            (domain / "dangling").symlink_to(root / "absent")

            check = sync_shared.check_sync(root)
            self.assertIn("mods/_shared/domain/quotes.js", check["missing_targets"])
            extras = ["mods/_shared/domain/" + name for name in ("dangling", "obsolete.js", "old-dir")]
            self.assertEqual(check["extra"], extras)
            self.assertEqual(sync_shared.apply_sync(root, dry_run=True)["deleted"], extras)
            self.assertTrue((domain / "obsolete.js").is_symlink())
            self.assertEqual(sync_shared.apply_sync(root)["deleted"], extras)
            self.assertFalse(managed.is_symlink())
            self.assertEqual(keep.read_text(), "keep")
            self.assertTrue(sync_shared.check_sync(root)["ok"])

            saved_domain = domain.rename(root / "saved-domain")
            domain.symlink_to(saved_domain, target_is_directory=True)
            for operation in (sync_shared.check_sync, sync_shared.apply_sync):
                with self.assertRaisesRegex(ValueError, "linked sync destination directory"):
                    operation(root)
            self.assertTrue((saved_domain / "quotes.js").is_file())

    def test_crlf_checkout_passes_check_and_apply_normalizes_lf(self):
        with tempfile.TemporaryDirectory() as td:
            tmp = Path(td)
            shutil.copytree(REPO_ROOT / "shared", tmp / "shared")
            shutil.copytree(REPO_ROOT / "mods/_shared", tmp / "mods/_shared")
            for mod in sync_shared.MOD_TARGETS:
                (tmp / "mods" / mod).mkdir(parents=True, exist_ok=True)

            # Simulate Windows core.autocrlf=true checkout on source files, then apply
            for src in list((tmp / "shared").rglob("*.js")) + list((tmp / "mods/_shared").rglob("*.js")):
                lf = src.read_bytes().replace(b"\r\n", b"\n")
                src.write_bytes(lf.replace(b"\n", b"\r\n"))

            applied = sync_shared.apply_sync(tmp)
            self.assertTrue(applied["ok"])

            # Generated targets must be written strictly with LF
            sample_target = tmp / "mods/pm-dash/shared/tokens/surfaces.js"
            self.assertNotIn(b"\r\n", sample_target.read_bytes())

            # Simulate Windows core.autocrlf=true converting generated target files to CRLF as well
            for _src_path, _src_rel, dst_path in sync_shared.build_plan(tmp):
                lf = dst_path.read_bytes().replace(b"\r\n", b"\n")
                dst_path.write_bytes(lf.replace(b"\n", b"\r\n"))

            # --check must still pass with zero drift when sources and/or targets have CRLF
            report = sync_shared.check_sync(tmp)
            self.assertTrue(report["ok"], msg=f"CRLF checkout should not trigger drift: {report}")
            self.assertEqual(report["drifted"], [])

            # Re-applying rewrites CRLF targets cleanly back to LF
            rewritten = sync_shared.apply_sync(tmp)
            self.assertTrue(rewritten["ok"])
            self.assertNotIn(b"\r\n", sample_target.read_bytes())


if __name__ == "__main__":
    unittest.main()
