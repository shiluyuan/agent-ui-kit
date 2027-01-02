import { uiEventProfiles, runtimeEventNames } from "../../dist/core/index.js";
import { agUiFamilies, agUiEventTypes } from "../../dist/adapters/ag-ui.js";

/**
 * The catalog is intentionally derived from the Kit's public exports. The Hub
 * should expose the vocabulary that the reducer and adapters actually support,
 * so the showcase cannot drift into a list of fake events.
 */
export const uiEventGroups = Object.freeze([
  { id: "run", label: "Run lifecycle", tone: "blue", description: "Execution identity and terminal state" },
  { id: "message", label: "Messages", tone: "violet", description: "Streaming and completed user-facing text" },
  { id: "reasoning", label: "Reasoning", tone: "amber", description: "Public reasoning summaries" },
  { id: "tool", label: "Tools", tone: "cyan", description: "Tool input, progress and result" },
  { id: "interaction", label: "Interaction", tone: "rose", description: "Questions, approvals and continuation" },
  { id: "activity", label: "Activity", tone: "green", description: "Plans, steps and progress" },
  { id: "usage", label: "Usage", tone: "slate", description: "Token and context observations" },
  { id: "task", label: "Tasks", tone: "indigo", description: "Background work and task links" },
  { id: "artifact", label: "Artifacts", tone: "orange", description: "Saved output and content references" },
  { id: "extension", label: "Extensions", tone: "slate", description: "Namespaced extension payloads" },
  { id: "delegation", label: "Delegation", tone: "purple", description: "Sub-agent and child run activity" },
  { id: "input", label: "Receipts", tone: "gray", description: "Input and prompt lifecycle" },
  { id: "prompt", label: "Prompt safety", tone: "red", description: "Prompt injection decisions" },
  { id: "diff", label: "Diff", tone: "yellow", description: "File change patches" },
  { id: "terminal", label: "Terminal", tone: "emerald", description: "Terminal output streams" },
  { id: "run.options", label: "Capabilities", tone: "blue", description: "Run-level controls and metadata" },
]);

const uiDescriptions = Object.freeze({
  "run.started": "A run is created and receives its parent or agent identity.",
  "run.status": "A run moves through queued, active, waiting, terminal or interrupted states.",
  "message.delta": "A small text chunk is appended to a message.",
  "message.completed": "A complete message and its content parts are committed.",
  "reasoning.delta": "A public reasoning summary chunk is streamed.",
  "reasoning.completed": "A public reasoning summary is committed.",
  "tool.input.delta": "Tool arguments arrive as a stream.",
  "tool.input.ready": "Tool arguments are parsed and ready for execution.",
  "tool.started": "The host starts a tool call.",
  "tool.progress": "A running tool reports progress.",
  "tool.completed": "A tool finishes with a success, denial or failure status.",
  "interaction.requested": "The run requests structured user input.",
  "interaction.answered": "The user submits the requested answers.",
  "approval.requested": "A tool or action requires approval.",
  "approval.resolved": "An approval option is selected.",
  "interaction.expired": "An unanswered interaction is closed by policy.",
  "approval.expired": "An unanswered approval is closed by policy.",
  "activity.snapshot": "A complete plan, step or progress activity is published.",
  "activity.delta": "An activity revision applies an incremental change.",
  "usage.observed": "Usage counters are recorded for a request, run or session.",
  "task.linked": "A task is linked to its originating run.",
  "task.updated": "A task status or summary is revised.",
  "artifact.saved": "An artifact version becomes available to the UI.",
  "extension.published": "A namespaced extension record is published.",
  "message.snapshot": "A complete message snapshot is restored.",
  "run.diagnostic": "A run-level diagnostic code is attached.",
  "delegation.observed": "A child run or delegated agent changes phase.",
  "input.receipt": "The host confirms receipt of an input turn.",
  "prompt.injection": "Prompt injection handling changes state.",
  "diff.updated": "A code or document diff is updated.",
  "terminal.output": "Terminal output arrives as a delta or snapshot.",
  "run.capabilities": "The runtime declares supported capabilities and surfaces.",
  "run.options": "The runtime publishes selectable modes, models or commands.",
});

const agDescriptions = Object.freeze({
  lifecycle: "Run and step boundaries on the AG-UI wire.",
  text: "Text message start, chunks and completion.",
  tools: "Tool call arguments and result frames.",
  state: "State and message snapshots or JSON patches.",
  reasoning: "Reasoning boundaries, public summaries and encrypted frames.",
  activity: "Activity snapshots and incremental updates.",
  subagents: "Child agent lifecycle frames.",
  passthrough: "Host-defined frames forwarded through the adapter.",
});

function familyFor(name) {
  return String(name).split(".")[0];
}

export function createEventCatalog() {
  const uiNames = [...uiEventProfiles.all];
  const uiSet = new Set(uiNames);
  const runtimeNames = [...runtimeEventNames];
  return Object.freeze({
    ui: Object.freeze(uiNames.map((name) => Object.freeze({
      name,
      family: familyFor(name),
      description: uiDescriptions[name] ?? "UI Kit event.",
      profiles: Object.freeze(Object.entries(uiEventProfiles)
        .filter(([, names]) => names.includes(name))
        .map(([profile]) => profile)),
      runtimeOnly: false,
    }))),
    runtime: Object.freeze(runtimeNames.map((name) => Object.freeze({
      name,
      family: familyFor(name),
      runtimeOnly: !uiSet.has(name),
      description: uiDescriptions[name] ?? "Runtime-to-UI boundary event.",
    }))),
    agui: Object.freeze(Object.entries(agUiFamilies).flatMap(([family, names]) => names.map((name) => Object.freeze({
      name,
      family,
      description: agDescriptions[family] ?? "AG-UI wire event.",
    })))),
    counts: Object.freeze({ ui: uiNames.length, runtime: runtimeNames.length, runtimeOnly: runtimeNames.filter((name) => !uiSet.has(name)).length, agui: agUiEventTypes.length }),
  });
}

export const eventCatalog = createEventCatalog();
export const runtimeOnlyEvents = Object.freeze(eventCatalog.runtime.filter((event) => event.runtimeOnly));

export function eventGroup(name) {
  const family = familyFor(name);
  return uiEventGroups.find((group) => group.id === family) ?? uiEventGroups.find((group) => group.id === name) ?? uiEventGroups[0];
}
