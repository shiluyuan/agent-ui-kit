/** Presentation hints. These neither authorize tools nor filter the event log. */
export const agentFeatures = {
  tools: "tools.supported",
  frontendTools: "tools.clientProvided",
  approval: "humanInTheLoop.approvals",
  interrupts: "humanInTheLoop.interrupts",
  reasoning: "reasoning.supported",
  state: "state.snapshots",
  stateDelta: "state.deltas",
  memory: "state.memory",
  resume: "transport.resumable",
  images: "multimodal.input.image",
  files: "multimodal.input.file",
  pdf: "multimodal.input.pdf",
  audio: "multimodal.input.audio",
  video: "multimodal.input.video",
  structured: "output.structuredOutput",
  code: "execution.codeExecution",
} as const;
type Feature = keyof typeof agentFeatures;
export function discoverAgent(
  declaration: unknown,
  policy: {
    allow?: readonly Feature[];
    hide?: readonly Feature[];
    fallback?: readonly Feature[];
  } = {},
) {
  const map = new Map<Feature, "supported" | "unsupported" | "unknown">();
  for (const [name, path] of Object.entries(agentFeatures)) {
    let value: unknown = declaration;
    for (const key of path.split(".")) {
      value =
        value && typeof value === "object" && Object.hasOwn(value, key)
          ? (value as Record<string, unknown>)[key]
          : undefined;
    }
    map.set(
      name as Feature,
      value === true
        ? "supported"
        : value === false
          ? "unsupported"
          : "unknown",
    );
  }
  function visible(name: Feature) {
    if (
      policy.hide?.includes(name) ||
      (policy.allow && !policy.allow.includes(name))
    )
      return false;
    return (
      map.get(name) === "supported" ||
      (map.get(name) === "unknown" && !!policy.fallback?.includes(name))
    );
  }
  return {
    status: (feature: Feature) => map.get(feature),
    visible,
    enabled: [...map.keys()].filter(visible),
  };
}
export class AgentStateConflict extends Error {}
export interface AgentState<T> {
  version: number;
  value: T;
}
export function createSharedAgentState<T>(source: {
  load: (signal: AbortSignal) => Promise<AgentState<T>>;
  save: (
    version: number,
    value: T,
    signal: AbortSignal,
  ) => Promise<AgentState<T>>;
  onObserverError?: (error: unknown) => void;
}) {
  const controller = new AbortController(),
    { signal } = controller;
  let head: AgentState<T> | undefined,
    draft: { value: T } | undefined,
    busy = false,
    optimistic = false;
  const listeners = new Set<() => void>();
  const snapshot = () =>
    structuredClone({
      head,
      draft,
      optimistic,
      busy,
      value: optimistic && draft ? draft.value : head?.value,
    });
  function publish() {
    for (const fn of listeners)
      try {
        fn();
      } catch (e) {
        source.onObserverError?.(e);
      }
  }
  function accept(next: AgentState<T>, minimum: number) {
    signal.throwIfAborted();
    if (
      !Number.isSafeInteger(next.version) ||
      next.version < minimum ||
      !Object.hasOwn(next, "value")
    )
      throw Error("Invalid shared state version");
    head = structuredClone(next);
  }
  function begin() {
    signal.throwIfAborted();
    if (busy) throw Error("State update in progress");
    busy = true;
  }
  async function refresh() {
    begin();
    try {
      accept(await source.load(signal), head?.version ?? 0);
    } finally {
      busy = false;
      publish();
    }
    return snapshot();
  }
  return {
    refresh,
    snapshot,
    subscribe<V>(
      pick: (state: ReturnType<typeof snapshot>) => V,
      notify: (value: V) => void,
      equal: (a: V, b: V) => boolean = Object.is,
    ) {
      signal.throwIfAborted();
      let value = pick(snapshot());
      notify(value);
      const listener = () => {
        const next = pick(snapshot());
        if (!equal(value, next)) {
          value = next;
          notify(next);
        }
      };
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async update(value: T) {
      if (!head) throw Error("Load state first");
      const next = structuredClone(value);
      begin();
      draft = { value: next };
      optimistic = true;
      publish();
      try {
        accept(
          await source.save(head.version, structuredClone(next), signal),
          head.version + 1,
        );
        draft = undefined;
      } catch (error) {
        if (error instanceof AgentStateConflict && !signal.aborted)
          accept(await source.load(signal), head.version);
        throw error;
      } finally {
        optimistic = false;
        busy = false;
        publish();
      }
      return snapshot();
    },
    discard() {
      if (busy) throw Error("State update in progress");
      draft = undefined;
      publish();
    },
    dispose() {
      controller.abort();
      listeners.clear();
      head = undefined;
      draft = undefined;
    },
  };
}
export type AgentMiddleware<C, R> = (
  context: Readonly<C>,
  next: () => Promise<R>,
) => Promise<R>;
/** Use only for trusted extensions inside the authorization boundary. */
export function composeAgentMiddleware<C, R>(
  items: readonly AgentMiddleware<C, R>[],
  handler: (context: Readonly<C>) => Promise<R>,
) {
  const chain = items.slice();
  return async (context: C) => {
    const ctx = Object.freeze({ ...context });
    async function run(i: number): Promise<R> {
      if (i === chain.length) return handler(ctx);
      let used = false,
        closed = false;
      try {
        return await chain[i](ctx, () => {
          if (closed || used) throw Error("Repeated or late next");
          used = true;
          return run(i + 1);
        });
      } finally {
        closed = true;
      }
    }
    return run(0);
  };
}
export type FrontendRequest = {
  id: string;
  name: string;
  input: unknown;
  claim: string;
};
type ToolContent = string | readonly unknown[];
type FrontendReply = {
  kind: "tool";
  id: string;
  claim: string;
  status: "resolved" | "failed" | "denied" | "cancelled" | "timeout";
  content?: ToolContent;
};
interface FrontendTool {
  validate: (value: unknown) => boolean;
  run: (
    value: unknown,
    context: { signal: AbortSignal; idempotencyKey: string },
  ) => Promise<ToolContent>;
  timeoutMs?: number;
}
export function createFrontendTools(options: {
  authorize: (request: FrontendRequest) => boolean | Promise<boolean>;
  middleware?: readonly AgentMiddleware<FrontendRequest, ToolContent>[];
  maxClaims?: number;
}) {
  const tools = new Map<string, FrontendTool>(),
    cache = new Map<string, { key: string; promise: Promise<FrontendReply> }>();
  const active = new Map<string, AbortController>();
  const max = options.maxClaims ?? 1000;
  if (!Number.isSafeInteger(max) || max < 1)
    throw RangeError("Invalid claim budget");
  let disposed = false;
  async function run(
    request: FrontendRequest,
    controller: AbortController,
  ): Promise<FrontendReply> {
    const { id, claim, name } = request;
    const reply = (
      status: FrontendReply["status"],
      content?: ToolContent,
    ): FrontendReply => ({
      id,
      claim,
      kind: "tool",
      status,
      ...(content !== undefined ? { content } : {}),
    });
    const tool = tools.get(name);
    const { signal } = controller;
    if (!tool || signal.aborted) {
      active.delete(claim);
      return reply(signal.aborted ? "cancelled" : "denied");
    }
    const timer = setTimeout(
      () => controller.abort("timeout"),
      tool.timeoutMs ?? 30000,
    );
    try {
      const result = (async () => {
        if (
          !tool.validate(structuredClone(request.input)) ||
          (await options.authorize(structuredClone(request))) !== true
        )
          return reply("denied");
        signal.throwIfAborted();
        const invoke = composeAgentMiddleware(
          options.middleware ?? [],
          async (ctx) => {
            signal.throwIfAborted();
            if (
              tools.get(name) !== tool ||
              !tool.validate(ctx.input) ||
              JSON.stringify(ctx.input) !== JSON.stringify(request.input)
            )
              throw Error("Invalid input");
            return tool.run(ctx.input, { signal, idempotencyKey: claim });
          },
        );
        const content = await invoke(structuredClone(request));
        if (typeof content !== "string" && !Array.isArray(content))
          throw Error("Invalid result");
        return reply("resolved", structuredClone(content));
      })();
      return await Promise.race([
        result,
        new Promise<FrontendReply>((resolve) => {
          const stop = () =>
            resolve(
              reply(signal.reason === "timeout" ? "timeout" : "cancelled"),
            );
          if (signal.aborted) stop();
          else signal.addEventListener("abort", stop, { once: true });
        }),
      ]);
    } catch {
      return reply("failed");
    } finally {
      clearTimeout(timer);
      active.delete(claim);
    }
  }
  return {
    register(name: string, tool: FrontendTool) {
      const ms = tool.timeoutMs ?? 30000;
      if (
        disposed ||
        !name.trim() ||
        tools.has(name) ||
        !Number.isSafeInteger(ms) ||
        ms < 1 ||
        ms > 3600000
      )
        throw TypeError("Invalid tool registration");
      tools.set(name, tool);
      return () => {
        if (tools.get(name) === tool) tools.delete(name);
      };
    },
    execute(input: FrontendRequest) {
      if (disposed || !input.claim?.trim() || !input.id?.trim())
        throw Error("Missing live claim");
      const request = structuredClone(input),
        key = JSON.stringify(request),
        old = cache.get(input.claim);
      if (old && old.key !== key) throw Error("Claim conflict");
      if (old) return old.promise;
      if (cache.size >= max) throw Error("Start a new tool scope");
      const controller = new AbortController();
      active.set(request.claim, controller);
      const promise = Promise.resolve().then(() => run(request, controller));
      cache.set(input.claim, { key, promise });
      return promise;
    },
    cancel(claim: string) {
      active.get(claim)?.abort("cancelled");
    },
    dispose() {
      disposed = true;
      for (const c of active.values()) c.abort();
      cache.clear();
      tools.clear();
    },
  };
}
