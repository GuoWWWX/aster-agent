import type { NoticeCard } from "./conversation-notice.js";

function escapeXml(text: string): string {
  return text.replace(/[^\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, " ")
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&apos;");
}

/** Use the same activation keys as Electron 43's native Windows toast builder.
 * Only the generated notification ID and button indexes are sent back as arguments.
 */
export function windowsToastXml(card: NoticeCard, id: string, details?: string): string {
  const tag = escapeXml(id);
  const parts = [
    `<toast launch="type=click&amp;tag=${tag}"><visual><binding template="ToastGeneric">`,
    `<text hint-maxLines="1">${escapeXml(card.title)}</text>`,
    `<text hint-maxLines="3">${escapeXml(card.body)}</text></binding></visual>`,
  ];
  if (details) {
    parts.push(`<actions><action content="${escapeXml(details)}" activationType="foreground" arguments="type=click&amp;tag=${tag}"/></actions>`);
  } else if (card.reply || card.buttons.length) {
    parts.push("<actions>");
    if (card.reply) parts.push(`<input id="reply" type="text" placeHolderContent="${escapeXml(card.reply)}"/>`);
    card.buttons.forEach((button, index) => {
      parts.push(`<action content="${escapeXml(button.label)}" activationType="foreground" arguments="type=action&amp;action=${index}&amp;tag=${tag}"/>`);
    });
    if (card.reply) {
      parts.push(`<action content="发送" hint-inputId="reply" activationType="foreground" arguments="type=reply&amp;tag=${tag}"/>`);
    }
    parts.push("</actions>");
  }
  return parts.join("") + "</toast>";
}
