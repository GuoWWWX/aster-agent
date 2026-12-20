// @vitest-environment jsdom
import {
  Dialog,
  DialogContent,
  DialogTitle,
  Menu,
  MenuContent,
  MenuItem,
  MenuTrigger,
  OverlayPortalProvider,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  type OverlayHostConfig,
} from "@agent/ui";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  WORKBENCH_MODAL_BACKDROP_CLASS,
  useWorkbenchModalBackdrop,
} from "./use-workbench-modal-backdrop.js";

let root: Root;
let host: Window;
let container: HTMLElement | undefined;

function renderInHost(element: ReactElement): void {
  const hostConfig: OverlayHostConfig = {
    container,
    pointerEventName: undefined,
    useModalBackdrop: useWorkbenchModalBackdrop,
    modalBackdropClassName: WORKBENCH_MODAL_BACKDROP_CLASS,
  };
  root.render(<OverlayPortalProvider value={hostConfig}>{element}</OverlayPortalProvider>);
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe(): void {} unobserve(): void {} disconnect(): void {} });
  const iframe = document.createElement("iframe");
  document.body.append(iframe);
  host = iframe.contentWindow!;
  container = host.document.body;
  // jsdom has no layout. The focus manager filters out controls without client rects.
  vi.spyOn(host.document.defaultView!.HTMLElement.prototype, "getClientRects").mockImplementation(() => [new DOMRect(10, 10, 100, 30)] as unknown as DOMRectList);
  const mount = document.createElement("div");
  document.body.append(mount);
  root = createRoot(mount);
  // A native popup has its own activeElement; it never becomes the opener's active element.
  vi.spyOn(document, "activeElement", "get").mockReturnValue(document.body);
});

afterEach(() => {
  act(() => root.unmount());
  container = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

function Content({ ready = false, selectorOpen = false }: { ready?: boolean; selectorOpen?: boolean }): ReactElement {
  return (
    <Dialog open>
      <DialogContent aria-describedby={undefined}>
        <DialogTitle>Native dialog</DialogTitle>
        <button type="button" id="first">First action</button>
        <input aria-label="Preset name" />
        <button type="button">Other action</button>
        <div>{ready ? <img alt="Preview" /> : <span>Loading preview</span>}</div>
        <Select value="one" open={selectorOpen}>
          <SelectTrigger aria-label="Theme"><SelectValue /></SelectTrigger>
          <SelectContent alignItemWithTrigger>
            {["one", "two", "three"].map((value) => (
              <SelectItem key={value} value={value} ref={(node) => { if (node) node.scrollIntoView = () => {}; }}>
                {value}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </DialogContent>
    </Dialog>
  );
}

async function render(ready = false): Promise<void> {
  await act(async () => {
    renderInHost(<Content ready={ready} />);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

it("focuses the first popup control without walking through every control in the opener", async () => {
  await render();
  await vi.waitFor(() => expect(host.document.activeElement?.id).toBe("first"));
});

it("retains popup input focus when an asynchronous preview replaces its loading state", async () => {
  await render();
  const input = host.document.querySelector("input")!;
  act(() => input.focus());
  expect(host.document.activeElement).toBe(input);
  await render(true);
  expect(host.document.activeElement).toBe(input);
});

it("moves a native popup selector to the next option rather than the final option", async () => {
  await render();
  await act(async () => {
    renderInHost(<Content selectorOpen />);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  await vi.waitFor(() => expect(host.document.activeElement?.textContent).toBe("one"));
  act(() => {
    host.document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  });
  await vi.waitFor(() => expect(host.document.activeElement?.textContent).toBe("two"));
});

it("shows the selected label before the list has mounted", () => {
  act(() => {
    renderInHost(
      <Select value="private">
        <SelectTrigger aria-label="权限"><SelectValue /></SelectTrigger>
        <SelectContent><SelectItem value="private">仅自己</SelectItem></SelectContent>
      </Select>,
    );
  });
  expect(document.querySelector('[aria-label="权限"]')?.textContent).toBe("仅自己");
  expect(host.document.querySelector('[role="option"]')).toBeNull();
});

it("focuses the first control of a native popover", async () => {
  act(() => {
    renderInHost(
      <Popover defaultOpen>
        <PopoverTrigger>Open</PopoverTrigger>
        <PopoverContent><button id="first-popover-action" type="button">First action</button></PopoverContent>
      </Popover>,
    );
  });
  await vi.waitFor(() => expect(host.document.activeElement?.id).toBe("first-popover-action"));
});

it("navigates native menu items with the keyboard and closes on Escape", async () => {
  const change = vi.fn();
  act(() => {
    renderInHost(
      <Menu onOpenChange={change}>
        <MenuTrigger>Actions</MenuTrigger>
        <MenuContent><MenuItem>Rename</MenuItem><MenuItem>Duplicate</MenuItem></MenuContent>
      </Menu>,
    );
  });
  const trigger = document.querySelector("button")!;
  act(() => {
    trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  });
  await vi.waitFor(() => expect(host.document.activeElement?.textContent).toBe("Rename"));
  act(() => {
    host.document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  });
  await vi.waitFor(() => expect(host.document.activeElement?.textContent).toBe("Duplicate"));
  act(() => {
    host.document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  });
  expect(change).toHaveBeenLastCalledWith(false, expect.objectContaining({ reason: "escape-key" }));
  expect(host.document.querySelector('[role="menu"]')).toBeNull();
});
