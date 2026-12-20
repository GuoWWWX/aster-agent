export type ComposerLayoutMetrics = {
  clientWidth: number;
  displayValue: string;
  font: string;
  isWrapped: boolean;
  scrollHeight: number;
};

/** Unified imperative handle implemented by the live Markdown composer for controller/history hooks. */
export type ComposerInputHandle = {
  readonly value: string;
  readonly selectionStart: number;
  readonly selectionEnd: number;
  readonly disabled: boolean;
  readonly readOnly: boolean;
  readonly form: HTMLFormElement | null;
  readonly focusTarget: HTMLElement;
  focus: () => void;
  setSelectionRange: (start: number, end: number) => void;
  closest: (selector: string) => Element | null;
  contains: (node: Node | null) => boolean;
};
