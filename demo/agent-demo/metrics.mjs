// Synthetic fixture. All amounts are in whole CNY, Monday through Sunday.
const series = [
  [
    "小红书",
    [3310, 4210, 4150, 3600, 5120, 6230, 5380],
    [3.21, 3.62, 3.45, 3.22, 3.85, 4.41, 3.97],
    196,
  ],
  [
    "抖音",
    [4520, 5100, 5760, 4310, 6280, 6950, 6080],
    [2.75, 2.99, 3.21, 2.83, 3.08, 3.48, 3.22],
    163,
  ],
  [
    "微信视频号",
    [1830, 2090, 2360, 2110, 2700, 3250, 2660],
    [2.01, 2.5, 2.73, 2.31, 2.56, 2.84, 2.66],
    174,
  ],
  [
    "天猫",
    [1780, 1510, 1640, 1400, 1810, 2240, 2020],
    [1.72, 2.09, 1.87, 1.68, 1.92, 2.16, 2.04],
    229,
  ],
];
const rows = series.flatMap(([channel, costs, ratios, price]) =>
  costs.map((spend, i) => {
    const revenue = Math.round(spend * ratios[i]);
    return {
      date: "2026-12-" + (14 + i),
      channel,
      spend,
      revenue,
      orders: Math.round(revenue / price),
    };
  }),
);
export function summarize(entries) {
  const total = (k) => entries.reduce((s, r) => s + r[k], 0);
  const spend = total("spend"),
    revenue = total("revenue");
  return { spend, revenue, orders: total("orders"), roi: +(revenue / spend).toFixed(2) };
}
const channels = series.map(([channel]) => ({
  channel,
  ...summarize(rows.filter((r) => r.channel === channel)),
}));
export const dataset = {
  name: "渠道投放明细.csv",
  range: "12.14 – 12.20",
  rows,
  channels,
  totals: summarize(rows),
};
