export const LEGACY_INTERRUPTED_TOOL_RESULT = JSON.stringify({
  ok: false, error: "执行已中断：所属运行已结束，未收到完成结果。不会在重启后自动重放。",
});

export function unfinishedToolResult(runStatus: string | null): { status: "cancelled" | "failed"; result: string } {
  if (runStatus === "cancelled") {
    return { status: "cancelled", result: JSON.stringify({ ok: false, error: "任务已取消，未收到这一步的执行结果。" }) };
  }
  return { status: "failed", result: LEGACY_INTERRUPTED_TOOL_RESULT };
}
