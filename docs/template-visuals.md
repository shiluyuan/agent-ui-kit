# 模板外观回归

Morphic、Lobe UI 气泡、Lobe UI 文档流和 Solid Glass 共用一份 UI 事件日志。React 和 Vue 从相同的事件位置回放空会话、流式回复、工具结果和待审批状态。桌面使用 1363 × 936，手机使用 390 × 844，DPR 为 1。

| 模板 | 原图对照 | Kit 回归 |
| --- | --- | --- |
| Morphic | 空首页的输入区位置、尺寸与底色 | 空首页到会话状态的版式 |
| Lobe UI | 官方 ChatList 气泡示例的底色、角色左右对齐 | 气泡与文档流、工具和审批卡 |
| Solid Glass | 桌面会话栏与对话宽度、深色工作台构成 | 桌面三栏与手机折叠面板。原模板手机界面采用抽屉 |

参考图取自 [agent-ui-template 的固定提交](https://github.com/shiluyuan/agent-ui-template/tree/689e625984ef0e68f8db7845e57fc23055e4bf51/docs/evidence/acceptance)。来源路径、原文件 SHA-256、尺寸和裁剪区域见 [参考清单](../test/visual/reference/manifest.json)。Solid Glass 参考图裁取并排图的官方页面，移除顶部说明栏。报告提供完整尺寸的 Kit 截图与原图链接。

另外四套模板各取一个代表流程。Scira 在宿主来源菜单切换检索范围，assistant-ui 通过消息操作插槽复制完整回复，Kokonut 呈现五步工具进度和随后可提交的审批，Voice Studio 通过产物插槽播放有版本的 WAV 样音。浏览器检查选中项、剪贴板内容、进度值、审批回执和音频解码播放。音频由本地测试宿主提供，时长一秒。来源检索、语音生成和业务授权由接入应用实现。

CI 对原有 64 个画面及新增的 20 个代表状态执行断言，再比较桌面和手机截图基准。缩略图比较考察整体变化面积和局部色差，便于发现输入区、卡片或状态按钮的意外位移。字形、图标、原模板交互和特定业务内容仍需在宿主内做同状态验收。

初始基准由 [Chromium 141.0.7390.37 的采集作业](https://github.com/shiluyuan/agent-ui-kit/actions/runs/46813390712) 生成。

## 本地复测

```sh
npm ci
npm run build
npx playwright-core install chromium
python3 -m pip install Pillow==11.3.0
npm run test:visual
```

打开 `visual-output/index.html` 查看分组画面和布局数据。需要更新基准时运行 `npm run test:visual -- --record`，审阅候选画面后将 `visual-output/candidates` 中的 PNG 提交到 `test/visual/baseline`。CI 固定 Playwright、Chromium 与运行环境。其他操作系统的系统字体和文本栅格化可能有差异。

[配置示例](../examples/template-appearance.mjs)可复制到宿主。通过 Kit 的插槽提供品牌文案、输入区、会话列表和文件面板。[外观参数与插槽说明](appearance.md)
