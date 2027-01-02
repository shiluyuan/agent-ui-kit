import type { Operation } from "fast-json-patch";
import type { JsonValue } from "../core/runtime-to-ui.js";

export type SurfaceStatus = "open" | "closed" | "expired" | "error";
export type SurfaceEventType =
  | "surface.opened"
  | "surface.updated"
  | "surface.patch"
  | "surface.action_requested"
  | "surface.action_submitted"
  | "surface.closed"
  | "surface.expired"
  | "surface.error";

export interface SurfaceNode {
  readonly id: string;
  readonly component: string;
  readonly props?: Readonly<Record<string, JsonValue>>;
  readonly children?: readonly SurfaceNode[];
}

export interface SurfaceEnvelope<T extends SurfaceEventType = SurfaceEventType> {
  readonly version: 1;
  readonly id: string;
  readonly sequence: number;
  readonly sessionId: string;
  readonly runId: string | null;
  readonly surfaceId: string;
  readonly catalogId: string;
  readonly revision: number;
  readonly createdAt: string;
  readonly type: T;
  readonly data: SurfaceEventData[T];
}

export type SurfaceEvent = {
  [T in SurfaceEventType]: SurfaceEnvelope<T>;
}[SurfaceEventType];

export interface SurfaceEventData {
  "surface.opened": {
    readonly tree: SurfaceNode;
    readonly data?: JsonValue;
  };
  "surface.updated": {
    readonly tree?: SurfaceNode;
    readonly data?: JsonValue;
  };
  "surface.patch": {
    readonly baseRevision: number;
    readonly target: "tree" | "data";
    readonly patch: readonly Operation[];
  };
  "surface.action_requested": {
    readonly actionId: string;
    readonly name: string;
    readonly input?: JsonValue;
  };
  "surface.action_submitted": {
    readonly actionId: string;
    readonly name: string;
    readonly input?: JsonValue;
  };
  "surface.closed": { readonly reason?: string };
  "surface.expired": { readonly reason?: string };
  "surface.error": { readonly code: string; readonly message: string };
}

export interface SurfaceState {
  readonly version: 1;
  readonly surfaceId: string;
  readonly sessionId: string;
  readonly runId: string | null;
  readonly catalogId: string;
  readonly revision: number;
  readonly status: SurfaceStatus;
  readonly tree: SurfaceNode | null;
  readonly data: JsonValue | null;
  readonly lastAction?: {
    readonly actionId: string;
    readonly name: string;
    readonly input?: JsonValue;
    readonly type: "requested" | "submitted";
  };
  readonly error?: { readonly code: string; readonly message: string };
}

export interface SurfaceLimits {
  readonly maxDepth?: number;
  readonly maxNodes?: number;
  readonly maxBytes?: number;
  readonly maxPatchOperations?: number;
}
