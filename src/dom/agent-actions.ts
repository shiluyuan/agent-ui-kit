import { action, html } from "../workspace/data.js";
import {
  mountDataWorkspace,
  type WorkspaceOptions,
} from "../workspace/index.js";

export interface AgentSurface {
  surfaceId: string;
  revision: number;
  type: string;
  version: number;
  data: unknown;
}
export interface SurfaceRenderer {
  validate: (value: unknown) => boolean;
  mount: (
    root: HTMLElement,
    value: unknown,
    signal: AbortSignal,
  ) => void | (() => void);
}
export function createSurfaceRegistry(
  allowed: (type: string, version: number) => boolean,
) {
  const registry = new Map<string, SurfaceRenderer>();
  const active = new Map<
    string,
    { root: HTMLElement; close: () => void; name: string }
  >();
  const revisions = new Map<string, number>();
  const key = (type: string, v: number) => {
    if (
      !/^[a-z][a-z0-9.-]{0,95}$/i.test(type) ||
      !Number.isSafeInteger(v) ||
      v < 1
    )
      throw TypeError("Invalid component");
    return type + "@" + v;
  };
  function remove(id: string) {
    const prev = active.get(id);
    active.delete(id);
    prev?.close();
  }
  function newer(id: string, rev: number) {
    if (
      typeof id !== "string" ||
      !id.trim() ||
      id.length > 512 ||
      !Number.isSafeInteger(rev) ||
      rev < 1
    )
      throw TypeError("Invalid surface");
    return rev > (revisions.get(id) ?? 0);
  }
  return {
    register(type: string, version: number, renderer: SurfaceRenderer) {
      const name = key(type, version);
      if (registry.has(name)) throw Error("Component already registered");
      registry.set(name, renderer);
      return () => {
        if (registry.get(name) !== renderer) return;
        registry.delete(name);
        for (const [id, v] of active) if (v.name === name) remove(id);
      };
    },
    render(root: HTMLElement, frame: AgentSurface) {
      const { surfaceId: id, revision: rev, type, version } = frame;
      if (!newer(id, rev)) return "stale";
      const name = key(type, version),
        renderer =
          allowed(type, version) === true ? registry.get(name) : undefined;
      const controller = new AbortController(),
        slot = root.ownerDocument.createElement("div");
      let cleanup: void | (() => void);
      try {
        if (renderer) {
          const value = structuredClone(frame.data);
          if (renderer.validate(value) !== true)
            throw Error("Invalid component data");
          cleanup = renderer.mount(slot, value, controller.signal);
        } else html(slot, "small", "当前应用未启用该组件");
      } catch (error) {
        controller.abort();
        throw error;
      }
      remove(id);
      root.append(slot);
      active.set(id, {
        name,
        root,
        close() {
          controller.abort();
          slot.remove();
          cleanup?.();
        },
      });
      revisions.set(id, rev);
      return renderer ? "rendered" : "fallback";
    },
    delete(id: string, revision: number) {
      if (newer(id, revision)) {
        remove(id);
        revisions.set(id, revision);
      }
    },
    dispose() {
      for (const id of active.keys()) remove(id);
      registry.clear();
      revisions.clear();
    },
  };
}

export type ActionField =
  | {
      id: string;
      kind: "text" | "date" | "edit";
      prompt: string;
      value?: string;
    }
  | {
      id: string;
      kind: "single" | "multiple" | "object";
      prompt: string;
      options: readonly { label: string; value: string }[];
      value?: string | readonly string[];
    };
export interface ActionForm {
  title: string;
  fields: readonly ActionField[];
  expiresAt?: string;
  submitLabel?: string;
  onAnswer: (
    values: Record<string, string | string[]> | null,
    signal: AbortSignal,
  ) => Promise<void>;
}
/** Field descriptors come from a trusted adapter. Never compile expressions,
 * inject HTML or follow URLs provided by the model. */
export function mountActionForm(root: HTMLElement, form: ActionForm) {
  const ctrl = new AbortController(),
    fields = form.fields;
  const ids = new Set<string>();
  if (fields.length > 24) throw Error("Too many fields");
  const panel = root.ownerDocument.createElement("form");
  panel.className = "auk-action-form";
  html(panel, "strong", form.title);
  const read = fields.map((f) => {
    if (
      !/^[A-Za-z][\w-]{0,63}$/.test(f.id) ||
      Object.hasOwn(Object.prototype, f.id) ||
      ids.has(f.id)
    )
      throw Error("Invalid field identity");
    ids.add(f.id);
    const label = html(panel, "label");
    html(label, "span", f.prompt);
    if ("options" in f) {
      if (
        !f.options.length ||
        f.options.length > 500 ||
        new Set(f.options.map((o) => o.value)).size !== f.options.length
      )
        throw TypeError("Invalid choices");
      const el = html(label, "select");
      el.multiple = f.kind === "multiple";
      el.required = true;
      if (!el.multiple) html(el, "option", "请选择").value = "";
      for (const o of f.options) {
        const option = html(el, "option", o.label);
        option.value = o.value;
        option.selected =
          typeof f.value === "string"
            ? f.value === o.value
            : !!f.value?.includes(o.value);
      }
      return () =>
        [
          f.id,
          el.multiple
            ? Array.from(el.selectedOptions, (o) => o.value)
            : el.value,
        ] as const;
    }
    const el =
      f.kind === "edit" ? html(label, "textarea") : html(label, "input");
    if (f.kind === "date") el.setAttribute("type", "date");
    el.maxLength = f.kind === "edit" ? 16000 : 2000;
    el.required = true;
    el.value = f.value ?? "";
    return () => [f.id, el.value] as const;
  });
  const controls = html(panel, "div"),
    status = html(controls, "span");
  status.setAttribute("role", "status");
  const cancel = action(controls, "取消", () => void submit(null));
  const send = html(controls, "button", form.submitLabel ?? "确认");
  send.type = "submit";
  let busy = false,
    timer: ReturnType<typeof setTimeout> | undefined;
  const inputs = Array.from(
    panel.querySelectorAll<
      HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
    >("input,textarea,select"),
  );
  function expired() {
    if (form.expiresAt === undefined) return false;
    const remaining = Date.parse(form.expiresAt) - Date.now();
    if (!(remaining > 0)) {
      send.disabled = true;
      status.textContent = "请求已过期";
      return true;
    }
    clearTimeout(timer);
    timer = setTimeout(expired, Math.min(remaining, 2147483647));
    return false;
  }
  async function submit(answer: Record<string, string | string[]> | null) {
    if (busy || ctrl.signal.aborted || (answer !== null && expired())) return;
    busy = true;
    for (const el of [...inputs, send, cancel]) el.disabled = true;
    status.textContent = "正在提交…";
    try {
      await form.onAnswer(answer, ctrl.signal);
      clearTimeout(timer);
      status.textContent = answer ? "已提交" : "已取消";
    } catch {
      if (ctrl.signal.aborted) return;
      busy = false;
      for (const el of [...inputs, send, cancel]) el.disabled = false;
      status.textContent = "提交失败，请重试";
      expired();
    }
  }
  panel.onsubmit = (e) => {
    e.preventDefault();
    if (panel.reportValidity())
      void submit(Object.fromEntries(read.map((fn) => fn())));
  };
  expired();
  root.append(panel);
  return () => {
    clearTimeout(timer);
    ctrl.abort();
    panel.remove();
  };
}

/** Resolve media only through the application's authorized file service. */
export async function mountToolResult(
  root: HTMLElement,
  content: unknown,
  options: {
    resolve: (
      part: Readonly<Record<string, unknown>>,
      signal: AbortSignal,
    ) => Promise<NonNullable<WorkspaceOptions["files"]>[number] | undefined>;
    signal: AbortSignal;
    pdf?: WorkspaceOptions["pdf"];
  },
) {
  const { signal } = options;
  signal.throwIfAborted();
  const box = html(root, "div"),
    cleanups: Array<() => void> = [];
  const clear = () => {
    for (const fn of cleanups.splice(0)) fn();
    box.remove();
    signal.removeEventListener("abort", clear);
  };
  signal.addEventListener("abort", clear, { once: true });
  try {
    for (const part of Array.isArray(content) ? content : [content]) {
      if (
        typeof part === "string" ||
        (part?.type === "text" && typeof part.text === "string")
      ) {
        html(box, "p", typeof part === "string" ? part : part.text);
        continue;
      }
      if (
        !part ||
        !["image", "audio", "video", "document"].includes(part.type)
      ) {
        html(box, "small", "暂不支持此内容");
        continue;
      }
      const file = await options.resolve(structuredClone(part), signal);
      signal.throwIfAborted();
      if (!file) {
        html(box, "small", "资源不可用");
        continue;
      }
      if (part.type === "audio" || part.type === "video") {
        if (!file.content.type.startsWith(part.type + "/"))
          throw Error("Unexpected media");
        const el =
          part.type === "audio" ? html(box, "audio") : html(box, "video");
        const url = URL.createObjectURL(file.content);
        el.controls = true;
        el.preload = "metadata";
        el.src = url;
        el.style.maxWidth = "100%";
        el.setAttribute("aria-label", file.name);
        cleanups.push(() => {
          el.pause();
          el.removeAttribute("src");
          el.load();
          URL.revokeObjectURL(url);
        });
      } else
        cleanups.push(
          mountDataWorkspace(html(box, "div"), {
            files: [file],
            pdf: options.pdf,
          }),
        );
    }
    return clear;
  } catch (e) {
    clear();
    throw e;
  }
}
