"use client";
import { useEffect, useState, type ReactNode } from "react";
import { agentPanelView, type AgentPanelOptions } from "../core/agent-panel.js";
import { createPanelInteraction, panelIcon } from "../dom/agent-panel.js";

export type { AgentPanelLabels, AgentPanelMode, AgentPanelOptions } from "../core/agent-panel.js";
export interface AgentPanelProps extends AgentPanelOptions {
  children?: ReactNode;
}

export function AgentPanel(props: AgentPanelProps) {
  const panel = agentPanelView(props);
  const [interaction] = useState(createPanelInteraction);
  const divider = panel.resize && interaction.divider(panel.resize);
  useEffect(() => {
    if (!panel.collapsed) interaction.afterExpand();
  }, [interaction, panel.collapsed]);

  return (
    <section
      className="auk-agent-panel" aria-label={panel.title}
      data-mode={panel.mode} data-collapsed={panel.collapsed} hidden={panel.hidden}
      style={panel.mode === "side" && !panel.collapsed ? { inlineSize: panel.width } : undefined}
    >
      {panel.showBar && (
        <div className="auk-agent-panel-bar">
          <strong title={panel.title}>{panel.title}</strong>
          {panel.controls.map(control => (
            <button
              key={control.key} type="button" data-action={control.action}
              title={control.label} aria-label={control.label}
              aria-expanded={control.key === "collapse" ? !panel.collapsed : undefined}
              onMouseDown={interaction.beforeClick} onClick={control.request}
            >
              <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24">
                <path d={panelIcon[control.action]} />
              </svg>
            </button>
          ))}
        </div>
      )}
      <div className="auk-agent-panel-body" hidden={panel.collapsed} onBlur={interaction.onBodyBlur}>
        {props.children}
      </div>
      {divider && (
        <div
          className="auk-agent-panel-divider" tabIndex={0} {...divider.attrs}
          onKeyDown={divider.keydown} onPointerDown={divider.pointerdown}
          onPointerMove={divider.pointermove} onPointerUp={divider.finish}
          onPointerCancel={divider.finish} onLostPointerCapture={divider.finish}
        />
      )}
    </section>
  );
}
