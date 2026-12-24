import type { ComputerUseActiveCursor, DisplayFrame, DisplayFrameRequest } from "@agent/protocol";
import type { VirtualDisplayCursorEvent, VirtualDisplayPreviewPort } from "../windows/virtual-display-preview.js";

type Participant = { ownerId: string; conversationId?: string };
type Display = {
  displayId: string | null;
  physicalBounds: { x: number; y: number; width: number; height: number };
};

/** Read-only projections of the current session. No renderer-supplied screen or window handles. */
export class DisplayFrames {
  private readonly positions = new Map<string, { x: number; y: number }>();

  public constructor(
    private readonly display: () => Display | null,
    private readonly participants: () => Iterable<Participant>,
    private readonly cursors: () => ComputerUseActiveCursor[],
    private readonly preview: Pick<VirtualDisplayPreviewPort, "captureFrame" | "frameStats"> | null,
    private readonly lastConversation: () => string | undefined = () => undefined,
  ) {}

  public clear(): void { this.positions.clear(); }

  public track(event: VirtualDisplayCursorEvent): void {
    const bounds = this.display()?.physicalBounds;
    if (!bounds) return;
    const id = event.cursorId ?? "default";
    const x = (event.screenX - bounds.x) / bounds.width;
    const y = (event.screenY - bounds.y) / bounds.height;
    if (event.visible && x >= 0 && x <= 1 && y >= 0 && y <= 1) this.positions.set(id, { x, y });
    else this.positions.delete(id);
  }

  public async read(input: DisplayFrameRequest): Promise<DisplayFrame> {
    const display = this.display();
    if (!display) return null;
    const participants = () => [...this.participants()];
    // Before the first run, allow one visible, computer-use transcript to watch a manual connection.
    const idleViewer = () => this.lastConversation() ?? input.conversationIds[0];
    const watching = (runs: Participant[]) => input.full
      || (runs.length === 0 && input.conversationIds.includes(idleViewer() ?? ""))
      || runs.some((run) =>
      run.conversationId !== undefined && input.conversationIds.includes(run.conversationId));
    const before = participants();
    if (!watching(before)) return null;
    const packet = display.displayId
      ? await this.preview?.captureFrame?.(display.displayId, input.full, input.lastFrameKey).catch(() => null)
      : null;
    const runs = participants();
    if (this.display() !== display || !watching(runs)
      || (!input.full && before.length > 0 && runs.length === 0)) return null;
    const owners = new Set(runs.map((entry) => entry.ownerId));
    const cursors = this.cursors().filter((cursor) => owners.has(cursor.ownerId));
    const active = new Set(cursors.map((cursor) => cursor.cursorId));
    for (const id of this.positions.keys()) if (!active.has(id)) this.positions.delete(id);
    return {
      width: display.physicalBounds.width,
      height: display.physicalBounds.height,
      image: typeof packet === "string" ? packet : null,
      ...(packet && typeof packet !== "string" ? packet : {}),
      thumbnail: this.preview?.frameStats?.()?.mode === "thumbnail",
      idleConversationId: runs.length === 0 ? idleViewer() : undefined,
      conversationIds: [...new Set(runs.flatMap((run) => run.conversationId ? [run.conversationId] : []))],
      cursors: cursors.map(({ cursorId, label, color }) => ({ label, color, ...this.positions.get(cursorId) })),
    };
  }
}
