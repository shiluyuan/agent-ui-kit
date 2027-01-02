import {
  computed,
  defineComponent,
  h,
  shallowRef,
  watch,
  type DefineComponent,
  type PropType,
  type SlotsType,
  type VNode,
  type VNodeChild,
} from "vue";
import {
  selectTimeline,
  type Actions,
  type Capabilities,
  type Connection,
  type ContentPart,
  type ConversationState,
  type Display,
  type Entry,
  type PresentationOptions,
} from "../core/index.js";
import { diagnosticKeys } from "../core/run-messages.js";
import { useCardSettings } from "./card-settings.js";
import { ActivityCard } from "./activity.js";
import { ApprovalCard } from "./approval-card.js";
import { ArtifactCard } from "./cards.js";
import { InteractionCard } from "./interaction-card.js";
import { Message } from "./message.js";
import { Markdown } from "./markdown.js";
import { ProcessTimeline, type ProcessOptions, type ProcessTiming } from "./process.js";
import { ToolCallCard } from "./cards.js";
import { ToolOutputCard, type ToolOutputCardProps } from "./tool-cards.js";
import { useEntryAction } from "./entry-action.js";

type ResourcePart = Exclude<ContentPart, { kind: "text" }>;
type MessageEntry = Extract<Entry, { kind: "message" }>;
type ToolEntry = Extract<Entry, { kind: "tool" }>;

const connectionLabels: Record<Exclude<Connection, "connected">, string> = {
  connecting: "Connecting",
  disconnected: "Disconnected · reconnecting",
  "authentication-required": "Sign in to resume this conversation.",
  forbidden: "You do not have access to this conversation.",
};

type SettingsLabels = Record<string, string | undefined>;

export interface ConversationProps extends PresentationOptions {
  state: ConversationState;
  connection?: Connection;
  pageSize?: number;
  actions?: Actions;
  capabilities?: Capabilities;
  receiptTimeoutMs?: number;
  renderEntry?: (entry: Entry) => VNodeChild | undefined;
  toolCards?: Omit<ToolOutputCardProps, "sessionId" | "entry">;
  renderToolOutput?: (entry: ToolEntry) => VNodeChild;
  renderResource?: (part: ResourcePart) => VNodeChild;
  renderMessageAvatar?: (entry: MessageEntry) => VNodeChild;
  renderMessageActions?: (entry: MessageEntry) => VNodeChild;
  renderArtifactPreview?: (entry: Extract<Entry, { kind: "artifact" }>) => VNodeChild;
  emptyContent?: VNodeChild;
  process?: ProcessOptions;
  preparingRunId?: string;
  timingForRun?: (runId: string) => ProcessTiming | undefined;
}

type ConversationSlots = {
  default?: () => VNode[];
  empty?: () => VNode[];
  entry?: (props: { entry: Entry }) => VNode[];
  avatar?: (props: { entry: MessageEntry }) => VNode[];
  messageActions?: (props: { entry: MessageEntry }) => VNode[];
  resource?: (props: { part: ResourcePart }) => VNode[];
  toolOutput?: (props: { entry: ToolEntry }) => VNode[];
};

function statusLabel(status: string, labels: SettingsLabels) {
  if (status === "succeeded") return labels.succeeded ?? status;
  if (status === "unknown") return labels.unknown ?? "Result unknown";
  return status;
}

function outputText(value: unknown) {
  return typeof value === "string" ? value : JSON.stringify(value, null, 2);
}

const TaskLink = defineComponent({
  name: "ConversationTaskLink",
  props: {
    sessionId: { type: String, required: true },
    taskId: { type: String, required: true },
    actions: Object as PropType<Actions>,
    capabilities: Object as PropType<Capabilities>,
  },
  setup(props) {
    const settings = useCardSettings();
    const action = useEntryAction(() => JSON.stringify([props.sessionId, props.taskId]));
    return () => {
      if (!props.actions?.openTask || !props.capabilities?.openTask) return null;
      return h("span", [
        h("button", {
          type: "button",
          disabled: action.state.value.status === "submitting" || action.state.value.status === "accepted",
          onClick: () => action.perform(props.taskId, () => props.actions!.openTask!({
            sessionId: props.sessionId,
            taskId: props.taskId,
          }), false),
        }, (settings.value.labels as unknown as SettingsLabels).openTask ?? "Open task"),
        action.state.value.error ? h("span", { role: "alert" }, action.state.value.error) : null,
      ]);
    };
  },
});

/** The Vue equivalent of the React Conversation container.
 *
 * It deliberately consumes the same Core selector and renders the same entry
 * families. Applications can still replace an individual row through
 * `renderEntry` or the typed slots without forking the reducer or timeline.
 */
export const Conversation: DefineComponent<ConversationProps> &
  (new () => { $slots: ConversationSlots }) = defineComponent({
  name: "AgentConversation",
  props: {
    state: { type: Object as PropType<ConversationState>, required: true },
    connection: String as PropType<Connection>,
    pageSize: Number,
    actions: Object as PropType<Actions>,
    capabilities: Object as PropType<Capabilities>,
    receiptTimeoutMs: Number,
    renderEntry: Function as PropType<ConversationProps["renderEntry"]>,
    toolCards: Object as PropType<ConversationProps["toolCards"]>,
    renderToolOutput: Function as PropType<ConversationProps["renderToolOutput"]>,
    renderResource: Function as PropType<ConversationProps["renderResource"]>,
    renderMessageAvatar: Function as PropType<ConversationProps["renderMessageAvatar"]>,
    renderMessageActions: Function as PropType<ConversationProps["renderMessageActions"]>,
    renderArtifactPreview: Function as PropType<ConversationProps["renderArtifactPreview"]>,
    emptyContent: null as unknown as PropType<VNodeChild>,
    process: Object as PropType<ProcessOptions>,
    preparingRunId: String,
    timingForRun: Function as PropType<ConversationProps["timingForRun"]>,
    preset: String as PropType<PresentationOptions["preset"]>,
    display: Object as PropType<Partial<Display>>,
  },
  slots: Object as SlotsType<ConversationSlots>,
  setup(props, { slots }) {
    const settings = useCardSettings();
    const anchor = shallowRef<string>();
    watch(
      () => [props.state.sessionId, props.pageSize],
      () => {
        anchor.value = undefined;
      },
      { flush: "sync" },
    );
    const timeline = computed(() =>
      selectTimeline(
        props.state,
        {
          preset: props.preset,
          display: props.display,
          customExtensions: Boolean(props.renderEntry || slots.entry),
          limit:
            Number.isSafeInteger(props.pageSize) && props.pageSize! > 0
              ? props.pageSize
              : undefined,
          fromKey: anchor.value,
        },
        settings.value.display,
      ),
    );
    const showEarlier = () => {
      if (timeline.value.previousPageKey) anchor.value = timeline.value.previousPageKey;
    };

    const renderResource = (part: ResourcePart) => {
      const propCustom = props.renderResource?.(part);
      if (propCustom !== undefined) return propCustom;
      const slotCustom = slots.resource?.({ part });
      if (slotCustom !== undefined) return slotCustom;
      return part.kind === "code"
        ? h("pre", [h("code", part.text)])
        : h("span", { class: "auk-resource-label" }, "label" in part ? part.label : "Resource");
    };

    const renderEntry = (entry: Entry, mode: Display): VNodeChild => {
      const propCustom = props.renderEntry?.(entry);
      if (propCustom !== undefined) return propCustom;
      const slotCustom = slots.entry?.({ entry });
      if (slotCustom !== undefined) return slotCustom;
      const control = {
        sessionId: props.state.sessionId,
        actions: props.actions,
        capabilities: props.capabilities,
        receiptTimeoutMs: props.receiptTimeoutMs,
      };
      const labels = settings.value.labels as unknown as SettingsLabels;
      if (entry.kind === "reasoning" && entry.visibility !== "public-summary") return null;
      switch (entry.kind) {
        case "message":
          return h(
            Message,
            {
              entry,
              label: labels[entry.role] ?? entry.role,
            },
            {
              default: () => [h(Markdown, { text: entry.text })],
              avatar: props.renderMessageAvatar || slots.avatar
                ? () => {
                    const value = props.renderMessageAvatar?.(entry);
                    return value !== undefined ? [value] : slots.avatar?.({ entry });
                  }
                : undefined,
              actions: props.renderMessageActions || slots.messageActions
                ? () => {
                    const value = props.renderMessageActions?.(entry);
                    return value !== undefined ? [value] : slots.messageActions?.({ entry });
                  }
                : undefined,
              resource: ({ part }: { part: ResourcePart }) => [renderResource(part)],
            },
          );
        case "reasoning":
          return mode.reasoning === "hidden"
            ? null
            : h("details", { class: "auk-process", open: mode.reasoning === "expanded" || undefined }, [
                h("summary", labels.summary ?? "Public summary"),
                h("p", entry.text),
              ]);
        case "tool":
          if (mode.tools === "hidden") return null;
          return h(
            ToolCallCard,
            { entry, mode: mode.tools },
            {
              output: entry.output !== undefined ? () => {
                const propOutput = props.renderToolOutput?.(entry);
                if (propOutput !== undefined) return [propOutput];
                const slotOutput = slots.toolOutput?.({ entry });
                if (slotOutput !== undefined) return slotOutput;
                return [props.toolCards
                  ? h(ToolOutputCard, {
                      ...props.toolCards,
                      sessionId: props.state.sessionId,
                      entry,
                    })
                  : h("pre", { "aria-label": labels.output ?? "Output" }, outputText(entry.output))];
              } : undefined,
            },
          );
        case "interaction":
          return mode.interactions === "host"
            ? null
            : h(InteractionCard, {
                ...control,
                entry,
                answer: props.capabilities?.answer ? props.actions?.answer : undefined,
              });
        case "approval":
          return mode.approvals === "host"
            ? null
            : h(ApprovalCard, {
                ...control,
                entry,
                resolveApproval: props.capabilities?.resolveApproval ? props.actions?.resolveApproval : undefined,
              });
        case "artifact":
          return mode.artifacts === "hidden"
            ? null
            : h(ArtifactCard, {
                ...control,
                entry,
                mode: mode.artifacts,
                openArtifact: props.capabilities?.openArtifact ? props.actions?.openArtifact : undefined,
              }, {
                preview: props.renderArtifactPreview ? () => [props.renderArtifactPreview!(entry)] : undefined,
              });
        case "activity":
          return h(ActivityCard, { entry, mode: mode.activities });
        case "task":
          return mode.tasks === "hidden" ? null : h("section", { class: "auk-card", "data-kind": "task" }, [
            h("strong", entry.value.title), " ", h("small", { "data-status": entry.value.status }, statusLabel(entry.value.status, labels)),
            mode.tasks === "detailed" && entry.value.summary ? h("p", entry.value.summary) : null,
            h(TaskLink, { sessionId: props.state.sessionId, taskId: entry.id, actions: props.actions, capabilities: props.capabilities }),
          ]);
        case "usage":
          return mode.usage === "hidden" ? null : h("details", { class: "auk-process", open: mode.usage === "detailed" || undefined }, [
            h("summary", `${labels.usage ?? "Usage"} · ${entry.value.scope}`),
            Object.keys(entry.value.counts).length
              ? h("dl", Object.entries(entry.value.counts).map(([key, value]) => h("div", { key }, [h("dt", key), h("dd", value ?? labels.unknown ?? "Unknown")])) )
              : h("p", labels.unknown ?? "Unknown"),
          ]);
        case "diff":
        case "terminal":
          return h("details", { class: "auk-process", open: mode.diffs === "detailed" || mode.terminal === "detailed" || undefined }, [
            h("summary", entry.kind === "diff" ? labels.filesChanged ?? "File changes" : labels.terminal ?? "Command output"),
            h("pre", outputText(entry.value)),
          ]);
        case "prompt":
          return mode.inputReceipts === "summary" ? h("p", { class: "auk-process" }, `${labels.promptReceipt ?? "Prompt update"} · ${entry.value.state}`) : null;
        case "input":
          return mode.inputReceipts === "summary" ? h("p", { class: "auk-process" }, `${labels.inputReceipt ?? "Additional input"} · ${entry.value.state}`) : null;
        case "delegation":
          return mode.subagents === "hidden" ? null : h("section", { class: "auk-card", "data-kind": "delegation" }, [
            h("strong", entry.value.agentId ?? entry.value.nativeChildId), " ", h("small", entry.value.status ?? entry.value.phase),
            mode.subagents === "detailed" && entry.value.summary ? h("p", entry.value.summary) : null,
          ]);
        case "extension":
          return entry.value.fallback ? h("p", entry.value.fallback) : null;
      }
    };

    const renderProcess = (row: { key: string; runId: string | null; entries: Entry[] }, mode: Display) => {
      if (mode.processGroups === "adaptive")
        return h(ProcessTimeline, {
          key: row.key,
          process: {
            ...(props.process ?? {}),
            state: props.state,
            runId: row.runId,
            entries: row.entries,
            timing: row.runId ? props.timingForRun?.(row.runId) : undefined,
          },
        });
      return h("details", { key: row.key, class: "auk-process" }, [
        h("summary", `${settings.value.labels.summary ?? "Process steps"} (${row.entries.length})`),
        ...row.entries.map((entry) => renderEntry(entry, mode)),
      ]);
    };

    return () => {
      const { rows, hasEarlier } = timeline.value;
      const mode = timeline.value.display;
      const preparing = mode.processGroups === "adaptive" && props.preparingRunId && !rows.some((row) => (row.kind === "entry" ? row.entry.runId : row.runId) === props.preparingRunId);
      const failures = [...props.state.runs.values()].filter((run) => run.status === "failed" || run.status === "interrupted" || run.error);
      const labels = settings.value.labels as unknown as SettingsLabels;
      return h("section", { class: "auk-conversation", "aria-label": labels.input ?? "Message" }, [
        props.connection && props.connection !== "connected" ? h("p", { role: "status" }, connectionLabels[props.connection]) : null,
        !preparing && !rows.length && !failures.length
          ? props.emptyContent ?? slots.empty?.() ?? h("p", labels.empty ?? "No messages yet")
          : null,
        hasEarlier ? h("button", { type: "button", onClick: showEarlier }, labels.earlier ?? "Show earlier entries") : null,
        ...rows.map((row) => row.kind === "entry" ? h("div", { key: row.key }, [renderEntry(row.entry, mode)]) : renderProcess(row, mode)),
        preparing ? h(ProcessTimeline, { process: { ...(props.process ?? {}), state: props.state, runId: props.preparingRunId!, preparing: true } }) : null,
        ...failures.map((run) => h("p", { role: "alert", key: run.id, "data-run-id": run.id }, run.error ?? (labels[diagnosticKeys.get(run.code ?? "") ?? (run.status === "interrupted" ? "interrupted" : "failed")] ?? statusLabel(run.status, labels)))),
      ]);
    };
  },
});
