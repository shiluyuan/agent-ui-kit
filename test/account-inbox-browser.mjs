import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { openBrowserHost } from "./browser-host.mjs";

async function exercise(page, url) {
  const calls = [], errors = [];
  page.on("pageerror", error => errors.push(error.message));
  // HTTP acceptance alone does not remove a pending action.
  await page.exposeFunction("receiveIntent", intent => { calls.push(intent); });
  await page.clock.install();
  await page.goto(url);
  const allow = id => page.getByRole("button", { name: "Allow " + id, exact: true });
  const note = id => page.getByRole("textbox", { name: "Note " + id, exact: true });
  const accepted = page.getByText("Awaiting confirmation", { exact: true });
  const unknown = page.getByText("Delivery unconfirmed", { exact: true });
  const one = { sessionId: "one" }, two = { sessionId: "two" };
  const replace = (revision, sessions) => page.evaluate(async ([rev, rows]) => {
    const result = window.replaceInbox(rev, rows);
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    return result;
  }, [revision, sessions]);

  await replace(1, [one, two]);
  await note("one").fill("First session only");
  await note("two").fill("Keep this draft");
  assert.equal(await page.getByRole("textbox").count(), 2);
  await allow("one").click();
  await accepted.waitFor();
  assert.ok(await allow("one").isDisabled());
  assert.ok(await allow("two").isEnabled());
  await replace(2, [two, one]);
  assert.equal(await note("one").inputValue(), "First session only");
  assert.equal(await note("two").inputValue(), "Keep this draft");
  assert.ok(await allow("one").isDisabled());

  // A second device settles only the first session. A delayed full snapshot
  // must not resurrect its controls or reset the remaining draft.
  await replace(3, [two]);
  assert.equal(await allow("one").count(), 0);
  assert.equal(await note("one").count(), 0);
  assert.equal(await replace(2, [two, one]), false);
  assert.equal(await allow("one").count(), 0);
  assert.equal(await note("two").inputValue(), "Keep this draft");
  await allow("two").click();
  await page.getByRole("button", { name: "Submit answer" }).click();
  await accepted.nth(1).waitFor();
  assert.deepEqual(calls.map(c => [c.sessionId, c.runId, c.requestId, c.optionId ?? c.answers.note]), [
    ["one", "run", "a", "yes"], ["two", "run", "a", "yes"], ["two", "run", "q", "Keep this draft"],
  ]);
  assert.equal(new Set(calls.map(c => c.clientRequestId)).size, 3);
  for (const c of calls) {
    assert.ok(c.clientRequestId);
    assert.deepEqual([c.accountId, c.authEpoch, c.origin, c.executionEpoch, c.requestVersion],
      ["a", "session-a", "ark", "1", 1]);
  }

  await page.clock.fastForward(5_001);
  await unknown.nth(1).waitFor();
  assert.equal(calls.length, 3);
  assert.ok(await note("two").isDisabled());
  await allow("two").click();
  await page.getByRole("button", { name: "Try again" }).click();
  await accepted.nth(1).waitFor();
  assert.deepEqual(calls.slice(3), calls.slice(1, 3));

  // Remount during delivery, then again after the deadline. The new card can
  // only retry the prior decision, and only on an explicit click.
  const remount = () => page.evaluate(async () => {
    window.remount();
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
  });
  const retry = page.getByRole("button", { name: "Try again" });
  await remount();
  await accepted.nth(1).waitFor();
  assert.equal(await retry.count(), 0);
  assert.equal(await note("two").count(), 0);
  assert.equal(await allow("two").count(), 0);
  await page.clock.fastForward(5_001);
  await unknown.nth(1).waitFor();
  await remount();
  await retry.nth(1).waitFor();
  assert.equal(calls.length, 5);
  await retry.first().click();
  await retry.first().click();
  await accepted.nth(1).waitFor();
  assert.deepEqual(calls.slice(5), calls.slice(1, 3));

  // A newer request version and a new execution are both fresh identities.
  await replace(4, [{ ...two, requestVersion: 2 }]);
  assert.equal(await note("two").inputValue(), "");
  assert.ok(await allow("two").isEnabled());
  await note("two").fill("Second version");
  await replace(5, [{ ...two, requestVersion: 2, executionEpoch: "2" }]);
  assert.equal(await note("two").inputValue(), "");
  await note("two").fill("Do not retain after logout");
  await allow("two").click();
  await accepted.waitFor();
  assert.equal(calls[7].executionEpoch, "2");
  assert.equal(calls[7].requestVersion, 2);
  assert.notEqual(calls[7].clientRequestId, calls[1].clientRequestId);
  await page.evaluate(() => window.signOut());
  await note("two").waitFor({ state: "detached" });
  await page.clock.fastForward(5_001);
  assert.equal(await page.getByRole("textbox").count(), 0);
  assert.equal(await allow("two").count(), 0);
  assert.equal(await page.getByRole("alert").count(), 0);
  assert.equal(calls.length, 8);
  assert.deepEqual(errors, []);
}

const host = await openBrowserHost({ app: "test/account-inbox-app.jsx" });
let browser;
try {
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: ["--no-sandbox"],
  });
  for (const framework of ["react", "vue"]) {
    const width = framework === "react" ? 1280 : 360;
    const page = await browser.newPage({ viewport: { width, height: 800 } });
    try {
      page.setDefaultTimeout(7_500);
      await exercise(page, host.url + "?" + framework);
      console.log("PASS account inbox", framework, width, "session isolation, retries, draft identity and logout");
    } finally { await page.close(); }
  }
} finally {
  await browser?.close();
  await host.close();
}
