import type { SurfaceEnvelope } from "../../../surfaces/types.js";
import { assertSurfaceEnvelope, createSurfaceRuntime, type SurfaceRuntimeOptions } from "../../../surfaces/runtime.js";

/** OpenUI frames are transported as newline-delimited JSON and validated as surfaces. */
export function createOpenUiStreamParser(onFrame: (frame: SurfaceEnvelope) => void) {
  let buffer = "";
  return {
    push(chunk: string) {
      if (typeof chunk !== "string") throw new TypeError("OpenUI chunk must be text");
      buffer += chunk;
      if (buffer.length > 2 * 1024 * 1024) throw new TypeError("OpenUI stream is too large");
      while (true) {
        const line = buffer.indexOf("\n");
        if (line < 0) break;
        const raw = buffer.slice(0, line).trim();
        buffer = buffer.slice(line + 1);
        if (!raw) continue;
        const value: unknown = JSON.parse(raw);
        assertSurfaceEnvelope(value);
        onFrame(value as SurfaceEnvelope);
      }
    },
    end() {
      const raw = buffer.trim();
      buffer = "";
      if (!raw) return;
      const value: unknown = JSON.parse(raw);
      assertSurfaceEnvelope(value);
      onFrame(value as SurfaceEnvelope);
    },
  };
}

export function createOpenUiSurfaceRuntime(options: SurfaceRuntimeOptions) {
  return createSurfaceRuntime(options);
}

export const openUiVersion = "surface-json/1" as const;
