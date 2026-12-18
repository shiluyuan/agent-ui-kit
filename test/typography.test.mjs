import assert from "node:assert/strict";
import test from "node:test";
import { createElement as el } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { AgentUI as ReactUI } from "@shiluyuan/agent-ui-kit/react";
import { AgentUI as VueUI } from "@shiluyuan/agent-ui-kit/vue";
import {
  typographyPresets,
  typographyVariables,
  resolveTypography,
  exportTypography,
  importTypography,
  subscribeTypography,
  typographyPreference,
} from "@shiluyuan/agent-ui-kit/core";

test("profile defaults are scoped and explicit host tokens win in both bindings", async () => {
  const props = {
    typography: { preset: "sidebar", lineHeight: 1.55 },
    tokens: { fontSizeBody: 14, rowGap: 7 },
  };
  const markup = [
    renderToStaticMarkup(el(ReactUI, props)),
    await renderToString(createSSRApp(() => h(VueUI, props))),
  ];
  for (const html of markup) {
    assert.match(html, /data-typography="sidebar"/);
    assert.match(html, /--auk-text-body:14px/);
    assert.match(html, /--auk-leading:1.55[;"]/);
    assert.match(html, /--auk-row-gap:7px/);
    assert.match(html, /--auk-paragraph-gap:5px/);
  }
  assert.doesNotMatch(
    renderToStaticMarkup(el(ReactUI, {})),
    /data-typography|--auk-text-body/,
  );
  assert.equal(typographyVariables("sidebar")["--auk-text-body"], "13px");
  assert.equal(typographyPresets.sidebar.lineHeight, 1.5);
});
test("portable reading profiles contain bounded metrics only", () => {
  for (const preset of Object.keys(typographyPresets)) {
    const value = { preset, rowGap: 15, headingScale: 1.15, lineHeight: 1.65 };
    assert.deepEqual(importTypography(exportTypography(value)), value);
    assert.equal(resolveTypography(value).rowGap, 15);
  }
  for (const input of [
    "",
    "{",
    "x".repeat(4100),
    '{"version":2,"typography":{"preset":"chat"}}',
    '{"version":1,"typography":{"preset":"chat","__proto__":{}}}',
  ])
    assert.throws(() => importTypography(input));
  for (const change of [
    { fontSizeBody: 8 },
    { lineHeight: 1.351 },
    { headingScale: Infinity },
    { cardPadding: 99 },
    { preset: "constructor" },
    { rowGap: "url(fake)" },
    { color: "red" },
  ])
    assert.throws(() => exportTypography({ preset: "chat", ...change }));
});
test("preferences inherit on reset and stay usable when storage fails", (t) => {
  const old = globalThis.window;
  const storage = new Map();
  let changes = 0;
  globalThis.window = Object.assign(new EventTarget(), {
    localStorage: {
      getItem: (k) => storage.get(k),
      setItem: (k, v) => storage.set(k, v),
      removeItem: (k) => storage.delete(k),
    },
  });
  const unsubscribe = subscribeTypography(() => changes++);
  t.after(() => {
    unsubscribe();
    if (old === undefined) delete globalThis.window;
    else globalThis.window = old;
  });
  const read = (scope) => typographyPreference(scope, "chat");
  read("bot1").set({ preset: "coding" });
  assert.equal(read("bot1").value.preset, "coding");
  assert.equal(read("bot2").custom, false);
  read("bot1").set(null);
  assert.equal(read("bot1").custom, false);
  window.localStorage.setItem = () => {
    throw Error("quota");
  };
  read("bot2").set({ preset: "floating" });
  assert.ok(read("bot2").temporary);
  assert.equal(read("bot2").value.preset, "floating");
  read("bot2").set(null);
  assert.equal(changes, 4);
  storage.set("auk:typography:1:bot1", exportTypography("research"));
  const evt = new Event("storage");
  Object.assign(evt, { key: "auk:typography:1:bot1" });
  window.dispatchEvent(evt);
  assert.equal(read("bot1").value.preset, "research");
  storage.clear();
  window.dispatchEvent(Object.assign(new Event("storage"), { key: null }));
  assert.equal(read("bot1").custom, false);
});
