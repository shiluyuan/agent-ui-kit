import assert from "node:assert/strict";
import test from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { groupWorkActivities, projectNativeActivity, workActivitiesForRun } from "../dist/core/index.js";
import { ActivityStream } from "../dist/react/index.js";
const a=(id,title,status="succeeded",kind="tool",more={})=>({id,title,status,kind,...more});
test("groups only contiguous successful operations within run and phase",()=>{
 const xs=[a("1","Read"),a("2","Read"),a("3","Read"),a("4","Run","failed"),a("5","Read"),a("6","Read"),a("7","Read", "succeeded","tool",{groupKey:"later"})];
 const g=groupWorkActivities(xs,{groupThreshold:3});assert.equal(g.length,5);assert.equal(g[0].type,"group");assert.equal(g[0].items.length,3);assert.equal(g[1].type,"item");assert.equal(g[2].type,"item");assert.equal(g[3].type,"item");assert.equal(g[4].type,"item");
});
test("retains updates by id, failed output and public file target",()=>{
 const g=groupWorkActivities([a("x","Run","running"),a("x","Run","succeeded","tool",{durationMs:12,output:"ok",path:"src/a.ts"}),a("e","Deploy","failed","tool",{output:"bad"})]);
 assert.equal(g.length,2);assert.equal(g[0].type,"item");assert.equal(g[0].item.path,"src/a.ts");
 const html=renderToStaticMarkup(h(ActivityStream,{items:[...g.map(x=>x.type==="item"?x.item:x.items[0])],searchable:true,onFile:()=>{}}));
 assert.match(html,/src\/a\.ts/);assert.match(html,/bad/);assert.match(html,/auk-activity-search/);assert.match(html,/aria-label/);
});
test("search keeps matching operation and does not expose missing result",()=>{
 const g=groupWorkActivities([a("1","Read auth", "succeeded","tool",{path:"src/auth.ts"}),a("2","Run tests", "succeeded","test")],{query:"auth"});assert.equal(g.length,1);assert.match(g[0].key,/1/);
});
test("projects normalized replay entries into a shared activity view",()=>{
 const state={entries:new Map([
  ["tool",{id:"tool",runId:"r",kind:"tool",name:"commandExecution",status:"running",partial:"",progress:{message:"npm test",completed:1,total:3}}],
  ["plan",{id:"plan",runId:"r",kind:"activity",value:{activityId:"p",revision:1,kind:"plan",title:"Plan",status:"running",steps:[{id:"s",label:"Read files",status:"succeeded"}]}}],
  ["diff",{id:"diff",runId:"r",kind:"diff",value:{changeId:"d",path:"src/a.ts",truncated:false}}],
  ["approval",{id:"approval",runId:"r",kind:"approval",status:"pending",request:{requestId:"a",title:"Allow command",options:[]}}],
 ]),runs:new Map(),sessionId:"s",sequence:4,seen:new Map()};
 const rows=workActivitiesForRun(state,"r");
 assert.deepEqual(rows.map(x=>[x.kind,x.title,x.status]),[
  ["command","commandExecution","running"],
  ["plan","Plan","running"],
  ["diff","diff","succeeded"],
  ["approval","Allow command","pending"],
 ]);
 assert.equal(rows[0].detail,"npm test · 1 / 3");
});
test("keeps terminal output opt-in and never marks a delta as completed",()=>{
 const state={entries:new Map([["terminal",{id:"terminal",runId:"r",kind:"terminal",value:{terminalId:"t",text:"secret output",truncated:false,mode:"delta"}}]]),runs:new Map(),sessionId:"s",sequence:1,seen:new Map()};
 const hidden=workActivitiesForRun(state,"r")[0];
 assert.equal(hidden.status,"unknown");
 assert.equal(hidden.output,undefined);
 const visible=workActivitiesForRun(state,"r",{includeOutput:true})[0];
 assert.equal(visible.output,"secret output");
});

test("projects native Kernel lifecycle frames with stable identities and safe details",()=>{
 const base={version:1,id:"e1",sequence:1,sessionId:"s",runId:"r",createdAt:"2026-12-25T00:00:00.000Z"};
 const started=projectNativeActivity({...base,type:"tool.started",data:{callId:"c1",name:"commandExecution",input:{command:"pnpm test --filter coding",token:"secret"}}});
 assert.equal(started.id,"c1");assert.equal(started.callId,"c1");assert.equal(started.kind,"command");assert.equal(started.status,"running");assert.equal(started.eventType,"tool.started");assert.equal(started.sequence,1);assert.equal(started.detail,"command=pnpm test --filter coding");
 const pending=projectNativeActivity({...base,id:"e1b",sequence:2,type:"tool.input.delta",data:{callId:"c1",name:"commandExecution",text:"{\"command\":\"pnpm"}});assert.equal(pending.detail,"参数生成中");
 const progress=projectNativeActivity({...base,id:"e2",sequence:3,type:"tool.progress",data:{callId:"c1",message:"npm test",completed:2,total:4}});
 assert.equal(progress.id,"c1");assert.equal(progress.target,"2 / 4");assert.equal(progress.detail,"npm test");
 const terminal=projectNativeActivity({...base,id:"e3",sequence:4,type:"terminal.output",data:{terminalId:"t1",text:"secret",truncated:false,mode:"delta"}});
 assert.equal(terminal.status,"unknown");assert.equal(terminal.output,undefined);assert.match(terminal.detail,/1 行/);
 const snapshot=projectNativeActivity({...base,id:"e3b",sequence:5,type:"terminal.output",data:{terminalId:"t1",text:"secret",truncated:false,mode:"snapshot"}});
 assert.equal(snapshot.status,"succeeded");
 assert.equal(projectNativeActivity({...base,id:"e4",sequence:6,type:"terminal.output",data:{terminalId:"t1",text:"secret",truncated:false,mode:"delta"}},{includeOutput:true}).output,"secret");
 const diff=projectNativeActivity({...base,id:"e5",sequence:5,type:"diff.updated",data:{changeId:"d1",patch:"@@",truncated:false}});
 assert.equal(diff.id,"d1");assert.equal(diff.kind,"diff");assert.equal(diff.path,undefined);
 const terminalFrame=projectNativeActivity({...base,id:"e6",sequence:6,type:"terminal.output",data:{terminalId:"c1",callId:"c1",text:"PASS coding\\n",truncated:false,mode:"snapshot"}},{includeOutput:true});
 const completedFrame=projectNativeActivity({...base,id:"e7",sequence:7,type:"tool.completed",data:{callId:"c1",name:"commandExecution",status:"succeeded"}});
 const folded=groupWorkActivities([started,terminalFrame,completedFrame]);
 assert.equal(folded.length,1);assert.equal(folded[0].type,"item");assert.equal(folded[0].item.status,"succeeded");assert.equal(folded[0].item.output,"PASS coding\\n");
 const requested=projectNativeActivity({...base,id:"e8",sequence:8,type:"interaction.requested",data:{requestId:"q1",title:"选择测试范围",questions:[{id:"scope"},{id:"env"}]}});
 assert.equal(requested.kind,"status");assert.equal(requested.status,"pending");assert.equal(requested.title,"选择测试范围");assert.equal(requested.detail,"2 个问题");
 const answered=projectNativeActivity({...base,id:"e9",sequence:9,type:"interaction.answered",data:{requestId:"q1",answers:{scope:"unit"}}});
 assert.equal(answered.status,"succeeded");assert.equal(answered.title,"已收到回答");
});
