# Prompt injection receipts

`prompt.injection` belongs to one run. Its public payload contains only the client request ID and a delivery state. It has a separate identity from a steer receipt (`input.receipt`) even when the IDs match.

```json
{
  "type": "prompt.injection",
  "data": {
    "clientRequestId": "inject-1",
    "state": "accepted"
  }
}
```

| State | Evidence |
| --- | --- |
| `deferred` | Awaiting delivery. The worker normally returns this on the RPC. Do not manufacture an event for an RPC reply. |
| `accepted` | The runtime acknowledged delivery. The model still decides how to use the update. |
| `applied` | The host confirmed the update was added to the current prompt. |
| `rejected` | The runtime rejected this request. |
| `unconfirmed` | Delivery could not be established. Check the original request before attempting another submission. |

The five values above follow the Kernel event schema. A workspace receipt may also report `expired`. This is a controller state only. The controller treats `submitted` and `{ state: "accepted", delivery: "deferred" }` as provisional. An RPC may return either `{ state }` or `{ status }`. Legacy callbacks returning `void` must only do so after confirming delivery.

```ts
import { createPromptInjection, type AgentEvent, type PromptInjectionOptions } from "@shiluyuan/agent-ui-kit/core";

function bindInjection(options: PromptInjectionOptions) {
  const controller = createPromptInjection(options);
  const onEvent = (event: AgentEvent) => controller.settleEvent(event);
  return { controller, onEvent };
}
```

Pass authorized public events to `onEvent`, including those received after reconnect. The controller matches the session, run and request ID. A local timeout or rejected transport promise keeps the same request pending for reconciliation. A committed `unconfirmed` event finishes the attempt with an unknown result. A late RPC response cannot change a finished attempt. A closing `run.status` seals the controller and releases any pending text. Dispose it when leaving the turn. The server must validate the expected turn and authorize the target run before calling Kernel.

Replay and checkpoints preserve each receipt in a `prompt` entry. The React conversation shows it when `display.inputReceipts` is `"summary"`. For custom views use `promptDeliveryMessage(state, "zh" | "en")`. Never include the injection text, raw error, or provider packet in a public receipt.
