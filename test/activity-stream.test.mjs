import assert from "node:assert/strict";
import test from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { groupWorkActivities } from "../dist/core/index.js";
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
