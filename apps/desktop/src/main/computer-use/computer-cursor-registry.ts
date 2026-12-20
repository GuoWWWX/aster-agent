import type { ComputerUseActiveCursor, ComputerUseCursorStyle } from "@agent/protocol";

export type CursorStylePreset = {
  style: ComputerUseCursorStyle;
  color: string;
  accentColor: string;
};

export const CURSOR_STYLE_PRESETS: readonly CursorStylePreset[] = [
  { style: "cobalt_classic", color: "#2563EB", accentColor: "#60A5FA" },
  { style: "emerald_chevron", color: "#059669", accentColor: "#34D399" },
  { style: "violet_spark", color: "#7C3AED", accentColor: "#A78BFA" },
  { style: "amber_beacon", color: "#D97706", accentColor: "#FBBF24" },
  { style: "rose_target", color: "#E11D48", accentColor: "#FB7185" },
  { style: "cyan_orbit", color: "#0891B2", accentColor: "#22D3EE" },
] as const;

export const DEFAULT_CURSOR_ID = "default";
export const MAX_CURSORS_PER_OWNER = 4;
export const MAX_TOTAL_CURSORS = 8;

export type CursorDescriptor = {
  cursorId: string;
  ownerId: string;
  style: ComputerUseCursorStyle;
  color: string;
  ownerTag: string;
  windowId: string | null;
};

type StoredCursor = CursorDescriptor & {
  primary: boolean;
  lastUsedAt: number;
};

function clampText(text: string, maxLen: number): string {
  const collapsed = text.trim().replace(/\s+/gu, " ");
  if (collapsed.length <= maxLen) return collapsed;
  return `${collapsed.slice(0, Math.max(1, maxLen - 1))}…`;
}

function formatOwnerTag(base: string, suffix?: string): string {
  if (suffix === undefined || suffix.trim().length === 0) {
    return clampText(base, 20);
  }
  const cleanSuffix = clampText(suffix, 8);
  const cleanBase = clampText(base, 11);
  return clampText(`${cleanBase}·${cleanSuffix}`, 20);
}

/**
 * Tracks always-visible AI cursors per conversation/owner and per window or explicit cursor slot,
 * assigning distinct visual styles and colors across active cursors.
 */
export class ComputerCursorRegistry {
  private readonly cursors = new Map<string, StoredCursor>();
  private readonly signalOwners = new WeakMap<AbortSignal, string>();
  private readonly anonymousOwnerIds = new Set<string>();
  private readonly ownerNumbers = new Map<string, number>();
  private nextAnonymousRunId = 1;
  private nextOwnerNumber = 1;
  private tick = 1;

  public constructor(
    private readonly resolveConversationTitle: ((conversationId: string) => string | null) | null = null,
  ) {}

  public resolveOwnerId(signal: AbortSignal, conversationId?: string): string {
    if (conversationId !== undefined && conversationId.trim().length > 0) {
      return `conv:${conversationId}`;
    }
    const existing = this.signalOwners.get(signal);
    if (existing !== undefined) {
      return existing;
    }
    const hasAnonymousActive = this.anonymousOwnerIds.has(DEFAULT_CURSOR_ID);
    const assigned = !hasAnonymousActive && this.anonymousOwnerIds.size === 0
      ? DEFAULT_CURSOR_ID
      : `run:${this.nextAnonymousRunId++}`;
    this.signalOwners.set(signal, assigned);
    this.anonymousOwnerIds.add(assigned);
    return assigned;
  }

  public ensurePrimaryCursor(
    ownerId: string,
    conversationId?: string,
  ): { cursor: CursorDescriptor; created: boolean; evicted: string[] } {
    const cursorId = ownerId === DEFAULT_CURSOR_ID ? DEFAULT_CURSOR_ID : `${ownerId}:primary`;
    const existing = this.cursors.get(cursorId);
    if (existing !== undefined) {
      existing.lastUsedAt = this.tick++;
      return { cursor: this.toDescriptor(existing), created: false, evicted: [] };
    }
    const baseTag = this.resolveOwnerBaseTag(ownerId, conversationId);
    const preset = ownerId === DEFAULT_CURSOR_ID && this.cursors.size === 0
      ? CURSOR_STYLE_PRESETS[0]!
      : this.pickDistinctStylePreset();
    const evicted = this.evictIfNeeded(ownerId);
    const entry: StoredCursor = {
      cursorId,
      ownerId,
      style: preset.style,
      color: preset.color,
      ownerTag: formatOwnerTag(baseTag),
      windowId: null,
      primary: true,
      lastUsedAt: this.tick++,
    };
    this.cursors.set(cursorId, entry);
    return { cursor: this.toDescriptor(entry), created: true, evicted };
  }

  public resolveForCommand(
    ownerId: string,
    options: {
      conversationId?: string;
      windowId?: string;
      explicitCursorId?: string;
    },
  ): { cursor: CursorDescriptor; created: boolean; evicted: string[] } {
    const primaryRes = this.ensurePrimaryCursor(ownerId, options.conversationId);
    const evicted = [...primaryRes.evicted];
    let created = primaryRes.created;
    const baseTag = this.resolveOwnerBaseTag(ownerId, options.conversationId);

    if (options.explicitCursorId !== undefined) {
      const slotKey = options.explicitCursorId.trim();
      const cursorId = `${ownerId}:slot:${slotKey}`;
      const existing = this.cursors.get(cursorId);
      if (existing !== undefined) {
        if (options.windowId !== undefined) {
          existing.windowId = options.windowId;
        }
        existing.lastUsedAt = this.tick++;
        return { cursor: this.toDescriptor(existing), created, evicted };
      }
      evicted.push(...this.evictIfNeeded(ownerId));
      const preset = this.pickDistinctStylePreset();
      const createdEntry: StoredCursor = {
        cursorId,
        ownerId,
        style: preset.style,
        color: preset.color,
        ownerTag: formatOwnerTag(baseTag, slotKey),
        windowId: options.windowId ?? null,
        primary: false,
        lastUsedAt: this.tick++,
      };
      this.cursors.set(cursorId, createdEntry);
      created = true;
      return { cursor: this.toDescriptor(createdEntry), created, evicted };
    }

    if (options.windowId !== undefined) {
      const existingForWindow = [...this.cursors.values()].find(
        (entry) => entry.ownerId === ownerId && entry.windowId === options.windowId,
      );
      if (existingForWindow !== undefined) {
        existingForWindow.lastUsedAt = this.tick++;
        return { cursor: this.toDescriptor(existingForWindow), created, evicted };
      }
      const primaryId = ownerId === DEFAULT_CURSOR_ID ? DEFAULT_CURSOR_ID : `${ownerId}:primary`;
      const primary = this.cursors.get(primaryId);
      if (primary !== undefined && primary.windowId === null) {
        primary.windowId = options.windowId;
        primary.lastUsedAt = this.tick++;
        return { cursor: this.toDescriptor(primary), created, evicted };
      }
      const cursorId = `${ownerId}:win:${options.windowId}`;
      const existingWin = this.cursors.get(cursorId);
      if (existingWin !== undefined) {
        existingWin.lastUsedAt = this.tick++;
        return { cursor: this.toDescriptor(existingWin), created, evicted };
      }
      evicted.push(...this.evictIfNeeded(ownerId));
      const ownerSlotCount = [...this.cursors.values()].filter((c) => c.ownerId === ownerId).length + 1;
      const preset = this.pickDistinctStylePreset();
      const entry: StoredCursor = {
        cursorId,
        ownerId,
        style: preset.style,
        color: preset.color,
        ownerTag: formatOwnerTag(baseTag, `#${ownerSlotCount}`),
        windowId: options.windowId,
        primary: false,
        lastUsedAt: this.tick++,
      };
      this.cursors.set(cursorId, entry);
      created = true;
      return { cursor: this.toDescriptor(entry), created, evicted };
    }

    return { cursor: primaryRes.cursor, created, evicted };
  }

  public releaseOwner(ownerId: string, keepIdleDefault: boolean): string[] {
    const removed: string[] = [];
    if (!keepIdleDefault) {
      this.anonymousOwnerIds.delete(ownerId);
      for (const [id, entry] of [...this.cursors.entries()]) {
        if (entry.ownerId === ownerId) {
          this.cursors.delete(id);
          removed.push(id);
        }
      }
      return removed;
    }

    for (const [id, entry] of [...this.cursors.entries()]) {
      if (entry.ownerId !== ownerId) continue;
      if (!entry.primary) {
        this.cursors.delete(id);
        removed.push(id);
      } else {
        entry.windowId = null;
        entry.lastUsedAt = this.tick++;
      }
    }
    return removed;
  }

  public listActiveCursors(): ComputerUseActiveCursor[] {
    return [...this.cursors.values()].map((entry) => ({
      cursorId: entry.cursorId,
      ownerId: entry.ownerId,
      label: entry.ownerTag,
      style: entry.style,
      color: entry.color,
      windowId: entry.windowId,
    }));
  }

  public clear(): void {
    this.cursors.clear();
    this.anonymousOwnerIds.clear();
    this.ownerNumbers.clear();
    this.nextAnonymousRunId = 1;
    this.nextOwnerNumber = 1;
    this.tick = 1;
  }

  private resolveOwnerBaseTag(ownerId: string, conversationId?: string): string {
    if (conversationId !== undefined && conversationId.trim().length > 0) {
      const title = this.resolveConversationTitle?.(conversationId)?.trim();
      if (title !== undefined && title.length > 0) {
        return title;
      }
    }
    if (ownerId === DEFAULT_CURSOR_ID && !this.ownerNumbers.has(ownerId)) {
      this.ownerNumbers.set(ownerId, 1);
      if (this.nextOwnerNumber === 1) this.nextOwnerNumber = 2;
      return "Aster AI";
    }
    let num = this.ownerNumbers.get(ownerId);
    if (num === undefined) {
      num = this.nextOwnerNumber++;
      this.ownerNumbers.set(ownerId, num);
    }
    return num === 1 ? "Aster AI" : `AI #${num}`;
  }

  private pickDistinctStylePreset(): CursorStylePreset {
    const counts = new Map<ComputerUseCursorStyle, number>();
    for (const preset of CURSOR_STYLE_PRESETS) {
      counts.set(preset.style, 0);
    }
    for (const entry of this.cursors.values()) {
      counts.set(entry.style, (counts.get(entry.style) ?? 0) + 1);
    }
    for (const preset of CURSOR_STYLE_PRESETS) {
      if ((counts.get(preset.style) ?? 0) === 0) {
        return preset;
      }
    }
    let best = CURSOR_STYLE_PRESETS[0]!;
    let minCount = Number.POSITIVE_INFINITY;
    for (const preset of CURSOR_STYLE_PRESETS) {
      const count = counts.get(preset.style) ?? 0;
      if (count < minCount) {
        minCount = count;
        best = preset;
      }
    }
    return best;
  }

  private evictIfNeeded(ownerId: string): string[] {
    const evicted: string[] = [];
    const ownerExtras = [...this.cursors.values()]
      .filter((entry) => entry.ownerId === ownerId && !entry.primary)
      .sort((a, b) => a.lastUsedAt - b.lastUsedAt);
    const ownerTotal = [...this.cursors.values()].filter((entry) => entry.ownerId === ownerId).length;
    if (ownerTotal >= MAX_CURSORS_PER_OWNER && ownerExtras.length > 0) {
      const victim = ownerExtras[0]!;
      this.cursors.delete(victim.cursorId);
      evicted.push(victim.cursorId);
    }
    while (this.cursors.size >= MAX_TOTAL_CURSORS) {
      const globalExtras = [...this.cursors.values()]
        .filter((entry) => !entry.primary)
        .sort((a, b) => a.lastUsedAt - b.lastUsedAt);
      const victim = globalExtras[0] ?? [...this.cursors.values()].sort((a, b) => a.lastUsedAt - b.lastUsedAt)[0];
      if (victim === undefined) break;
      this.cursors.delete(victim.cursorId);
      evicted.push(victim.cursorId);
    }
    return evicted;
  }

  private toDescriptor(entry: StoredCursor): CursorDescriptor {
    return {
      cursorId: entry.cursorId,
      ownerId: entry.ownerId,
      style: entry.style,
      color: entry.color,
      ownerTag: entry.ownerTag,
      windowId: entry.windowId,
    };
  }
}
