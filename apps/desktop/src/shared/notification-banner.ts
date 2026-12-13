/** Data for the sandboxed notification window. Never expose tool arguments or execution handles. */
export type NotificationBanner = {
  id: string;
  title: string;
  summary: string;
  badge: string;
  logo: string;
  tone: "result" | "question" | "approval";
  theme: "system" | "light" | "dark";
  options: Array<{ label: string; icon?: "deny" | "approve" | "remember" }>;
  reply?: string;
  details?: string;
};

export const BANNER_DATA = "aster.notice.render";
export const BANNER_EVENT = "aster.notice.event";

export type BannerEvent =
  | { id: string; type: "open" | "dismiss" | "timeout" }
  | { id: string; type: "ready"; height: number }
  | { id: string; type: "choice"; index: number }
  | { id: string; type: "reply"; text: string };
