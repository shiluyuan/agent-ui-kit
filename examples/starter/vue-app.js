import { design } from "../design.js";
import {
  computed,
  createApp,
  h,
  onMounted,
  onUnmounted,
  ref,
  shallowRef,
  watch,
  withDirectives,
} from "vue";
import {
  AgentUI,
  TypographyEditor,
  useTypography,
  SingleAgentBar,
  Message,
  ProcessTimeline,
  usePagedTimeline,
  vTimelineAnchor,
} from "@shiluyuan/agent-ui-kit/vue";
import { Markdown } from "@shiluyuan/agent-ui-kit/vue/markdown";
import {
  applyEvents,
  restoreCheckpoint,
  observeTypographyScroll,
} from "@shiluyuan/agent-ui-kit/core";
import "@shiluyuan/agent-ui-kit/styles.css";
import {
  consumeReply,
  post,
  scoped,
  requestFor,
  stopRun,
  snapshotReader,
  failureNote,
} from "./transport.js";
import { useEditor } from "./vue-editor.js";
import "./style.css";

// The starter stream only publishes public messages and run lifecycle events.
const History = {
  props: ["state", "assistant"],
  setup(props) {
    const { timeline, showEarlier } = usePagedTimeline(() => props.state, 60);
    return () =>
      withDirectives(
        h("div", { class: "auk-conversation" }, [
          timeline.value.hasEarlier &&
            h("button", { onClick: showEarlier }, "加载更早消息"),
          ...timeline.value.rows.map(({ key, entry, entries, runId }) => {
            if (design && entries)
              return h(ProcessTimeline, {
                key,
                process: {
                  ...design.process,
                  state: props.state,
                  runId,
                  entries,
                },
              });
            if (entry?.kind !== "message") return null;
            const assistant = entry.role === "assistant";
            return h(
              Message,
              { key, entry, label: assistant ? props.assistant : "你" },
              assistant ? () => h(Markdown, { text: entry.text }) : undefined,
            );
          }),
        ]),
        [[vTimelineAnchor, props.state.sessionId]],
      );
  },
};

// The editor can insert a quote without remounting the textarea. Capture the
// revision, not the text: retyping the same message is still a new draft.
function useDraft() {
  const text = ref("");
  const composing = ref(false);
  let revision = 0;
  function update(next) {
    revision++;
    text.value = next;
  }
  function captureClear() {
    const sent = revision;
    return () => {
      if (sent === revision && !composing.value) update("");
    };
  }
  const bindings = {
    onInput: (event) => update(event.currentTarget.value),
    onCompositionstart() {
      revision++;
      composing.value = true;
    },
    onCompositionend() {
      composing.value = false;
    },
    onKeydown(event) {
      if (
        event.key !== "Enter" ||
        event.shiftKey ||
        composing.value ||
        event.isComposing ||
        event.keyCode === 229
      )
        return;
      event.preventDefault();
      if (!event.repeat) event.currentTarget.form.requestSubmit();
    },
  };
  return { text, composing, update, captureClear, bindings };
}

createApp({
  setup() {
    const state = shallowRef();
    const engine = ref("");
    const single = shallowRef();
    const echo = computed(() => engine.value === "echo");
    const assistant = computed(() =>
      echo.value ? "本地回显" : engine.value || "连接中",
    );
    const controller = shallowRef();
    const busy = ref(false);
    const resetting = ref(false);
    const note = ref("");
    const area = ref();
    const transcript = ref();
    const draft = useDraft();
    const locked = computed(
      () =>
        busy.value || resetting.value || draft.composing.value || !state.value,
    );
    const editor = useEditor({ draft, area, locked, echo });
    const layout = computed(() =>
      document.documentElement.dataset.template === "floating"
        ? "floating"
        : editor.mode.value === "side"
          ? "sidebar"
          : "chat",
    );
    const reading = useTypography(
      () => "studio:" + layout.value,
      () => design?.ui.typography ?? layout.value,
    );
    const lifetime = new AbortController();
    let follow = true;

    function restore(snapshot) {
      if (snapshot.providerFailure || snapshot.single?.retryAt)
        note.value = failureNote(
          snapshot.providerFailure,
          snapshot.single?.retryAt,
        );
      state.value = restoreCheckpoint(snapshot.sessionId, snapshot.checkpoint);
      engine.value = snapshot.backend;
      single.value = snapshot.single;
      busy.value = snapshot.busy;
    }
    const reader = snapshotReader(
      (data, recovered) => {
        restore(data);
        if (recovered) note.value = "已重新连接，请核对上一条消息";
      },
      () => {
        busy.value = true;
        note.value = "连接中断，正在重连…";
      },
    );
    const reconnect = reader.read;
    onMounted(reconnect);
    onUnmounted(() => {
      lifetime.abort();
      reader.cancel();
      controller.value?.abort();
    });
    async function change(action, next) {
      if (locked.value) return;
      if (
        ["switch", "new", "fork"].includes(action.type) &&
        (draft.text.value || editor.target.value)
      ) {
        note.value = "请先发送或清空草稿及改写建议";
        return;
      }
      if (action.type === "forget" && !window.confirm("从此助手删除这条记忆？"))
        return;
      resetting.value = true;
      try {
        restore(
          await (
            await post(
              "/change",
              { ...scoped(single.value), action },
              lifetime.signal,
            )
          ).json(),
        );
        if (next !== undefined) {
          draft.update(next);
          area.value?.focus();
        }
        note.value = next ? "新分支已就绪，核对草稿后发送" : "";
      } catch (error) {
        note.value = error.message;
        if (!lifetime.signal.aborted) await reconnect();
      } finally {
        resetting.value = false;
      }
    }
    watch(
      transcript,
      (box, _, cleanup) => {
        if (box)
          cleanup(observeTypographyScroll(box, { following: () => follow }));
      },
      { flush: "post" },
    );
    watch(
      [state, editor.visible, editor.review],
      () => {
        const box = transcript.value;
        if (box && follow && editor.visible.value)
          box.scrollTop = box.scrollHeight;
      },
      { flush: "post" },
    );

    async function submit(event) {
      event.preventDefault();
      const input = editor.request.value;
      if (!input || locked.value) return;
      const target = editor.target.value;
      const clearSent = draft.captureClear();
      const task = new AbortController();
      controller.value = task;
      follow = true;
      busy.value = true;
      note.value = "";
      try {
        const response = await post(
          "/run",
          requestFor(single.value, input, task),
          task.signal,
        );
        const { outcome, answer } = await consumeReply(
          response,
          input,
          (event) => {
            state.value = applyEvents(state.value, [event]);
          },
          clearSent,
        );
        if (outcome === "cancelled") note.value = "已停止";
        else if (outcome !== "succeeded")
          note.value = "执行未完成，请检查主机配置和权限";
        else if (target && !task.signal.aborted) {
          if (answer?.trim()) editor.preview(target, answer);
          else note.value = "没有可预览的建议，请重试";
        }
      } catch (error) {
        note.value = task.signal.aborted ? "已请求停止" : error.message;
      } finally {
        controller.value = undefined;
        if (!lifetime.signal.aborted) await reconnect();
      }
    }
    async function clear() {
      if (single.value) return change({ type: "new" });
      if (
        locked.value ||
        !state.value.entries.size ||
        !window.confirm("清除本地会话并重新开始？")
      )
        return;
      const clearOld = draft.captureClear();
      resetting.value = true;
      try {
        restore(await (await post("/reset", {}, lifetime.signal)).json());
        note.value = "";
        editor.reset();
        clearOld();
      } catch (error) {
        note.value = error.message;
      } finally {
        resetting.value = false;
      }
    }

    function welcome() {
      const examples = echo.value
        ? ["你好，Agent", "试试 **Markdown**", "你好，世界 🌱"]
        : ["用三句话介绍自己", "拟一份新产品测试清单", "设计一个每周学习计划"];
      return h("div", { class: "welcome" }, [
        h("h1", echo.value ? "发一条消息，试试本地回显" : "今天想做什么？"),
        h(
          "p",
          echo.value
            ? "Kernel 会原样返回你的输入。这个模式不会调用模型。"
            : "回复由主机配置的引擎生成。当前示例只开放对话。",
        ),
        h(
          "div",
          { class: "ideas" },
          examples.map((text) =>
            h(
              "button",
              {
                key: text,
                disabled: locked.value,
                onClick() {
                  draft.update(text);
                  area.value.focus();
                },
              },
              text.replaceAll("**", ""),
            ),
          ),
        ),
      ]);
    }
    function conversation() {
      return [
        h(
          "main",
          {
            ref: transcript,
            onScroll(event) {
              const { scrollHeight, scrollTop, clientHeight } =
                event.currentTarget;
              follow = scrollHeight - scrollTop - clientHeight < 64;
            },
          },
          [
            state.value &&
              (state.value.entries.size
                ? h("div", { class: "history" }, [
                    h(History, {
                      state: state.value,
                      assistant: assistant.value,
                    }),
                  ])
                : welcome()),
            editor.suggestion(),
          ],
        ),
        h("footer", [
          h(
            "div",
            { role: "status", "aria-label": "执行状态" },
            resetting.value
              ? "正在新建会话…"
              : note.value || (busy.value ? "正在执行…" : ""),
          ),
          h("form", { onSubmit: submit }, [
            editor.selectionCard(),
            h("textarea", {
              ref: area,
              rows: 2,
              readonly: Boolean(single.value) && resetting.value,
              maxlength: 4000,
              "aria-label": "消息",
              placeholder: echo.value ? "输入要回显的内容" : "输入消息",
              value: draft.text.value,
              ...draft.bindings,
            }),
            h("div", { class: "buttons" }, [
              h("span", "Enter 发送 · Shift + Enter 换行"),
              busy.value
                ? h(
                    "button",
                    {
                      key: "stop",
                      type: "button",
                      disabled:
                        !controller.value && !single.value?.activeRequest,
                      onClick: () =>
                        stopRun(single.value, controller.value).catch(
                          () => (note.value = "停止请求未确认，请重试"),
                        ),
                    },
                    "停止",
                  )
                : h(
                    "button",
                    {
                      key: "send",
                      type: "submit",
                      disabled: locked.value || !editor.request.value,
                    },
                    "发送 ↑",
                  ),
            ]),
          ]),
          h(
            "small",
            single.value
              ? "本机保存 · 断线后继续执行"
              : "单人本地示例 · 服务退出后清除会话",
          ),
        ]),
      ];
    }

    return () =>
      h(
        AgentUI,
        {
          class: "studio",
          theme: "light",
          density: "compact",
          preset: "compact",
          ...design?.ui,
          typography: reading.value.value,
        },
        () => [
          h("header", { class: "bar" }, [
            h("span", { class: "brand" }, [
              h("i", { "aria-hidden": "true" }, "✳"),
              " Agent Studio",
            ]),
            h("span", { class: "engine" }, assistant.value),
            h(
              "button",
              {
                class: "type-trigger",
                type: "button",
                "aria-label": "阅读排版",
                title: "阅读排版",
                popovertarget: "type-settings",
              },
              "Aa",
            ),
            h(
              "section",
              {
                class: "type-popup",
                id: "type-settings",
                popover: "auto",
                "aria-label": "阅读排版",
              },
              [
                h("div", { class: "type-head" }, [
                  h("strong", {}, "阅读排版"),
                  h(
                    "button",
                    {
                      type: "button",
                      "aria-label": "关闭排版",
                      popovertarget: "type-settings",
                      popovertargetaction: "hide",
                    },
                    "×",
                  ),
                ]),
                h(TypographyEditor, {
                  key: layout.value,
                  preference: reading.value,
                }),
              ],
            ),
            h(
              "button",
              {
                class: "reset",
                onClick: clear,
                disabled: locked.value || !state.value.entries.size,
              },
              "＋ 新会话",
            ),
            single.value &&
              h(SingleAgentBar, {
                view: single.value,
                busy: locked.value,
                onChange: change,
              }),
          ]),
          editor.workspace(conversation),
        ],
      );
  },
}).mount("#root");
