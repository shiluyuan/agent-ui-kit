import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AgentUI, Conversation, zhCN } from "../../dist/react/index.js";

export const time = "2026-11-30T00:00:00Z";
export const id = "room";
export const seal = (drafts) =>
  drafts.map(([type, data, runId = "chat"], i) => ({
    type,
    data,
    runId,
    sessionId: id,
    id: "e" + i,
    sequence: i + 1,
    version: 1,
    createdAt: time,
  }));
export const view = (s, props = {}) =>
  renderToStaticMarkup(
    React.createElement(
      AgentUI,
      { labels: zhCN },
      React.createElement(Conversation, { state: s, ...props }),
    ),
  );
export const comparable = (s) =>
  JSON.parse(JSON.stringify([[...s.runs], [...s.entries]]));
export const fact = (type, data) => ({
  eventVersion: 1,
  executionId: "x",
  epoch: "1",
  sessionId: id,
  scope: "run",
  runId: "chat",
  runtimeSequence: "1",
  type,
  data,
});
