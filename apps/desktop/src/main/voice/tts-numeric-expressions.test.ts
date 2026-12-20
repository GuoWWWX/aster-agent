import { expect, it } from "vitest";
import { numberSpeechLanguage, verbalizeNumericExpressions } from "./tts-numeric-expressions.js";

it("keeps the reply language for numeric-only continuations", () => {
  for (const text of ["33ms", "0%", "IP: 124.237.177.164"]) {
    expect(numberSpeechLanguage(text, "zh")).toBe("zh");
    expect(numberSpeechLanguage(text, "en")).toBe("en");
  }
  expect(numberSpeechLanguage("Latency is 34 ms")).toBe("en");
  expect(numberSpeechLanguage("Ping 耗时 34 ms", "en")).toBe("zh");
});

it("reads exact decimal places, signs and grouped quantities without touching identifiers", () => {
  expect(verbalizeNumericExpressions("耗时 <1 ms；变化 -0.50％；1,034 ms。", "zh"))
    .toBe("耗时 小于一毫秒；变化 负百分之零点五零；一千零三十四毫秒。");
  expect(verbalizeNumericExpressions("<=1 ms; 1,010 ms; +0.05%.", "en"))
    .toBe("at most one millisecond; one thousand ten milliseconds; plus zero point zero five percent.");
  expect(verbalizeNumericExpressions("v1.2.3.4 999.2.3.4 app.tsx H2 abc33ms 33ms2 1.25", "zh"))
    .toBe("v1.2.3.4 999.2.3.4 app.tsx H2 abc33ms 33ms2 1.25");
});
