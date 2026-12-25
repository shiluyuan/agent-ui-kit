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
