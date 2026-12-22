import { createRoot } from "react-dom/client";
import { useState } from "react";
import {
  AccountInbox,
  AgentUI,
  SessionNavigator,
  QuestionNavigator,
  TurnHistory,
  WorkspaceComposer,
  AnswerSharePreview,
  zhCN,
} from "@shiluyuan/agent-ui-kit/react";
import { connect, engine } from "./workspace.js";
const workspace = connect();
const historyOptions = { configure: true, liveProcess: true };
function App() {
  const [side, setSide] = useState(false);
  return (
    <AgentUI labels={zhCN} theme="light">
      <div className="session-screen" data-side={side}>
        <header>
          <strong>会话工作台</strong>
          <small>{engine}</small>
          <button onClick={() => setSide(!side)}>{side ? "主对话" : "移至侧栏"}</button>
        </header>
        <aside>
          <SessionNavigator workspace={workspace} />
        </aside>
        <main>
          <AccountInbox inbox={workspace.inbox} />
          <QuestionNavigator workspace={workspace} />
          <TurnHistory workspace={workspace} options={historyOptions} />
          <AnswerSharePreview workspace={workspace} />
        </main>
        <footer>
          <WorkspaceComposer workspace={workspace} />
        </footer>
      </div>
    </AgentUI>
  );
}
createRoot(document.getElementById("root")).render(<App />);
