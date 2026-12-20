import type {
  MemoryCategory,
  MemoryPersonalizationConfiguration,
  MemorySource,
  PersonalizationSettings,
} from "@agent/protocol";

export const BASE_STYLE_OPTIONS: ReadonlyArray<{
  value: PersonalizationSettings["baseStyle"];
  label: string;
  hint: string;
}> = [
  { value: "default", label: "默认", hint: "自然清晰，按问题复杂度自适应" },
  { value: "concise", label: "精简直接", hint: "先给直接结论，少铺垫，突出核心要点" },
  { value: "professional", label: "专业严谨", hint: "条理分明，用词准确，适合汇报与决策" },
  { value: "friendly", label: "温和友好", hint: "亲切口吻，善用易懂的示例或引导" },
  { value: "technical", label: "技术深度", hint: "深入源码、架构细节、边界条件与原理" },
  { value: "candid", label: "直率客观", hint: "不客套，直指问题本质、风险与取舍" },
];

export const VERBOSITY_OPTIONS: ReadonlyArray<{
  value: PersonalizationSettings["verbosity"];
  label: string;
}> = [
  { value: "concise", label: "更精简" },
  { value: "balanced", label: "适中" },
  { value: "detailed", label: "更详细" },
];

export const WARMTH_OPTIONS: ReadonlyArray<{
  value: PersonalizationSettings["warmth"];
  label: string;
}> = [
  { value: "low", label: "理性克制" },
  { value: "balanced", label: "适中" },
  { value: "high", label: "温暖亲和" },
];

export const FORMATTING_OPTIONS: ReadonlyArray<{
  value: PersonalizationSettings["formatting"];
  label: string;
}> = [
  { value: "auto", label: "自动适配" },
  { value: "structured", label: "多用标题与列表" },
  { value: "plain", label: "偏好自然段落" },
];

export const MEMORY_CATEGORY_OPTIONS: ReadonlyArray<{
  value: MemoryCategory;
  label: string;
}> = [
  { value: "preference", label: "偏好" },
  { value: "fact", label: "背景事实" },
  { value: "rule", label: "长期约定" },
  { value: "lesson", label: "经验总结" },
];

export const MEMORY_CATEGORY_LABELS: Record<MemoryCategory, string> = {
  preference: "偏好",
  fact: "背景事实",
  rule: "长期约定",
  lesson: "经验总结",
};

export const MEMORY_SOURCE_LABELS: Record<MemorySource, string> = {
  manual: "手动添加",
  assistant: "助手记录",
  consolidated: "整理提炼",
};

export function patchConfiguration(
  current: MemoryPersonalizationConfiguration,
  patch: {
    personalization?: Partial<PersonalizationSettings>;
    memory?: Partial<MemoryPersonalizationConfiguration["memory"]>;
  },
): MemoryPersonalizationConfiguration {
  return {
    ...current,
    ...(patch.personalization === undefined
      ? {}
      : { personalization: { ...current.personalization, ...patch.personalization } }),
    ...(patch.memory === undefined
      ? {}
      : { memory: { ...current.memory, ...patch.memory } }),
  };
}
