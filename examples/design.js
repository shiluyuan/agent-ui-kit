import { resolveAgentDesign } from "@shiluyuan/agent-ui-kit/core";
import input from "./agent-design.json" with { type: "json" };
export const design = input ? resolveAgentDesign(input) : undefined;
