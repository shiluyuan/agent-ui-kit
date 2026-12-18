// Lucide v0.468.0 icon nodes, ISC and MIT. See LICENSE-Lucide.
import type { Render } from "./decision-views.js";
const nodes = {
  ChevronDown: [["path", { d: "m6 9 6 6 6-6", key: "qrunsl" }]],
  ChevronRight: [["path", { d: "m9 18 6-6-6-6", key: "mthhwq" }]],
  Check: [["path", { d: "M20 6 9 17l-5-5", key: "1gmf2c" }]],
  Wrench: [
    [
      "path",
      {
        d: "M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z",
        key: "cbrjhi",
      },
    ],
  ],
  Sparkles: [
    [
      "path",
      {
        d: "M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z",
        key: "4pj2yx",
      },
    ],
    ["path", { d: "M20 3v4", key: "1olli1" }],
    ["path", { d: "M22 5h-4", key: "1gvqau" }],
    ["path", { d: "M4 17v2", key: "vumght" }],
    ["path", { d: "M5 18H3", key: "zchphs" }],
  ],
  Diamond: [
    [
      "path",
      {
        d: "M2.7 10.3a2.41 2.41 0 0 0 0 3.41l7.59 7.59a2.41 2.41 0 0 0 3.41 0l7.59-7.59a2.41 2.41 0 0 0 0-3.41l-7.59-7.59a2.41 2.41 0 0 0-3.41 0Z",
        key: "1f1r0c",
      },
    ],
  ],
} as const;
export function traceIcon<T>(h: Render<T>, name: keyof typeof nodes) {
  return h(
    "svg",
    {
      class: "auk-trace-icon",
      "aria-hidden": true,
      viewBox: "0 0 24 24",
      width: 13,
      height: 13,
      stroke: "currentColor",
      fill: "none",
    },
    ...nodes[name].map(([tag, attrs]) => h(tag, attrs)),
  );
}
