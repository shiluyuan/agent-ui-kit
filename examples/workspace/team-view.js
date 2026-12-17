import { canSend, status } from "./team.js";

// Both bindings use the same controls. Thread owns a single Kit subscription.
export function teamView(h, Thread, team) {
  const { room, backend } = team;
  if (!room)
    return h("p", { class: "team-load", role: "status" }, [
      team.offline ? "暂时无法连接，正在重试…" : "正在读取讨论…",
    ]);
  const button = (text, onClick, extra = {}) =>
    h("button", { type: "button", onClick, ...extra }, [text]);
  const count = room.lanes.filter((l) => l.selected).length;
  const laneView = (lane) => {
    const { name, sessionId, active, connection, latest } = lane;
    return h(
      "article",
      {
        key: sessionId,
        class: "team-lane",
        "data-member": lane.id,
        "data-active": active ? "true" : "false",
        "aria-label": name,
      },
      [
        h("header", {}, [
          h("span", { class: "team-glyph", "aria-hidden": "true" }, [
            lane.glyph,
          ]),
          h("div", {}, [h("strong", {}, [name]), h("small", {}, [lane.focus])]),
          h("span", { class: "team-status", role: "status" }, [status(lane)]),
          active &&
            button("停止", () => team.stop(lane), {
              "aria-label": "停止" + name,
              disabled: lane.stopping,
            }),
        ]),
        h("div", { class: "team-body" }, [
          !latest &&
            connection === "connected" &&
            !lane.sending &&
            h("div", { class: "team-placeholder" }, [
              h("span", { "aria-hidden": "true" }, [lane.glyph]),
              h("p", {}, ["等待分配给" + name + "的消息"]),
            ]),
          h(Thread, { key: sessionId, sessionId, name, report: team.report }),
        ]),
        lane.error &&
          h("div", { class: "team-alert", role: "alert" }, [
            h("span", {}, [lane.error]),
            lane.retry && h("q", {}, [lane.retry.input]),
            lane.retry &&
              button("重试", () => team.retry(lane), {
                "aria-label": "重试" + name,
                disabled: Boolean(active || connection !== "connected"),
              }),
            button("关闭", () => team.dismiss(lane), {
              "aria-label": "关闭" + name + "提示",
            }),
          ]),
      ],
    );
  };
  const submit = (event) => {
    event.preventDefault();
    team.send();
  };
  return h("main", { class: "team-board" }, [
    h("header", { class: "team-bar" }, [
      h("h1", {}, ["并行讨论"]),
      h(
        "select",
        {
          "aria-label": "讨论记录",
          value: room.id,
          onChange: (event) => {
            const target = team.rooms.find((r) => r.id === event.target.value);
            if (target && target !== room) team.choose(target);
          },
        },
        team.rooms.map((r, i) =>
          h("option", { key: r.id, value: r.id }, [
            team.rooms.length - i + " · " + (r.title || "新讨论"),
          ]),
        ),
      ),
      button("＋ 新讨论", team.add),
      h("small", { class: "team-backend" }, [
        backend === "echo" ? "本地回显 · 不调用模型" : backend,
      ]),
    ]),
    h("div", { class: "team-grid" }, room.lanes.map(laneView)),
    h("form", { class: "team-form", onSubmit: submit }, [
      h("div", { class: "team-picks" }, [
        h("span", {}, ["发送给"]),
        ...room.lanes.map((l) =>
          h("label", { key: l.id, "data-member": l.id }, [
            h("input", {
              type: "checkbox",
              checked: l.selected,
              onChange: () => team.toggle(l),
            }),
            l.name,
          ]),
        ),
        h("small", {}, [
          backend === "echo"
            ? "各成员独立回显，历史互不共享"
            : "将分别发起 " + count + " 次模型请求，历史互不共享",
        ]),
      ]),
      h("div", { class: "team-input" }, [
        h("textarea", {
          key: room.id,
          "aria-label": "发给成员",
          rows: 2,
          maxlength: 4000,
          value: room.draft,
          placeholder: "输入一个问题，比较各成员的回答…",
          onInput: (e) => team.edit(e.target.value),
          onCompositionstart: () => team.compose(true),
          onCompositionend: () => team.compose(false),
          onKeydown: (e) => {
            if (
              e.key === "Enter" &&
              !e.shiftKey &&
              !e.isComposing &&
              e.keyCode !== 229 &&
              !room.composing
            )
              submit(e);
          },
        }),
        h("button", { type: "submit", disabled: !canSend(room) }, [
          "发送 · " + count,
        ]),
      ]),
    ]),
  ]);
}
