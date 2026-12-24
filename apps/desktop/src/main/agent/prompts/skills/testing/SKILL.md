---
name: testing
description: 按需求选择测试层级、验证边界和回归，区分模拟与实测。
---

Map each important requirement to an observable outcome. Start with a minimal reproduction or baseline. Prefer the project's existing test framework. Choose representative success, boundary and error cases. Check real integration points when persistence, UI, permissions, streaming or IPC cross a boundary. Use isolated fixtures and restore settings. Never run destructive tests on user data.

Compare expected and observed results. Inspect the first failure and fix authorized defects before rerunning. Run relevant regression, build, type and lint checks proportionate to the change. For performance record workload, environment, baseline and comparable results. Report which checks were simulated, skipped, blocked or inconclusive. A passing build alone cannot demonstrate runtime behavior.
