import {
  defineComponent,
  h,
  onBeforeUnmount,
  ref,
  shallowRef,
  type DefineComponent,
  type PropType,
} from "vue";
import type { Actions, AttachmentRef, Capabilities } from "../core/index.js";
import { useCardSettings } from "./card-settings.js";
import { useEntryAction } from "./entry-action.js";

type Target = { runId: string; expectedTurnId: string };
export type ComposerDraft = {
  sessionId: string;
  steerTarget?: Target;
  text: string;
};
export type ComposerProps = {
  sessionId: string;
  actions?: Actions;
  capabilities?: Capabilities;
  runId?: string;
  steerTarget?: Target;
  placeholder?: string;
  receiptTimeoutMs?: number;
  /** Seed each new session or steering turn. The host owns draft storage. */
  initialText?: string;
  onDraftChange?: (draft: ComposerDraft) => void;
};

const props = {
  sessionId: { type: String, required: true as const },
  actions: Object as PropType<Actions>,
  capabilities: Object as PropType<Capabilities>,
  runId: String,
  steerTarget: Object as PropType<Target>,
  placeholder: String,
  receiptTimeoutMs: Number,
  initialText: String,
  onDraftChange: Function as PropType<ComposerProps["onDraftChange"]>,
};

function busy(action: ReturnType<typeof useEntryAction>) {
  const { status } = action.state.value;
  return status === "submitting" || status === "accepted";
}

const ComposerForm = defineComponent({
  name: "AgentComposerForm",
  props,
  setup(c) {
    const settings = useCardSettings();
    const text = ref(c.initialText ?? "");
    const files = shallowRef<readonly AttachmentRef[]>([]);
    const send = useEntryAction(() => c.sessionId);
    const pick = useEntryAction(() => c.sessionId);
    const stop = useEntryAction(
      () => JSON.stringify([c.sessionId, c.runId]),
      () => c.receiptTimeoutMs,
    );
    let composing = false;
    let active = true;
    let revision = 0;
    onBeforeUnmount(() => {
      active = false;
    });
    const enabled = () =>
      c.steerTarget
        ? Boolean(c.capabilities?.steer && c.actions?.steer)
        : Boolean(c.capabilities?.send && c.actions?.send);

    function update(value: string) {
      text.value = value;
      revision++;
      c.onDraftChange?.({
        sessionId: c.sessionId,
        ...(c.steerTarget ? { steerTarget: { ...c.steerTarget } } : {}),
        text: value,
      });
    }
    function choose() {
      const picker = c.actions?.pickAttachments;
      if (
        !picker ||
        !c.capabilities?.pickAttachments ||
        c.steerTarget ||
        !enabled() ||
        busy(send) ||
        busy(pick)
      )
        return;
      const sessionId = c.sessionId;
      return pick.perform(
        sessionId,
        async () => {
          const chosen = await picker({ sessionId });
          if (!active || !c.capabilities?.pickAttachments) return;
          const byId = new Map(
            files.value.map((file) => [file.resourceId, file]),
          );
          for (const file of chosen) {
            if (!file.resourceId?.trim() || !file.label?.trim())
              throw Error("Invalid resource reference");
            byId.set(file.resourceId, file);
          }
          files.value = [...byId.values()];
        },
        false,
      );
    }
    async function submit(event: Event) {
      event.preventDefault();
      const body = text.value.trim();
      const attachments = files.value;
      if (
        composing ||
        !enabled() ||
        busy(send) ||
        busy(pick) ||
        (!body && !attachments.length)
      )
        return;
      const { sessionId, steerTarget: target, actions } = c;
      const current = revision;
      const sent = await send.perform(
        JSON.stringify([
          sessionId,
          target?.runId,
          target?.expectedTurnId,
          attachments.map((file) => file.resourceId),
          body,
        ]),
        (clientRequestId) => {
          const request = { sessionId, clientRequestId, text: body };
          return target
            ? actions!.steer!({
                ...request,
                runId: target.runId,
                expectedTurnId: target.expectedTurnId,
              })
            : actions!.send!({
                ...request,
                ...(attachments.length ? { attachments } : {}),
              });
        },
        false,
      );
      if (!sent || !active) return;
      files.value = [];
      if (revision === current && !composing) update("");
    }
    function keydown(event: KeyboardEvent) {
      if (
        event.key !== "Enter" ||
        event.shiftKey ||
        composing ||
        event.isComposing ||
        event.keyCode === 229
      )
        return;
      event.preventDefault();
      if (!event.repeat)
        (event.currentTarget as HTMLTextAreaElement).form?.requestSubmit();
    }
    return () => {
      const { labels } = settings.value;
      const { runId, sessionId, actions, capabilities, steerTarget } = c;
      const input = labels.input ?? "Message";
      const pending = busy(send) || busy(pick);
      const cancel = actions?.cancel;
      const stopState = stop.state.value;
      return h("form", { class: "auk-composer", onSubmit: submit }, [
        files.value.length
          ? h(
              "ul",
              files.value.map((file) =>
                h("li", { key: file.resourceId }, [
                  file.label,
                  " ",
                  h(
                    "button",
                    {
                      type: "button",
                      "aria-label":
                        (labels.removeAttachment ?? "Remove attachment") +
                        " " +
                        file.label,
                      disabled: pending,
                      onClick: () => {
                        files.value = files.value.filter((x) => x !== file);
                      },
                    },
                    "×",
                  ),
                ]),
              ),
            )
          : null,
        h("textarea", {
          "aria-label": input,
          placeholder: c.placeholder ?? input,
          value: text.value,
          disabled: !enabled(),
          onInput: (event: Event) =>
            update((event.currentTarget as HTMLTextAreaElement).value),
          onCompositionstart: () => {
            composing = true;
          },
          onCompositionend: () => {
            composing = false;
          },
          onKeydown: keydown,
        }),
        h("div", { class: "auk-options" }, [
          !steerTarget &&
          enabled() &&
          actions?.pickAttachments &&
          capabilities?.pickAttachments
            ? h(
                "button",
                { type: "button", disabled: pending, onClick: choose },
                labels.attach ?? "Attach context",
              )
            : null,
          runId && cancel && capabilities?.cancel
            ? h(
                "button",
                {
                  type: "button",
                  disabled: busy(stop),
                  onClick: () =>
                    stop.perform(runId, (clientRequestId) =>
                      cancel({ sessionId, runId, clientRequestId }),
                    ),
                },
                labels.stop ?? "Stop",
              )
            : null,
          enabled()
            ? h(
                "button",
                {
                  class: "auk-primary",
                  type: "submit",
                  disabled:
                    pending || (!text.value.trim() && !files.value.length),
                },
                steerTarget
                  ? (labels.steer ?? "Send to current turn")
                  : (labels.send ?? "Send"),
              )
            : null,
        ]),
        ...[
          pick.state.value.error,
          send.state.value.error,
          stopState.status === "unconfirmed"
            ? (labels.unconfirmed ?? "Delivery unconfirmed")
            : stopState.error,
        ].map((error) => (error ? h("span", { role: "alert" }, error) : null)),
      ]);
    };
  },
});

// A late send or attachment picker must never update a different turn, even A → B → A.
export const Composer: DefineComponent<ComposerProps> = defineComponent({
  name: "AgentComposer",
  props,
  setup(c) {
    return () =>
      h(ComposerForm, {
        ...c,
        key: JSON.stringify([
          c.sessionId,
          c.steerTarget?.runId,
          c.steerTarget?.expectedTurnId,
        ]),
      });
  },
});
