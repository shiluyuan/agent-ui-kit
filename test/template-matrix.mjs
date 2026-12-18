// Run with trusted, checksum-verified archives. Set npm_config_offline=true
// when all public dependencies are already cached.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";

const files = process.argv.slice(2).map((path) => resolve(path));
if (files.length !== 4)
  throw Error(
    "Usage: node test/template-matrix.mjs UI.tgz CLIENT.tgz HOST.tgz WORKER.tar.gz",
  );
const [kit, client, host, worker] = files;
const root = mkdtempSync(join(tmpdir(), "agent templates "));
const unpacked = join(root, "kit");
const read = (path) => JSON.parse(readFileSync(path, "utf8"));
const env = { PATH: process.env.PATH, TMPDIR: root };

function install(app, framework, template) {
  const hosted = template === "workspace" || template === "multi-agent";
  execFileSync(
    process.execPath,
    [
      join(unpacked, "cli/create-agent.mjs"),
      app,
      "--template",
      template,
      "--framework",
      framework,
      ...(process.env.AGENT_DESIGN
        ? ["--design", resolve(process.env.AGENT_DESIGN)]
        : []),
      "--kit",
      kit,
      "--kernel",
      worker,
      ...(hosted ? ["--host", host, "--client", client] : []),
    ],
    { cwd: root, env },
  );
  execFileSync(
    "npm",
    [
      "install",
      "--prefer-offline",
      "--no-audit",
      "--no-fund",
      "--package-lock=true",
    ],
    { cwd: app },
  );
  if (process.env.AGENT_DESIGN)
    assert.deepEqual(
      read(join(app, "examples/agent-design.json")),
      read(process.env.AGENT_DESIGN),
    );
  const lock = read(join(app, "package-lock.json")).packages;
  for (const [name, present] of Object.entries({
    react: framework === "react",
    "react-dom": framework === "react",
    vue: framework === "vue",
    "@shiluyuan/agent-host": hosted,
    "@shiluyuan/agent-kernel-client": hosted,
  })) {
    const path = "node_modules/" + name;
    assert.equal(existsSync(join(app, path, "package.json")), present, name);
    assert.equal(
      Object.keys(lock).some((key) => key === path || key.endsWith("/" + path)),
      present,
      name,
    );
  }
  execFileSync("npm", ["run", "check:agent"], { cwd: app, env });
}

async function verify(page, url, framework, template, inspect) {
  const errors = [];
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => errors.push(e.message));
  const button = (name) => page.getByRole("button", { name, exact: true });
  await page.goto(url);
  const html = page.locator("html");
  assert.equal(await html.getAttribute("data-framework"), framework);
  assert.equal(await html.getAttribute("data-template"), template);
  if (template === "floating") await button("打开助手").click();
  if (template === "sidebar" || template === "copilot")
    await page.locator('.workspace[data-mode="side"]').waitFor();
  if (template === "copilot") await button("改写选区").waitFor();
  const team = template === "multi-agent";
  const message = [
    "回显验收",
    framework,
    template,
    inspect ? "调试" : "普通",
  ].join(" ");
  await page
    .getByRole("textbox", { name: team ? "发给成员" : "消息", exact: true })
    .fill(message);
  await page.locator("button[type=submit]").click();
  const threads = team
    ? ["plan", "build", "review"].map((id) =>
        page.locator('article[data-member="' + id + '"]'),
      )
    : [page];
  for (const area of threads) {
    const answer = area
      .locator("article.auk-assistant")
      .filter({ hasText: message });
    await answer.waitFor();
    assert.equal(await answer.count(), 1);
  }
  assert.equal(
    await page.evaluate(() => typeof window.agentInspect),
    inspect ? "function" : "undefined",
  );
  assert.equal((await page.request.get(url + "/observe.js")).ok(), inspect);
  if (inspect) {
    await button("打开事件调试").click();
    const panel = page.getByRole("region", { name: "事件调试" });
    await panel.locator("li.aid-line").first().waitFor();
    assert(!(await panel.innerText()).includes(message));
  } else {
    assert.equal(await page.locator(".agent-inspect").count(), 0);
  }
  assert.deepEqual(errors, []);
}

async function run(browser, app, framework, template, inspect) {
  // Spawn the script directly so SIGTERM reaches the server and all of its
  // shutdown hooks, including cleanup of the unpacked worker.
  const command = read(join(app, "package.json")).scripts[
    inspect ? "dev:inspect" : "start"
  ];
  assert.equal(
    command,
    inspect ? "node start.mjs --inspect" : "node start.mjs",
  );
  const server = spawn(process.execPath, command.split(" ").slice(1), {
    cwd: app,
    env: {
      ...env,
      PORT: "0",
      AGENT_INSPECT: inspect ? "0" : "1",
      AGENT_TEMPLATE: "stale",
      AGENT_FRAMEWORK: "stale",
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const exit = once(server, "exit");
  let page;
  try {
    const [line] = await Promise.race([
      once(server.stdout, "data", { signal: AbortSignal.timeout(30000) }),
      exit.then(() => [Buffer.from("")]),
    ]);
    const url = line.toString().match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    assert(url, "App did not start");
    page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await verify(page, url, framework, template, inspect);
  } finally {
    await page?.close();
    server.kill("SIGTERM");
    const timer = setTimeout(() => server.kill("SIGKILL"), 10000);
    await exit;
    clearTimeout(timer);
  }
  assert.equal(server.exitCode, 0);
}

let browser;
try {
  mkdirSync(unpacked);
  execFileSync("tar", ["-xzf", kit, "--strip-components=1", "-C", unpacked]);
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
  });
  for (const framework of ["react", "vue"]) {
    for (const template of [
      "chat",
      "sidebar",
      "floating",
      "copilot",
      "workspace",
      "multi-agent",
    ]) {
      const app = join(root, framework + "-" + template);
      console.log("Testing", framework, template);
      install(app, framework, template);
      for (const inspect of [false, true])
        await run(browser, app, framework, template, inspect);
      rmSync(app, { recursive: true, force: true });
      console.log(
        "PASS",
        framework,
        template,
        "install, checksums, local echo and opt-in diagnostics",
      );
    }
  }
} finally {
  await browser?.close();
  rmSync(root, { recursive: true, force: true });
}
