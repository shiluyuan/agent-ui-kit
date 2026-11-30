import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import {
  AgentUI,
  Conversation,
  Composer,
  RunTree,
  RunOptions,
  zhCN,
} from "../dist/react/index.js";
import { applyEvents, replayEvents } from "../dist/core/index.js";
import initial from "../docs/examples/conversation.jsonl";
import workspace from "../docs/examples/workspace.jsonl";
import background from "../docs/examples/background.jsonl";
import "../dist/styles.css";
const rows = (s) =>
  s
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l));
const workspaceState = replayEvents(
  "workspace",
  rows(workspace).filter((row) => row.runId === "one"),
);
function Demo() {
  const [mode, setMode] = useState("review");
  const [dark, theme] = useState(false),
    [large, size] = useState(false),
    [details, tools] = useState(true);
  const [state, set] = useState(() =>
    replayEvents("s-1", rows(initial).slice(0, 5)),
  );
  const append = (type, data, runId = "r-1") =>
    set((s) =>
      applyEvents(s, [
        {
          version: 1,
          id: crypto.randomUUID(),
          sessionId: s.sessionId,
          runId,
          sequence: s.sequence + 1,
          createdAt: new Date().toISOString(),
          type,
          data,
        },
      ]),
    );
  const actions = {
    resolveApproval({ optionId, requestId }) {
      append("approval.resolved", { requestId, optionId });
      append("tool.completed", {
        callId: "c-1",
        name: "read_note",
        status: optionId === "deny" ? "denied" : "succeeded",
      });
    },
    pickAttachments() {
      return [{ resourceId: "docs/selection-1", label: "README 选区" }];
    },
    send({ text, attachments }) {
      append("message.completed", {
        messageId: crypto.randomUUID(),
        role: "user",
        text,
        ...(attachments?.length
          ? {
              parts: attachments.map((a) => ({
                kind: "attachment",
                resourceId: a.resourceId,
                label: a.label,
              })),
            }
          : {}),
      });
    },
  };
  return (
    <main>
      <header>
        <h1>Agent UI Kit</h1>
        <div className="settings">
          <label>
            <input
              type="checkbox"
              checked={dark}
              onChange={(e) => theme(e.target.checked)}
            />
            深色
          </label>
          <label>
            <input
              type="checkbox"
              checked={large}
              onChange={(e) => size(e.target.checked)}
            />
            大字号
          </label>
          <label>
            <input
              type="checkbox"
              checked={details}
              onChange={(e) => tools(e.target.checked)}
            />
            工具过程
          </label>
        </div>
      </header>
      <AgentUI
        labels={zhCN}
        theme={dark ? "dark" : "light"}
        density="compact"
        tokens={{
          fontSizeBody: large ? 18 : 14,
          accentColor: dark ? "#87c8ff" : "#245b78",
          fontFamily: "system-ui, sans-serif",
        }}
        display={{ tools: details ? "detailed" : "hidden" }}
      >
        <Conversation
          state={state}
          actions={actions}
          capabilities={{ resolveApproval: true }}
        />
        <Composer
          sessionId={state.sessionId}
          actions={actions}
          capabilities={{ send: true, pickAttachments: true }}
        />
      </AgentUI>
      <details className="secondary">
        <summary>工作区审阅</summary>
        <AgentUI
          labels={zhCN}
          display={{ diffs: "detailed", terminal: "detailed" }}
        >
          <RunOptions
            options={workspaceState.runs.get("one").options}
            modeId={mode}
            onModeChange={setMode}
          />
          <Conversation state={workspaceState} />
        </AgentUI>
      </details>
      <details className="secondary">
        <summary>后台任务与子 Agent</summary>
        <AgentUI labels={zhCN}>
          <RunTree state={replayEvents("s-work", rows(background))} />
          <Conversation
            pageSize={2}
            state={replayEvents("s-work", rows(background))}
          />
        </AgentUI>
      </details>
    </main>
  );
}
createRoot(document.getElementById("app")).render(<Demo />);
