import { design } from "../design.js";
import {
  createElement,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import { createRoot } from "react-dom/client";
import {
  AgentUI,
  Conversation,
  useConversation,
  zhCN,
} from "@shiluyuan/agent-ui-kit/react";
import { isClosed } from "@shiluyuan/agent-ui-kit/core";
import { createTeam } from "./team.js";
import { teamView } from "./team-view.js";
import { eventSource, post } from "./transport.js";
import "@shiluyuan/agent-ui-kit/styles.css";
import "./team.css";

const attributes = {
  onKeydown: "onKeyDown",
  onCompositionstart: "onCompositionStart",
  onCompositionend: "onCompositionEnd",
  class: "className",
  for: "htmlFor",
  tabindex: "tabIndex",
  maxlength: "maxLength",
};
function h(tag, props, children) {
  const attrs = {};
  for (const [name, value] of Object.entries(props ?? {}))
    attrs[attributes[name] ?? name] = value;
  return createElement(
    tag,
    attrs,
    ...(children == null
      ? []
      : Array.isArray(children)
        ? children
        : [children]),
  );
}

const resolve = (request) => post("/resolve", request);
const actions = { resolveApproval: resolve, answer: resolve };
const capabilities = { resolveApproval: true, answer: true };

function Thread({ sessionId, name, report }) {
  const source = useMemo(() => eventSource(sessionId), [sessionId]);
  const { state, connection } = useConversation({ sessionId, source });
  const runs = useMemo(() => [...state.runs.values()], [state.runs]);
  const active = runs.find((run) => !isClosed(run.status)) ?? null;
  const latest = runs.at(-1) ?? null;
  const pane = useRef(null);
  const follow = useRef(true);
  useEffect(() => {
    report(sessionId, { connection, active, latest });
  }, [
    report,
    sessionId,
    connection,
    active?.id,
    active?.status,
    latest?.id,
    latest?.status,
  ]);
  useEffect(() => {
    if (follow.current && pane.current)
      pane.current.scrollTop = pane.current.scrollHeight;
  }, [state]);

  return (
    <div
      className="team-thread"
      ref={pane}
      onScroll={({ currentTarget: box }) => {
        follow.current =
          box.scrollHeight - box.scrollTop - box.clientHeight < 56;
      }}
    >
      <AgentUI {...design?.ui} labels={{ assistant: name }}>
        <Conversation
          process={design?.process}
          state={state}
          connection={connection}
          pageSize={60}
          actions={actions}
          capabilities={capabilities}
          emptyContent={null}
        />
      </AgentUI>
    </div>
  );
}

function Team() {
  const [team] = useState(createTeam);
  const [, refresh] = useReducer((n) => n + 1, 0);
  useEffect(() => {
    const off = team.subscribe(refresh);
    const dispose = team.start();
    return () => {
      off();
      dispose();
    };
  }, [team]);
  return (
    <AgentUI
      {...design?.ui}
      className="studio-team"
      theme="light"
      density="compact"
      preset="standard"
      labels={zhCN}
    >
      {teamView(h, Thread, team)}
    </AgentUI>
  );
}

createRoot(document.getElementById("root")).render(<Team />);
