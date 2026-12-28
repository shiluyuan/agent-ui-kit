# Agent UI Kit

[![CI](https://github.com/shiluyuan/agent-ui-kit/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/shiluyuan/agent-ui-kit/actions/workflows/test.yml) [![v0.24.0](https://img.shields.io/badge/release-v0.24.0-0969da)](https://github.com/shiluyuan/agent-ui-kit/releases/tag/v0.24.0) [![MIT](https://img.shields.io/badge/license-MIT-18794e)](LICENSE)

[简体中文](README.md) · [Offline Agent Demo](demo/agent-demo/README.md) · [Quick start](#explore-the-agent-demo-workspace-offline) · [Release notes](docs/releases/v0.24.0.md) · [API map](docs/modules.md) · [MIT](LICENSE)

> Agent Demo is the standalone UI Kit example. The real Ark product lives in [shiluyuan/ark-ai](https://github.com/shiluyuan/ark-ai) and is kept outside this repository's demo directory.

[Conversation workspaces, receipts and sharing](docs/conversation-workspace.md) · [Personal memory and answer versions](docs/conversation-workspace.md#个人记忆与回答版本) · [Process preferences and results](docs/turn-display.md)

Build a chat, a document assistant, or a multi-session workspace in **React or Vue 3**. Give users a way to inspect tool calls, approve a request, and return to a task after a disconnect. Both frameworks replay the same events. If you have your own design system, use the framework-independent `/core` entry point.

![An analytics dashboard with four weeks of ticket data on the left and a tool trace and answer in the assistant sidebar on the right](docs/images/sidebar.png)

*Custom React integration with synthetic support tickets.* The dashboard shows four weeks of data. The sidebar shows how the assistant checked the schema and queried the records before reporting that 36 of 120 tickets were formal complaints.

## Explore the Agent Demo workspace offline

Build the [single-file demo](demo/agent-demo/README.md#离线回放) with Git, Bash, npm, and Node.js 24.9 or later. The first build needs access to the npm registry or a complete local cache. If you already have the current main checkout, start at `npm ci` in the repository root.

```sh
git clone --branch main https://github.com/shiluyuan/agent-ui-kit.git
cd agent-ui-kit
npm ci
npm run demo:agent
```

Open `demo/agent-demo/build/Agent-Demo-Workspace.html` directly in a browser. Select a channel in the weekly report, check **源数据** (source data), then click **播放** (play) to replay the budget follow-up. The page uses synthetic data and two recorded turns. You can filter the charts and export CSV or Markdown offline. To ask new questions, follow the [server setup](demo/agent-demo/README.md#启动实时对话).

## Try an approval in the browser

Run the playground in the same checkout. It uses [sample events](docs/examples/conversation.jsonl) and needs no model key, database, or worker.

```sh
npm run demo
```

Open [127.0.0.1:4173](http://127.0.0.1:4173). The sample pauses before reading a file. Choose **允许一次** (allow once) or **拒绝** (deny), then switch the **外观** (appearance) selector to **三栏工作台** (three-column workspace). The new layout shows the same decision. Refresh to try the other choice. These actions change only the sample state.

To compare React and Vue, stop the demo with Ctrl+C and run `npm run demo:designer`. Open the address printed in the terminal. The [designer](docs/designer.md) lets you adjust spacing, colors, and event visibility, then [export a configuration](docs/studio.md) for a generated project.

## Choose a version

The current main branch is the [`0.25.0-rc.3` source candidate](docs/releases/v0.25.0-rc.3.md). Use [the source build](docs/first-run.md#从源码构建) for [live activity updates](docs/activity-stream.md) and [in-turn prompt delivery](docs/contracts/prompt-injection.md). Record the commit and artifact checksum. The [candidate profile](cli/compatibility-rc.json) requires `--kernel-rc`, Worker and Client `0.8.0-rc.5`, and Host `0.6.0-rc.5`. The [default profile](cli/compatibility.json) uses the stable Kernel.

## Install the stable release

Download the archive and `SHA256SUMS` from [v0.24.0](https://github.com/shiluyuan/agent-ui-kit/releases/tag/v0.24.0). Run these commands in a fresh directory with Bash, the GitHub CLI, and `sha256sum`.

```sh
set -e
mkdir -p vendor/ui
gh release download v0.24.0 --repo shiluyuan/agent-ui-kit --dir vendor/ui
(cd vendor/ui && sha256sum -c SHA256SUMS)
KIT="$PWD/vendor/ui/shiluyuan-agent-ui-kit-0.24.0.tgz"
test -s "$KIT"
npm init -y
npm install "$KIT" react@19 react-dom@19
node node_modules/@shiluyuan/agent-ui-kit/examples/replay.mjs react > conversation.html
grep -oF '提交时附上运行记录。' conversation.html
```

Check that the archive reports `OK`. The final command prints the assistant’s completed answer from the sample. This is a static HTML fragment. For Vue, install `vue@3` in place of both React packages and pass `vue` to the replay script. The library supports React 18.3 and 19, and Vue 3.3 through 3.x.

To build this stable version locally, run `npm ci` and `npm pack` in a checkout of the `v0.24.0` tag. Set `KIT` to the absolute path of the resulting archive in your new project, then continue from `npm init -y`. Keep the archive and lockfile together for reproducible installs.

## Start a working sidebar

On Linux x86_64, continue in the same project and terminal. This example uses the [v0.7.0 Rust worker](https://github.com/shiluyuan/agent-kernel/releases/tag/v0.7.0) and its bundled Node client. The target directory must be new.

```sh
mkdir -p vendor/kernel
gh release download v0.7.0 --repo shiluyuan/agent-kernel --dir vendor/kernel
(cd vendor/kernel && sha256sum -c SHA256SUMS)
WORKER="$PWD/vendor/kernel/agent-kernel-0.7.0-linux-x86_64.tar.gz"
./node_modules/.bin/create-agent ../doc-assistant --template sidebar --framework vue \
  --kit "$KIT" --kernel "$WORKER"
cd ../doc-assistant
npm install
npm run check:agent
npm start
```

Open the [document sidebar](http://127.0.0.1:4180/?mode=side), select some text, click **引用选区** (quote selection), and send it. The local worker echoes your text. Switch to the main conversation to check that the message appears once. The lightweight server keeps this session in memory until it exits.

## Choose a development path

| Goal | Start here |
| --- | --- |
| Embed chat in a dashboard | [AgentPanel](docs/agent-panel.md) keeps one subscription while the panel changes width or moves into the main area. |
| Build a workspace | [AgentShell](docs/integration.md#三栏工作台) combines navigation, a conversation, and an inspector for runs and pending decisions. |
| Generate a standalone app | [Six templates](docs/create-agent.md) support `--framework react` and `--framework vue`. Choose `chat`, `sidebar`, `floating`, `copilot`, `workspace`, or `multi-agent`. |
| Bring your own runtime | [Adapters](docs/adapters.md) map runtime events into the [UI event schema](docs/contracts/ui-event.schema.json). Use [snapshots and cursors](docs/protocol.md) to resume a stream. |

Import components from `@shiluyuan/agent-ui-kit/react` or `@shiluyuan/agent-ui-kit/vue` and load `@shiluyuan/agent-ui-kit/styles.css` once. The root export uses React.

For `workspace`, `multi-agent`, or [`--durable` single-agent sessions](docs/single-agent.md), provide both Host SDK `0.5.0` and Client `0.7.0` from [Kernel v0.7.0](https://github.com/shiluyuan/agent-kernel/releases/tag/v0.7.0). Both archives are included in the `vendor/kernel` download above. See the [version manifest](cli/compatibility.json) and [generator commands](docs/create-agent.md#生成多会话工作台或多助手产品).

## Verify before deploying

The examples assume a trusted local user. Your server must authorize each request, filter events before sending them to the browser, and deduplicate retries. Keep model credentials on the server.

Run `npm test` from the source checkout. To check the offline demo, run `CHROMIUM_PATH=/usr/bin/chromium npm run test:agent` with the path to your Chromium executable. See the [browser tests](docs/contributing.md), [visual regression guide](docs/template-visuals.md), and [upgrade and rollback checks](docs/releases/v0.24.0.md#升级与回退). For the original single-page app, see [v0.13.2](https://github.com/shiluyuan/agent-ui-kit/releases/tag/v0.13.2).
