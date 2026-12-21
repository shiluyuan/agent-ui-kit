import {
  mountRunRecovery,
  mountArtifactSet,
  agentDiagnostics,
  mountArtifactEditor,
  replayEvents,
  createSharedAgentState,
  AgentStateConflict,
  createSurfaceRegistry,
  mountDataWorkspace,
  mountActionForm,
  discoverAgent,
  createAgentDesign,
} from "@shiluyuan/agent-ui-kit/core";
const $ = (id) => document.getElementById(id);
const status = (text) => ($("status").textContent = text);
const stringify = (v) => JSON.stringify(v, null, 2);
async function api(op, value = {}, signal) {
  const res = await fetch("/" + op, {
    signal,
    method: "POST",
    headers: {
      "X-Demo-Token": document.querySelector('meta[name="demo"]').content,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(value),
  });
  const data = await res.json();
  if (!res.ok)
    throw res.status === 409
      ? new AgentStateConflict(data.error)
      : Error(data.error);
  return data;
}
const shared = createSharedAgentState({
  load: async () => (await api("view")).state,
  save: (version, value) => api("state", { version, value }),
});
shared.subscribe(
  (v) => stringify(v),
  (v) => ($("json").textContent = v),
);
const surfaces = createSurfaceRegistry(
  (type, version) => type === "report" && version === 1,
);
surfaces.register("report", 1, {
  validate: (d) =>
    Array.isArray(d.values) &&
    d.values.length === 3 &&
    d.values.every(Number.isFinite),
  mount: (root, data) =>
    mountDataWorkspace(root, {
      design: createAgentDesign("workbench", {
        components:
          data.presentation && data.presentation !== "both"
            ? [data.presentation]
            : ["chart", "table"],
      }),
      chart: "bar",
      data: {
        columns: ["渠道", "受理工单量"],
        rows: data.values.map((v, i) => [["在线", "电话", "邮件"][i], v]),
      },
    }),
});
let unmount,
  editing = false,
  latest;
const time = (ms) =>
  ms == null
    ? "—"
    : ms < 1
      ? "< 1 ms"
      : ms < 1000
        ? Math.round(ms) + " ms"
        : (ms / 1000).toFixed(2) + " 秒";
function guard() {
  const busy = working || editing || !!latest?.working;
  for (const id of [
    "replay",
    "sync",
    "recover",
    "remember",
    "forget",
    "presentation",
    "enabled",
    "start",
  ])
    $(id).disabled = busy || !latest;
  if (!latest) return;
  $("replay").disabled ||= !latest.events.length;
  $("enabled").disabled ||= latest.started;
  $("start").disabled ||= latest.started || !$("enabled").checked;
  $("forget").disabled ||= !latest.preferences.value.presentation;
  $("files").inert = busy && editing !== "files";
  $("answer").inert = busy && editing !== "answer";
  $("action").inert = !!editing;
  $("settings").inert = busy;
  $("recovery").inert = busy;
}
function progress(text = "") {
  $("progress").hidden = !text;
  $("progress").textContent = text;
}
function diagnostics(state, view, live) {
  const info = agentDiagnostics(state, live ? view.timings : {});
  $("metrics").replaceChildren();
  function row(title, value) {
    const dt = document.createElement("dt"),
      dd = document.createElement("dd");
    dt.textContent = title;
    dd.textContent = value;
    $("metrics").append(dt, dd);
  }
  info.timings.modelMs.forEach((v, i) =>
    row("模型请求 · 第 " + (i + 1) + " 轮", time(v)),
  );
  if (info.timings.userWaitMs != null)
    row("等待用户确认", time(info.timings.userWaitMs));
  if (info.timings.toolMs != null) row("工具处理", time(info.timings.toolMs));
  $("export").disabled = !live || !info.sequence;
  $("export").onclick = () => {
    const a = document.createElement("a");
    a.download = "agent-diagnostics.json";
    const url = URL.createObjectURL(
      new Blob([stringify(info)], { type: "application/json" }),
    );
    a.href = url;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
}
let dispose,
  working = false,
  revision = 0;
function show(view, at = view.events.length) {
  const events = view.events.slice(0, at),
    state = replayEvents("demo", events);
  const live = at === view.events.length;
  $("count").textContent = at + " / " + view.events.length + " 条事件";
  $("trace").replaceChildren();
  $("answer").textContent = "";
  unmount?.();
  unmount = undefined;
  $("tokens").replaceChildren();
  diagnostics(state, view, live);
  surfaces.delete("report", ++revision);
  for (const entry of state.entries.values()) {
    if (entry.kind === "tool") {
      const row = document.createElement("details"),
        label = document.createElement("summary"),
        details = document.createElement("pre");
      label.textContent =
        "选择统计日期　select_period　·　" +
        ({ ready: "等待操作", succeeded: "已完成", cancelled: "已取消" }[
          entry.status
        ] ?? "准备中");
      if (
        view.timings.toolMs != null &&
        ["succeeded", "cancelled"].includes(entry.status)
      )
        label.textContent +=
          "　·　处理 " +
          time(view.timings.toolMs) +
          "　·　等待确认 " +
          time(view.timings.userWaitMs);
      details.textContent = stringify({
        input: entry.input,
        output: entry.output,
      });
      row.append(label, details);
      $("trace").append(row);
    }
    if (entry.kind === "message" && entry.role === "assistant") {
      $("answer").textContent = view.result
        ? view.result.date + " 共受理 " + entry.text + " 件工单。"
        : entry.text;
      if (live && view.history?.length) {
        unmount = mountArtifactEditor($("answer"), {
          title: "",
          history: view.history,
          onEditing(value) {
            editing = value ? "answer" : false;
            guard();
          },
          async save(change, signal) {
            const receipt = await api("revise", change, signal);
            if (!signal.aborted) view.history = receipt.history;
            return receipt;
          },
        });
      }
      if (view.result)
        surfaces.render($("result"), {
          surfaceId: "report",
          type: "report",
          revision: ++revision,
          version: 1,
          data: {
            ...view.result,
            presentation: view.preferences.value.presentation,
          },
        });
    }
    if (entry.kind === "usage") {
      const p = document.createElement("pre");
      p.textContent = stringify({ runId: entry.runId, ...entry.value });
      const usage = document.createElement("details"),
        label = document.createElement("summary");
      label.textContent =
        "第 " +
        ($("tokens").childElementCount + 1) +
        " 轮　" +
        (entry.value.counts.total ?? "—") +
        " tokens";
      const sizes = document.createElement("small");
      sizes.textContent =
        "输入 " +
        (entry.value.counts.input ?? "—") +
        "　输出 " +
        (entry.value.counts.output ?? "—");
      label.append(sizes);
      usage.append(label, p);
      $("tokens").append(usage);
    }
  }
  if (!$("tokens").childElementCount) $("tokens").textContent = "暂无模型用量";
  $("action").hidden = !live;
  $("start").hidden = !!view.events.length;
  $("log").replaceChildren();
  $("detail").hidden = true;
  for (const e of events) {
    const li = document.createElement("li"),
      b = document.createElement("button");
    b.dataset.index = String(e.sequence).padStart(2, "0");
    b.textContent = e.type;
    b.onclick = () => {
      for (const el of $("log").querySelectorAll("button"))
        el.setAttribute("aria-pressed", String(el === b));
      $("detail").hidden = false;
      $("detail").textContent = stringify(e);
    };
    li.append(b);
    $("log").append(li);
  }
}
let closeRecovery, closeFiles, correction;
function displayMemory(view) {
  $("memory-mode").textContent =
    (view.durable ? "本机保存，跨会话检索。" : "重启后清除。") +
    "只在本机提示，演练不向模型发送约定。";
  $("memory-list").replaceChildren();
  for (const row of view.memory.items) {
    const line = document.createElement("div"),
      title = document.createElement("b"),
      body = document.createElement("p");
    title.textContent = row.id;
    body.textContent = row.content;
    line.append(title, body);
    for (const action of ["correct", "forget"]) {
      const b = document.createElement("button");
      b.textContent = action === "correct" ? "修改" : "忘记";
      b.onclick = () => {
        if (action === "forget") {
          void remember({ action, key: row.id });
          return;
        }
        correction = { id: row.id, revision: latest.memory.revision };
        $("memo-key").value = row.id;
        $("memo-key").disabled = true;
        $("memo-body").value = row.content;
        $("memo-body").focus();
        $("memo-save").textContent = "确认修改";
        $("memo-cancel").hidden = false;
      };
      line.append(b);
    }
    $("memory-list").append(line);
  }
  $("recalled").hidden = !view.recalled.length;
  $("recalled").textContent =
    "本轮相关约定　" + view.recalled.map((m) => m.content).join(" · ");
}
function resetMemory() {
  correction = undefined;
  $("memo-key").disabled = false;
  $("memo-key").value = $("memo-body").value = "";
  $("memo-save").textContent = "记住";
  $("memo-cancel").hidden = true;
}
async function remember(change) {
  if (editing || working) return;
  working = true;
  guard();
  try {
    const data = await api("memory", {
      revision:
        change.action === "correct"
          ? correction.revision
          : latest.memory.revision,
      change,
    });
    Object.assign(latest, data);
    resetMemory();
    displayMemory(latest);
    $("memo-status").textContent =
      change.action === "forget" ? "已忘记" : "已保存";
  } catch (e) {
    $("memo-status").textContent =
      e instanceof AgentStateConflict
        ? "已有同名约定或版本已变化，请刷新核对后再修改。"
        : "请输入名称和约定内容。";
  } finally {
    working = false;
    guard();
  }
}
$("memo-cancel").onclick = resetMemory;
$("memo-save").onclick = () =>
  remember({
    action: correction ? "correct" : "remember",
    key: $("memo-key").value,
    content: $("memo-body").value,
  });
function render(view) {
  dispose?.();
  dispose = undefined;
  latest = view;
  closeRecovery?.();
  closeFiles?.();
  displayMemory(view);
  const files = view.files.filter((f) => f.id !== view.primary);
  $("files").hidden = !files.length;
  if (files.length)
    closeFiles = mountArtifactSet($("files"), {
      files,
      read: async (id, signal) => (await api("file", { id }, signal)).history,
      save: (documentId, change, signal) =>
        api("revise", { documentId, ...change }, signal),
      onEditing: (value) => {
        editing = value ? "files" : false;
        guard();
      },
    });
  if (view.recovery)
    closeRecovery = mountRunRecovery(
      $("recovery"),
      view.recovery,
      async ({ revision, confirmUncertain }) => {
        if (working || editing) return;
        working = true;
        guard();
        progress("正在接续已保存的进度…");
        try {
          render(
            await api("retry", {
              stage: view.recovery.stage,
              attempt: revision,
              confirmUncertain,
            }),
          );
        } catch {
          render(await api("view"));
        } finally {
          working = false;
          progress();
          guard();
        }
      },
    );
  if (view.working) {
    progress("恢复运行状态…");
    setTimeout(() => {
      if (latest === view) void load();
    }, 600);
  }
  const ready = view.catalog.items[0].state === "ready";
  $("enabled").checked = ready;
  $("policy").textContent = view.started
    ? "演练已开始，本轮工具已锁定。"
    : ready
      ? "由宿主校验，开始演练后锁定。"
      : "请启用工具后再开始演练。";
  $("presentation").value = view.preferences.value.presentation ?? "both";
  $("persistence").textContent = view.persistent
    ? "仅将显示偏好写入本机数据库。"
    : "显示偏好仅在本次服务运行期间保留。";
  guard();
  const features = discoverAgent(view.capabilities);
  $("model").textContent =
    view.model === "fixture" ? "本地模拟" : view.model + " · OpenCode Go";
  $("question").textContent = view.question;
  show(view);

  const job = view.pending[0];
  if (job && !view.working && features.visible("frontendTools")) {
    status("第 1 轮已完成，等待选择日期。");
    const snapshot = shared.snapshot();
    dispose = mountActionForm($("action"), {
      title: "请选择统计日期",
      fields: [
        {
          id: "date",
          prompt: "受理日期",
          kind: "date",
          value: snapshot.draft?.value.date ?? snapshot.head.value.date,
        },
      ],
      submitLabel: "确认并继续",
      async onAnswer(data) {
        if (working || editing) throw Error("请稍候");
        working = true;
        guard();
        progress(data ? "正在汇总三个渠道的工单…" : "正在取消…");
        try {
          if (data) await shared.update(data);
          status("正在回传选择结果…");
          const updated = await api("answer", {
            id: job.id,
            revision: view.catalog.revision,
            status: data ? "resolved" : "cancelled",
            date: data?.date,
            version: shared.snapshot().head.version,
          });
          render(updated);
        } catch (e) {
          status(
            e instanceof AgentStateConflict
              ? "共享状态已变更。已保留你的选择，请核对后重新提交。"
              : e.message,
          );
          throw e;
        } finally {
          working = false;
          progress();
          guard();
        }
      },
    });
  } else
    status(
      view.finished
        ? view.result
          ? "已完成 · 2 轮 · 1 次工具调用"
          : "已取消"
        : view.working
          ? "处理中，稍后刷新状态。"
          : view.started
            ? view.recovery?.stage === "two"
              ? "已保存工具结果，恢复时不重复调用工具。"
              : "首轮尚未完成。"
            : ready
              ? "选择日期后，由同一个助手继续回答。"
              : "日期工具已停用，请在能力中开启。",
    );
  $("replay").onclick = async () => {
    if (working || editing) return;
    working = true;
    guard();
    progress("回放已记录事件…");
    try {
      for (let i = 0; i <= view.events.length; i++) {
        show(view, i);
        await new Promise((ok) => setTimeout(ok, 140));
      }
    } finally {
      working = false;
      progress();
      guard();
    }
  };
}
async function load(start = false) {
  if (working || editing) return;
  working = true;
  guard();
  try {
    if (start) progress("正在请求日期工具…");
    await shared.refresh();
    render(
      await api(
        start ? "start" : "view",
        start ? { revision: latest.catalog.revision } : {},
      ),
    );
  } catch (e) {
    if (start)
      try {
        render(await api("view"));
      } catch {}
    status(e.message);
    if (latest?.working) latest = { ...latest, working: false };
  } finally {
    working = false;
    if (!latest?.working) progress();
    guard();
  }
}
$("start").onclick = () => load(true);
$("sync").onclick = () => load();
$("recover").onclick = () => {
  if (!working && !editing) location.reload();
};
for (const b of document.querySelectorAll("[data-tab]"))
  b.onclick = () => {
    for (const tab of document.querySelectorAll("[data-tab]")) {
      tab.setAttribute("aria-pressed", String(tab === b));
      $(tab.dataset.tab).hidden = tab !== b;
    }
  };
async function configure(op, change) {
  if (!latest || working || editing) return;
  working = true;
  guard();
  $("feedback").textContent = "";
  try {
    const v = await api(op, change);
    if (latest.pending.length && v.pending.length) {
      latest.preferences = v.preferences;
      $("presentation").value = v.preferences.value.presentation ?? "both";
    } else render(v);
    $("feedback").textContent = "已更新";
  } catch (err) {
    $("enabled").checked = latest.catalog.items[0].state === "ready";
    $("feedback").textContent = err.message;
  } finally {
    working = false;
    guard();
  }
}
$("enabled").onchange = () =>
  configure("configure", {
    enabled: $("enabled").checked,
    revision: latest.catalog.revision,
  });
$("remember").onclick = () =>
  configure("preferences", {
    revision: latest.preferences.revision,
    value: { presentation: $("presentation").value },
  });
$("forget").onclick = () =>
  configure("preferences", {
    revision: latest.preferences.revision,
    value: {},
  });
guard();
void load();
