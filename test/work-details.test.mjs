import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { WorkDetails as ReactDetails } from "@shiluyuan/agent-ui-kit/react";
import { WorkDetails as VueDetails } from "@shiluyuan/agent-ui-kit/vue";
import { workDetailsView } from "@shiluyuan/agent-ui-kit/core";

const render = props => Promise.all([
  renderToStaticMarkup(createElement(ReactDetails, props)),
  renderToString(createSSRApp({ render: () => h(VueDetails, props) })),
]);

const sources = [
  { id: "a", label: "计划", text: "原文 A" },
  { id: "b", label: "已锁定", text: "原文 B", canOpen: false, canRemove: false },
];
const steps = [
  { id: "a", title: "比对", status: "succeeded", durationMs: 1000, group: "评审" },
  { id: "b", title: "检查", status: "failed", owner: "审查员", detail: "等待复核", group: "评审" },
  { id: "c", title: "<b>审核</b>", status: "waiting", attempt: 2 },
  { id: "d", title: "处理", status: "failed", canRetry: false, group: "评审" },
  { id: "e", title: "返回", status: "retrying", group: "评审", attempt: 3 },
];

test("preserves execution order, summarizes consecutive groups, and exposes only approved actions", () => {
  const calls = [];
  const [refs, flow] = workDetailsView({
    sources, steps,
    onOpenSource: id => calls.push(["open", id]),
    onRemoveSource: id => calls.push(["remove", id]),
    onRetryStep: id => calls.push(["retry", id]),
  });
  assert.equal(flow.summary, "已完成 1/5 · 失败 2 · 等待中 1 · 重试中 1");
  assert.equal(refs.summary, "2");
  assert.deepEqual(flow.groups.map(g => [g.name, g.summary, g.rows.map(r => r.id)]), [
    ["评审", "已完成 1/2 · 失败 1", ["a", "b"]],
    [undefined, undefined, ["c"]],
    ["评审", "已完成 0/2 · 失败 1 · 重试中 1", ["d", "e"]],
  ]);
  assert.deepEqual(calls, []);
  for (const part of [refs, flow]) for (const group of part.groups) {
    for (const row of group.rows) for (const action of row.actions) action.run();
  }
  assert.deepEqual(calls, [["open", "a"], ["remove", "a"], ["retry", "b"]]);
});

test("React and Vue omit empty sections, raw fields and collapsed excerpts", async () => {
  for (const html of await render({ sources: [], steps: [] })) assert.doesNotMatch(html, /auk-work/);
  for (const html of await render({
    sources,
    steps: steps.map(s => ({ ...s, raw: "private", evidence: [{ label: "结果", text: "证据 A" }] })),
  })) {
    assert.match(html, /任务来源/);
    assert.match(html, /执行步骤/);
    assert.match(html, /已完成 1\/5/);
    assert.match(html, /第 2 次/);
    assert.match(html, /第 3 次/);
    assert.match(html, /&lt;b&gt;审核&lt;\/b&gt;/);
    assert.doesNotMatch(html, /data-action=|等待复核|<b>|原文 A|证据 A|private/);
  }
});

test("custom labels, locale and initial visibility agree in React and Vue", async () => {
  for (const html of await render({
    sources, steps, lang: "en", sourcesOpen: true, stepsOpen: false,
    sourceTitle: "Inputs", stepTitle: "Checks", onOpenSource: assert.fail, onRetryStep: assert.fail,
  })) {
    assert.equal((html.match(/data-action="open"/g) || []).length, 1);
    assert.match(html, /Open source 计划/);
    assert.match(html, /Inputs/);
    assert.match(html, /Checks/);
    assert.match(html, /Completed 1\/5 · Failed 2 · Waiting 1 · Retrying 1/);
    assert.doesNotMatch(html, /data-action="retry"|原文 A|审查员/);
  }
});

test("missing or invalid metrics do not become zero-duration work", () => {
  const durations = [0, 33.9, 1250, 60001, 7000000, NaN, -1, Infinity, undefined];
  const [flow] = workDetailsView({
    steps: durations.map((durationMs, i) => ({ id: String(i), title: "Step", durationMs, status: "paused" })),
  });
  assert.deepEqual(flow.groups[0].rows.map(r => r.duration),
    ["0 ms", "33 ms", "1.2 s", "1 min 0 s", "1 h 56 min", undefined, undefined, undefined, undefined]);
});

test("selected step opens only matching evidence, even if a source uses the same ID", async () => {
  for (const html of await render({ sources, steps, initialStepId: "b", stepsOpen: false, sourcesOpen: true })) {
    assert.match(html, /data-selected="true"/);
    assert.match(html, /等待复核/);
    assert.doesNotMatch(html, /原文 B|原文 A/);
  }
  for (const html of await render({ steps, initialStepId: "missing", stepsOpen: false })) {
    assert.doesNotMatch(html, /data-selected|等待复核/);
  }
});

test("compact projection bounds visible steps and prioritizes failures without copying private data", async () => {
  const { workProgressView } = await import("@shiluyuan/agent-ui-kit/core");
  const history = Array.from({length: 10000}, (_, i) => ({id: String(i), title: "读取", status: "succeeded", detail: "private"}));
  const active = { id: "x", status: "running", title: "review", evidence: [{label: "private", text: "private"}] };
  const view = workProgressView([...history, active, ...steps], "en");
  assert.deepEqual(view.rows.map(r => r.id), ["x", "b", "d"]);
  assert.equal(view.rows[0].state, "Running");
  assert.equal(view.done, 10001);
  assert.equal(view.failed, 2);
  assert.equal(view.total, 10006);
  assert.doesNotMatch(JSON.stringify(view), /private/);
  assert.equal(workProgressView(history).rows[0].id, "9999");
  assert.deepEqual(workProgressView([]).rows, []);
});

test("projects exact split and join edges from shuffled data and preserves failure focus", async () => {
  const { inspectedNode } = await import("@shiluyuan/agent-ui-kit/core");
  const plan = [
    { ...steps[2], dependsOn: ["a","b"] },
    { ...steps[0], dependsOn: ["d"] },
    { ...steps[1], dependsOn: ["d"] },
    { ...steps[3], status: "succeeded", dependsOn: [] },
  ];
  const props = { steps: plan, showDependencies: true };
  const graph = workDetailsView(props)[0].graph;
  assert.deepEqual(graph.layers.map(l => l.nodes.map(n => n.row.id)), [["d"],["a","b"],["c"]]);
  assert.deepEqual(graph.layers[2].links.map(l => [l.from,l.to]), [["a","c"],["b","c"]]);
  assert.equal(inspectedNode(graph).row.id, "b");
  assert.equal(inspectedNode(graph,"c").before.length, 2);
  assert.equal(workDetailsView({steps:plan})[0].graph, undefined);
  for (const html of await render({ ...props, lang:"en" })) assert.match(html,/Dependencies/);
});

test("incomplete, wide, ambiguous and cyclic graphs fall back to the original step list", () => {
  for (const parents of [
    [[],["x"]], [["1"],["0"]], [[],["0","0"]], [[],["0"],["1","2"]],
    [[],[],[],[],[],["0"]], [[],undefined], [[],["0"],["2"]],
    Array.from({length:49}, (_,i) => i ? [String(i-1)] : []),
  ]) {
    const plan = parents.map((dependsOn,i) => ({...steps[0],id:String(i),dependsOn}));
    const [part] = workDetailsView({steps:plan,showDependencies:true});
    assert.equal(part.graph, undefined);
    assert.equal(part.groups.flatMap(g => g.rows).length, parents.length);
  }
});


test("shuffled DAGs retain all parent labels and separate skip edges from adjacent curves", async () => {
  const plan = [
    { ...steps[2], dependsOn: ["a", "d", "b"] },
    { ...steps[0], dependsOn: ["d"] },
    { ...steps[1], dependsOn: ["a"] },
    { ...steps[3], dependsOn: [] },
  ];
  const props = { steps: plan, showDependencies: true };
  const graph = workDetailsView(props)[0].graph;
  assert.deepEqual(graph.layers.map(l => l.nodes.map(n => n.row.id)), [["d"],["a"],["b"],["c"]]);
  const last = graph.layers.at(-1);
  assert.deepEqual(last.links.map(l => [l.from, l.to]), [["b","c"]]);
  const [join] = last.nodes;
  assert.deepEqual(join.earlier, { ids: ["a","d"], label: "跨层依赖 2" });
  assert.equal(join.before.length, 3);
  assert.match(join.label, /前置步骤 比对 .*处理 .*检查/);
  const en = workDetailsView({ ...props, lang: "en" })[0].graph;
  assert.equal(en.layers.at(-1).nodes[0].earlier.label, "+2 earlier");
  for (const html of await render(props)) assert.match(html, /依赖图/);
});

test("wall time preserves concurrency, excludes missing starts and never creates clocks from stale durations", async () => {
  const epoch = Date.parse("2026-12-17T10:00:00.000Z");
  const stamp = offset => new Date(epoch + offset).toISOString();
  const timed = [
    { ...steps[0], startedAt: stamp(500) },
    { ...steps[1], startedAt: stamp(0), durationMs: 750 },
    { ...steps[2], startedAt: stamp(250), status: "running", durationMs: 30000 },
    { ...steps[3], startedAt: "2026-02-30T10:00:00.000Z" },
    steps[4],
  ];
  const props = { steps: timed, nowMs: epoch + 2000, showTimeline: true, timeZone: "Asia/Shanghai" };
  const [flow] = workDetailsView(props);
  assert.deepEqual(flow.groups.flatMap(g => g.rows.map(r=>r.id)), ["a","b","c","d","e"]);
  assert.deepEqual(flow.timeline.rows.map(row => [row.id, row.timing.offset, row.timing.width, row.duration]),
    [["b",0,37.5,"750 ms"],["c",12.5,87.5,"1.7 s"],["a",25,50,"1 s"]]);
  assert.equal(flow.timeline.rows[0].timing.clock,"18:00:00");
  assert.equal(workDetailsView({...props, nowMs:epoch})[0].timeline.rows[1].duration,undefined);
  assert.equal(workDetailsView({...props, timeZone:"bad-zone"})[0].timeline.rows[0].timing.clock,"10:00:00");
  assert.equal(workDetailsView({...props,steps:[...timed,timed[0]]})[0].timeline,undefined);
  assert.equal(workDetailsView({...props,steps})[0].timeline,undefined);
  assert.equal(workDetailsView({...props,showTimeline:false})[0].timeline,undefined);
  for (const html of await render({...props, onRetryStep: assert.fail, retryLabel:"查看恢复方式"})) {
    assert.match(html,/时间线/);
    assert.match(html,/查看恢复方式 检查/);
    assert.doesNotMatch(html,/查看恢复方式 处理|auk-time-track/);
  }
});

test("marks only real downstream dependencies, including cross-layer and diamond joins", async () => {
  const {downstreamSteps} = await import("@shiluyuan/agent-ui-kit/core");
  const edges = [[],[],["b"],["b","c"],["a","b","d"]];
  const [flow] = workDetailsView({steps:steps.map((s,i)=>({...s,dependsOn:edges[i]})),showDependencies:true});
  assert.deepEqual([...downstreamSteps(flow.graph,"b")],["c","d","e"]);
  assert.deepEqual([...downstreamSteps(flow.graph,"a")],["e"]);
  assert.deepEqual([...downstreamSteps(flow.graph,"e")],[]);
});
