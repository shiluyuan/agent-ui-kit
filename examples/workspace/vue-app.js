import { design } from "../design.js";
import {
  computed,
  createApp,
  defineComponent,
  h,
  onBeforeUnmount,
  onMounted,
  reactive,
  ref,
  shallowRef,
  watch,
} from "vue";
import {
  AgentPanel,
  AgentUI,
  useConversation,
} from "@shiluyuan/agent-ui-kit/vue";
import { Conversation, cardLabels } from "./vue-conversation.js";
import { isClosed } from "@shiluyuan/agent-ui-kit/core";
import { eventSource, post } from "./transport.js";
import "@shiluyuan/agent-ui-kit/styles.css";
import "./style.css";

const labels = {
  side: "移至侧栏",
  main: "切换到主对话",
  collapse: "收起对话",
  expand: "展开对话",
  resize: "侧栏宽度",
};
const presets = {
  compact: "极简",
  standard: "标准",
  detailed: "详细",
  professional: "专业",
};
// Key the subscription by session, but keep drafts in the parent. A late receipt
// can clear its own unchanged text even after an A → B → A switch.
const Session = defineComponent({
  props: [
    "id",
    "draft",
    "backend",
    "mode",
    "collapsed",
    "preset",
    "onPreset",
    "refresh",
  ],
  setup(props) {
    const { id, draft } = props;
    const live = useConversation({ sessionId: id, source: eventSource(id) });
    const active = computed(() =>
      [...live.value.state.runs.values()].find((run) => !isClosed(run.status)),
    );
    watch(() => active.value?.id, props.refresh);
    const pending = computed(
      () => draft.runId && !live.value.state.runs.has(draft.runId),
    );
    const locked = computed(
      () =>
        draft.busy || pending.value || live.value.connection !== "connected",
    );
    let composing = false;

    function keydown(event) {
      if (
        event.key !== "Enter" ||
        event.shiftKey ||
        composing ||
        event.isComposing ||
        event.keyCode === 229
      )
        return;
      event.preventDefault();
      if (!event.repeat) event.currentTarget.form.requestSubmit();
    }
    async function send(event) {
      event.preventDefault();
      const input = draft.text.trim();
      if (!input || composing || locked.value || active.value) return;
      const revision = draft.revision;
      if (draft.retry?.input !== input)
        draft.retry = {
          sessionId: id,
          input,
          clientRequestId: crypto.randomUUID(),
        };
      draft.busy = true;
      draft.error = "";
      try {
        const { runId } = await post("/run", draft.retry);
        draft.runId = runId;
        draft.retry = undefined;
        if (draft.revision === revision && !composing) draft.text = "";
      } catch {
        draft.error = "未确认送达，请核对记录。同一内容可安全重试。";
      } finally {
        draft.busy = false;
        props.refresh();
      }
    }
    async function stop() {
      if (draft.busy || !active.value) return;
      draft.busy = true;
      draft.error = "";
      try {
        await post("/cancel", { sessionId: id, runId: active.value.id });
      } catch {
        draft.error = "未确认停止，请核对当前状态。";
      } finally {
        draft.busy = false;
        props.refresh();
      }
    }
    return () => [
      h(
        Conversation,
        {
          class: "messages",
          live: live.value,
          assistant: props.backend === "echo" ? "本地回显" : props.backend,
          mode: props.mode,
          collapsed: props.collapsed,
          preset: props.preset,
        },
        {
          empty: () =>
            h("div", { class: "welcome" }, [
              h("h1", "开始一段新对话"),
              h(
                "p",
                props.backend === "echo"
                  ? "本地回显会原样返回输入，不调用外部模型。"
                  : "输入消息，或在侧栏中边记录边对话。",
              ),
            ]),
        },
      ),
      h("form", { class: "composer", onSubmit: send }, [
        draft.error && h("div", { role: "alert" }, draft.error),
        h("textarea", {
          rows: 2,
          maxlength: 4000,
          "aria-label": "消息",
          placeholder: active.value
            ? "可以先写下一条消息…"
            : "输入消息，按 Enter 发送…",
          value: draft.text,
          onInput(event) {
            draft.revision++;
            draft.text = event.currentTarget.value;
          },
          onCompositionstart() {
            draft.revision++;
            composing = true;
          },
          onCompositionend() {
            composing = false;
          },
          onKeydown: keydown,
        }),
        h("div", { class: "controls" }, [
          h(
            "select",
            {
              "aria-label": "过程展示",
              value: props.preset,
              onChange: (event) => props.onPreset(event.currentTarget.value),
            },
            Object.entries(presets).map(([value, text]) =>
              h("option", { value }, text),
            ),
          ),
          h(
            "small",
            { role: "status" },
            draft.busy
              ? "提交中…"
              : active.value || pending.value
                ? "执行中…"
                : [h("span", { class: "keyboard-tip" }, "Shift + Enter 换行")],
          ),
          active.value
            ? h(
                "button",
                { type: "button", disabled: draft.busy, onClick: stop },
                "停止",
              )
            : h(
                "button",
                {
                  type: "submit",
                  class: "auk-primary",
                  disabled: locked.value || !draft.text.trim(),
                },
                "发送 ↑",
              ),
        ]),
      ]),
    ];
  },
});

function useSessions() {
  const sessions = shallowRef([]);
  const current = ref(null);
  const backend = ref("");
  const offline = ref(false);
  const collapsed = ref(false);
  const drafts = new Map();
  let timer, controller;
  let disposed = false;

  function choose(id) {
    if (!drafts.has(id)) drafts.set(id, reactive({ text: "", revision: 0 }));
    collapsed.value = false;
    current.value = id;
    history.replaceState({ sessionId: id }, "");
  }
  function start() {
    const sessionId = crypto.randomUUID();
    const count = sessions.value.filter((s) => s.local).length;
    const title = count ? "新对话 " + (count + 1) : "新对话";
    sessions.value = [{ sessionId, local: true, title }, ...sessions.value];
    choose(sessionId);
  }
  async function refresh() {
    if (disposed) return;
    clearTimeout(timer);
    controller?.abort();
    controller = new AbortController();
    const { signal } = controller;
    try {
      const response = await fetch("/sessions", { signal });
      if (!response.ok) throw Error("会话列表暂不可用");
      const data = await response.json();
      if (signal.aborted) return;
      backend.value = data.backend;
      offline.value = false;
      const saved = new Set(data.sessions.map((s) => s.sessionId));
      const unsent = sessions.value.filter(
        (row) => row.local && !saved.has(row.sessionId),
      );
      sessions.value = [...unsent, ...data.sessions];
      if (!current.value) {
        const previous = history.state?.sessionId;
        if (saved.has(previous)) choose(previous);
        else if (data.sessions.length) choose(data.sessions[0].sessionId);
        else start();
      }
    } catch {
      if (!signal.aborted) offline.value = true;
    }
    if (!signal.aborted) timer = setTimeout(refresh, 5000);
  }
  onMounted(refresh);
  onBeforeUnmount(() => {
    disposed = true;
    controller?.abort();
    clearTimeout(timer);
  });
  return {
    sessions,
    current,
    backend,
    offline,
    collapsed,
    drafts,
    choose,
    start,
    refresh,
  };
}

createApp({
  setup() {
    const {
      sessions,
      current,
      backend,
      offline,
      collapsed,
      drafts,
      choose,
      start,
      refresh,
    } = useSessions();
    const mode = ref(location.search === "?mode=side" ? "side" : "main");
    const width = ref(430);
    const preset = ref("standard");
    function changeMode(next) {
      mode.value = next;
      history.replaceState(
        { sessionId: current.value },
        "",
        next === "main" ? "/" : "/?mode=side",
      );
    }
    function rail() {
      return h("aside", { class: "rail" }, [
        h("div", { class: "brand" }, [
          h("svg", { "aria-hidden": "true", viewBox: "0 0 32 32" }, [
            h("path", {
              d: "M5 12 16 5l11 7-11 7zM5 17l11 7 11-7M5 22l11 7 11-7",
            }),
          ]),
          "Agent Studio",
        ]),
        h(
          "button",
          {
            type: "button",
            class: "create",
            onClick: start,
            disabled: !backend.value,
          },
          [h("span", { "aria-hidden": "true" }, "＋"), " 新建会话"],
        ),
        h("small", "对话记录"),
        h(
          "nav",
          { "aria-label": "会话列表" },
          sessions.value.map(({ sessionId, title, active }) =>
            h(
              "button",
              {
                key: sessionId,
                type: "button",
                "aria-current": sessionId === current.value,
                title,
                onClick: () => choose(sessionId),
              },
              [
                h("i", {
                  class: active ? "active" : "",
                  "aria-hidden": "true",
                }),
                h("span", title || "新对话"),
              ],
            ),
          ),
        ),
        h(
          "small",
          { class: "backend", role: "status" },
          offline.value
            ? "正在重新连接…"
            : backend.value === "echo"
              ? "本地回显"
              : backend.value || "连接中…",
        ),
      ]);
    }
    function desk() {
      const id = current.value;
      const title = sessions.value.find((s) => s.sessionId === id)?.title;
      return h(
        "main",
        {
          class: "desk",
          "data-mode": mode.value,
          "data-collapsed": collapsed.value,
        },
        [
          h(
            "section",
            {
              class: "notes",
              hidden: mode.value === "main",
              "aria-label": "工作笔记",
            },
            [
              h("strong", "工作笔记"),
              h("small", "笔记只保留在当前页面，不会自动发送给助手。"),
              h("textarea", {
                "aria-label": "笔记正文",
                placeholder: "在这里整理思路，或粘贴助手的回复…",
              }),
            ],
          ),
          h(
            AgentPanel,
            {
              mode: mode.value,
              title: title || "新对话",
              labels,
              onModeChange: changeMode,
              sideWidth: width.value,
              onSideWidthChange: (next) => (width.value = next),
              collapsed: collapsed.value,
              onCollapsedChange:
                mode.value === "side"
                  ? (next) => (collapsed.value = next)
                  : undefined,
            },
            () =>
              id
                ? h(Session, {
                    key: id,
                    id,
                    draft: drafts.get(id),
                    backend: backend.value,
                    mode: mode.value,
                    collapsed: collapsed.value,
                    preset: preset.value,
                    onPreset: (next) => (preset.value = next),
                    refresh,
                  })
                : h(
                    "p",
                    { role: "status" },
                    offline.value ? "无法连接本地服务，正在重试…" : "读取会话…",
                  ),
          ),
        ],
      );
    }
    return () =>
      h(
        AgentUI,
        {
          class: "studio",
          labels: cardLabels,
          theme: "light",
          density: "compact",
          preset: preset.value,
          ...design?.ui,
        },
        () => [rail(), desk()],
      );
  },
}).mount("#root");
