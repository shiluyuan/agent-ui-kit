import assert from "node:assert/strict";
import { openBrowserHost } from "./browser-host.mjs";

export async function verifyRequestCards(browser) {
  const host = await openBrowserHost({ app: "test/request-card-app.jsx" });
  try {
    for (const framework of ["react", "vue"]) {
      const page = await browser.newPage();
      try {
        await exercise(page, host.url + "?" + framework);
      } finally {
        await page.close();
      }
    }
  } finally {
    await host.close();
  }
  console.log("PASS React and Vue standalone approval and question cards across sessions, runs, late responses and authoritative completion");
}

async function exercise(page, url) {
  const calls = [];
  await page.exposeFunction("receiveIntent", (intent) => {
    const pending = Promise.withResolvers();
    calls.push({ intent, ...pending });
    return pending.promise;
  });
  await page.goto(url);
  const allow = page.getByRole("button", { name: "Allow" });
  const answer = page.getByRole("button", { name: "Submit answer" });
  const note = page.getByRole("textbox", { name: "Note" });
  async function show(session, run, closed = false) {
    await page.evaluate(([s, r, c]) => {
      window.showCards(s, r, c);
      return new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    }, [session, run, closed]);
  }
  async function submitBoth(text) {
    await note.fill(text);
    await allow.click();
    await answer.click();
    await page.waitForFunction(() => document.querySelector("fieldset[disabled]"));
    assert.ok(await allow.isDisabled());
  }
  async function settle(approval, question, failApproval = false) {
    if (failApproval) approval.reject(new Error("Late approval failure"));
    else approval.resolve();
    question.reject(new Error("Late answer failure"));
    await page.waitForFunction(() => window.allDelivered());
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  }
  await show("one", "run");
  await note.fill("First draft");
  await show("one", "run");
  assert.equal(await note.inputValue(), "First draft");
  await submitBoth("First answer");
  await show("two", "run"); // Same entry keys, another session.
  assert.equal(await note.inputValue(), "");
  assert.ok(await allow.isEnabled());
  await note.fill("Second draft");
  await settle(calls[0], calls[1]);
  assert.equal(await note.inputValue(), "Second draft");
  assert.ok(await allow.isEnabled());
  assert.equal(await page.getByRole("alert").count(), 0);

  await submitBoth("Second answer");
  await show("two", "next"); // Same session, same request IDs, another run.
  assert.equal(await note.inputValue(), "");
  assert.ok(await allow.isEnabled());
  await settle(calls[2], calls[3]);
  await submitBoth("Third answer");
  await show("two", "next", true); // A durable event arrives before the HTTP replies.
  await settle(calls[4], calls[5], true);
  assert.equal(await page.getByRole("alert").count(), 0);
  assert.equal(await answer.count(), 0);
  assert.equal(await allow.count(), 0);
  assert.equal(new Set(calls.map(({ intent }) => intent.clientRequestId)).size, 6);
  assert.deepEqual(calls.map(({ intent }) => [intent.sessionId, intent.runId, intent.answers?.note ?? intent.optionId]), [
    ["one", "run", "yes"], ["one", "run", "First answer"],
    ["two", "run", "yes"], ["two", "run", "Second answer"],
    ["two", "next", "yes"], ["two", "next", "Third answer"],
  ]);
}
