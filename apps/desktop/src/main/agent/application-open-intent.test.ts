import { expect, it } from "vitest";
import { explicitApplicationOpen } from "./application-open-intent.js";

const conversationId = "11111111-1111-4111-8111-111111111111";
it.each(["打开QQ", "在这里面打开QQ", "请在虚拟副屏中打开 QQ。", 'open "QQ" on the virtual display'])("recognizes an explicit open: %s", content => {
  expect(explicitApplicationOpen({ content, conversationId })).toMatchObject({ applicationName: "QQ" });
});
it.each(["QQ 装了吗", "打开 QQ 吗？", "不要打开 QQ", "为什么打不开QQ", "打开 QQ 然后截图", "打开QQ并打开微信", "打开 C:\\QQ.exe", "打开 QQ.exe --argument"])("leaves other requests in normal chat: %s", content => {
  expect(explicitApplicationOpen({ content, conversationId })).toBeUndefined();
});
