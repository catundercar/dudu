"""Secrets scanning, permission auditing, and dry-run reporting (P0). Layer 1."""
from __future__ import annotations

from .perms import audit_permissions, ensure_private_dir, is_within_root, tighten_private_file
from .scan import (
    DISCORD_BLOCKED_PLACEHOLDER,
    SECRET,
    has_secret,
    parse_since_seconds,
    sanitize_path,
    scan_argv,
    scan_file,
    scan_text,
    scrub_dry_run,
)

__all__ = [
    "DISCORD_BLOCKED_PLACEHOLDER",
    "SECRET",
    "audit_permissions",
    "ensure_private_dir",
    "has_secret",
    "is_within_root",
    "parse_since_seconds",
    "sanitize_path",
    "scan_argv",
    "scan_file",
    "scan_text",
    "scrub_dry_run",
    "tighten_private_file",
]
