import { defineComponent, h, type DefineComponent, type PropType } from "vue";
import type { Actions, Entry } from "../core/index.js";
import { processClock } from "../core/presentation.js";
import { useCardSettings, type CardDisplay } from "./card-settings.js";
import { useEntryAction } from "./entry-action.js";

type Reasoning = Extract<Entry, { kind: "reasoning" }>;
type Tool = Extract<Entry, { kind: "tool" }>;
type Artifact = Extract<Entry, { kind: "artifact" }>;
const pretty = (value: unknown) =>
  typeof value === "string" ? value : JSON.stringify(value, null, 2);

function clockNode(entry: Entry) {
  const clock = processClock(entry);
  return clock
    ? h("time", {
        class: "auk-process-time",
        datetime: entry.createdAt,
        title: entry.createdAt,
      }, clock)
    : null;
}

export const ReasoningCard: DefineComponent<{
  entry: Reasoning;
  mode?: CardDisplay["reasoning"];
}> = defineComponent({
  name: "AgentReasoningCard",
  props: {
    entry: { type: Object as PropType<Reasoning>, required: true },
    mode: String as PropType<CardDisplay["reasoning"]>,
  },
  setup(props, { slots }) {
    const settings = useCardSettings();
    return () => {
      const mode = props.mode ?? settings.value.display.reasoning;
      if (mode === "hidden" || props.entry.visibility !== "public-summary") return null;
      const { entry } = props;
      return h(
        "details",
        {
          class: "auk-process",
          "data-kind": "reasoning",
          "data-status": entry.status,
          open: mode === "expanded",
        },
        [
          h("summary", [
            slots.summary?.({ entry }) ?? settings.value.labels.summary,
            settings.value.display.processTime === "shown" ? clockNode(entry) : null,
          ]),
          h("p", entry.text),
        ],
      );
    };
  },
});

export const ToolCallCard: DefineComponent<{
  entry: Tool;
  mode?: CardDisplay["tools"];
}> = defineComponent({
  name: "AgentToolCallCard",
  props: {
    entry: { type: Object as PropType<Tool>, required: true },
    mode: String as PropType<CardDisplay["tools"]>,
  },
  setup(props, { slots }) {
    const settings = useCardSettings();
    return () => {
      const mode = props.mode ?? settings.value.display.tools;
      if (mode === "hidden") return null;
      const { entry } = props,
        { progress } = entry;
      return h(
        "details",
        {
          class: "auk-process",
          "data-kind": "tool",
          "data-output-slot": slots.output ? "" : undefined,
          "data-status": entry.status,
          open: mode === "detailed",
        },
        [
          h("summary", [
            slots.summary?.({ entry }) ?? [
              entry.name + " ",
              h(
                "small",
                { "data-status": slots.output ? entry.status : undefined },
                entry.status === "unknown"
                  ? settings.value.labels.unknown
                  : entry.status,
              ),
            ],
            settings.value.display.processTime === "shown" ? clockNode(entry) : null,
          ]),
          progress &&
            h("p", [
              progress.message,
              progress.total && progress.completed !== undefined
                ? h("progress", {
                    max: progress.total,
                    value: progress.completed,
                  })
                : null,
            ]),
          entry.input !== undefined || entry.partial
            ? h(
                "pre",
                entry.input !== undefined ? pretty(entry.input) : entry.partial,
              )
            : null,
          entry.output !== undefined
            ? (slots.output?.({ entry }) ??
              h(
                "pre",
                { "aria-label": settings.value.labels.output },
                pretty(entry.output),
              ))
            : null,
          entry.error ? h("span", { role: "alert" }, entry.error) : null,
        ],
      );
    };
  },
});

export const ArtifactCard: DefineComponent<{
  sessionId: string;
  entry: Artifact;
  mode?: CardDisplay["artifacts"];
  openArtifact?: Actions["openArtifact"];
}> = defineComponent({
  name: "AgentArtifactCard",
  props: {
    entry: { type: Object as PropType<Artifact>, required: true },
    sessionId: { type: String, required: true },
    mode: String as PropType<CardDisplay["artifacts"]>,
    openArtifact: Function as PropType<Actions["openArtifact"]>,
  },
  setup(props, { slots }) {
    const settings = useCardSettings();
    const { state, perform } = useEntryAction(() =>
      JSON.stringify([
        props.sessionId,
        props.entry.key,
        props.entry.value.version,
      ]),
    );
    return () => {
      const mode = props.mode ?? settings.value.display.artifacts;
      if (mode === "hidden") return null;
      const { entry, sessionId, openArtifact } = props;
      const { artifactId, version, mediaType, title } = entry.value;
      return h(
        "div",
        {
          class: mode === "card" ? "auk-card" : "auk-resource",
          "data-kind": "artifact",
        },
        [
          ...(slots.default?.({ entry }) ?? [
            h("strong", title),
            " ",
            h("small", mediaType + " · v" + version),
          ]),
          mode === "card" ? slots.preview?.({ entry }) : null,
          openArtifact
            ? h(
                "button",
                {
                  type: "button",
                  disabled: state.value.status === "submitting",
                  onClick: () =>
                    perform(
                      entry.key,
                      () => openArtifact({ sessionId, artifactId, version }),
                      false,
                    ),
                },
                settings.value.labels.artifact,
              )
            : null,
          state.value.status === "error"
            ? h("span", { role: "alert" }, state.value.error)
            : null,
        ],
      );
    };
  },
});
