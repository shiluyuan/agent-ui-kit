/** Stable identities keep Runtime, UI, Surface and resource records separate. */
export function createAdapterIdentity(
  kind: "runtime" | "product" | "surface" | "resource",
  scope: { readonly sessionId: string; readonly runId?: string | null },
  id: string,
) {
  if (!/^\S.{0,511}$/.test(scope.sessionId) || !/^\S.{0,511}$/.test(id))
    throw new TypeError("Invalid adapter identity");
  return JSON.stringify([kind, scope.sessionId, scope.runId ?? null, id]);
}
