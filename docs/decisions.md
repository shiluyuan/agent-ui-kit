# 从 Agent 请求到用户决定

0.14.0 提供三个受控组件。React 从 `@shiluyuan/agent-ui-kit/react` 导入，Vue 从 `@shiluyuan/agent-ui-kit/vue` 导入。单独加载 `@shiluyuan/agent-ui-kit/decisions.css` 或使用完整样式。组件不发请求，宿主控制提交、重试、冲突和权限。

## 在任务中询问多个问题

```tsx
import { useState } from "react";
import { DecisionFields } from "@shiluyuan/agent-ui-kit/react";
import { validAnswers, type Answers, type DecisionField } from "@shiluyuan/agent-ui-kit/core";
import "@shiluyuan/agent-ui-kit/decisions.css";

export function Question({fields, busy, submit}: {
  fields: DecisionField[];
  busy: boolean;
  submit: (answers: Answers) => void;
}) {
  const [answers, change] = useState<Answers>([]);
  const ready = !busy && validAnswers(fields, answers);
  return <form onSubmit={e => { e.preventDefault(); if (ready) submit(answers); }}>
    <DecisionFields fields={fields} answers={answers} disabled={busy} onChange={change}/>
    <button disabled={!ready}>回答并继续</button>
  </form>;
}
```

用问题 ID 和任务版本作为组件 key，防止切换任务后沿用旧答案。Vue 可用 `<DecisionFields :fields="fields" :answers="answers" :disabled="busy" @change="answers = $event" />`。接收模型输出时先调用 `validFields`。支持 1 至 6 个必答项，题目最长 160 字符且不能重复。单选和多选各有 2 至 8 个不同选项，每项最多 80 字符。文本每项最多 1000 字符，答案数组的 JSON 最多 4000 字符。

```json
[
  {"kind":"single","prompt":"周期","options":["按月","按年"]},
  {"kind":"multiple","prompt":"指标","options":["人数","成本","收入"]},
  {"kind":"text","prompt":"编号"}
]
```

对应答案可以是 `["按年",["人数","收入"],"A-19"]`。服务端从持久化的问题重新校验，使用任务、问题、版本和请求编号去重。回答不授予工具权限。

## 任务与审批

- 用 `WorkDetails` 展示任务步骤和依赖。在可编辑的检查点，把已授权伙伴按固定顺序投影为 `TeamPlan` 的 `items`，每项包含 `owner`、`title` 和 `status`。交换分工或改写任务后，`onChange(titles)` 返回同一顺序的新职责。宿主保存草稿，提交前核对任务版本、名单和权限。保存和恢复执行应由不同按钮触发。
- 服务端用 `compareLines(base, candidate)` 比较固定版本的文本，传给 `ChangeReview` 的 `changes`。用 `selected` 和 `onChange` 管理从 0 开始的下标。只提交下标，服务端重算差异，通过 `applySelection(base, changes, selected)` 合成新稿。为新稿签发新审批编号，用户再次查看完整内容并确认后才交付。
- 行差异保留换行符。相邻修改归在一起。合计超过 20 万字符、比较矩阵超过 50 万单元或超过 64 个变更块时按整篇处理。需要保持签名、证据或二进制格式的文件由宿主整体审批。

## 可选的 A2UI 1.0 表单输入

```js
import { basicCatalog, createFormSurface } from "@shiluyuan/agent-ui-kit/adapters/a2ui";
const receive = createFormSurface("report");
const send = (op, data) => receive({version:"1.0",[op]:{surfaceId:"report",...data}});
send("createSurface", {catalogId:basicCatalog});
send("updateComponents", {components:[
  {component:"Column",id:"root",children:["scope"]},
  {component:"TextField",id:"scope",label:"统计范围",value:{"@path":"/scope"}}
]});
const view = send("updateDataModel", {value:{scope:"本月"}});
// 用 view.fields 和 view.answers 初始化表单，用户的本地修改由宿主保存。
send("deleteSurface", {});
```

每个已授权的 surface 使用独立实例。按顺序处理消息，创建、删除或缺少子组件时返回 undefined。完整时返回 surfaceId、revision、fields 和 answers。非法消息抛出 TypeError，保持上一快照。组件更新会清除该字段的旧值。数据更新支持整对象或单个字段路径。字段必须先注册，路径为单层组件 ID。ChoicePicker 通过 options 中的 value 匹配 label，答案使用显示文字。只支持 Basic Catalog 的根 Column、TextField 和 ChoicePicker。禁止动作、外部资源、表达式、嵌套路径和自动回传数据。宿主负责消息去重与授权。Ark 直接使用受控表单，默认没有开放远程 surface 入口。

## 验证

运行 `npm test`，再设置 `CHROMIUM_PATH` 并运行 `npm run test:browser`。最小双框架示例见源码中的 `test/decisions-app.jsx`。
