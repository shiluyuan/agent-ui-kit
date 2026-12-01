"use client";
import type { ReactNode } from "react";
import { useSettings } from "./theme.js";

export interface AgentShellProps {
  empty?: boolean;
  children?: ReactNode;
  sidebar?: ReactNode;
  inspector?: ReactNode;
  sidebarLabel?: string;
  inspectorLabel?: string;
  welcome?: ReactNode;
  toolbar?: ReactNode;
  composer?: ReactNode;
}

export function AgentShell({
  empty, children, sidebar, inspector, sidebarLabel = "Sessions",
  inspectorLabel = "Inspector", welcome, toolbar, composer,
}: AgentShellProps) {
  const { appearance } = useSettings();
  return (
    <div className="auk-shell">
      <div className="auk-shell-grid" data-layout={appearance.layout}
        data-surface={appearance.surface} data-composer={appearance.composer}
        data-empty={empty || undefined}>
        {sidebar != null && sidebar !== false && (
          <details className="auk-panel auk-sidebar" open>
            <summary>{sidebarLabel}</summary>{sidebar}
          </details>
        )}
        <div className="auk-shell-main">
          {empty && welcome}
          {children}
          {(toolbar != null || composer != null) && (
            <div className="auk-dock">
              {toolbar != null && <div className="auk-options">{toolbar}</div>}
              {composer}
            </div>
          )}
        </div>
        {inspector != null && inspector !== false && (
          <details className="auk-panel auk-inspector" open>
            <summary>{inspectorLabel}</summary>{inspector}
          </details>
        )}
      </div>
    </div>
  );
}
