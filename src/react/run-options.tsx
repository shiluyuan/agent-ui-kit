"use client";
import type { Payload } from "../core/types.js";
import { useSettings } from "./theme.js";

export interface RunOptionsProps {
  options: Payload<"run.options">;
  modelId?: string;
  modeId?: string;
  onModelChange?: (id: string) => void;
  onModeChange?: (id: string) => void;
  onCommand?: (id: string) => void;
}

/** Selectors are controlled by the host. Only callbacks explicitly bound by the host create controls. */
export function RunOptions({
  options,
  modelId,
  modeId,
  onModelChange,
  onModeChange,
  onCommand,
}: RunOptionsProps) {
  const { labels } = useSettings();
  function choice(
    title: string,
    entries: typeof options.models,
    value: string | undefined,
    choose?: (id: string) => void,
  ) {
    if (!choose || !entries?.length) return null;
    const selected = entries.some((e) => e.id === value) ? value : "";
    return (
      <label>
        {title}{" "}
        <select
          value={selected}
          onChange={(e) => choose(e.currentTarget.value)}
        >
          <option disabled value="">
            —
          </option>
          {entries.map((e) => (
            <option key={e.id} value={e.id}>
              {e.label || e.id}
            </option>
          ))}
        </select>
      </label>
    );
  }
  return (
    <div className="auk-options">
      {choice(
        labels.model,
        options.models,
        modelId ?? options.currentModelId,
        onModelChange,
      )}
      {choice(
        labels.mode,
        options.modes,
        modeId ?? options.currentModeId,
        onModeChange,
      )}
      {onCommand &&
        options.commands?.map((c) => (
          <button key={c.id} type="button" onClick={() => onCommand(c.id)}>
            {"/" + c.id}
          </button>
        ))}
    </div>
  );
}
