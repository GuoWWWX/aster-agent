import { randomUUID } from "node:crypto";
import { Notification } from "electron";
import type { ActivationArguments } from "electron";
import type { ConversationRunEvent, LocalControlCommand, RespondComputerAccessRequestInput } from "@agent/protocol";
import { noticeCard, noticeKey, type Notice } from "./conversation-notice.js";
import { windowsToastXml } from "./windows-toast-content.js";
import { bannerContent } from "./notification-banner-content.js";
import type { BannerHost } from "./conversation-banner-window.js";

type NotificationCommand = Extract<LocalControlCommand, { command: "approvals.resolve" | "user_questions.answer" | "messages.send" }>;
export type NoticePort = {
  execute: (command: NotificationCommand) => Promise<unknown>;
  respond: (input: RespondComputerAccessRequestInput) => void;
  current: (notice: Notice) => boolean;
  open: (conversationId: string) => void;
  error: (error: unknown) => void;
};

type Entry = {
  id: string;
  notice: Notice;
  toast: Notification;
  act(index: number): void;
  reply(text: string): void;
  open(): void;
};

/** One live handle per request. Native and COM activation can both arrive for one gesture. */
export class ConversationNotifications {
  private readonly entries = new Map<string, Entry>();
  private disposed = false;

  public constructor(
    private readonly port: NoticePort,
    private readonly windows = process.platform === "win32",
    private readonly banners?: BannerHost,
  ) {
    if (this.windows && typeof Notification.handleActivation === "function") {
      Notification.handleActivation(details => this.activate(details));
    }
  }

  public show(notice: Notice): void {
    if (this.disposed || !Notification.isSupported() || !this.port.current(notice)) return;
    const key = noticeKey(notice);
    const prior = this.entries.get(key);
    if (prior) {
      if (notice.target.kind !== "result") return;
      this.dismiss(key);
    }
    this.display(notice, [], 0);
  }

  public handle(event?: ConversationRunEvent): void {
    if (this.entries.size === 0) return;
    if (event?.type === "tool.completed" || event?.type === "tool.started") {
      this.dismiss("approval:" + event.tool.id);
    } else if (event?.type === "user_question.updated" && event.reason !== "created") {
      this.dismiss("question:" + event.question.id);
    } else if (event?.type === "computer_access.updated" && event.reason !== "created") {
      this.dismiss("access:" + event.request.id);
    } else if (event?.type === "run.started") {
      this.dismiss("result:" + event.conversationId);
    } else if (event?.type === "run.finished") {
      for (const [key, { notice: { target } }] of this.entries) {
        if ((target.kind === "approval" || target.kind === "access") && target.runId === event.runId) this.dismiss(key);
      }
    } else if (!event || (event.type === "conversation.updated" && event.conversation.isArchived)) {
      for (const [key, entry] of this.entries) {
        if (!this.port.current(entry.notice)) this.dismiss(key);
      }
    }
  }

  public dispose(): void {
    this.disposed = true;
    for (const key of this.entries.keys()) this.dismiss(key);
    this.banners?.dispose();
    if (this.windows && typeof Notification.handleActivation === "function") Notification.handleActivation(() => {});
  }

  private activate(details: ActivationArguments): void {
    const tag = new URLSearchParams(details.arguments).get("tag");
    if (!tag || this.disposed) return;
    for (const entry of this.entries.values()) {
      if (entry.id !== tag) continue;
      if (details.type === "action" && details.actionIndex !== undefined) entry.act(details.actionIndex);
      else if (details.type === "reply") entry.reply(details.reply ?? "");
      else if (details.type === "click") entry.open();
      return;
    }
  }

  private dismiss(key: string): void {
    const entry = this.entries.get(key);
    if (!entry) return;
    this.entries.delete(key);
    this.banners?.remove(entry.id);
    entry.toast.close();
  }

  private display(notice: Notice, answers: string[], page: number, fallback = false): void {
    if (this.disposed) return;
    const key = noticeKey(notice);
    const id = randomUUID();
    const { target, conversationId } = notice;
    const card = noticeCard(notice, answers.length, page);
    const interactive = this.windows && !fallback;
    const banner = interactive && this.banners ? bannerContent(id, notice, card, answers.length) : undefined;
    const xml = interactive ? windowsToastXml(card, id, banner?.details) : "";
    const toast = new Notification({
      id,
      title: card.title,
      body: card.body,
      silent: false,
      ...(interactive ? { toastXml: xml } : {}),
    });
    const live = () => !this.disposed && this.entries.get(key)?.id === id;
    const handle = (callback: () => unknown): void => {
      if (!live()) return;
      this.entries.delete(key);
      void (async () => {
        this.banners?.remove(id);
        toast.close();
        if (!this.disposed) await callback();
      })().catch((error: unknown) => {
        this.port.error(error);
        if (!this.disposed) this.port.open(conversationId);
      });
    };
    const answer = (text: string): Promise<unknown> | void => {
      const value = text.trim();
      if (!value || value.length > 8000) {
        this.display(notice, answers, page);
        return;
      }
      if (target.kind === "result") {
        return this.port.execute({ command: "messages.send", input: { conversationId, content: value } });
      }
      if (target.kind !== "question") return;
      const { questions, id: questionId } = target.question;
      const next = [...answers, value];
      if (next.length < questions.length) {
        this.display(notice, next, 0);
        return;
      }
      return this.port.execute({ command: "user_questions.answer", input: {
        questionId, answers: Object.fromEntries(questions.map((prompt, i) => [prompt.id, next[i]!])),
      } });
    };
    const entry: Entry = {
      id, notice, toast,
      open: () => handle(() => this.port.open(conversationId)),
      reply: text => {
        if (interactive && !banner?.details && card.reply) handle(() => this.port.current(notice) ? answer(text) : undefined);
      },
      act: index => {
        const button = card.buttons[index];
        if (!interactive || banner?.details || !button || !Number.isInteger(index)) return;
        handle(() => {
          if (!this.port.current(notice)) return;
          if (button.action === "more") return this.display(notice, answers, page === 0 ? 1 : 0);
          if (button.action === "answer") return answer(button.answer);
          const approved = button.action !== "deny";
          const remember = button.action === "remember";
          if (target.kind === "approval") {
            if (remember && !target.allowSession) return;
            return this.port.execute({ command: "approvals.resolve", input: {
              runId: target.runId, toolId: target.toolId, approved, scope: remember ? "session" : "once",
            } });
          }
          if (target.kind === "access") {
            this.port.respond({ requestId: target.requestId, decision: remember ? "permanent" : approved ? "session" : "deny" });
          }
        });
      },
    };

    // Retain timed-out entries for later interaction in Windows Notification Center.
    if (this.entries.size >= 64) this.dismiss(this.entries.keys().next().value!);
    this.entries.set(key, entry);
    toast.once("click", () => entry.open());
    toast.once("action", (event, index) => entry.act(event.actionIndex ?? index));
    toast.once("reply", (event, text) => entry.reply(event.reply ?? text));
    toast.once("close", event => {
      if (live() && event?.reason !== "timedOut") this.entries.delete(key);
    });
    toast.once("failed", (_event, message) => {
      if (!live()) return;
      this.entries.delete(key);
      this.port.error(new Error(message));
      if (interactive) this.display(notice, answers, page, true);
    });
    if (banner && this.banners) {
      this.banners.show({
        data: banner,
        xml,
        fallback: () => { if (live()) toast.show(); },
        open: () => entry.open(),
        reply: value => entry.reply(value),
        act: index => entry.act(index),
        dismiss: () => { if (live()) this.dismiss(key); },
      });
    } else {
      toast.show();
    }
  }
}
