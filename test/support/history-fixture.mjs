import { projectArk } from "@shiluyuan/agent-ui-kit/adapters/ark";
import { projectLoomTool } from "@shiluyuan/agent-ui-kit/adapters/loom";
export const runId = "history", sessionId = "mixed";
export function historyFixture(count, scenario) {
  const events = [];
  let seq = 0;
  function event(draft) {
    return { version: 1, id: String(++seq), sequence: seq, sessionId, createdAt: "2026-01-01T00:00:00Z", ...draft };
  }
  function message(i) {
    return projectArk("message.committed", { message: { id: "m"+i, role: "assistant", content: "Note "+i } },
      { runId, sourceSequence: seq+1 })[0];
  }
  events.push(event({ runId, type: "run.started", data: {} }));
  events.push(event({ runId, type: "approval.requested", data: {
    requestId: "old", title: "Archive notes?", options: [{ id: "yes", label: "Archive", effect: "allow", scope: "once" }],
  } }));
  for (let i = 1; i < count; i++) {
    if (scenario && i % 8 === 0) {
      events.push(event({runId,type:"artifact.saved",data:{artifactId:"a"+i, version:1,title:"Report "+i,mediaType:"text/plain"}}));
      continue;
    }
    if (scenario && i % 8 === 1) {
      events.push(event({runId,type:"message.completed",data:{messageId:"m"+i,role:"assistant",text:"```js\nconst report = "+i+";\n```"}}));
      continue;
    }
    const draft = i % 2 ? message(i) : projectLoomTool("tool.completed",
      { toolCallId: "t"+i, name: "Read "+i, status: "completed" }, { runId, publicOutput: "Ready" })[0];
    events.push(event(draft));
  }
  return { events, event, nextMessage: () => event(message(seq)) };
}
