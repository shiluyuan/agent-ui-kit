import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { projectKernelEvent } from "@shiluyuan/agent-ui-kit/adapters/kernel";
import {
  groupWorkActivities, mergeWorkActivities, parseAgentEvent, projectNativeActivity, replayEvents, workActivitiesForRun,
} from "@shiluyuan/agent-ui-kit/core";
import { ActivityStream } from "@shiluyuan/agent-ui-kit/react";

function event(sequence, type, data, runId = "r") {
  const [draft] = projectKernelEvent({
    eventVersion: 1, executionId: "e", epoch: "one", sessionId: "s", runId,
    runtimeSequence: String(sequence), scope: "run", type, data,
  });
  return { ...draft, id: "event-" + sequence, sequence, sessionId: "s", version: 1, createdAt: "2026-01-11T00:00:00Z" };
}
const live = (events, options) => events.map(e => projectNativeActivity(e, options));
const replay = (events, options) => workActivitiesForRun(replayEvents("s", events), "r", options);
const step = (label, status) => ({ id: "dsh-step-7:1", label, status });
const snapshot = event(1, "activity.snapshot", {
  activityId: "dsh-step-7:1", revision: 1, kind: "step", title: "inspect workspace",
  status: "running", steps: [step("inspect workspace", "running")],
});
const delta = event(2, "activity.delta", {
  activityId: "dsh-step-7:1", revision: 2, baseRevision: 1,
  changes: { status: "succeeded", steps: [step("inspect workspace", "succeeded")] },
});

test("DSH step completion preserves its name and steps live, on reload, and across a replay boundary", () => {
  const events = [snapshot, delta];
  const frames = live(events);
  assert.equal(frames[1].status, "succeeded");
  assert.equal(frames[1].detail, undefined);
  for (const items of [
    mergeWorkActivities(frames), replay(events),
    mergeWorkActivities([...replay([snapshot]), frames[1]]),
    mergeWorkActivities([frames[1], frames[0], frames[1]]),
  ]) {
    assert.equal(items.length, 1);
    const [item] = items;
    assert.equal(item.revision, 2);
    assert.equal(item.title, "inspect workspace");
    assert.equal(item.status, "succeeded");
    assert.deepEqual(item.steps, [{ label: "inspect workspace", status: "succeeded" }]);
    assert.doesNotMatch(JSON.stringify(item), /activity update|changes/);
  }
  const html = renderToStaticMarkup(createElement(ActivityStream, { items: frames }));
  assert.match(html, /inspect workspace/);
  assert.doesNotMatch(html, /activity update|running|&quot;status&quot;/);
});

test("redacted or malformed activity frames cannot consume a revision or break the observer", () => {
  const invalid = [
    { ...delta, data: { activityId: delta.data.activityId } },
    ...[undefined, null, {}, [], { steps: [null] }, { status: "invented" }].map(changes =>
      ({ ...delta, data: { ...delta.data, changes } })),
  ];
  for (const frame of invalid) {
    assert.equal(projectNativeActivity(frame), undefined);
    assert.throws(() => parseAgentEvent(frame), /Invalid agent-ui.events/);
    assert.throws(() => event(2, frame.type, frame.data), /Invalid agent-ui.events/);
  }
  const [result] = mergeWorkActivities(live([snapshot, ...invalid, delta]).filter(Boolean));
  assert.equal(result.status, "succeeded");
  assert.equal(result.revision, 2);
});

test("sparse updates keep plan fields and never cross a revision gap or run", () => {
  const plan = event(1, "activity.snapshot", {
    activityId: "p", revision: 3, kind: "plan", title: "Track", explanation: "trace",
    status: "running", completed: 0, total: 3, steps: [step("read", "running")],
  });
  const update = (seq, rev, changes, run) => event(seq, "activity.delta", {
    activityId: "p", baseRevision: rev - 1, revision: rev, changes,
  }, run);
  const items = mergeWorkActivities(live([
    plan, update(2, 4, { completed: 1 }), update(3, 5, { title: "Verify" }),
    update(4, 7, { status: "succeeded" }), update(5, 6, { status: "failed" }, "other"),
    update(6, 4, { title: "stale" }),
  ]));
  assert.equal(items.length, 1);
  assert.deepEqual([items[0].kind, items[0].title, items[0].target, items[0].detail, items[0].status],
    ["plan", "Verify", "1 / 3", "trace", "running"]);
  assert.equal(items[0].steps[0].label, "read");
  const [changed] = mergeWorkActivities([...items, ...live([
    update(7, 6, { status: "interrupted", steps: [step("read", "cancelled")] }),
  ])]);
  assert.equal(changed.status, "interrupted");
  assert.equal(changed.steps[0].status, "cancelled");
  assert.equal(mergeWorkActivities(live([delta])).length, 0);
});

const started = event(1, "tool.started", { callId: "cmd", name: "commandExecution", input: { command: "npm test" } });
const complete = (seq, status) => event(seq, "tool.completed", { callId: "cmd", status, error: "test failed" });
const terminal = (seq, mode, text) => event(seq, "terminal.output", {
  terminalId: "out", callId: "cmd", text, mode, truncated: false,
});
const output = { includeOutput: true };

test("late terminal snapshots are evidence, and never turn a failed, denied or cancelled command green", () => {
  for (const status of ["failed", "denied", "cancelled"]) {
    for (const events of [
      [started, complete(2, status), terminal(3, "snapshot", "details")],
      [started, terminal(2, "snapshot", "details"), complete(3, status)],
    ]) {
      for (const rows of [mergeWorkActivities(live(events, output)), replay(events, output)]) {
        assert.equal(rows.length, 1);
        assert.equal(rows[0].title, "commandExecution");
        assert.equal(rows[0].kind, "command");
        assert.equal(rows[0].status, status);
        assert.equal(rows[0].detail, "test failed");
        assert.equal(rows[0].output, "details");
      }
    }
  }
});

test("in-order and duplicate terminal chunks honor the output budget and never complete a running command", () => {
  const rows = live([started, terminal(2, "delta", "part A"), terminal(3, "delta", "part B")], output);
  const [current] = mergeWorkActivities([rows[2], ...rows]);
  assert.equal(current.output, "part Apart B");
  assert.equal(current.status, "running");
  const [snapshot] = mergeWorkActivities([current, projectNativeActivity(terminal(4, "snapshot", "all"), output)]);
  assert.equal(snapshot.output, "all");
  assert.equal(snapshot.status, "running");
  const [tail] = mergeWorkActivities(live([terminal(1, "delta", "😃"), terminal(2, "delta", "a".repeat(65535))], output));
  assert.equal(tail.output, "a".repeat(65535));
});

test("hidden output cannot be searched, embedded in a summary or rendered by the activity stream", () => {
  const events = [
    event(1, "tool.started", { callId: "cmd", name: "shell", input: { command: "run --token=untrusted" } }),
    terminal(2, "snapshot", "trace\nprivate-result-42"),
    event(3, "tool.completed", { callId: "cmd", status: "succeeded", output: { body: "private-result-43" } }),
  ];
  for (const items of [live(events), live(events, { includeOutput: false }), replay(events)]) {
    assert.doesNotMatch(JSON.stringify(items), /private-result|untrusted/);
    assert.deepEqual(groupWorkActivities(items, { query: "private-result" }), []);
    const html = renderToStaticMarkup(createElement(ActivityStream, { items }));
    assert.doesNotMatch(html, /private-result|untrusted/);
  }
  assert.match(live(events, output)[1].output, /private-result/);
});

test("approval resolution uses requestId even with a linked call or a colliding call ID", () => {
  for (const requestId of ["a", "cmd"]) {
    const events = [started,
      event(2, "approval.requested", { callId: "cmd", requestId, title: "Allow tests?",
        options: [{ id: "yes", label: "Yes", scope: "once", effect: "allow" }] }),
      event(3, "approval.resolved", { requestId, optionId: "yes" }),
    ];
    for (const items of [mergeWorkActivities(live(events)), replay(events)]) {
      assert.equal(items.length, 2);
      assert.equal(items[0].status, "running");
      assert.equal(items[1].id, requestId);
      assert.equal(items[1].callId, "cmd");
      assert.equal(items[1].title, "Allow tests?");
      assert.equal(items[1].status, "succeeded");
    }
  }
});
