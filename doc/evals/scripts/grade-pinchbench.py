#!/usr/bin/env python3
"""Python bridge invoking PinchBench's official task loader and automated grader."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any


WINDOWS_EXCLUDE_IDS = {
    # Both graders hardcode subprocess.run(..., executable="/bin/bash").
    "task_shell_command_generator",
    "task_git_rescue_recovery",
}

LIVE_NETWORK_IDS = {
    "task_stock",
    "task_executive_lookup",
    "task_weather",
    "task_openclaw_comprehension",
    "task_financial_ratio_calculation",
    "task_earnings_analysis",
}


def load_tasks(pinchbench_dir: Path):
    scripts_dir = pinchbench_dir / "scripts"
    if str(scripts_dir) not in sys.path:
        sys.path.insert(0, str(scripts_dir))
    from lib_tasks import TaskLoader

    loader = TaskLoader(pinchbench_dir / "tasks")
    return loader.load_all_tasks()


def grade_one(pinchbench_dir: Path, task_id: str, workspace: Path, transcript_path: Path) -> dict[str, Any]:
    scripts_dir = pinchbench_dir / "scripts"
    if str(scripts_dir) not in sys.path:
        sys.path.insert(0, str(scripts_dir))
    from lib_grading import _grade_automated

    tasks = {t.task_id: t for t in load_tasks(pinchbench_dir)}
    if task_id not in tasks:
        raise SystemExit(f"Unknown PinchBench task_id: {task_id}")
    task = tasks[task_id]
    if task.grading_type != "automated":
        raise SystemExit(f"Task {task_id} has grading_type={task.grading_type}, expected automated")

    transcript = json.loads(transcript_path.read_text(encoding="utf-8"))
    result = _grade_automated(
        task,
        {
            "transcript": transcript,
            "workspace": str(workspace),
            "status": "completed",
        },
        skill_dir=pinchbench_dir,
    )
    return result.to_dict()


def main() -> None:
    parser = argparse.ArgumentParser(description="PinchBench official automated grader bridge")
    parser.add_argument("--pinchbench-dir", required=True, type=Path)
    parser.add_argument("--list-windows-auto", action="store_true")
    parser.add_argument("--include-network", action="store_true")
    parser.add_argument("--task-id", type=str)
    parser.add_argument("--workspace", type=Path)
    parser.add_argument("--transcript-json", type=Path)
    args = parser.parse_args()

    if args.list_windows_auto:
        items = []
        for task in load_tasks(args.pinchbench_dir):
            if task.grading_type != "automated":
                continue
            if task.task_id in WINDOWS_EXCLUDE_IDS:
                continue
            if not args.include_network and task.task_id in LIVE_NETWORK_IDS:
                continue
            sessions = task.frontmatter.get("sessions", []) or []
            items.append(
                {
                    "task_id": task.task_id,
                    "name": task.name,
                    "category": task.category,
                    "grading_type": task.grading_type,
                    "timeout_seconds": task.timeout_seconds,
                    "workspace_files": task.workspace_files,
                    "prompt": task.prompt,
                    "sessions": sessions,
                    "requires_network": task.task_id in LIVE_NETWORK_IDS,
                }
            )
        print(json.dumps(items, ensure_ascii=False))
        return

    if not args.task_id or not args.workspace or not args.transcript_json:
        raise SystemExit("--task-id, --workspace, and --transcript-json are required unless --list-windows-auto is set")

    result = grade_one(args.pinchbench_dir, args.task_id, args.workspace, args.transcript_json)
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
