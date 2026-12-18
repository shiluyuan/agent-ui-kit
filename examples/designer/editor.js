import {
  createAgentDesign,
  designRanges,
  exportAgentDesign,
  importAgentDesign,
  uiEventProfiles,
} from "@shiluyuan/agent-ui-kit/core";
import { controls as componentControls, sample } from "./components.js";
import { scene, steps } from "./scenes.js";
import { mount } from "./preview.jsx";
import { icons } from "./icons.js";
const $ = (id) => document.getElementById(id);
const all = (sel) => [...document.querySelectorAll(sel)];
function icon(name) {
  const ns = "http://www.w3.org/2000/svg",
    node = document.createElementNS(ns, "svg");
  for (const [k, v] of Object.entries({
    width: 15,
    height: 15,
    viewBox: "0 0 24 24",
    stroke: "currentColor",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "stroke-width": 1.75,
    fill: "none",
    "aria-hidden": true,
  }))
    node.setAttribute(k, v);
  for (const [tag, attrs] of icons[name]) {
    const child = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs))
      if (k !== "key") child.setAttribute(k, v);
    node.append(child);
  }
  return node;
}
for (const el of all("[data-icon]")) el.append(icon(el.dataset.icon));
const params = new URLSearchParams(location.search),
  clean = params.get("view") === "answer";
document.body.classList.toggle("clean", clean);
const key = "auk:designer:v1";
let current = "workbench",
  design = createAgentDesign(),
  review = true,
  stage = 7,
  timer = null,
  revision = 0;
function status(text, error = false) {
  $("saved").textContent = text;
  $("saved").dataset.err = String(error);
}
if (!clean)
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      design = importAgentDesign(raw);
      const remembered = localStorage.getItem(key + ":preset");
      current = ["workbench", "assistant", "sidebar", "coding"].includes(
        remembered,
      )
        ? remembered
        : "custom";
      status("已恢复本机配置");
    }
  } catch {
    status("未能读取本机配置", true);
  }
if (params.get("framework") === "vue") $("framework").value = "vue";
if (["sql", "error", "simple", "components"].includes(params.get("scene")))
  $("scene").value = params.get("scene");
width(current === "sidebar");
let preview = mount($("render"), $("framework").value);
function dialog(kind, text) {
  $("dialogTitle").textContent =
    kind === "query" ? "查询台 · 只读示例" : "查询结果 · 合成数据";
  $("value").textContent = text;
  $("modal").showModal();
}
let disposeSample;
function draw() {
  disposeSample?.();
  disposeSample = undefined;
  const demo = $("scene").value === "components";
  document.querySelector(".mode").hidden = demo;
  for (const key of ["play", "prev", "stage", "next"]) $(key).hidden = demo;
  $("demo").hidden = !demo;
  $("render").hidden = demo;
  if (demo) {
    $("empty").hidden = true;
    disposeSample = sample($("demo"), design);
    $("hits").textContent =
      "本地示例 · 仅支持 SELECT * FROM demo LIMIT n · 评论不保存";
    $("current").textContent =
      "示例仅支持 SELECT * FROM demo LIMIT n · 评论仅在本次预览有效";
    return;
  }
  const model = scene(design, stage, $("scene").value, review, dialog);
  preview.draw(model, revision);
  $("sample").style.setProperty("--paper", design.colors.backgroundColor);
  $("empty").hidden = !!model.rows.length || stage === 0;
  $("hits").textContent =
    "本阶段匹配 " +
    model.observed.length +
    " 帧 · " +
    [...new Set(model.observed)].join(" / ");
  $("stage").value = stage;
  $("current").textContent = steps[stage];
  $("prev").disabled = stage === 0;
  $("next").disabled = stage === 7;
  $("review").setAttribute("aria-pressed", String(review));
  $("finish").setAttribute("aria-pressed", String(!review && stage === 7));
}
function save() {
  try {
    localStorage.setItem(key, exportAgentDesign(design));
    localStorage.setItem(key + ":preset", current);
    status("已保存到本机");
  } catch {
    status("本机存储不可用，请导出配置", true);
  }
}
function change(patch) {
  design = createAgentDesign(design, patch);
  save();
  sync();
  draw();
}
function add(el, tag, text) {
  const n = document.createElement(tag);
  n.textContent = text;
  el.append(n);
  return n;
}
const controls = [];
for (const [title, fields] of Object.entries({
  正式回答: {
    fontSizeBody: "正文字号",
    lineHeight: "正文行高",
    paragraphGap: "段落间距",
    titleSize: "主标题",
    fontSizeCode: "代码字号",
  },
  思考与工具: {
    processSize: "过程字号",
    processLeading: "过程行高",
    processHeight: "最小行高",
    processIndent: "详情缩进",
    timeSize: "耗时字号",
  },
  表格: {
    tableSize: "表格字号",
    tableLeading: "表格行高",
    cellPadding: "上下内边距",
  },
})) {
  add($("type"), "h2", title);
  for (const [field, label] of Object.entries(fields)) {
    const row = add($("type"), "label", label),
      [min, max, step] = designRanges[field];
    for (const type of ["range", "number"]) {
      const el = add(row, "input", "");
      Object.assign(el, { type, min, max, step });
      el.setAttribute(
        "aria-label",
        label + (type === "number" ? "数值" : "滑块"),
      );
      el.dataset.field = field;
      const update = () => {
        if (el.value !== "" && el.validity.valid)
          change({ metrics: { [field]: el.valueAsNumber } });
        else sync();
      };
      if (type === "range") el.oninput = update;
      else el.onchange = update;
      controls.push(() => {
        el.value = String(design.metrics[field]);
      });
    }
  }
}
for (const [title, fields] of Object.entries({
  自动展开与收起: {
    expandWhileRunning: "运行中展开过程",
    collapseOnComplete: "回答完成后收起整个过程",
    collapseSummaries: "每段思考结束后收起",
    respectManualToggle: "保留用户手动展开状态",
  },
  可见内容: {
    showToolCount: "调用次数",
    showDuration: "步骤与总耗时",
    showFailures: "顶部异常数量",
    showPreviews: "单行参数预览",
    showDetails: "参数与结果详情",
    showCommentary: "过程说明与空间提示",
  },
  查询证据: { showEvidence: "展示核心 SQL", openEvidence: "默认展开核心 SQL" },
})) {
  add($("behavior"), "h2", title);
  for (const [field, label] of Object.entries(fields)) {
    const row = add($("behavior"), "label", label),
      input = add(row, "input", "");
    input.type = "checkbox";
    input.dataset.field = field;
    input.onchange = () => {
      review = false;
      revision++;
      change({ behavior: { [field]: input.checked } });
    };
    controls.push(() => {
      input.checked = design.behavior[field];
    });
  }
}
add(
  $("behavior"),
  "p",
  "切换行为后会恢复自动折叠规则。可用底部回放检查运行状态。",
);
for (const field of ["layout", "variant"]) {
  $(field).onchange = () => change({ [field]: $(field).value });
  controls.push(() => {
    $(field).value = design[field];
  });
}
const names = [
  "开始运行",
  "运行状态",
  "流式消息",
  "消息完成",
  "请求审批",
  "审批完成",
  "审批过期",
  "请求输入",
  "用户回答",
  "输入过期",
  "思考增量",
  "思考完成",
  "工具参数",
  "参数就绪",
  "开始执行",
  "执行进度",
  "工具完成",
  "活动快照",
  "活动更新",
  "产物保存",
  "消息快照",
  "关联任务",
  "更新任务",
  "扩展发布",
  "用量统计",
  "任务委派",
  "输入回执",
  "代码差异",
  "终端输出",
  "运行诊断",
  "运行选项",
  "运行能力",
];
uiEventProfiles.all.forEach((name, index) => {
  const row = add($("names"), "label", ""),
    input = add(row, "input", "");
  input.type = "checkbox";
  input.value = name;
  input.setAttribute("aria-label", name);
  add(row, "span", names[index]);
  add(row, "code", name);
  input.onchange = () =>
    change({
      events: input.checked
        ? [...design.events, name]
        : design.events.filter((t) => t !== name),
    });
  controls.push(() => {
    input.checked = design.events.includes(name);
  });
});
$("filter").oninput = () => {
  for (const row of all("#names label"))
    row.hidden = !row.textContent
      .toLowerCase()
      .includes($("filter").value.trim().toLowerCase());
};
for (const button of all("[data-set]"))
  button.onclick = () => {
    const set = button.dataset.set;
    change({
      events: uiEventProfiles[set],
      behavior: { showCommentary: set !== "chat" },
    });
  };
add($("colors"), "h2", "界面颜色");
for (const [k, label] of Object.entries({
  textColor: "正文",
  mutedColor: "思考、参数与耗时",
  accentColor: "强调与 SQL 关键字",
  backgroundColor: "回答背景",
  surfaceColor: "代码块背景",
  borderColor: "分隔线",
  dangerColor: "失败与异常",
})) {
  const row = add($("colors"), "label", label),
    code = add(row, "code", ""),
    el = add(row, "input", "");
  el.type = "color";
  el.setAttribute("aria-label", label);
  el.oninput = () => change({ colors: { [k]: el.value } });
  controls.push(() => {
    el.value = design.colors[k];
    code.textContent = el.value.toUpperCase();
  });
}
const ratio = add($("colors"), "p", "");
function light(hex) {
  return hex
    .slice(1)
    .match(/../g)
    .map((c) => Number.parseInt(c, 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    .reduce((s, c, i) => s + c * [0.2126, 0.7152, 0.0722][i], 0);
}
function sync() {
  componentControls($("components"), design, change);
  $("preset").value = current;
  $("count").textContent = design.events.length;
  for (const apply of controls) apply();
  for (const b of all("[data-set]"))
    b.setAttribute(
      "aria-pressed",
      String(
        JSON.stringify(design.events) ===
          JSON.stringify(uiEventProfiles[b.dataset.set]),
      ),
    );
  const c = design.colors,
    bg = light(c.backgroundColor);
  ratio.textContent = [
    ["正文", c.textColor],
    ["辅助文字", c.mutedColor],
  ]
    .map(([k, col]) => {
      const fg = light(col),
        v = (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
      return k + "对比度 " + v.toFixed(1) + "∶1" + (v < 4.5 ? "（偏低）" : "");
    })
    .join("　");
}
for (const tab of all("[data-page]"))
  tab.onclick = () => {
    if (
      tab.dataset.page !== "components" &&
      $("scene").value === "components" &&
      ["events", "behavior"].includes(tab.dataset.page)
    ) {
      $("scene").value = "knowledge";
      seek(7, true);
    }
    if (tab.dataset.page === "components") {
      $("scene").value = "components";
      seek(7);
    }
    for (const t of all("[data-page]"))
      t.setAttribute("aria-pressed", String(t === tab));
    for (const page of all(".options"))
      page.hidden = page.id !== tab.dataset.page;
  };
function playing(on) {
  clearInterval(timer);
  timer = null;
  $("play").replaceChildren(
    icon(on ? "Pause" : "Play"),
    on ? "暂停" : stage > 0 && stage < 7 ? "继续" : "回放",
  );
  if (on)
    timer = setInterval(() => {
      stage++;
      if (stage === 7) playing(false);
      draw();
    }, 1300);
}
function seek(n, opened = false) {
  if ($("scene").value === "components" && n !== 7)
    $("scene").value = "knowledge";
  if (stage === 7 || n === 0 || review !== opened) revision++;
  stage = n;
  review = opened;
  playing(false);
  draw();
}
$("stage").oninput = () => seek(+$("stage").value);
$("prev").onclick = () => seek(Math.max(stage - 1, 0));
$("next").onclick = () => seek(Math.min(stage + 1, 7));
$("review").onclick = () => seek(7, true);
$("finish").onclick = () => seek(7);
$("play").onclick = () => {
  if (timer) {
    playing(false);
    return;
  }
  if (stage === 7 || $("scene").value === "components") seek(0);
  playing(true);
};
$("scene").onchange = () => {
  revision++;
  seek(7, true);
};
$("framework").onchange = () => {
  preview.dispose();
  preview = mount($("render"), $("framework").value);
  draw();
};
function width(narrow) {
  document.body.classList.toggle("narrow", narrow);
  $("width").setAttribute("aria-pressed", String(narrow));
}
$("width").onclick = () => width(!document.body.classList.contains("narrow"));
function focusView(on) {
  document.body.classList.toggle("wide", on);
  const btn = $("focus");
  btn.title = on ? "显示配置面板" : "隐藏配置面板";
  btn.setAttribute("aria-label", btn.title);
  btn.replaceChildren(icon(on ? "SlidersHorizontal" : "Maximize2"));
}
$("focus").onclick = () => focusView(!document.body.classList.contains("wide"));
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !$("modal").open) focusView(false);
});
function load(value, preset) {
  design = value;
  current = preset;
  revision++;
  width(preset === "sidebar");
  save();
  sync();
  seek(7, true);
}
$("preset").onchange = () =>
  load(createAgentDesign($("preset").value), $("preset").value);
$("reset").onclick = () => {
  const preset = current === "custom" ? "workbench" : current;
  load(createAgentDesign(preset), preset);
};
$("import").onclick = () => $("file").click();
$("file").onchange = async () => {
  const file = $("file").files[0];
  if (!file) return;
  try {
    if (file.size > 32768) throw RangeError();
    load(importAgentDesign(await file.text()), "custom");
    status("已导入配置");
  } catch {
    status("配置无效，已保留当前设置", true);
  } finally {
    $("file").value = "";
  }
};
$("export").onclick = () => {
  const a = document.createElement("a");
  const url = URL.createObjectURL(
    new Blob([exportAgentDesign(design)], { type: "application/json" }),
  );
  a.download = "agent-design.json";
  a.href = url;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
sync();
draw();
