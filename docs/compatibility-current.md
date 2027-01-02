# 当前兼容清单

| 层 | 当前版本或范围 |
| --- | --- |
| UI Kit Package | `0.25.0-rc.3` 当前源码候选版 |
| Agent Kernel | `0.8.2-rc.1` Worker / Node Client / Host SDK |
| UI Event | `agent-ui.events/1` |
| Runtime to UI | `runtime-to-ui/1` |
| Kernel Host | `agent-kernel.host/1` |
| React | `>=18.3 <20` |
| Vue | `>=3.3 <4` |
| Node | `>=20.19` |
| AG-UI | 1.0 事件族适配 |
| A2UI | Basic Catalog 受控子集 |
| OpenUI | Surface JSON 流接线，完整 Lang 解析属于后续适配，不阻塞当前 P0 |

发布或联调时还需要记录 Kernel Worker、Client、Host、Runtime Event、Surface Event 和模型的实际提交或发行版本。当前仓库的正式版、候选版和历史验收记录不应混作同一套兼容性结论。
