# Contributing

Bug reports, ideas and pull requests are welcome. For anything larger than a fix, open an issue first so we can agree on the shape before you build it.

## Run the checks

From the repository root:

```bash
python3 tests/run_checks.py
```

It runs every check in parallel and prints one line per check: `herdr-app check` for each mod, the node model tests, every Python unittest file, and `pm.py state`. Each unittest shard gets its own empty `HOME`, ledger and temporary folder, so the tests never touch your real ledger. It needs the Herdr desktop app's `herdr-app` on your PATH, Node, and Python 3.9 or later. `--list` prints the checks, and `--only TEXT` runs the ones whose label contains the text.

Without the desktop app you can still run what every pull request must pass on Linux and macOS:

```bash
python3 tests/run_checks.py --only "unittest tests/" --only "node --test" --only sync_shared
bash -n install.sh
```

The unit suite of the bundled skill (`python3 tests/run_checks.py --only "scripts/tests"`) does not run on pull requests here: in this copy a few of its tests depend on the machine they were written on. The core is developed in [pmlib](https://github.com/catundercar/pmlib), and that repository's checks run its suite on Linux and macOS; send changes to the core there.

These do not replace trying the change in the desktop app: say in the pull request what you clicked and saw. [RECIPE.md](RECIPE.md) lists the behavior each mod must keep.

## Commits

- [Conventional Commits](https://www.conventionalcommits.org/): `feat(scope): …`, `fix(scope): …`, `docs: …`, `test: …`, `chore: …`.
- The subject says what changes for the user, in plain words. The body says why, when that is not obvious.
- One change per pull request; keep unrelated cleanups out.
- Update the README, [the guide](docs/guide.md) and [CHANGELOG.md](CHANGELOG.md) when behavior changes.

## What we will not merge

- Changes that tie dudu to one coding agent. The orchestrator and the workers must keep working with any agent.
- Writes outside dudu's own files, or changes to a user's settings, without the installer saying so.
- New runtime dependencies for the installer or the scripts: they use Python's standard library only.
- Telemetry or network calls that send a user's data anywhere.
- Large rewrites or reformatting without an issue agreed first.
