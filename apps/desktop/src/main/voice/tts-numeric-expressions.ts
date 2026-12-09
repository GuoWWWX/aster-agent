export type NumberSpeechLanguage = "zh" | "en";

const zhDigits = "零一二三四五六七八九";
const enDigits = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
const enTeens = ["ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const enTens = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];

/** Fold only fullwidth ASCII, leaving Chinese words, superscripts and other number systems intact. */
export function foldSpeechWidth(text: string): string {
  return text.replace(/[０-９Ａ-Ｚａ-ｚ．％＋－＜＞＝]/gu,
    char => String.fromCharCode(char.charCodeAt(0) - 0xfee0)).replace(/\u3000/gu, " ");
}

export function numberSpeechLanguage(text: string, fallback: NumberSpeechLanguage = "zh"): NumberSpeechLanguage {
  if (/\p{Script=Han}/u.test(text)) return "zh";
  const latin = foldSpeechWidth(text);
  return /[a-z]/iu.test(latin.replace(/(?<![a-z])(?:ip|ms)(?![a-z])/giu, "")) ? "en" : fallback;
}

function readDigits(digits: string, language: NumberSpeechLanguage): string {
  return Array.from(digits, digit => language === "zh" ? zhDigits[Number(digit)] : enDigits[Number(digit)]).join(language === "zh" ? "" : " ");
}

function chineseInteger(value: number, leading = true): string {
  if (value < 10) return zhDigits[value]!;
  for (const [unit, name] of [[100_000_000, "亿"], [10_000, "万"], [1000, "千"], [100, "百"], [10, "十"]] as const) {
    if (value < unit) continue;
    const count = Math.floor(value / unit), rest = value % unit;
    const prefix = leading && unit === 10 && count === 1 ? "" : chineseInteger(count, leading);
    const gap = rest > 0 && rest < unit / 10 ? "零" : "";
    return prefix + name + gap + (rest ? chineseInteger(rest, false) : "");
  }
  return "";
}

function englishInteger(value: number): string {
  if (value < 10) return enDigits[value]!;
  if (value < 20) return enTeens[value - 10]!;
  if (value < 100) return enTens[Math.floor(value / 10)] + (value % 10 ? " " + enDigits[value % 10] : "");
  for (const [unit, name] of [[1_000_000_000, "billion"], [1_000_000, "million"], [1000, "thousand"], [100, "hundred"]] as const) {
    if (value >= unit) return englishInteger(Math.floor(value / unit)) + " " + name + (value % unit ? " " + englishInteger(value % unit) : "");
  }
  return "";
}

function spokenNumber(raw: string, language: NumberSpeechLanguage): string {
  const [whole, fraction] = raw.split(".");
  const digits = whole!;
  const integer = digits.length > 12 || /^0\d/u.test(digits) ? readDigits(digits, language)
    : language === "zh" ? chineseInteger(Number(digits)) : englishInteger(Number(digits));
  return fraction ? integer + (language === "zh" ? "点" : " point ") + readDigits(fraction, language) : integer;
}

const comparisonWords: Readonly<Record<string, readonly [string, string]>> = {
  "<": ["小于", "less than "], ">": ["大于", "greater than "], "<=": ["小于等于", "at most "], ">=": ["大于等于", "at least "],
  "≤": ["小于等于", "at most "], "≥": ["大于等于", "at least "],
};

/** Expand only recognized quantities and addresses. The original clause remains the subtitle. */
export function verbalizeNumericExpressions(text: string, language: NumberSpeechLanguage): string {
  const zh = language === "zh";
  const addresses = text.replace(/(?<![A-Za-z0-9_.])(?:\d{1,3}\.){3}\d{1,3}(?![A-Za-z0-9_]|\.\d)/gu, address => {
    const octets = address.split(".");
    if (octets.some(octet => Number(octet) > 255)) return address;
    return octets.map(octet => readDigits(octet, language)).join(zh ? "点" : " dot ");
  });
  return addresses.replace(/(?<![A-Za-z0-9_.])(?:(<=|>=|[<>≤≥])[ \t]*)?([+-]?)((?:\d{1,3}(?:[,，]\d{3})+|\d+)(?:\.\d+)?)[ \t]*(ms(?![a-z0-9_])|[%％]|毫秒|个(?:数据)?包|packets?\b)/giu,
    (_match, compare: string | undefined, sign: string, digits: string, unit: string) => {
      const prefix = (comparisonWords[compare ?? ""]?.[zh ? 0 : 1] ?? "")
        + (sign === "-" ? (zh ? "负" : "minus ") : sign === "+" ? (zh ? "正" : "plus ") : "");
      const ungrouped = digits.replace(/[,，]/gu, "");
      const number = spokenNumber(ungrouped, language);
      if (unit === "%" || unit === "％") return prefix + (zh ? "百分之" + number : number + " percent");
      if (unit.toLowerCase() === "ms" || unit === "毫秒") {
        return prefix + number + (zh ? "毫秒" : Number(ungrouped) === 1 ? " millisecond" : " milliseconds");
      }
      return prefix + number + (zh && unit.startsWith("个") ? unit : " " + unit);
    });
}
