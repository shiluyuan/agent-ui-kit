// KERNEL_DIR=/path/to/distribution CHROMIUM_PATH=/path/to/chromium node test/team-decisions.mjs
// To exercise a generated project, pass its server.mjs and set AGENT_FRAMEWORK.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";

const { KERNEL_DIR, KERNEL_BIN, CHROMIUM_PATH, AGENT_FRAMEWORK, PATH } =
  process.env;
assert(KERNEL_DIR || KERNEL_BIN, "Set KERNEL_DIR or KERNEL_BIN");
const binary = resolve(
  KERNEL_BIN ||
    join(
      KERNEL_DIR,
      existsSync(join(KERNEL_DIR, "bin/agent-kernel"))
        ? "bin"
        : "target/release",
      "agent-kernel",
    ),
);
const app = process.argv[2]
  ? resolve(process.argv[2])
  : resolve(import.meta.dirname, "../examples/workspace/server.mjs");
const members = ["plan", "build", "review"];
const root = await mkdtemp(join(tmpdir(), "team-decisions-"));
let browser;
try {
  // Use the real worker and store. Only the local bridge is temporary.
  await mkdir(join(root, "examples"));
  await writeFile(
    join(root, "examples/echo-bridge.mjs"),
    "(" + bridge.toString() + ")()",
  );
  browser = await chromium.launch({
    executablePath: CHROMIUM_PATH || "/usr/bin/chromium",
  });
  for (const framework of AGENT_FRAMEWORK
    ? [AGENT_FRAMEWORK]
    : ["react", "vue"]) {
    await verify(framework);
  }
} finally {
  await browser?.close();
  await rm(root, { recursive: true, force: true });
}

async function verify(framework) {
  const server = spawn(process.execPath, [app], {
    env: {
      PATH,
      AGENT_FRAMEWORK: framework,
      AGENT_TEMPLATE: "multi-agent",
      KERNEL_DIR: root,
      KERNEL_BIN: binary,
      PORT: "0",
      HOST_DB: join(root, framework + ".sqlite"),
      TMPDIR: root,
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const exit = once(server, "exit");
  let page;
  try {
    const [line] = await Promise.race([
      once(server.stdout, "data", { signal: AbortSignal.timeout(20000) }),
      exit.then(() => [Buffer.from("")]),
    ]);
    const url = line.toString().match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    assert(url, "Team server did not start");
    page = await browser.newPage({ viewport: { width: 1360, height: 860 } });
    page.setDefaultTimeout(15000);
    const errors = [],
      decisions = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("request", (req) => {
      if (req.url() === url + "/resolve") decisions.push(req.postDataJSON());
    });
    await page.goto(url);
    assert.equal(
      await page.locator("html").getAttribute("data-framework"),
      framework,
    );
    const lane = (id) => page.locator('article[data-member="' + id + '"]');
    const approve = (id) =>
      lane(id).getByRole("button", { name: "允许一次", exact: true });
    const input = (id) =>
      lane(id).locator('[data-kind="interaction"] textarea');
    const response = (id) => lane(id).locator("article.auk-assistant");
    const reply = (id) => "独立回复 " + id;

    await page.getByRole("textbox", { name: "发给成员" }).fill("并行确认");
    await page.locator(".team-form button[type=submit]").click();
    await Promise.all(members.map((id) => approve(id).waitFor()));
    // All workers use the same request IDs. Advance them at different
    // times, keeping multiple unrelated answer drafts live.
    for (const [index, id] of members.entries()) {
      await approve(id).click();
      await input(id).fill(reply(id));
      for (const other of members.slice(index + 1)) {
        assert(await approve(other).isEnabled());
        assert.equal(await input(other).count(), 0);
      }
    }
    for (const id of [...members].reverse()) {
      assert.equal(await input(id).inputValue(), reply(id));
      await lane(id).getByRole("button", { name: "提交回答" }).click();
      await response(id)
        .filter({ hasText: reply(id) })
        .waitFor();
    }
    assert.equal(decisions.length, 6);
    assert.equal(new Set(decisions.map((d) => d.clientRequestId)).size, 6);
    assert.equal(new Set(decisions.map((d) => d.runId)).size, 3);
    for (const id of members) {
      const requests = decisions.filter((d) => d.sessionId.endsWith("_" + id));
      assert.equal(requests.length, 2);
      const [approval, answer] = requests;
      assert.equal(approval.runId, answer.runId);
      assert.equal(approval.optionId, "yes");
      assert.deepEqual(answer.answers, { text: reply(id) });
    }
    await page.reload();
    for (const id of members) {
      await response(id)
        .filter({ hasText: reply(id) })
        .waitFor();
      assert.equal(await response(id).count(), 1);
      assert.equal(await approve(id).count(), 0);
      assert.equal(await input(id).count(), 0);
      const text = await lane(id).innerText();
      for (const other of members)
        assert.equal(text.includes(reply(other)), other === id);
    }
    const draft = page.getByRole("textbox", { name: "发给成员" }),
      select = page.locator(".team-bar select");
    const first = await select.inputValue();
    const send = page.locator(".team-form button[type=submit]");
    const button = (name) => page.getByRole("button", { name, exact: true });
    const done = (id) =>
      lane(id).locator(".team-status").filter({ hasText: "已完成" }).waitFor();
    const posts = [];
    // Lose one HTTP receipt after a real commit. The other members must not run twice.
    let dropped = false;
    await page.route(url + "/run", async (route) => {
      const body = route.request().postDataJSON();
      posts.push(body);
      if (!dropped && body.sessionId.endsWith("_review")) {
        dropped = true;
        const accepted = await route.fetch();
        assert.equal(accepted.status(), 202);
        await route.abort("failed");
      } else await route.continue();
    });
    await draft.fill("校验回执");
    await send.click();
    await Promise.all(members.map(done));
    await button("重试评审").click();
    await page.locator(".team-alert").waitFor({ state: "detached" });
    await done("review");
    assert.equal(posts.length, 4);
    assert.deepEqual(
      posts[3],
      posts.slice(0, 3).find((r) => r.sessionId.endsWith("_review")),
    );
    for (const id of members) assert.equal(await response(id).count(), 2);
    await draft.fill("讨论一的草稿");
    await button("＋ 新讨论").click();
    const second = await select.inputValue();
    assert.notEqual(first, second);
    await draft.fill("讨论二的草稿");
    await select.selectOption(first);
    assert.equal(await draft.inputValue(), "讨论一的草稿");
    await select.selectOption(second);
    assert.equal(await draft.inputValue(), "讨论二的草稿");
    await page.getByRole("checkbox", { name: "工程" }).uncheck();
    await draft.fill("并行确认");
    await send.click();
    await Promise.all(["plan", "review"].map((id) => approve(id).waitFor()));
    assert.equal(posts.length, 6);
    assert.equal(await approve("build").count(), 0);
    await button("停止策划").click();
    await lane("plan")
      .locator(".team-status")
      .filter({ hasText: "已停止" })
      .waitFor();
    assert.equal(await approve("plan").count(), 0);
    assert(await approve("review").isEnabled());
    await approve("review").click();
    await input("review").fill("独立完成");
    await lane("review").getByRole("button", { name: "提交回答" }).click();
    await done("review");
    await page.reload();
    await response("review").filter({ hasText: "独立完成" }).waitFor();
    assert.equal(await select.inputValue(), second);
    assert.equal(await response("plan").count(), 0);
    await select.selectOption(first);
    await Promise.all(members.map(done));
    for (const id of members) assert.equal(await response(id).count(), 2);
    for (const width of [1360, 375, 320]) {
      await page.setViewportSize({ width, height: width === 1360 ? 820 : 740 });
      assert(
        await page.evaluate(
          () =>
            document.body.scrollWidth <= innerWidth &&
            document.querySelector(".team-form").getBoundingClientRect()
              .bottom <=
              innerHeight + 1,
        ),
      );
      if (process.env.TEAM_SHOTS)
        await page.screenshot({
          path: join(process.env.TEAM_SHOTS, framework + "-" + width + ".png"),
        });
    }
    const invalid = await fetch(url + "/run", {
      method: "POST",
      headers: { origin: url, "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId: "unknown",
        input: "invalid",
        clientRequestId: crypto.randomUUID(),
      }),
    });
    assert.equal(invalid.status, 403);
    assert.deepEqual(errors, []);
    console.log(
      "PASS " +
        framework +
        " team approval, replies, isolated retry, drafts, cancellation, routing and replay",
    );
  } finally {
    await page?.close();
    server.kill("SIGTERM");
    const [code] = await exit;
    assert.equal(code, 0);
  }
}

async function bridge() {
  const { createInterface } = await import("node:readline");
  const emit = (frame) => console.log(JSON.stringify(frame));
  for await (const line of createInterface({ input: process.stdin })) {
    const frame = JSON.parse(line);
    if (frame.op === "prepare")
      emit({ op: "ready", version: 1, sessionId: crypto.randomUUID() });
    if (frame.op === "run") {
      emit({ op: "accepted" });
      if (frame.input === "校验回执") {
        emit({
          op: "event",
          type: "message.completed",
          data: {
            messageId: "echo",
            role: "assistant",
            text: "已完成回执校验",
          },
        });
        emit({ op: "end", outcome: "succeeded" });
        continue;
      }
      emit({
        op: "ask",
        kind: "approval",
        data: {
          requestId: "check",
          title: "允许继续？",
          callId: "call",
          options: [
            { id: "yes", label: "允许一次", effect: "allow", scope: "once" },
          ],
        },
      });
    }
    if (frame.op === "reply" && frame.id === "check") {
      if (frame.data?.optionId !== "yes") throw Error("Approval not granted");
      emit({
        op: "ask",
        kind: "interaction",
        data: {
          requestId: "answer",
          title: "请补充说明",
          questions: [
            { id: "text", kind: "text", prompt: "说明", required: true },
          ],
        },
      });
    }
    if (frame.op === "reply" && frame.id === "answer") {
      emit({
        op: "event",
        type: "message.completed",
        data: {
          messageId: "summary",
          role: "assistant",
          text: frame.data.answers.text,
        },
      });
      emit({ op: "end", outcome: "succeeded" });
    }
  }
}
