import { useRef, useEffect } from "react";
import {
  mountDataWorkspace,
  type WorkspaceOptions,
} from "../workspace/index.js";
export function DataWorkspace({ options }: { options: WorkspaceOptions }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => mountDataWorkspace(ref.current!, options), [options]);
  return <div ref={ref} />;
}
