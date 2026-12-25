import React, { useId } from "react";
import "./mascot.css";

// The shell, glass and light sources share a shape language even at 28 px.
const bots = [
  {
    kind: "scout",
    light: "#8ce8ff",
    color: "#328aff",
    shade: "#193ed2",
    ink: "#0b174b",
    led: "#73f9ff",
  },
  {
    kind: "cat",
    light: "#ffe999",
    color: "#ff9e36",
    shade: "#e55719",
    ink: "#32172c",
    led: "#ffdb82",
  },
  {
    kind: "dj",
    light: "#e8d6ff",
    color: "#ac89ff",
    shade: "#6543d3",
    ink: "#22164c",
    led: "#eab6ff",
  },
  {
    kind: "sprout",
    light: "#bffff0",
    color: "#39dbad",
    shade: "#00947c",
    ink: "#07353e",
    led: "#8effd2",
  },
  {
    kind: "bunny",
    light: "#ffd6df",
    color: "#ff869e",
    shade: "#db3d70",
    ink: "#381734",
    led: "#ffbed7",
  },
  {
    kind: "chick",
    light: "#fffaa4",
    color: "#ffcf33",
    shade: "#ef8b0c",
    ink: "#302130",
    led: "#fff78a",
  },
];

function Pair({ children }) {
  return (
    <>
      {children}
      <g transform="translate(100 0) scale(-1 1)">{children}</g>
    </>
  );
}

function Crown({ kind, shell, shade }) {
  switch (kind) {
    case "cat":
      return (
        <Pair>
          <path d="M10 48 Q6 -1 19 7 Q30 12 41 25Z" fill={shell} stroke={shade} />
          <path d="M15 36 Q12 8 20 15 L32 25Z" fill="#b73924" />
          <path d="M17 33 Q16 16 19 18 L29 26Z" fill="#ffad88" />
        </Pair>
      );
    case "dj":
      return <path d="M8 58 C4 -7 96 -7 92 58" fill="none" stroke={shell} strokeWidth="8" />;
    case "sprout":
      return (
        <>
          <path d="M49 25 C45 9 55 1 75 2 Q73 25 49 25" fill={shell} stroke={shade} />
          <path d="M52 22 Q57 12 68 7 Q57 9 52 22" fill="#fff" />
          <path d="M49 25 Q29 29 24 8 Q48 4 49 25" fill="#78da67" stroke="#29b170" />
          <path d="M46 23 Q41 13 30 12Z" fill="#d5ff9d" />
        </>
      );
    case "bunny":
      return (
        <Pair>
          <path d="M26 37 C1 4 25 -16 39 24 L40 29Z" fill={shell} stroke={shade} />
          <path d="M28 29 C13 7 24 -2 34 25Z" fill="#f85777" />
          <path d="M28 29 C19 12 24 7 32 25Z" fill="#ffc4cd" />
        </Pair>
      );
    case "chick":
      return (
        <path
          d="M41 25 Q28 11 38 9 Q43 8 47 15 C51 -5 71 3 57 17 Q75 12 68 24Z"
          fill={shell}
          stroke={shade}
        />
      );
    default:
      return (
        <>
          <path d="M50 25 Q52 16 58 11" fill="none" stroke={shade} strokeWidth="5" />
          <circle cx="59" cy="9" r="7.5" fill={shell} stroke={shade} />
          <ellipse
            cx="57"
            cy="6"
            rx="3"
            ry="1.8"
            fill="#fff"
            opacity=".9"
            transform="rotate(-25 57 6)"
          />
        </>
      );
  }
}

function Expression({ kind, state, led, lamp }) {
  const happy = state === "happy";
  const worried = state === "error";
  const thinking = state === "thinking";
  const busy = state === "working" || state === "writing";
  let mouth = <path d="M44 65 Q50 72 56 65" />;
  if (worried) mouth = <path d="M44 69 Q50 62 56 69" />;
  else if (thinking) mouth = <circle cx="50" cy="67" r="2.5" fill={led} />;
  else if (happy) mouth = <path d="M42 64 Q50 77 58 64Z" fill={led} />;
  else if (kind === "cat" || kind === "bunny")
    mouth = <path d="M41 65 Q45 71 50 65 Q55 71 59 65" />;
  else if (kind === "chick")
    mouth = <path d="M44 65 Q50 61 56 65 L50 70Z" fill="#ffaf39" stroke="#ffaf39" />;

  return (
    <g className="am-gaze">
      <g className="am-blink">
        <Pair>
          {happy ? (
            <path d="M31 57 Q36 45 41 57" fill="none" stroke={led} strokeWidth="5" />
          ) : (
            <>
              <rect
                x={busy ? 31.5 : 31}
                y={busy ? 48 : 46}
                width={busy ? 9 : 10}
                height={busy ? 12 : 16}
                rx="5"
                fill={lamp}
              />
              {worried && <path d="M30 44 L40 41" stroke={led} strokeWidth="3" />}
            </>
          )}
        </Pair>
      </g>
      <g stroke={led} strokeWidth="3.5" fill="none">
        {mouth}
      </g>
    </g>
  );
}

export function Mascot({ index = 0, size = 40, state = "idle" }) {
  const id = useId();
  const { kind, light, color, shade, ink, led } = bots[index % bots.length] ?? bots[0];
  const shell = `url(#${id}-shell)`;
  const lamp = `url(#${id}-lamp)`;
  const cat = kind === "cat";
  const dj = kind === "dj";
  const lift = kind === "bunny" ? 5 : 0;
  return (
    <svg
      className="agent-demo-mascot"
      data-state={state}
      data-kind={kind}
      width={size}
      height={size}
      viewBox="0 0 100 100"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <radialGradient id={`${id}-shell`} cx=".37" cy=".13" r=".86">
          <stop stopColor={light} />
          <stop offset=".55" stopColor={color} />
          <stop offset="1" stopColor={shade} />
        </radialGradient>
        <linearGradient id={`${id}-glass`} x2="0" y2="1">
          <stop stopColor={ink} />
          <stop offset=".7" stopColor="#080e23" />
          <stop offset="1" stopColor={ink} />
        </linearGradient>
        <linearGradient id={`${id}-lamp`} x2="0" y2="1">
          <stop stopColor="white" />
          <stop offset="1" stopColor={led} />
        </linearGradient>
      </defs>
      <g className="am-pose">
        <g className="am-crown">
          <Crown kind={kind} shell={shell} shade={shade} />
        </g>
        <g transform={`translate(0 ${lift})`}>
          {!cat && (
            <Pair>
              <rect
                x="1"
                y={dj ? 38 : 44}
                width="17"
                height={dj ? 35 : 24}
                rx="8"
                fill={shell}
                stroke={shade}
              />
              <path d="M5 51 V58" stroke="white" strokeWidth="2.5" opacity=".8" />
            </Pair>
          )}
          <path
            d={
              dj || kind === "chick"
                ? "M50 18 C79 18 90 35 90 58 Q90 89 50 89 Q10 89 10 58 C10 35 21 18 50 18Z"
                : "M50 18 C79 18 90 26 92 54 C94 81 80 89 50 89 C20 89 6 81 8 54 C10 26 21 18 50 18Z"
            }
            fill={shell}
            stroke={shade}
          />
          <path d="M20 34 Q26 24 44 23 Q29 27 23 35 Q19 39 20 34" fill="white" opacity=".8" />
          <path d="M27 82 Q50 89 73 82 Q52 93 27 82" fill={light} opacity=".52" />
          {cat && (
            <path d="M42 19 L45 26 M50 19 V27 M58 19 L55 26" stroke={shade} strokeWidth="3.5" />
          )}
          <path
            d="M50 33 C74 33 83 38 83 56 C83 74 71 80 50 80 C29 80 17 74 17 56 C17 38 26 33 50 33Z"
            stroke={light}
            strokeWidth="1.5"
            fill={`url(#${id}-glass)`}
          />
          <path d="M21 55 Q19 33 66 37 Q36 39 21 55" fill="white" opacity=".22" />
          <Pair>
            <ellipse
              cx="26"
              cy="65"
              rx="3.8"
              ry="2.2"
              fill={kind === "scout" ? "#46baff" : "#ff8da4"}
            />
            {cat && <path d="M3 60 L14 62 M5 71 L15 68" stroke={shade} strokeWidth="3" />}
          </Pair>
          <Expression kind={kind} state={state} led={led} lamp={lamp} />
          {dj && (
            <path
              d="M74 16 Q76 28 87 29 Q76 30 74 42 Q72 30 61 29 Q72 28 74 16"
              fill="white"
              stroke={shade}
              strokeWidth="1.5"
            />
          )}
        </g>
      </g>
    </svg>
  );
}
