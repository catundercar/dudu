"""Putting a worker's brief together: the project of the task it is for, and the report section appended to briefs.
Layer 3. Outside-worktree read permissions (`HERDR_DOCS`, `docs_line`, `outside_reads`, `wide_folder`,
`read_settings`) live in `pmlib.agents.reads` (Layer 1) and are re-exported here for callers."""
from __future__ import annotations

import json
from pathlib import Path
import re

from ..agents.reads import HERDR_DOCS, docs_line, outside_reads, read_settings, wide_folder
from ..context import Context
from ..errors import SecretDetected
from ..home import project_slug
from ..ledger.ledger import Ledger
from ..memory.layer import MemoryLayer
from ..procs import skill_dir
from ..secrets.perms import ensure_private_dir
from ..secrets.scan import scan_text
from ..store import project_folders, valid_slug, valid_task_id, write_atomic
from .dispatch import _THIN_FALLBACK_EN, _THIN_FALLBACK_ZH

__all__ = [
    "HERDR_DOCS",
    "assert_brief_clean_for",
    "docs_line",
    "keep_sent",
    "keep_sent_for",
    "outside_reads",
    "preview_rendered_brief_for",
    "read_settings",
    "report_section",
    "report_section_for",
    "brief_query",
    "task_query",
    "node_memories",
    "NODE_MEMORY_FIELDS",
    "sent_repo",
    "sent_repo_for",
    "wide_folder",
]


def sent_repo_for(ctx: Context, task_id: str) -> str | None:
    """The project of a task a brief is written for, None when the task is not on record."""
    path = ctx.home.task(task_id)
    try:
        return json.loads(path.read_text()).get("repo")
    except (OSError, ValueError):
        return None


def report_section_for(ctx: Context, task_id: str) -> str:
    """Appended to every brief: the worker reports in the ledger, and that report is all the PM reads."""
    cmd = ctx.procs.pm_command()
    task = ctx.store.task(task_id) if valid_task_id(task_id) else None
    ref = Ledger(ctx).task_ref(task) if task else task_id
    if (task or {}).get("brief_mode") == "readonly":  # nothing to commit: the findings are the report
        return "\n\n" + ctx.config.tr(
            f"Reporting (task {ref}):\n"
            f"- Before you start, write 2-6 verifiable sub-steps (silent write, does not wake the PM): "
            f"`{cmd} update {task_id} --plan \"[>] current; [ ] next; [ ] verify\"`, and update as you progress.\n"
            f"- When done: `{cmd} update {task_id} --status review --note \"<findings and evidence; where the "
            "evidence file is; what was not verified>\"` (read-only: no --commit).\n"
            f"- When a person has to decide something: `{cmd} update {task_id} --status blocked --note \"<the question>\"`\n"
            "The PM reads only this report, never your screen. Keep the note under 600 characters, and write it, "
            "like every ledger note, in the user's language: the user reads it in the thread panel.",
            f"汇报（任务 {ref}）：\n"
            f"- 开工先写 2~6 个可检验子步骤（静默落盘，不唤醒 PM）："
            f"`{cmd} update {task_id} --plan \"[>] 当前步; [ ] 下一步; [ ] 验证\"`，推进时同步更新。\n"
            f"- 做完时：`{cmd} update {task_id} --status review --note \"<结论与证据；证据文件位置；哪些没验证>\"`"
            "（只读任务：不带 --commit）。\n"
            f"- 需要人来决定时：`{cmd} update {task_id} --status blocked --note \"<问题>\"`\n"
            "PM 只看这条汇报，不会读你的屏幕。写在 600 字以内；这条和所有台账记录都用中文写，用户会在线程侧栏里读到。") + "\n"
    return "\n\n" + ctx.config.tr(
        f"Reporting (task {ref}):\n"
        f"- Before coding, write 3-8 verifiable sub-steps (required; trivial/single-step edits may skip or write 1-2 steps; "
        f"silent write, does not wake the PM): `{cmd} update {task_id} --plan \"[>] current; [ ] next; [ ] verify\"`, and update as you progress.\n"
        f"- If your plan changes mid-way, briefly note why: `{cmd} log {task_id} \"<why the plan changed>\"`\n"
        f"- When done: `{cmd} update {task_id} --status review --commit <sha> --note \"<what changed; which "
        "checks ran; what was not verified>\"`\n"
        f"- When a person has to decide something: `{cmd} update {task_id} --status blocked --note \"<the question>\"`\n"
        "The PM reads only this report, never your screen. Keep the note under 600 characters, and write it, "
        "like every ledger note, in the user's language: the user reads it in the thread panel.",
        f"汇报（任务 {ref}）：\n"
        f"- 开工先写 3~8 个可检验子步骤（必须，随手小活/单步改动可豁免或写 1~2 步；静默落盘，不唤醒 PM）："
        f"`{cmd} update {task_id} --plan \"[>] 当前步; [ ] 下一步; [ ] 验证\"`，推进时同步更新。\n"
        f"- 中途变更计划时简记原因：`{cmd} log {task_id} \"<变更原因>\"`\n"
        f"- 做完时：`{cmd} update {task_id} --status review --commit <sha> --note \"<改了什么；跑了哪些检查；"
        "哪些没验证>\"`\n"
        f"- 需要人来决定时：`{cmd} update {task_id} --status blocked --note \"<问题>\"`\n"
        "PM 只看这条汇报，不会读你的屏幕。写在 600 字以内；这条和所有台账记录都用中文写，用户会在线程侧栏里读到。") + "\n"


# Where a brief's generic part starts (its rules and red lines): nothing below says what the task is about.
_RULES_HEADINGS = ("Investigation & working rules:", "调查与开工要求：", "Red lines:", "红线：")
_RULES_PREFIXES = ("Red lines (an explicit", "红线（上面", "(dispatch --mode ", "（dispatch --mode ")
# A recent-conversation pointer is about whatever the user and the PM last said, not necessarily this task.
_POINTER = re.compile(r"^- \[(?:seq #|\d{4}-)|^- (?:User|PM|用户)[:：] ")
_EMPTY = {"(none)", "- (none)", "（无）", "- （无）", "- (no prior conversation)", "- （暂无历史对话）"}
_TEMPLATE: tuple[frozenset, tuple] | None = None


def _template_lines() -> tuple[frozenset, tuple]:
    """(the brief templates' fixed lines, the fixed starts of their lines with a placeholder): a brief's own words
    are what is left once these are gone, so `branch`, `worktree`, `verbatim` and the like weigh nothing."""
    global _TEMPLATE
    if _TEMPLATE is None:
        fixed, starts = set(_EMPTY), set()
        thin = [_THIN_FALLBACK_EN, _THIN_FALLBACK_ZH]
        full: list[str] = []
        for folder, names, into in (("references", ("thin-brief-template.md", "thin-brief-template.zh.md"), thin),
                                    ("assets", ("brief-template.md", "brief-template.zh.md"), full)):
            for name in names:
                try:
                    into.append((skill_dir() / folder / name).read_text(encoding="utf-8"))
                except OSError:
                    pass
        for text in thin:
            for line in (x.strip() for x in text.splitlines()):
                if "{" in line:
                    if len(line[:line.index("{")]) >= 3:
                        starts.add(line[:line.index("{")])
                elif line:
                    fixed.add(line)
        fixed.update(x.strip() for text in full for x in text.splitlines() if x.strip())
        _TEMPLATE = (frozenset(fixed), tuple(sorted(starts)))
    return _TEMPLATE


def brief_query(title: str, brief: str) -> str:
    """The text a brief's memories are matched on: the task's title and the brief's own words (the user's, the PM's
    note, the files and folders they name). Left out: every line a brief template gives (headings, where it works,
    its branch and worktree), the rules and red lines, and the recent-conversation pointers."""
    fixed, starts = _template_lines()
    kept: list[str] = []
    for line in str(brief or "").splitlines():
        bare = line.strip()
        if bare in _RULES_HEADINGS or bare.startswith(_RULES_PREFIXES):
            break
        if not bare or bare in fixed or bare.startswith(starts) or _POINTER.match(bare):
            continue
        kept.append(line)
    return f"{title or ''}\n" + "\n".join(kept)


def task_query(task: dict | None) -> str:
    """`brief_query` for a task on record: its title and the brief it was dispatched with (review, escalation)."""
    task = task or {}
    text = ""
    path = str(task.get("brief") or "")
    if path:
        try:
            text = Path(path).read_text(encoding="utf-8", errors="replace")
        except OSError:
            text = ""
    return brief_query(str(task.get("title") or ""), text)


NODE_MEMORY_FIELDS = ("name", "type", "description", "body", "topic", "modified")


def node_memories(ctx: Context, task: dict, *, personal: bool | list = True) -> list[dict]:
    """The memories a worker on another machine can `recall` from its `context.json` (its own ledger there is
    empty): every one of this project's, and the person's that its brief lists (marked `shared: personal`)."""
    repo = str(task.get("repo") or "")
    pslug = ctx.store.task_project_slug(task) if ctx.store is not None else ""
    if not (repo or pslug):
        return []
    layer = MemoryLayer(ctx, repo or None, slug=pslug or None)
    rows = [{k: m.get(k) for k in NODE_MEMORY_FIELDS if m.get(k) not in (None, "")} for m in layer.memories()]
    mine = MemoryLayer(ctx, None).dir
    for m in layer.relevant_memories(task_query(task), personal=personal):
        if Path(m["path"]).parent == mine:
            rows.append({**{k: m.get(k) for k in NODE_MEMORY_FIELDS if m.get(k) not in (None, "")}, "shared": "personal"})
    return rows


def assert_brief_clean_for(ctx: Context, text: str, *, scope: str = "global") -> None:
    """Reject a rendered brief containing any suspected secret before terminals/tasks/sent files are created."""
    findings = scan_text(text, scope=scope)
    if findings:
        refs = ", ".join(dict.fromkeys(str(f["suggested_ref"]) for f in findings))
        raise SecretDetected(
            findings,
            ctx.config.tr(
                f"refused dispatch: suspected secret detected in brief ({len(findings)} match(es); "
                f"suggested handle: {refs}). Store it with `pm.py secret set` and use a `secret://` handle instead.",
                f"已拒绝派活：任务书检测到疑似密钥（{len(findings)} 处；建议句柄：{refs}）。"
                "请先用 `pm.py secret set` 保存并在任务书中改用 `secret://` 句柄。",
            ),
        )


def _brief_extras_for(ctx: Context, brief: str, *, title: str = "", repo: str = "", pslug: str = "") -> tuple[str, str]:
    """Build `(siblings_block, mem)` for a brief, shared between pre-dispatch scan and `keep_sent_for`."""
    mem_ref = (
        repo
        if (repo and (not pslug or project_slug(repo) == pslug))
        else (str(ctx.home.project(pslug).root) if valid_slug(pslug) else repo)
    )
    query = brief_query(title, brief)
    mem = MemoryLayer(ctx, mem_ref).memory_part(query) if mem_ref else ""
    siblings_block = ""
    if pslug and valid_slug(pslug):
        reg = ctx.store.registration(pslug)
        if isinstance(reg, dict):
            repo_res = str(Path(repo).resolve()) if repo else ""
            siblings = [
                f for f in project_folders(reg)
                if f.get("path") and (not repo_res or str(Path(f["path"]).resolve()) != repo_res)
            ]
            if siblings:
                header = ctx.config.tr("Linked workspace folders (read-only):", "同项目其他关联文件夹（只读）：")
                siblings_block = "\n" + header + "\n" + "\n".join(
                    f"- {f['alias']}: {f['path']}" for f in siblings
                ) + "\n"
    return siblings_block, mem


def preview_rendered_brief_for(
    ctx: Context,
    brief: str,
    *,
    title: str = "",
    repo: str = "",
    pslug: str = "",
) -> str:
    """Render the full brief content (including memory and sibling folder block) for pre-dispatch secret scanning."""
    siblings_block, mem = _brief_extras_for(ctx, brief, title=title, repo=repo, pslug=pslug)
    return brief + siblings_block + mem + ctx.agents.docs_line()


def keep_sent_for(ctx: Context, task_id: str, brief: str) -> Path:
    """The brief as the worker gets it, report section included, kept as sent/<id>.md for a resend."""
    task = ctx.store.task(task_id) if valid_task_id(task_id) else None
    repo = str((task or {}).get("repo") or "") or (sent_repo_for(ctx, task_id) or "")
    pslug = str((task or {}).get("project_slug") or "").strip()
    scope = f"project:{pslug}" if valid_slug(pslug) else "global"
    siblings_block, mem = _brief_extras_for(
        ctx, brief, title=str((task or {}).get("title") or ""), repo=repo, pslug=pslug,
    )
    full_text = brief + siblings_block + report_section_for(ctx, task_id) + mem + ctx.agents.docs_line()
    assert_brief_clean_for(ctx, full_text, scope=scope)
    path = ctx.home.sent_dir / f"{task_id}.md"
    ensure_private_dir(path.parent, within=ctx.home.root)
    write_atomic(path, full_text.encode("utf-8"), mode=0o600)
    return path


def keep_sent(task_id: str, brief: str) -> Path:
    """The brief as the worker gets it, report section included, kept as sent/<id>.md for a resend."""
    return keep_sent_for(Context.from_env(), task_id, brief)


def report_section(task_id: str) -> str:
    """Appended to every brief: the worker reports in the ledger, and that report is all the PM reads."""
    return report_section_for(Context.from_env(), task_id)


def sent_repo(task_id: str) -> str | None:
    """The project of a task a brief is written for, None when the task is not on record."""
    return sent_repo_for(Context.from_env(), task_id)
