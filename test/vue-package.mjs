// Exercise the public declarations in an independent project at the minimum Vue version.
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
const dir = await mkdtemp(join(tmpdir(), "vue-package-"));
try {
  const archive = process.argv[2]
    ? resolve(process.argv[2])
    : join(
        dir,
        JSON.parse(
          execFileSync(
            "npm",
            ["pack", "--json", "--silent", "--pack-destination", dir],
            { encoding: "utf8" },
          ),
        )[0].filename,
      );
  execFileSync(
    "npm",
    [
      "install",
      "--no-audit",
      "--no-fund",
      archive,
      "vue@3.3.13",
      "typescript@5.9.3",
      "@types/node@22",
    ],
    { cwd: dir, stdio: "inherit" },
  );
  await writeFile(
    join(dir, "consumer.mts"),
    `import {createSSRApp,h} from "vue";
import {renderToString} from "vue/server-renderer";
import {useConversationWorkspace,TurnHistory,WorkspaceComposer} from "@shiluyuan/agent-ui-kit/vue";
import type {ConversationWorkspace,ConversationWorkspaceView} from "@shiluyuan/agent-ui-kit/core";
function renderWorkspace(workspace:ConversationWorkspace){
  const current:import("vue").ShallowRef<Readonly<ConversationWorkspaceView>>=useConversationWorkspace(()=>workspace);
  return ()=>h("main",{"data-session":current.value.sessionId},[h(TurnHistory,{workspace}),h(WorkspaceComposer,{workspace})]);
}
import {DecisionFields,ChangeReview,TeamPlan,SqlCode,ProcessTimeline,DataWorkspace,TypographyEditor,SingleAgentBar,ExecutionEvidence,AgentUI,AgentShell,Message,useTimeline,InteractionCard,useConversation,ArtifactCard,ArtifactComparisonCard,UsageCard,ReasoningCard,ToolCallCard} from "@shiluyuan/agent-ui-kit/vue";
import {Markdown} from "@shiluyuan/agent-ui-kit/vue/markdown";
import type {Entry,EventSourceAdapter} from "@shiluyuan/agent-ui-kit/core";
import {appearancePresets} from "@shiluyuan/agent-ui-kit/core";
type PublicProps<T extends abstract new (...a:any[])=>any> = InstanceType<T>["$props"];
const sql: PublicProps<typeof SqlCode> = {sql:"SELECT 1"};
// @ts-expect-error SQL cannot be numeric
const invalidSql: PublicProps<typeof SqlCode> = {sql:1};
// @ts-expect-error decisions must provide a change callback
const invalidDecision: PublicProps<typeof DecisionFields> = {fields:[],answers:{}};
const review: PublicProps<typeof ChangeReview> = {changes:[],selected:[], onChange(lines){lines.map(n=>n.toFixed())}};
const components=[ProcessTimeline,ExecutionEvidence,TeamPlan,DataWorkspace,TypographyEditor,SingleAgentBar];
function row(entry:Entry){
  if(entry.kind==="message")return h(Message,{entry},()=>h(Markdown,{text:entry.text}));
  if(entry.kind==="interaction")return h(InteractionCard,{entry,sessionId:"example",answer(req){if(!req.requestId)throw Error()}});
  if(entry.kind==="tool")return h(ToolCallCard,{entry,mode:"summary"});
  if(entry.kind==="reasoning")return h(ReasoningCard,{entry,mode:"expanded"});
  if(entry.kind==="extension")return h(ArtifactComparisonCard,{entry,sessionId:"example",compact:true,openArtifact(req){if(req.version<1)throw Error("bad version")}});
  if(entry.kind==="usage")return h(UsageCard,{entry,mode:"detailed"});
  if(entry.kind==="artifact")return h(ArtifactCard,{entry,sessionId:"example",openArtifact(req){if(req.version<1)throw Error("bad version")}});
}
const source:EventSourceAdapter={async readPage(){throw Error()},async readSnapshot(){throw Error()},subscribe(){throw Error()}};
const app=createSSRApp({setup(){const live=useConversation({sessionId:"example",source});const view=useTimeline(()=>live.value.state,{preset:"compact",display:{extensions:["sample.view"]}});return ()=>h(AgentUI,{appearance:appearancePresets.workbench,preset:"detailed",tokens:{fontSizeBody:16},display:{tools:"detailed"},labels:{summary:"Summary"}},()=>h(AgentShell,{empty:true},{welcome:()=>live.value.connection}))}});
if(!(await renderToString(app)).includes("connecting"))throw Error("Failed to render package");
`,
  );
  execFileSync(
    join(dir, "node_modules/.bin/tsc"),
    [
      "--target",
      "es2022",
      "--module",
      "nodenext",
      "--moduleResolution",
      "nodenext",
      "--lib",
      "es2022,dom,dom.iterable",
      "consumer.mts",
    ],
    { cwd: dir, stdio: "inherit" },
  );
  execFileSync(process.execPath, ["consumer.mjs"], {
    cwd: dir,
    stdio: "inherit",
  });
  console.log("PASS packed Vue 3.3.13 consumer types and SSR");
} finally {
  await rm(dir, { recursive: true, force: true });
}
