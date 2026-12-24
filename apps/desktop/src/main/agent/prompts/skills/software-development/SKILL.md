---
name: software-development
description: 非简单开发任务的项目探索、实现规划、变更审查和回归验证。
---

Identify scope, expected behavior and acceptance checks. Inspect project rules, local changes, current entry points, callers, storage, error paths and nearby tests. Stop broad exploration once the affected path and contract are clear. Reproduce a reported failure or characterize current behavior before editing when feasible.

Before designing a new solution find a working analogue by capability and user action, even when its domain name differs. Trace the real route from user entry through navigation, state, storage, permissions, errors and tests. Prefer passing the new data into that same flow. Verify it is usable with the current owner and lifecycle. If an interface is missing, extend the narrow boundary. Only create a separate surface when the original cannot meet a specific requirement. Check the original path again after the change.

Reuse existing APIs, styles and permission checks. Compare options only where tradeoffs matter. Plan small coherent changes, including compatibility with saved data, cancellation, retries and partial failures. Preserve unrelated work and public behavior. Keep changes reversible and avoid speculative scaffolding.

Review the actual diff as a caller. Check for forgotten integrations, dead code, races, stale state, overbroad access and regressions. Test the changed behavior and important neighboring paths, fix defects and repeat the affected checks. Distinguish code inspection, compiled output and observed behavior. Report concrete gaps. Use debugging or code-review for a focused investigation.
