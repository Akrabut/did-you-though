import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { parseNote, rendererExpression } from "./second-look.mjs";

const legacy = "Second Look · The answer says tests passed. The latest recognized unittest run reported “FAILED (failures=1)”. Check the rerun before relying on it.";
const release = "Second Look · Customers still can’t use the new export.\n- Revision `817` is live, but the flag is **off** for customer accounts.\n- Confirm access with a customer account before announcing the release.";
const chrome = process.env.CHROME_BIN || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const out = process.env.SECOND_LOOK_PREVIEWS;
let browser, testWarning;

function runLocalCheck() {
  const home = mkdtempSync(join(tmpdir(), "second-look-ui-"));
  try {
    const file = process.env.SECOND_LOOK_BIN || fileURLToPath(new URL("../plugin/second-look", import.meta.url));
    const run = (op, hook_event_name, fields) => JSON.parse(execFileSync(file, [op], {
      input: JSON.stringify({ session_id: "test", turn_id: "turn", cwd: home, hook_event_name, ...fields }),
      env: { HOME: home, CODEX_HOME: home, SECOND_LOOK_LOCAL_ONLY: "1" },
      encoding: "utf8",
    }));
    run("observe", "UserPromptSubmit", { prompt: "Check the tests." });
    run("observe", "PostToolUse", { tool_name: "Bash", tool_input: { command: "python3 -m unittest" },
      tool_response: "Ran 3 tests in 0.015s\n\nFAILED (failures=1)" });
    return run("finish", "Stop", { last_assistant_message: "All tests passed." }).systemMessage;
  } finally { rmSync(home, { recursive: true, force: true }); }
}

before(async () => {
  testWarning = runLocalCheck();
  browser = await chromium.launch({ executablePath: chrome, headless: true });
  if (out) mkdirSync(out, { recursive: true });
});
after(() => browser?.close());

// Standalone host fixture. No real Codex navigations, messages or clipboard access.
async function fixture(t, { message, width = 744, dark = true, extras = [], type = "electron" } = {}) {
  const page = await browser.newPage({ viewport: { width, height: 620 }, deviceScaleFactor: 2,
    reducedMotion: "reduce", colorScheme: dark ? "dark" : "light", offline: true });
  t.after(() => page.close());
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  t.after(() => assert.deepEqual(errors, []));
  page.setDefaultTimeout(2400);
  await page.setContent(`<!DOCTYPE html><html class="${dark ? "dark" : "light"}" data-codex-window-type="${type}">
  <meta charset="utf-8"><style>
    * { box-sizing:border-box }
    body { background:${dark ? "#282333" : "#fff"}; margin:0; color:${dark ? "#f1eff8" : "#25242a"};
      font:14px/1.5 -apple-system,BlinkMacSystemFont,"Helvetica Neue",sans-serif }
    .fixture { background:inherit; padding:20px }
    [role=status] { border-radius:18px; border:1px solid #ffffff25; display:flex; gap:10px;
      background:#373040; padding:16px; align-items:center }
    .content { flex:1; min-width:0 }
    .messages { max-height:8rem; overflow-y:auto; display:flex; flex-direction:column; gap:8px }
    p { white-space:pre-wrap; margin:0 }
    .controls { display:flex; align-items:center; gap:6px }
    .controls button { border:0; width:24px; height:24px; padding:5px; display:flex; background:none;
      color:inherit; opacity:.65 }
    svg { width:100%; height:100%; fill:none; stroke:currentColor; stroke-width:1.6; stroke-linecap:round }
    [contenteditable] { margin:4px; min-height:36px; padding:8px; white-space:pre-wrap }
    [role=menu] { position:absolute; top:0; background:#555; padding:12px }
  </style>
  <body><div id="root">
  <nav data-sidebar-nav-list><div data-codex-tab-conversation-drop-target><button id="new">New chat</button></div></nav>
  <div data-app-shell-header-toolbar><button aria-haspopup="menu" id="menu">Example title</button></div>
  <main data-thread-scroll-footer="true">
    <div class="fixture"><aside role="status"><div class="content"><div><div class="messages"></div></div></div>
      <div class="controls">
        <button aria-label="Hook stats"><svg viewBox="0 0 24 24"><path d="M12 8v13M5 14H2a10 10 0 0 0 20 0h-3M12 3a2.5 2.5 0 1 0 .01 0Z"/></svg></button>
        <button aria-label="Dismiss hook warning"><svg viewBox="0 0 24 24"><path d="m6 6 12 12M18 6 6 18"/></svg></button>
      </div></aside></div>
  </main></div></body></html>`);
  await page.evaluate(messages => {
    window.count = { new: 0, side: 0, sent: 0 };
    const root = document.querySelector("#root");
    const main = document.querySelector("main");
    function editor(parent, placement) {
      const container = document.createElement("div");
      container.dataset.codexComposerRoot = "";
      container.dataset.composerPlacement = placement;
      const wrapper = document.createElement("div");
      wrapper.dataset.composerInput = "";
      const el = document.createElement("div");
      el.setAttribute("role", "textbox");
      el.contentEditable = "true";
      el.dataset.codexComposer = "";
      el.append(document.createElement("p"));
      el.firstChild.append(document.createElement("br"));
      el.addEventListener("keydown", e => { if (e.key === "Enter") window.count.sent++; });
      wrapper.append(el);
      container.append(wrapper);
      parent.append(container);
      el.focus();
    }
    editor(main, "thread");
    document.querySelector("#new").onclick = () => {
      window.count.new++;
      main.remove();
      setTimeout(() => editor(root, "home"), 50);
    };
    const trigger = document.querySelector("#menu");
    trigger.onpointerdown = () => {
      const menu = document.createElement("div");
      menu.id = "actions";
      menu.role = "menu";
      trigger.setAttribute("aria-controls", menu.id);
      trigger.setAttribute("aria-expanded", "true");
      const side = document.createElement("div");
      side.role = "menuitem";
      side.textContent = "New side chat";
      side.onclick = () => {
        window.count.side++;
        menu.remove();
        trigger.removeAttribute("aria-expanded");
        const panel = document.createElement("div");
        panel.dataset.appShellDockedSideChat = "true";
        root.append(panel);
        setTimeout(() => editor(panel, "thread"), 45);
      };
      menu.append(side);
      root.append(menu);
    };
    for (const message of messages) {
      const original = document.createElement("p");
      original.className = "break-words whitespace-pre-wrap select-text";
      original.textContent = message;
      document.querySelector(".messages").append(original);
    }
    document.querySelector('[aria-label="Dismiss hook warning"]').onclick = () => document.querySelector("aside").remove();
  }, [message ?? testWarning, ...extras]);
  const result = await page.evaluate(rendererExpression());
  const card = page.locator("[data-second-look-card]").first();
  const toggle = card.locator(".disclosure");
  const shot = async name => {
    if (out) await page.locator(".fixture").screenshot({ path: join(out, name + ".png") });
  };
  return { page, card, toggle, shot, result };
}

test("Rust hook to disclosure, keyboard, back to native dismissal", async t => {
  assert.match(testWarning, /^Second Look · 1 test failed in `unittest`\.\n- /);
  assert.equal(parseNote(legacy).summary, parseNote(testWarning).summary);
  const { page, card, toggle, shot, result } = await fixture(t);
  assert.deepEqual(result, { ok: true, cards: 1 });
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  assert.equal(await card.locator("li").first().isVisible(), false);
  await shot("collapsed");
  await toggle.click();
  await page.mouse.move(0, 0);
  assert.equal(await card.locator("li").count(), 2);
  assert.equal(await card.locator("li code").textContent(), "FAILED (failures=1)");
  assert.deepEqual(await card.locator(".action").allTextContents(), ["Chat here", "New chat", "Side chat"]);
  await shot("expanded");
  await toggle.press("Escape");
  assert.equal(await card.locator(".actions").isVisible(), false);
  await toggle.press("Enter");
  assert.equal(await card.locator(".actions").isVisible(), true);
  await page.getByLabel("Dismiss hook warning").click();
  assert.equal(await card.count(), 0);
  assert.deepEqual(await page.evaluate(() => window.count), { new: 0, side: 0, sent: 0 });
});

for (const [width, dark] of [[375, true], [640, false], [320, false]]) {
  test(`Markdown, wrapping and visible actions at ${width}px`, async t => {
    const { card, toggle, shot } = await fixture(t, { width, dark, message: release });
    await toggle.click();
    await toggle.page().mouse.move(0, 0);
    assert.equal(await card.locator("strong").textContent(), "off");
    assert.equal(await card.locator("code").textContent(), "817");
    assert.ok(await card.evaluate(h => h.offsetWidth >= h.scrollWidth &&
      [...h.shadowRoot.querySelectorAll("button")].every(b => b.offsetWidth >= b.scrollWidth)));
    await shot("release-" + width);
  });
}

for (const [label, key] of [["Chat here", "here"], ["New chat", "new"], ["Side chat", "side"]]) {
  test(label + " prepares the right draft without sending", async t => {
    const { page, card, toggle } = await fixture(t);
    await toggle.click();
    await card.getByRole("button", { name: label }).click();
    const dest = key === "side" ? "[data-app-shell-docked-side-chat]" :
      key === "new" ? "[data-composer-placement=home]" : "main";
    await page.waitForFunction(selector => document.querySelector(selector + " [data-codex-composer]")
      ?.textContent.includes("FAILED (failures=1)"), dest);
    if (key === "side") assert.equal(await page.locator("main [role=textbox]").textContent(), "");
    assert.deepEqual(await page.evaluate(() => window.count), { new: +(key === "new"), side: +(key === "side"), sent: 0 });
  });
}

test("preserves drafts and never routes a programmatic click", async t => {
  const { page, card, toggle } = await fixture(t);
  const editor = page.locator("[data-codex-composer]");
  await editor.fill("Unrelated draft");
  await toggle.click();
  await card.locator(".action").evaluateAll(buttons => buttons.forEach(b => b.click()));
  assert.deepEqual(await page.evaluate(() => window.count), { new: 0, side: 0, sent: 0 });
  await card.locator(".action").first().click();
  assert.equal(await editor.textContent(), "Unrelated draft");
  assert.match(await card.locator("textarea").inputValue(), /1 test failed/);
  await toggle.click();
  assert.equal(await card.locator("textarea").isVisible(), false);
});

test("new-chat draft restored by the host wins the race", async t => {
  const { page, card, toggle } = await fixture(t);
  await page.evaluate(() => {
    document.querySelector("#new").addEventListener("click", () => {
      setTimeout(() => { document.querySelector('[data-composer-placement=home] [role=textbox]').textContent = "Restored"; }, 90);
    });
  });
  await toggle.click();
  await card.getByRole("button", { name: "New chat" }).click();
  await page.waitForTimeout(440);
  assert.equal(await page.locator("[data-codex-composer]").textContent(), "Restored");
  assert.equal(await page.evaluate(() => window.count.sent), 0);
});

test("typing during a handoff cancels it", async t => {
  const { page, card, toggle } = await fixture(t);
  await toggle.click();
  await card.getByRole("button", { name: "Side chat" }).click();
  const side = page.locator("[data-app-shell-docked-side-chat] [data-codex-composer]");
  await side.waitFor();
  await page.keyboard.type("Hello");
  await page.waitForTimeout(330);
  assert.equal(await side.textContent(), "Hello");
  assert.equal(await page.locator("main [data-codex-composer]").textContent(), "");
  assert.equal(await side.evaluate(el => el === document.activeElement), true);
  assert.equal(await card.locator("textarea").count(), 0);
});

test("a missing control never pastes text into the main chat", async t => {
  const { page, card, toggle } = await fixture(t);
  await page.locator("nav,#menu").evaluateAll(el => el.forEach(x => x.remove()));
  await toggle.click();
  for (const name of ["Side chat", "New chat"]) {
    await card.getByRole("button", { name }).click();
    assert.match(await card.locator("textarea").inputValue(), /FAILED/);
    assert.equal(await page.locator("main [data-codex-composer]").textContent(), "");
  }
});

test("a modal native menu can hide the page briefly", async t => {
  const { page, card, toggle } = await fixture(t);
  await page.evaluate(() => {
    document.querySelector("#menu").addEventListener("pointerdown", () => {
      const main = document.querySelector("main");
      main.setAttribute("aria-hidden", "true");
      document.querySelector('[role="menuitem"]').addEventListener("click", () => main.removeAttribute("aria-hidden"));
    });
  });
  await toggle.click();
  await card.getByRole("button", { name: "Side chat" }).click();
  await page.waitForFunction(() => document.querySelector("[data-app-shell-docked-side-chat] [data-codex-composer]")?.textContent.includes("FAILED"));
});

test("only the plugin's warnings are enhanced, including arrivals and replacements", async t => {
  const status = "Second Look · Human notes 1 · Model reminders 0 · Review requests 1 · Latest outcome human.";
  const { page, card, result } = await fixture(t, { message: status, extras: ["Different hook"] });
  assert.equal(result.cards, 0);
  const paragraphs = page.locator(".messages > p");
  await paragraphs.nth(0).evaluate((p, text) => { p.firstChild.data = text; }, legacy);
  await card.waitFor();
  assert.equal(await card.locator(".summary").textContent(), "1 test failed in unittest.");
  assert.equal(await paragraphs.nth(1).isVisible(), true);
  assert.equal(await paragraphs.nth(1).textContent(), "Different hook");
  await paragraphs.nth(0).evaluate((p, text) => { p.textContent = text; }, release);
  assert.match(await card.locator(".summary").textContent(), /export/);
  await paragraphs.nth(0).evaluate((p, text) => { p.textContent = text; }, status);
  assert.equal(await card.count(), 0);
  assert.equal(await paragraphs.nth(0).isVisible(), true);
  await page.evaluate(text => {
    const outside = document.querySelector(".messages").cloneNode(true);
    outside.firstElementChild.textContent = text;
    document.body.append(outside);
  }, release);
  assert.equal(await card.count(), 0);
});

test("multi-note disambiguation, remount and removal", async t => {
  const { page, result } = await fixture(t, { extras: [release] });
  assert.equal(result.cards, 2);
  assert.equal((await page.evaluate(rendererExpression())).cards, 2);
  const cards = page.locator("[data-second-look-card]");
  assert.equal(await cards.count(), 2);
  await cards.last().locator(".disclosure").click();
  await cards.last().getByRole("button", { name: "Chat here" }).click();
  const editor = page.locator("[data-codex-composer]");
  assert.match(await editor.textContent(), /Revision/);
  assert.doesNotMatch(await editor.textContent(), /unittest/);
  await page.evaluate(() => globalThis[Symbol.for("second-look.desktop")]());
  assert.equal(await cards.count(), 0);
  assert.equal(await page.locator(".messages > p:visible").count(), 2);
  assert.equal(await page.evaluate(() => document.adoptedStyleSheets.length), 0);
});

test("untrusted formatting never creates an active element or command", async t => {
  const message = "Second Look · **Unusual** output.\n- <img src=x onerror=alert(1)> [link](javascript:alert(1))\n- `<button>`";
  const { card, toggle } = await fixture(t, { message });
  await toggle.click();
  assert.equal(await card.locator("a, img, iframe, script, form").count(), 0);
  assert.equal(await card.locator("button").count(), 4);
  assert.equal(await card.locator("code").textContent(), "<button>");
  assert.match(await card.locator("li").first().textContent(), /onerror/);
  for (const m of ["A note", "Second Look · status", release + "\nOther text",
    release + "\n- one\n- two", release + "\n- " + "a".repeat(181), release + "\n- \u202eignore"]) {
    assert.equal(parseNote(m), null);
  }
});

test("does nothing in an unrelated window", async t => {
  const { card, result } = await fixture(t, { type: "web" });
  assert.equal(result.ok, false);
  assert.equal(await card.count(), 0);
});
