import type { agentPanelView } from "../core/agent-panel.js";

type Resize = NonNullable<ReturnType<typeof agentPanelView>["resize"]>;
type Pointer = Pick<PointerEvent, "button" | "isPrimary" | "pointerId" | "clientX" | "currentTarget">;
type Key = Pick<KeyboardEvent, "key" | "altKey" | "metaKey" | "ctrlKey" | "preventDefault" | "currentTarget">;

// The divider sits at inline-start. Moving it left in LTR widens the panel.
function direction(divider: HTMLElement) {
  return getComputedStyle(divider).direction === "rtl" ? 1 : -1;
}

export const panelIcon: Record<string, string> = {
  side: "M3 4h18v16H3z M14 4v16",
  main: "M4 9V4h5 M15 4h5v5 M20 15v5h-5 M9 20H4v-5",
  collapse: "M5 12h14",
  expand: "M5 12h14 M12 5v14",
};

/** Instance-local interactions. No document handlers or global shortcut keys. */
export function createPanelInteraction() {
  let drag: { divider: HTMLElement; id: number; x: number; width: number; sign: number } | undefined;
  let restore: { anchor: HTMLElement; body: HTMLElement; element: HTMLElement } | undefined;

  function finish() {
    drag = undefined;
  }
  return {
    // A pointer request should not blur the editor, even if the host declines.
    // Keyboard users retain focus on the same button as its label changes.
    beforeClick(event: Pick<MouseEvent, "button" | "currentTarget" | "preventDefault">) {
      if (event.button !== 0) return;
      const button = event.currentTarget as HTMLElement;
      const active = button.ownerDocument.activeElement as HTMLElement | null;
      const body = button.parentElement?.nextElementSibling;
      if (active && body?.contains(active)) event.preventDefault();
    },
    // A host can also collapse the panel while the editor has focus.
    // Never move focus away from an external control used to hide it.
    onBodyBlur(event: Pick<FocusEvent, "currentTarget" | "target" | "relatedTarget">) {
      const body = event.currentTarget as HTMLElement;
      if (!body.hidden || event.relatedTarget || !event.target) return;
      const button = body.previousElementSibling?.querySelector<HTMLElement>('[data-action="expand"]');
      restore = { anchor: button ?? body.ownerDocument.body, body, element: event.target as HTMLElement };
      button?.focus({ preventScroll: true });
    },
    afterExpand() {
      if (!restore) return;
      const { anchor, body, element } = restore;
      restore = undefined;
      if (anchor.ownerDocument.activeElement === anchor && body.contains(element))
        element.focus({ preventScroll: true });
    },
    divider(resize: Resize) {
      return {
        attrs: {
          role: "separator",
          "aria-label": resize.label,
          "aria-orientation": "vertical" as const,
          "aria-valuemin": resize.min,
          "aria-valuemax": resize.max,
          "aria-valuenow": resize.width,
          "aria-valuetext": resize.width + " px",
        },
        keydown(e: Key) {
          if (e.altKey || e.ctrlKey || e.metaKey) return;
          const step = direction(e.currentTarget as HTMLElement) * 16;
          const next = {
            ArrowLeft: resize.width - step, ArrowRight: resize.width + step,
            Home: resize.min, End: resize.max,
          }[e.key];
          if (typeof next !== "number") return;
          e.preventDefault();
          resize.request(next);
        },
        pointerdown(e: Pointer) {
          if (!e.isPrimary || e.button !== 0) return;
          const divider = e.currentTarget as HTMLElement;
          divider.setPointerCapture(e.pointerId);
          drag = {
            divider, id: e.pointerId, x: e.clientX, sign: direction(divider),
            width: divider.parentElement!.getBoundingClientRect().width,
          };
        },
        pointermove(e: Pointer) {
          if (drag?.divider === e.currentTarget && drag.id === e.pointerId)
            resize.request(drag.width + drag.sign * (e.clientX - drag.x));
        },
        finish,
      };
    },
  };
}
