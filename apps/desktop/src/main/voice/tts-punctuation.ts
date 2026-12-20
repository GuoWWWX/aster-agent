import { foldSpeechWidth, verbalizeNumericExpressions, type NumberSpeechLanguage } from "./tts-numeric-expressions.js";

const openingAndClosingMarks = /[“”‘’「」『』《》〈〉【】〔〕〖〗〘〙〚〛（）［］｛｝"()[\]{}]+/gu;
const digitBeforePoint = /(?<=[零〇一二三四五六七八九幺\d])[ \t]*[,，、][ \t]*点[ \t]*(?:[,，、][ \t]*)?(?=[零〇一二三四五六七八九幺\d])/gu;

/** Build the narration independently of the original text used for captions. */
export function prepareTtsNarration(text: string, language: NumberSpeechLanguage): string {
  const plain = foldSpeechWidth(text)
    .replace(/(?<=\d)：(?=\d)/gu, ":")
    .replace(/(?<=[A-Za-z])’(?=[A-Za-z])/gu, "'")
    .replace(openingAndClosingMarks, (marks: string, offset: number, source: string) =>
      /[A-Za-z0-9]/u.test(source.charAt(offset - 1)) && /[A-Za-z0-9]/u.test(source.charAt(offset + marks.length)) ? " " : "")
    .replace(digitBeforePoint, "点");
  return verbalizeNumericExpressions(plain, language);
}

/** Use pause tokens that small speech models can pronounce around. */
export function ttsProsody(text: string): string {
  return text.replace(/[，、；：]|[—…]+/gu, ",")
    .replace(/。/gu, ".").replace(/！/gu, "!").replace(/？/gu, "?")
    .replace(/,(?:[ \t]*,)+/gu, ",").replace(/,[ \t]*(?=[.!?])/gu, "").trim();
}
