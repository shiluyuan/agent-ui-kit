export interface RunRecovery {
  kind: "ready" | "limited" | "unavailable" | "uncertain" | "blocked";
  retryable: boolean;
  remainingMs: number;
  attempt: number;
  revision: number;
  status?: number | null;
}
/** No automatic submission. A lost response needs separate confirmation. */
export function mountRunRecovery(
  root: HTMLElement,
  state: RunRecovery,
  submit: (request: {
    revision: number;
    confirmUncertain: boolean;
  }) => Promise<void>,
) {
  const doc = root.ownerDocument,
    panel = doc.createElement("section"),
    desc = doc.createElement("span"),
    label = doc.createElement("label"),
    confirm = doc.createElement("input"),
    button = doc.createElement("button"),
    note = doc.createElement("span");
  panel.className = "auk-recovery";
  panel.setAttribute("role", "group");
  panel.setAttribute("aria-label", "恢复执行");
  const uncertain = state.kind === "uncertain",
    ready = state.kind === "ready",
    permitted = ready || state.retryable;
  desc.textContent =
    {
      ready: "上次已保存进度，可以继续。",
      limited: "模型服务限流",
      unavailable: "模型服务暂不可用",
      blocked: "请核对模型配置或权限。",
      uncertain: "模型结果未确认，请先核对服务端记录。",
    }[state.kind] +
    (state.status ? " · HTTP " + state.status : "") +
    (!permitted && state.kind !== "blocked" ? " · 已达到重试上限" : "");
  confirm.type = "checkbox";
  label.append(confirm, "已核对，允许重新请求模型，可能再次计费");
  label.hidden = !uncertain || !permitted;
  button.type = "button";
  button.hidden = !permitted;
  note.setAttribute("role", "status");
  panel.append(desc, label, button, note);
  root.replaceChildren(panel);
  const deadline = performance.now() + Math.max(0, state.remainingMs);
  let busy = false,
    disposed = false,
    timer: ReturnType<typeof setTimeout> | undefined;
  function tick() {
    clearTimeout(timer);
    const seconds = Math.ceil((deadline - performance.now()) / 1000);
    button.disabled = busy || seconds > 0 || (uncertain && !confirm.checked);
    button.textContent = busy
      ? "正在恢复…"
      : seconds > 0
        ? "等待 " + seconds + " 秒"
        : ready
          ? "继续执行"
          : "重试本轮";
    if (!disposed && seconds > 0 && permitted) timer = setTimeout(tick, 250);
  }
  confirm.onchange = tick;
  button.onclick = async () => {
    if (disposed || busy || button.disabled) return;
    busy = true;
    confirm.disabled = true;
    note.textContent = "";
    tick();
    try {
      await submit({
        revision: state.revision,
        confirmUncertain: uncertain && confirm.checked,
      });
    } catch {
      if (!disposed) note.textContent = "恢复未确认，请刷新查看最新进度。";
    } finally {
      if (!disposed) {
        busy = false;
        confirm.disabled = false;
        tick();
      }
    }
  };
  tick();
  return () => {
    disposed = true;
    clearTimeout(timer);
    panel.remove();
  };
}
