// @vitest-environment jsdom
import { act, useState, type CSSProperties, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Checkbox,
  CollapsibleSection,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  IconButton,
  Input,
  Label,
  Menu,
  MenuCheckboxItem,
  MenuContent,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
  OverlayPortalProvider,
  PointMenu,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Select,
  SelectContent,
  SelectGroup,
  SelectGroupLabel,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
  Switch,
  Textarea,
  useOverlayHost,
} from "../index.js";

let root: Root | undefined;
let mount: HTMLElement;
let originalScrollIntoView: PropertyDescriptor | undefined;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("PointerEvent", MouseEvent);
  vi.stubGlobal("ResizeObserver", class { observe(): void {} unobserve(): void {} disconnect(): void {} });
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockImplementation(() => [new DOMRect(10, 10, 100, 30)] as unknown as DOMRectList);
  originalScrollIntoView = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    writable: true,
    value: vi.fn(),
  });
  mount = document.createElement("div");
  document.body.append(mount);
  root = createRoot(mount);
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  if (originalScrollIntoView !== undefined) {
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", originalScrollIntoView);
  } else {
    Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  }
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function setNativeValue(element: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const proto = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(element, value);
  act(() => {
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("primitives", () => {
  it("renders Button variants, sizes, and disabled state", () => {
    const clicked = vi.fn();
    const disabledClick = vi.fn();
    act(() => {
      root?.render(
        <div>
          <Button variant="primary" size="xs" onClick={clicked}>Primary</Button>
          <Button variant="default" size="sm">Default</Button>
          <Button variant="secondary" size="default">Secondary</Button>
          <Button variant="subtle" size="lg">Subtle</Button>
          <Button variant="outline" size="icon" aria-label="Outline">+</Button>
          <Button variant="ghost" size="icon-sm" aria-label="Ghost">-</Button>
          <Button variant="destructive" disabled onClick={disabledClick}>Delete</Button>
        </div>,
      );
    });

    const buttons = [...mount.querySelectorAll("button")];
    expect(buttons).toHaveLength(7);
    expect(buttons[0]?.className).toContain("bg-[var(--app-primary-action)]");
    expect(buttons[0]?.className).toContain("h-6");
    expect(buttons[1]?.className).toContain("h-7");
    expect(buttons[2]?.className).toContain("h-8");
    expect(buttons[3]?.className).toContain("h-9");
    expect(buttons[4]?.className).toContain("size-8");
    expect(buttons[5]?.className).toContain("size-7");
    expect(buttons[6]?.className).toContain("bg-[var(--app-destructive)]");
    expect(buttons[6]?.disabled).toBe(true);

    act(() => {
      buttons[0]?.click();
      buttons[6]?.click();
    });
    expect(clicked).toHaveBeenCalledOnce();
    expect(disabledClick).not.toHaveBeenCalled();
  });

  it("renders Input, Textarea, and Label and forwards value changes", () => {
    const onInputChange = vi.fn<(value: string) => void>();
    const onTextareaChange = vi.fn<(value: string) => void>();
    act(() => {
      root?.render(
        <div>
          <Label htmlFor="name-input">名称</Label>
          <Input id="name-input" size="sm" placeholder="输入名称" defaultValue="" onChange={(event) => onInputChange(event.currentTarget.value)} />
          <Textarea aria-label="备注" placeholder="输入备注" defaultValue="" onChange={(event) => onTextareaChange(event.currentTarget.value)} />
        </div>,
      );
    });

    const label = mount.querySelector<HTMLLabelElement>('[data-slot="label"]')!;
    const input = mount.querySelector<HTMLInputElement>('[data-slot="input"]')!;
    const textarea = mount.querySelector<HTMLTextAreaElement>('[data-slot="textarea"]')!;

    expect(label.htmlFor).toBe("name-input");
    expect(input.className).toContain("h-7");
    expect(input.placeholder).toBe("输入名称");
    expect(textarea.placeholder).toBe("输入备注");

    setNativeValue(input, "Aster");
    setNativeValue(textarea, "Notes");
    expect(onInputChange).toHaveBeenCalledWith("Aster");
    expect(onTextareaChange).toHaveBeenCalledWith("Notes");
  });

  it("renders Badge across all tones without any dark: utility classes", () => {
    const tones = ["neutral", "info", "success", "warning", "danger"] as const;
    act(() => {
      root?.render(
        <div>
          <Badge>Default</Badge>
          {tones.map((tone) => (
            <Badge key={tone} tone={tone}>{tone}</Badge>
          ))}
        </div>,
      );
    });

    const badges = [...mount.querySelectorAll<HTMLElement>('[data-slot="badge"]')];
    expect(badges).toHaveLength(6);
    expect(badges[0]?.dataset.tone).toBe("neutral");

    for (const [index, tone] of tones.entries()) {
      const badge = badges[index + 1]!;
      expect(badge.dataset.tone).toBe(tone);
      expect(badge.className).toContain(`--app-status-${tone}-bg`);
      expect(badge.className).toContain(`--app-status-${tone}-fg`);
    }
    for (const badge of badges) {
      expect(badge.className).not.toMatch(/\bdark:/);
    }
  });

  it("renders Card structure slots", () => {
    act(() => {
      root?.render(
        <Card>
          <CardHeader>
            <CardTitle>Title</CardTitle>
            <CardDescription>Description</CardDescription>
          </CardHeader>
          <CardContent>Body</CardContent>
          <CardFooter>Footer</CardFooter>
        </Card>,
      );
    });

    expect(mount.querySelector('[data-slot="card"]')?.tagName).toBe("SECTION");
    expect(mount.querySelector('[data-slot="card-title"]')?.textContent).toBe("Title");
    expect(mount.querySelector('[data-slot="card-description"]')?.textContent).toBe("Description");
    expect(mount.querySelector('[data-slot="card-content"]')?.textContent).toBe("Body");
    expect(mount.querySelector('[data-slot="card-footer"]')?.textContent).toBe("Footer");
  });

  it("toggles Switch checked and unchecked states", () => {
    const onCheckedChange = vi.fn();
    function SwitchHarness(): ReactElement {
      const [checked, setChecked] = useState(false);
      return (
        <div>
          <Switch
            aria-label="自动保存"
            checked={checked}
            onCheckedChange={(next) => {
              setChecked(next);
              onCheckedChange(next);
            }}
          />
          <Switch aria-label="紧凑开关" size="sm" defaultChecked disabled />
        </div>
      );
    }

    act(() => {
      root?.render(<SwitchHarness />);
    });

    const [toggle, smallDisabled] = [...mount.querySelectorAll<HTMLButtonElement>('[role="switch"]')];
    expect(toggle?.getAttribute("aria-checked")).toBe("false");
    expect(toggle?.hasAttribute("data-unchecked")).toBe(true);
    expect(smallDisabled?.getAttribute("aria-checked")).toBe("true");
    expect(smallDisabled?.className).toContain("h-3.5");

    act(() => {
      toggle?.click();
    });
    expect(toggle?.getAttribute("aria-checked")).toBe("true");
    expect(toggle?.hasAttribute("data-checked")).toBe(true);
    expect(onCheckedChange).toHaveBeenLastCalledWith(true);

    act(() => {
      toggle?.click();
    });
    expect(toggle?.getAttribute("aria-checked")).toBe("false");
    expect(onCheckedChange).toHaveBeenLastCalledWith(false);
  });

  it("toggles Checkbox checked and unchecked states", () => {
    const onCheckedChange = vi.fn();
    function CheckboxHarness(): ReactElement {
      const [checked, setChecked] = useState(false);
      return (
        <Checkbox
          aria-label="启用规则"
          checked={checked}
          onCheckedChange={(next) => {
            setChecked(next);
            onCheckedChange(next);
          }}
        />
      );
    }

    act(() => {
      root?.render(<CheckboxHarness />);
    });

    const checkbox = mount.querySelector<HTMLElement>('[role="checkbox"]')!;
    expect(checkbox.getAttribute("aria-checked")).toBe("false");
    expect(checkbox.querySelector("svg")).toBeNull();

    act(() => {
      checkbox.click();
    });
    expect(checkbox.getAttribute("aria-checked")).toBe("true");
    expect(checkbox.hasAttribute("data-checked")).toBe(true);
    expect(checkbox.querySelector("svg")).not.toBeNull();
    expect(onCheckedChange).toHaveBeenLastCalledWith(true);

    act(() => {
      checkbox.click();
    });
    expect(checkbox.getAttribute("aria-checked")).toBe("false");
    expect(onCheckedChange).toHaveBeenLastCalledWith(false);
  });

  it("opens, nests, and closes Dialog", async () => {
    act(() => {
      root?.render(
        <Dialog>
          <DialogTrigger>打开弹窗</DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>主标题</DialogTitle>
              <DialogDescription>描述内容</DialogDescription>
            </DialogHeader>
            <Dialog defaultOpen>
              <DialogContent showCloseButton={false} aria-label="嵌套弹窗">
                <DialogTitle>嵌套标题</DialogTitle>
                <DialogFooter>
                  <DialogClose>完成</DialogClose>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          </DialogContent>
        </Dialog>,
      );
    });

    const trigger = mount.querySelector("button")!;
    act(() => {
      trigger.click();
    });
    await flush();

    const popups = [...document.querySelectorAll<HTMLElement>('[data-slot="dialog-content"]')];
    expect(popups).toHaveLength(2);
    expect(popups[0]?.className).toContain("bg-[var(--app-popover)]");
    expect(popups[0]?.className).toContain("border-[var(--app-popover-border)]");
    expect(Number(popups[0]?.style.zIndex)).toBe(101);
    expect(Number(popups[1]?.style.zIndex)).toBe(131);
    expect(popups[0]?.querySelector('[data-slot="dialog-close"]')).not.toBeNull();
    expect(popups[1]?.querySelector('[data-slot="dialog-close"]')).toBeNull();

    act(() => {
      popups[0]?.querySelector<HTMLButtonElement>('[data-slot="dialog-close"]')?.click();
    });
    await flush();
    expect(document.querySelector('[data-slot="dialog-content"]')).toBeNull();
  });

  it("renders inline Select label and updates value on selection", async () => {
    const onValueChange = vi.fn();
    function SelectHarness(): ReactElement {
      const [value, setValue] = useState("one");
      return (
        <Select
          value={value}
          onValueChange={(next) => {
            setValue(next);
            onValueChange(next);
          }}
        >
          <SelectTrigger aria-label="选项">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectGroupLabel>分组</SelectGroupLabel>
              <SelectItem value="one">第一项</SelectItem>
              <SelectSeparator />
              <SelectItem value="two">第二项</SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>
      );
    }

    act(() => {
      root?.render(<SelectHarness />);
    });

    const trigger = mount.querySelector<HTMLButtonElement>('[data-slot="select-trigger"]')!;
    expect(trigger.textContent).toBe("第一项");

    act(() => {
      trigger.click();
    });
    await flush();

    const selectPopup = document.querySelector<HTMLElement>('[data-slot="select-content"]')!;
    expect(selectPopup.className).toContain("max-w-[min(360px");
    expect(selectPopup.className).toContain("bg-[var(--app-popover)]");

    const options = [...document.querySelectorAll<HTMLElement>('[role="option"]')];
    expect(options.map((option) => option.textContent)).toEqual(["第一项", "第二项"]);
    expect(options[0]?.querySelector("svg")).not.toBeNull();
    expect(options[1]?.querySelector("svg")).toBeNull();

    act(() => {
      options[1]?.click();
    });
    await flush();

    expect(onValueChange).toHaveBeenCalledWith("two");
    expect(trigger.textContent).toBe("第二项");
  });

  it("centers Select scroll up/down arrows at the top and bottom edges on overflow", async () => {
    act(() => {
      root?.render(
        <Select defaultValue="item-1">
          <SelectTrigger aria-label="长列表选项">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectGroupLabel>分组</SelectGroupLabel>
              {Array.from({ length: 12 }, (_, index) => (
                <SelectItem key={index} value={`item-${index + 1}`}>
                  选项 {index + 1}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>,
      );
    });

    const trigger = mount.querySelector<HTMLButtonElement>('[data-slot="select-trigger"]')!;
    act(() => {
      trigger.click();
    });
    await flush();

    const selectPopup = document.querySelector<HTMLElement>('[data-slot="select-content"]')!;
    expect(selectPopup.className).toContain("relative");

    const listbox = document.querySelector<HTMLElement>('[role="listbox"]')!;
    Object.defineProperties(listbox, {
      scrollHeight: { configurable: true, value: 400 },
      clientHeight: { configurable: true, value: 120 },
      scrollTop: { configurable: true, writable: true, value: 50 },
    });

    act(() => {
      listbox.dispatchEvent(new Event("scroll", { bubbles: true }));
    });
    await flush();

    const upButton = document.querySelector<HTMLElement>('[data-slot="select-scroll-up-button"]')!;
    const downButton = document.querySelector<HTMLElement>('[data-slot="select-scroll-down-button"]')!;
    expect(upButton).not.toBeNull();
    expect(downButton).not.toBeNull();

    for (const token of ["inset-x-0", "top-0", "w-full", "z-10", "items-center", "justify-center"]) {
      expect(upButton.className).toContain(token);
    }
    for (const token of ["inset-x-0", "bottom-0", "w-full", "z-10", "items-center", "justify-center"]) {
      expect(downButton.className).toContain(token);
    }
  });

  it("opens and closes Popover via trigger", async () => {
    act(() => {
      root?.render(
        <Popover>
          <PopoverTrigger>打开浮层</PopoverTrigger>
          <PopoverContent>浮层内容</PopoverContent>
        </Popover>,
      );
    });

    const trigger = mount.querySelector("button")!;
    act(() => {
      trigger.click();
    });
    await flush();
    const popover = document.querySelector<HTMLElement>('[data-slot="popover-content"]')!;
    expect(popover.textContent).toBe("浮层内容");
    expect(popover.className).toContain("bg-[var(--app-popover)]");
    expect(popover.className).toContain("border-[var(--app-popover-border)]");

    act(() => {
      trigger.click();
    });
    await flush();
    expect(document.querySelector('[data-slot="popover-content"]')).toBeNull();
  });

  it("supports Menu items, checkbox/radio items, and PointMenu", async () => {
    const onAction = vi.fn();
    const onCheckedChange = vi.fn();
    const onRadioChange = vi.fn();
    const onDismiss = vi.fn();

    function MenuHarness(): ReactElement {
      const [checked, setChecked] = useState(false);
      const [mode, setMode] = useState("fast");
      const [point, setPoint] = useState<{ x: number; y: number } | null>({ x: 40, y: 60 });

      return (
        <div>
          <Menu>
            <MenuTrigger>操作菜单</MenuTrigger>
            <MenuContent>
              <MenuItem onClick={onAction}>重命名</MenuItem>
              <MenuSeparator />
              <MenuCheckboxItem
                checked={checked}
                onCheckedChange={(next) => {
                  setChecked(next);
                  onCheckedChange(next);
                }}
              >
                置顶
              </MenuCheckboxItem>
              <MenuRadioGroup
                value={mode}
                onValueChange={(next: string) => {
                  setMode(next);
                  onRadioChange(next);
                }}
              >
                <MenuRadioItem value="fast">快速</MenuRadioItem>
                <MenuRadioItem value="deep">深度</MenuRadioItem>
              </MenuRadioGroup>
            </MenuContent>
          </Menu>
          <PointMenu
            point={point}
            onDismiss={() => {
              setPoint(null);
              onDismiss();
            }}
          >
            {(current) => <MenuItem>坐标 {current.x},{current.y}</MenuItem>}
          </PointMenu>
        </div>
      );
    }

    act(() => {
      root?.render(<MenuHarness />);
    });
    await flush();

    const pointMenu = document.querySelector<HTMLElement>('[role="menu"]');
    expect(pointMenu?.textContent).toContain("坐标 40,60");
    expect(pointMenu?.className).toContain("bg-[var(--app-popover)]");
    expect(pointMenu?.className).toContain("border-[var(--app-popover-border)]");
    act(() => {
      pointMenu?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    await flush();
    expect(onDismiss).toHaveBeenCalledOnce();

    const trigger = mount.querySelector("button")!;
    act(() => {
      trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    });
    await flush();

    const items = [...document.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]')];
    expect(items.map((item) => item.textContent)).toEqual(["重命名", "置顶", "快速", "深度"]);

    act(() => {
      items[1]?.click();
      items[3]?.click();
      items[0]?.click();
    });
    await flush();
    expect(onCheckedChange).toHaveBeenCalledWith(true);
    expect(onRadioChange).toHaveBeenCalledWith("deep");
    expect(onAction).toHaveBeenCalledOnce();
  });

  it("injects custom portal container, modal backdrop bounds/className, and pointer event name via OverlayPortalProvider", async () => {
    const customContainer = document.createElement("div");
    customContainer.id = "custom-overlay-host";
    document.body.append(customContainer);

    const backdropBounds: CSSProperties = { top: 36, left: 12, right: 0, bottom: 0 };
    const useCustomBackdrop = (): CSSProperties => backdropBounds;

    function HostProbe(): ReactElement {
      const host = useOverlayHost();
      return <span data-slot="host-probe">{host.pointerEventName}</span>;
    }

    act(() => {
      root?.render(
        <OverlayPortalProvider
          value={{
            container: customContainer,
            pointerEventName: "custom:pointer-move",
            useModalBackdrop: useCustomBackdrop,
            modalBackdropClassName: "custom-backdrop-surface",
          }}
        >
          <HostProbe />
          <Dialog open>
            <DialogContent>
              <DialogTitle>宿主对话框</DialogTitle>
            </DialogContent>
          </Dialog>
          <Popover open>
            <PopoverTrigger>浮层按钮</PopoverTrigger>
            <PopoverContent>宿主浮层</PopoverContent>
          </Popover>
        </OverlayPortalProvider>,
      );
    });
    await flush();

    expect(mount.querySelector('[data-slot="host-probe"]')?.textContent).toBe("custom:pointer-move");

    const backdrop = customContainer.querySelector<HTMLElement>('[data-slot="dialog-overlay"]')!;
    expect(backdrop).not.toBeNull();
    expect(backdrop.className).toContain("custom-backdrop-surface");
    expect(backdrop.style.top).toBe("36px");
    expect(backdrop.style.left).toBe("12px");

    expect(customContainer.querySelector('[data-slot="dialog-content"]')).not.toBeNull();
    expect(customContainer.querySelector('[data-slot="popover-content"]')?.textContent).toBe("宿主浮层");
    expect(mount.querySelector('[data-slot="dialog-content"]')).toBeNull();
    expect(mount.querySelector('[data-slot="popover-content"]')).toBeNull();
  });

  it("renders IconButton with semantic data-icon-motion attributes", () => {
    act(() => {
      root?.render(
        <IconButton iconMotion="spin-cw" label="刷新视图">
          <span aria-hidden="true">*</span>
        </IconButton>,
      );
    });
    const button = mount.querySelector<HTMLButtonElement>('[data-slot="icon-button"]');
    expect(button?.getAttribute("data-icon-motion")).toBe("spin-cw");
  });

  it("mounts and unmounts CollapsibleSection content cleanly when open toggles", () => {
    function CollapsibleHarness(): ReactElement {
      const [open, setOpen] = useState(false);
      return (
        <div>
          <button type="button" onClick={() => setOpen((current) => !current)}>
            切换
          </button>
          <CollapsibleSection id="demo-collapsible-panel" open={open}>
            <span>折叠内容</span>
          </CollapsibleSection>
        </div>
      );
    }

    act(() => {
      root?.render(<CollapsibleHarness />);
    });

    expect(mount.querySelector('[data-slot="collapsible-panel"]')).toBeNull();
    expect(mount.textContent).not.toContain("折叠内容");

    const toggle = mount.querySelector("button")!;
    act(() => {
      toggle.click();
    });

    const panel = mount.querySelector<HTMLElement>(
      '[data-slot="collapsible-panel"][data-ui-collapsible-panel]',
    );
    expect(panel).not.toBeNull();
    expect(panel?.id).toBe("demo-collapsible-panel");
    expect(panel?.querySelector('[data-ui-collapsible-inner]')).not.toBeNull();
    expect(panel?.textContent).toContain("折叠内容");

    act(() => {
      toggle.click();
    });

    expect(mount.querySelector('[data-slot="collapsible-panel"]')).toBeNull();
    expect(mount.textContent).not.toContain("折叠内容");
  });

  it("keeps CollapsibleSection warm and interruptible on rapid toggles in animated environments", () => {
    vi.useFakeTimers();
    const originalGetAnimations = Object.getOwnPropertyDescriptor(
      Element.prototype,
      "getAnimations",
    );
    Object.defineProperty(Element.prototype, "getAnimations", {
      configurable: true,
      writable: true,
      value: () => [],
    });

    try {
      function RapidCollapsibleHarness(): ReactElement {
        const [open, setOpen] = useState(true);
        return (
          <div>
            <button type="button" onClick={() => setOpen((current) => !current)}>
              切换
            </button>
            <CollapsibleSection id="rapid-collapsible-panel" open={open}>
              <span>快速切换内容</span>
            </CollapsibleSection>
          </div>
        );
      }

      act(() => {
        root?.render(<RapidCollapsibleHarness />);
      });

      const toggle = mount.querySelector("button")!;
      const initialPanel = mount.querySelector<HTMLElement>('[data-slot="collapsible-panel"]')!;
      expect(initialPanel).not.toBeNull();
      expect(initialPanel.dataset.state).toBe("open");
      expect(initialPanel.dataset.animate).toBeUndefined();

      for (const expectedState of ["closed", "open", "closed", "open"] as const) {
        act(() => {
          toggle.click();
        });
        const currentPanel = mount.querySelector<HTMLElement>('[data-slot="collapsible-panel"]');
        expect(currentPanel).toBe(initialPanel);
        expect(currentPanel?.dataset.state).toBe(expectedState);
        expect(currentPanel?.dataset.animate).toBe("true");
        expect(currentPanel?.dataset.settled).toBeUndefined();
      }

      act(() => {
        toggle.click();
      });
      expect(initialPanel.dataset.state).toBe("closed");
      expect(initialPanel.dataset.settled).toBeUndefined();

      act(() => {
        vi.advanceTimersByTime(160);
      });
      expect(initialPanel.dataset.settled).toBe("true");
      expect(mount.querySelector('[data-slot="collapsible-panel"]')).toBe(initialPanel);

      act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(mount.querySelector('[data-slot="collapsible-panel"]')).toBeNull();
    } finally {
      if (originalGetAnimations !== undefined) {
        Object.defineProperty(Element.prototype, "getAnimations", originalGetAnimations);
      } else {
        Reflect.deleteProperty(Element.prototype, "getAnimations");
      }
      vi.useRealTimers();
    }
  });
});
