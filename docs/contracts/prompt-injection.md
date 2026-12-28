# Prompt injection event

The Kernel adapter exposes the runtime receipt for a live prompt injection as a public `prompt.injection` event. The event is scoped to the owning run and carries only the stable client request ID and terminal delivery state.

```json
{
  "type": "prompt.injection",
  "data": {
    "clientRequestId": "inject-1",
    "state": "accepted"
  }
}
```

The state is `accepted`, `rejected`, or `unconfirmed`. A host may keep a request in `deferred` while the adapter waits for the next model step, but that provisional RPC response is not committed to the replay stream. The UI Kit prompt-injection controller can settle the matching request from this event. Providers and raw SDK packets stay behind the adapter boundary.

The controller accepts the Kernel RPC shape `{ state: "deferred" }` or the UI callback shape `{ status: "deferred" }`. Both keep the same request pending and prevent a duplicate submission. A timeout sets `unconfirmed` and keeps the request ID for reconciliation. Use a confirmed receipt for asynchronous transports. Returning `void` preserves the legacy behavior of confirming delivery immediately.

```ts
import { createPromptInjection, type AgentEvent, type PromptInjectionOptions } from "@shiluyuan/agent-ui-kit/core";

function bindInjection(options: PromptInjectionOptions) {
  const controller = createPromptInjection(options);
  const onEvent = (event: AgentEvent) => controller.settleEvent(event);
  return { controller, onEvent };
}
```

Pass authorized public events to `onEvent`, including those received after reconnect. The controller checks the session, run and request ID before settling. Once accepted or rejected, a duplicate replay or late RPC response cannot change that result. Dispose the controller when leaving its turn. The server must validate the expected turn and authorize the target run before calling Kernel.
