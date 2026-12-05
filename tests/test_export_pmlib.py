"""Unit tests for scripts/export_pmlib.py (isolated temporary directories only)."""
from __future__ import annotations

import json
import os
import shutil
from pathlib import Path
import subprocess
import textwrap
import sys
import tempfile
import unittest
from unittest import mock

REPO_ROOT = Path(__file__).resolve().parents[1]
SCRIPTS_DIR = REPO_ROOT / "scripts"
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

import export_pmlib  # noqa: E402


class ExportPmlibTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)

    def _run_cli(self, *args: str) -> subprocess.CompletedProcess:
        return subprocess.run(
            [sys.executable, str(SCRIPTS_DIR / "export_pmlib.py"), *args],
            cwd=str(REPO_ROOT),
            capture_output=True,
            text=True,
        )

    def _write_package_adapters(self, package):
        rpc_adapter = "def register_rpc_command(sub): sub.add_parser('rpc')\ndef cmd_rpc(a, ctx): pass\n"
        setup_adapter = "def register_setup_command(sub): sub.add_parser('setup')\ndef cmd_setup(a, ctx): pass\n"
        (package / "rpc.py").write_text(rpc_adapter, encoding="utf-8")
        entrypoint = "from . import cli\n\nif __name__ == '__main__':\n    cli.main()\n"
        (package / "__main__.py").write_text(entrypoint, encoding="utf-8")
        (package / "installer.py").write_text(setup_adapter, encoding="utf-8")
        return rpc_adapter, setup_adapter, entrypoint

    def _synced_package(self):
        repo = self.root / "pmlib-repo"
        package = repo / "src" / "pmlib"
        package.mkdir(parents=True)
        (repo / "pyproject.toml").write_text('[project]\nname = "pmlib"\n', encoding="utf-8")
        self._write_package_adapters(package)
        export_pmlib.sync_mirror(export_pmlib.DEFAULT_SOURCE, repo)
        return package

    def test_sync_and_check_real_source_into_isolated_mirror_preserves_whitelist(self):
        repo_mirror = self.root / "pmlib-repo"
        src_pmlib = repo_mirror / "src" / "pmlib"
        src_pmlib.mkdir(parents=True)
        (repo_mirror / "pyproject.toml").write_text('[project]\nname = "pmlib"\n', encoding="utf-8")

        # Seed standalone-only files & custom adapter files in the isolated mirror
        rpc_adapter, setup_adapter, entrypoint = self._write_package_adapters(src_pmlib)
        (src_pmlib / "skill_data").mkdir()
        (src_pmlib / "skill_data" / "SKILL.md").write_text("# bundled skill\n", encoding="utf-8")
        (src_pmlib / "cli.py").write_text("# standalone cli adapter\n", encoding="utf-8")
        (src_pmlib / "__init__.py").write_text('__version__ = "0.1.0"\n', encoding="utf-8")
        # Stale rogue file that should be pruned by sync
        (src_pmlib / "views").mkdir(parents=True)
        (src_pmlib / "views" / "stale_removed.py").write_text("# stale\n", encoding="utf-8")

        # --check must fail before sync (missing files + extra stale file)
        pre = self._run_cli("--target", str(repo_mirror), "--check", "--json")
        self.assertEqual(pre.returncode, 1, pre.stderr)
        pre_data = json.loads(pre.stdout)
        self.assertFalse(pre_data["ok"])
        self.assertIn("views/stale_removed.py", pre_data["extra"])
        self.assertIn("contracts/state.schema.json", pre_data["missing"])

        # Dry-run must not mutate target
        dry = self._run_cli("--target", str(repo_mirror), "--dry-run", "--json")
        self.assertEqual(dry.returncode, 0, dry.stderr)
        self.assertTrue((src_pmlib / "views" / "stale_removed.py").exists())
        self.assertFalse((src_pmlib / "contracts" / "state.schema.json").exists())

        # Real sync
        sync_proc = self._run_cli("--target", str(repo_mirror), "--json")
        self.assertEqual(sync_proc.returncode, 0, sync_proc.stderr)
        sync_data = json.loads(sync_proc.stdout)
        self.assertIn("views/stale_removed.py", sync_data["deleted"])
        self.assertIn("contracts/state.schema.json", sync_data["copied"])
        self.assertIn("contracts/fixtures/state.fixture.json", sync_data["copied"])

        # Whitelisted files are completely untouched
        self.assertEqual((src_pmlib / "rpc.py").read_text(encoding="utf-8"), rpc_adapter)
        self.assertEqual((src_pmlib / "__main__.py").read_text(encoding="utf-8"), entrypoint)
        self.assertEqual((src_pmlib / "installer.py").read_text(encoding="utf-8"), setup_adapter)
        self.assertEqual((src_pmlib / "skill_data" / "SKILL.md").read_text(encoding="utf-8"), "# bundled skill\n")
        self.assertEqual((src_pmlib / "cli.py").read_bytes(), (export_pmlib.DEFAULT_SOURCE / "cli.py").read_bytes())
        self.assertEqual((src_pmlib / "__init__.py").read_text(encoding="utf-8"), '__version__ = "0.1.0"\n')
        self.assertFalse((src_pmlib / "views" / "stale_removed.py").exists())

        # --check must pass after sync
        # The preserved initializer is loaded by both probes, the module entry only by -m.
        guard = "import os\nassert 'EXPORT_TEST_PARENT_ONLY' not in os.environ\n"
        init = src_pmlib / "__init__.py"
        original_init = init.read_text(encoding="utf-8")
        init.write_text(guard + original_init, encoding="utf-8")
        with mock.patch.dict(os.environ, EXPORT_TEST_PARENT_ONLY="parent"):
            post = self._run_cli("--target", str(repo_mirror), "--check", "--json")
        init.write_text(original_init, encoding="utf-8")
        self.assertEqual(post.returncode, 0, post.stdout + post.stderr)
        post_data = json.loads(post.stdout)
        self.assertTrue(post_data["ok"])
        self.assertEqual(post_data["missing"], [])
        self.assertEqual(post_data["drifted"], [])
        self.assertEqual(post_data["extra"], [])

        env = {k: os.environ[k] for k in ("PATH", "SystemRoot", "TEMP", "TMP", "TMPDIR") if k in os.environ}
        env.update(HOME=str(self.root), USERPROFILE=str(self.root), PM_HOME=str(self.root / "default"),
                   PYTHONPATH=str(repo_mirror / "src"))
        for cmd in (["task", "archive"], ["advise", "config"], ["rpc"], ["setup"]):
            with self.subTest(cmd=cmd):
                result = subprocess.run([sys.executable, "-B", "-m", "pmlib", *cmd, "--help"],
                                        cwd=self.root, env=env, text=True, capture_output=True)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertIn("usage: pm.py " + " ".join(cmd), result.stdout)
        ledger = self.root / "selected"
        state = subprocess.run([sys.executable, "-B", "-m", "pmlib", "--home", str(ledger), "state"],
                               cwd=self.root, env=env, text=True, capture_output=True)
        self.assertEqual(state.returncode, 0, state.stderr)
        self.assertEqual(Path(json.loads(state.stdout)["home"]).resolve(), ledger.resolve())

        # Even with identical managed files, a package extension can leave a nested command out.
        broken_extension = textwrap.dedent("""
            def register_setup_command(sub):
                import argparse
                sub.add_parser('setup')
                for parent, name in [('task', 'archive'), ('advise', 'config')]:
                    actions = sub.choices[parent]._actions
                    children = next(a for a in actions if isinstance(a, argparse._SubParsersAction))
                    del children.choices[name]
            def cmd_setup(a, ctx): pass
        """)
        (src_pmlib / "installer.py").write_text(broken_extension, encoding="utf-8")
        incomplete = self._run_cli("--target", str(repo_mirror), "--check", "--json")
        self.assertEqual(incomplete.returncode, 1)
        diff = json.loads(incomplete.stdout)
        self.assertEqual(diff["drifted"], [])
        self.assertEqual(diff["cli_errors"], ["missing command: advise config", "missing command: task archive"])
        gate = subprocess.run([sys.executable, "tests/run_checks.py", "--only", "export_pmlib --check",
                               "--target", str(repo_mirror)], cwd=REPO_ROOT, text=True, capture_output=True)
        self.assertEqual(gate.returncode, 1, gate.stdout)
        self.assertIn("missing command: task archive", gate.stdout)
        (src_pmlib / "installer.py").write_text(setup_adapter, encoding="utf-8")

        # --strict-adapters must flag customized package metadata
        strict = self._run_cli("--target", str(repo_mirror), "--check", "--strict-adapters", "--json")
        self.assertEqual(strict.returncode, 1)
        strict_paths = {item["path"] for item in json.loads(strict.stdout)["drifted"]}
        self.assertEqual(strict_paths, {"__init__.py"})

        # Mutate a shared contract/module file -> --check fails with drifted
        tokens_mirror = src_pmlib / "views" / "tokens.py"
        tokens_mirror.write_text(tokens_mirror.read_text(encoding="utf-8") + "\n# drift\n", encoding="utf-8")
        schema_mirror = src_pmlib / "contracts" / "state.schema.json"
        schema_mirror.write_text("{}", encoding="utf-8")
        drift = self._run_cli("--target", str(repo_mirror), "--check", "--json")
        self.assertEqual(drift.returncode, 1)
        drifted_paths = {item["path"] for item in json.loads(drift.stdout)["drifted"]}
        self.assertEqual(drifted_paths, {"contracts/state.schema.json", "views/tokens.py"})

        # Re-sync repairs drift and --check passes again
        self.assertEqual(self._run_cli("--target", str(repo_mirror)).returncode, 0)
        self.assertEqual(self._run_cli("--target", str(repo_mirror), "--check").returncode, 0)

    def test_sync_fresh_pmlib_repo_and_direct_pkg_target(self):
        missing_dir = self.root / "does-not-exist"
        res_err = self._run_cli("--target", str(missing_dir), "--check")
        self.assertEqual(res_err.returncode, 2)

        fresh_repo = self.root / "fresh-pmlib"
        fresh_pkg = fresh_repo / "src" / "pmlib"
        fresh_pkg.mkdir(parents=True)
        (fresh_repo / "pyproject.toml").write_text('[project]\nname = "pmlib"\n', encoding="utf-8")
        # --source can name an unpacked source directory with a different basename.
        source = self.root / "unpacked-core"
        shutil.copytree(export_pmlib.DEFAULT_SOURCE, source, ignore=shutil.ignore_patterns("__pycache__"))
        self.assertEqual(self._run_cli("--source", str(source), "--target", str(fresh_repo)).returncode, 0)
        # In a brand new mirror without existing adapters, __init__.py and cli.py are copied too
        self.assertTrue((fresh_pkg / "cli.py").is_file())
        self.assertTrue((fresh_pkg / "contracts" / "fixtures" / "tokens.fixture.json").is_file())
        bare = self._run_cli("--source", str(source), "--target", str(fresh_pkg), "--check", "--json")
        self.assertEqual(bare.returncode, 1)
        self.assertEqual(set(json.loads(bare.stdout)["missing"]), {"__main__.py", "rpc.py", "installer.py"})
        self._write_package_adapters(fresh_pkg)
        self.assertEqual(self._run_cli("--source", str(source), "--target", str(fresh_pkg), "--check", "--strict-adapters").returncode, 0)

    def test_file_failures_stop_before_any_python_probe(self):
        package = self._synced_package()
        cases = [
            ("__main__.py", "missing"), ("rpc.py", "missing"), ("installer.py", "missing"),
            ("cli.py", "missing"), ("cli.py", "drifted"), ("unexpected.py", "extra"),
        ]
        for name, kind in cases:
            with self.subTest(name=name, kind=kind):
                path = package / name
                original = path.read_bytes() if path.exists() else None
                if kind == "missing":
                    path.unlink()
                else:
                    path.write_bytes(b"# different content\n")
                with mock.patch.object(export_pmlib.subprocess, "run") as probe:
                    report = export_pmlib.check_mirror(export_pmlib.DEFAULT_SOURCE, package)
                probe.assert_not_called()
                self.assertFalse(report["ok"])
                self.assertFalse(report["cli_checked"])
                paths = [item["path"] for item in report[kind]] if kind == "drifted" else report[kind]
                self.assertIn(name, paths)
                if original is None:
                    path.unlink()
                else:
                    path.write_bytes(original)

    def test_module_entry_must_forward_commands_even_with_a_complete_parser(self):
        package = self._synced_package()
        entry = package / "__main__.py"
        # A working parser behind an entry that silently replaces one argv with root help.
        entry.write_text(textwrap.dedent("""
            import sys
            from . import cli
            if sys.argv[1:3] == ["task", "archive"]:
                sys.argv[1:] = ["--help"]
            cli.main()
        """), encoding="utf-8")
        result = self._run_cli("--target", str(package), "--check", "--json")
        self.assertEqual(result.returncode, 1)
        report = json.loads(result.stdout)
        self.assertEqual(report["drifted"], [])
        self.assertIn("task archive --help did not show help for task archive", report["cli_errors"][0])

    def test_requires_standalone_command_registration(self):
        package = self._synced_package()
        for name, register, cmd in (("rpc.py", "register_rpc_command", "rpc"),
                                    ("installer.py", "register_setup_command", "setup")):
            with self.subTest(command=cmd):
                path = package / name
                original = path.read_bytes()
                path.write_text(f"def {register}(sub): pass\ndef cmd_{cmd}(a, ctx): pass\n", encoding="utf-8")
                res = self._run_cli("--target", str(package), "--check", "--json")
                self.assertEqual(res.returncode, 1)
                self.assertEqual(json.loads(res.stdout)["cli_errors"], [f"missing command: {cmd}"])
                path.write_bytes(original)

    def test_refuses_non_pmlib_targets_and_preserves_git_and_files(self):
        # 1. Mispointed to another repo (e.g. dudu-app with .git + package.json + src/)
        other_repo = self.root / "dudu-app"
        (other_repo / ".git").mkdir(parents=True)
        (other_repo / ".git" / "HEAD").write_text("ref: refs/heads/main\n", encoding="utf-8")
        (other_repo / ".git" / "config").write_text("[core]\n\tbare = false\n", encoding="utf-8")
        (other_repo / "src").mkdir(parents=True)
        (other_repo / "src" / "main.ts").write_text("console.log('keep');\n", encoding="utf-8")
        (other_repo / "package.json").write_text('{"name": "dudu-app"}\n', encoding="utf-8")

        for extra_args in ((), ("--check",), ("--dry-run",)):
            res = self._run_cli("--target", str(other_repo), *extra_args)
            self.assertEqual(res.returncode, 2, res.stdout + res.stderr)
            self.assertIn("not a valid pmlib repository", res.stderr)

        # Direct API call must also refuse
        with self.assertRaises(ValueError):
            export_pmlib.sync_mirror(export_pmlib.DEFAULT_SOURCE, other_repo)

        # Every file and .git/ must remain untouched (0 deletions, 0 additions)
        self.assertEqual((other_repo / ".git" / "HEAD").read_text(encoding="utf-8"), "ref: refs/heads/main\n")
        self.assertEqual((other_repo / ".git" / "config").read_text(encoding="utf-8"), "[core]\n\tbare = false\n")
        self.assertEqual((other_repo / "src" / "main.ts").read_text(encoding="utf-8"), "console.log('keep');\n")
        self.assertEqual((other_repo / "package.json").read_text(encoding="utf-8"), '{"name": "dudu-app"}\n')
        self.assertFalse((other_repo / "cli.py").exists())

        # 2. Python repo declaring a different [project].name (even if src/pmlib exists)
        wrong_pkg = self.root / "other-py-repo"
        (wrong_pkg / "src" / "pmlib").mkdir(parents=True)
        (wrong_pkg / "src" / "pmlib" / "keep.py").write_text("KEEP = 1\n", encoding="utf-8")
        (wrong_pkg / "pyproject.toml").write_text('[project]\nname = "other-pkg"\n', encoding="utf-8")
        self.assertEqual(self._run_cli("--target", str(wrong_pkg)).returncode, 2)
        self.assertEqual((wrong_pkg / "src" / "pmlib" / "keep.py").read_text(encoding="utf-8"), "KEEP = 1\n")

        # 3. Repo declaring name = "pmlib" but missing src/pmlib/
        no_src = self.root / "missing-src-pmlib"
        no_src.mkdir()
        (no_src / "pyproject.toml").write_text('[project]\nname = "pmlib"\n', encoding="utf-8")
        (no_src / "README.md").write_text("keep\n", encoding="utf-8")
        self.assertEqual(self._run_cli("--target", str(no_src)).returncode, 2)
        self.assertFalse((no_src / "src").exists())
        self.assertEqual((no_src / "README.md").read_text(encoding="utf-8"), "keep\n")

        # 4. Valid layout but stray .git inside src/pmlib/ -> refused, .git untouched
        stray_git_repo = self.root / "stray-git-pmlib"
        (stray_git_repo / "src" / "pmlib" / ".git").mkdir(parents=True)
        (stray_git_repo / "src" / "pmlib" / ".git" / "HEAD").write_text("ref: refs/heads/main\n", encoding="utf-8")
        (stray_git_repo / "pyproject.toml").write_text('[project]\nname = "pmlib"\n', encoding="utf-8")
        res_git = self._run_cli("--target", str(stray_git_repo))
        self.assertEqual(res_git.returncode, 2)
        self.assertEqual(
            (stray_git_repo / "src" / "pmlib" / ".git" / "HEAD").read_text(encoding="utf-8"),
            "ref: refs/heads/main\n",
        )


if __name__ == "__main__":
    unittest.main()
