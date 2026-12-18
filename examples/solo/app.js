import {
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
async function api(op, value = {}) {
  const res = await fetch("/" + op, {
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
        components: ["chart", "table"],
      }),
      chart: "bar",
      data: {
        columns: ["渠道", "受理工单量"],
        rows: data.values.map((v, i) => [["在线", "电话", "邮件"][i], v]),
      },
    }),
});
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
  $("usage").replaceChildren();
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
      if (view.result)
        surfaces.render($("result"), {
          surfaceId: "report",
          type: "report",
          revision: ++revision,
          version: 1,
          data: view.result,
        });
    }
    if (entry.kind === "usage") {
      const p = document.createElement("pre");
      p.textContent = stringify({ runId: entry.runId, ...entry.value });
      $("usage").append(p);
    }
  }
  if (!$("usage").childElementCount) $("usage").textContent = "暂无模型用量";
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
function render(view) {
  dispose?.();
  const features = discoverAgent(view.capabilities);
  $("model").textContent =
    view.model === "fixture" ? "本地模拟" : view.model + " · OpenCode Go";
  $("question").textContent = view.question;
  show(view);
  $("start").disabled = false;
  $("replay").disabled = !view.events.length;
  const job = view.pending[0];
  if (job && features.visible("frontendTools")) {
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
        working = true;
        try {
          if (data) await shared.update(data);
          status("正在回传选择结果…");
          const updated = await api("answer", {
            id: job.id,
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
        }
      },
    });
  } else
    status(
      view.finished
        ? view.result
          ? "已完成 · 2 轮 · 1 次工具调用"
          : "已取消"
        : "选择日期后，由同一个助手继续回答。",
    );
  $("replay").onclick = async () => {
    if (working) return;
    working = true;
    $("replay").disabled = true;
    $("recover").disabled = true;
    try {
      for (let i = 0; i <= view.events.length; i++) {
        show(view, i);
        await new Promise((ok) => setTimeout(ok, 140));
      }
    } finally {
      working = false;
      $("replay").disabled = false;
      $("recover").disabled = false;
    }
  };
}
async function load(start = false) {
  if (working) return;
  working = true;
  $("start").disabled = true;
  try {
    if (start) status("正在请求工具…");
    await shared.refresh();
    render(await api(start ? "start" : "view"));
  } catch (e) {
    status(e.message);
  } finally {
    working = false;
  }
}
$("start").onclick = () => load(true);
$("sync").onclick = () => load();
$("recover").onclick = () => {
  if (!working) location.reload();
};
for (const b of document.querySelectorAll("[data-tab]"))
  b.onclick = () => {
    for (const tab of document.querySelectorAll("[data-tab]")) {
      tab.setAttribute("aria-pressed", String(tab === b));
      $(tab.dataset.tab).hidden = tab !== b;
    }
  };
void load();
