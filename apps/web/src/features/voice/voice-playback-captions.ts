import { create } from "zustand";

export const useSpokenReplies = create<ReadonlyMap<string, string>>(() => new Map());

function publish(id: string, text?: string): void {
  const current = useSpokenReplies.getState();
  if (current.get(id) === text) return;
  const next = new Map(current);
  if (text === undefined) next.delete(id);
  else next.set(id, text);
  useSpokenReplies.setState(next, true);
}

type Reply = { text: string; sealed: boolean; pending: number };
type Clause = { messageId: string | null; queued: number; done: boolean; endFraction: number; duration: number; shown: string; prefix?: string };

export class VoicePlaybackCaptions {
  private readonly replies = new Map<string, Reply>();
  private readonly clauses = new Map<number, Clause>();

  watch(id: string): void {
    if (this.replies.has(id)) return;
    this.replies.set(id, { text: "", sealed: false, pending: 0 });
    publish(id, "");
  }

  seal(id: string | null): void {
    if (id === null) return;
    const reply = this.replies.get(id);
    if (!reply) return;
    reply.sealed = true;
    if (!reply.pending) {
      this.replies.delete(id);
      publish(id);
    }
  }

  begin(sequence: number, messageId: string | null): void {
    this.clauses.set(sequence, { messageId, queued: 0, done: false, endFraction: 0, duration: 0, shown: "" });
    const reply = messageId && this.replies.get(messageId);
    if (reply) reply.pending++;
  }

  done(sequence: number): void {
    const clause = this.clauses.get(sequence);
    if (!clause) return;
    clause.done = true;
    if (clause.queued) return;
    this.clauses.delete(sequence);
    const id = clause.messageId;
    const reply = id && this.replies.get(id);
    if (reply && id) {
      reply.pending--;
      if (reply.sealed) this.seal(id);
    }
  }

  chunk(sequence: number, text: string, endFraction: number | undefined, seconds: number,
    onSubtitle: (text: string) => void): (played: number) => void {
    if (!this.clauses.has(sequence)) this.begin(sequence, null);
    const clause = this.clauses.get(sequence)!;
    const startFraction = clause.endFraction;
    const offset = clause.duration;
    clause.duration += seconds;
    clause.queued++;
    if (endFraction !== undefined) clause.endFraction = Math.max(startFraction, endFraction);
    const ends = Array.from(text.matchAll(/(?:[\p{Script=Latin}\p{N}]+(?:['’.-][\p{Script=Latin}\p{N}]+)*|[^\s])[\p{P}\p{Zs}]*/gu),
      match => match.index + match[0].length);
    let ended = false;
    return played => {
      if (ended || this.clauses.get(sequence) !== clause) return;
      // Native progress marks synthesized batches. Within a batch, interpolate on the output clock.
      const total = clause.done ? clause.duration : Math.max(clause.duration, ends.length * 0.22);
      const fraction = endFraction !== undefined && endFraction > startFraction
        ? startFraction + played * (endFraction - startFraction)
        : (offset + played * seconds) / Math.max(0.001, total);
      const index = Math.min(ends.length - 1, Math.max(0, Math.ceil(fraction * ends.length) - 1));
      const visible = text.slice(0, ends[index]).trimEnd();
      if (visible.length > clause.shown.length) {
        clause.shown = visible;
        onSubtitle(visible);
        const id = clause.messageId;
        const reply = id && this.replies.get(id);
        if (id && reply) {
          clause.prefix ??= reply.text + (reply.text && /^[\p{Script=Latin}\d]/u.test(text) ? " " : "");
          reply.text = clause.prefix + visible;
          publish(id, reply.text);
        }
      }
      if (played === 1) {
        ended = true;
        clause.queued--;
        if (clause.done) this.done(sequence);
      }
    };
  }

  hasActive(): boolean {
    return this.replies.size > 0 || this.clauses.size > 0;
  }

  clear(): void {
    this.clauses.clear();
    for (const id of this.replies.keys()) publish(id);
    this.replies.clear();
  }
}
