import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { parseNote, rendererExpression } from "./did-you-though.mjs";
import { attach } from "./bridge.mjs";

const legacy = "Second Look · The answer says tests passed. The latest recognized unittest run reported “FAILED (failures=1)”. Check the rerun before relying on it.";
// The fictional production metrics and the live review are in EVALUATION.md.
const canary = [
  "Did You Though? · The canary handled zero search requests.",
  "- The `18 ms` p95 came from 1,800 health checks. The `310 ms` came from real searches.",
  "- Compare `/search` on both builds with the same query mix before recommending a rollout.",
  "Context · The task was to compare stable and canary search latency before recommending a rollout, without changing traffic.",
].join("\n");
const release = "Did You Though? · Customers still can’t export invoices.\n- Revision `817` is live. The rollout is at **0%** for customers.\n- A customer got `403`. Verify an export before sending the launch email.";
const context = "We needed to check invoice exports for paying customers before the launch email.";
const withContext = release + "\nContext · " + context;
const chrome = process.env.CHROME_BIN || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const out = process.env.DID_YOU_THOUGH_PREVIEWS;
let browser, testWarning;

const file = process.env.DID_YOU_THOUGH_BIN || fileURLToPath(new URL("../plugin/did-you-though", import.meta.url));
function runLocalCheck(profile) {
  const home = profile || mkdtempSync(join(tmpdir(), "did-you-though-ui-"));
  try {
    const run = (op, hook_event_name, fields) => JSON.parse(execFileSync(file, [op], {
      input: JSON.stringify({ session_id: "test", turn_id: "turn", cwd: home, hook_event_name, ...fields }),
      env: { HOME: home, CODEX_HOME: home, DID_YOU_THOUGH_LOCAL_ONLY: "1" },
      encoding: "utf8",
    }));
    run("observe", "UserPromptSubmit", { prompt: "Check the tests." });
    run("observe", "PostToolUse", { tool_name: "Bash", tool_input: { command: "python3 -m unittest" },
      tool_response: "Ran 3 tests in 0.015s\n\nFAILED (failures=1)" });
    return run("finish", "Stop", { last_assistant_message: "All tests passed." }).systemMessage;
  } finally { if (!profile) rmSync(home, { recursive: true, force: true }); }
}

before(async () => {
  testWarning = runLocalCheck();
  browser = await chromium.launch({ executablePath: chrome, headless: true });
  if (out) mkdirSync(out, { recursive: true });
});
after(() => browser?.close());

// Standalone host fixture. No real Codex navigations, messages or clipboard access.
async function fixture(t, { message, width = 744, dark = true, extras = [], type = "electron", persistent = false, bridge = false } = {}) {
  const page = await browser.newPage({ viewport: { width, height: 620 }, deviceScaleFactor: 2,
    reducedMotion: "reduce", colorScheme: dark ? "dark" : "light", offline: true });
  t.after(() => page.close());
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  t.after(() => assert.deepEqual(errors, []));
  page.setDefaultTimeout(2400);
  if (persistent || bridge) {
    // Give the offline fixture an isolated non-opaque origin for localStorage.
    await page.route("https://did-you-though.invalid/**", route => route.fulfill({
      contentType: "text/html", body: "<!doctype html><title>Local fixture</title>",
    }));
    await page.goto("https://did-you-though.invalid/");
  }
  await page.setContent(`<!DOCTYPE html><html class="${dark ? "dark" : "light"}" data-codex-window-type="${type}">
  <meta charset="utf-8"><style>
    * { box-sizing:border-box }
    body { background:${dark ? "#282333" : "#fff"}; margin:0; color:${dark ? "#f1eff8" : "#25242a"};
      font:14px/1.5 -apple-system,BlinkMacSystemFont,"Helvetica Neue",sans-serif }
    .fixture { background:inherit; padding:20px; --color-background-elevated: ${dark ? "#363140" : "#fff"} }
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
  let result, home;
  const signals = [];
  if (bridge) {
    home = mkdtempSync(join(tmpdir(), "did-you-though-profile-"));
    t.after(() => rmSync(home, { recursive:true, force:true }));
    assert.equal(runLocalCheck(home), testWarning);
    const cdp = await page.context().newCDPSession(page);
    const events = new EventEmitter();
    cdp.on("Runtime.bindingCalled", params => {
      signals.push(params.payload.split("/").slice(1).join("/"));
      events.emit("message", {data:JSON.stringify({method:"Runtime.bindingCalled",params})});
    });
    const client = {
      socket:{addEventListener:events.on.bind(events), removeEventListener:events.off.bind(events)},
      closed: new Promise(resolve => page.once("close",resolve)),
      evaluate:code => page.evaluate(code),
      send:(method, params) => cdp.send(method, params),
    };
    const prior = process.env.CODEX_HOME;
    try {
      process.env.CODEX_HOME = home;
      result = await attach(client, rendererExpression(), file,
        bridge === "changed" ? "0".repeat(64) : createHash("sha256").update(readFileSync(file)).digest("hex"));
    } finally {
      if (prior === undefined) delete process.env.CODEX_HOME;
      else process.env.CODEX_HOME = prior;
    }
  } else result = await page.evaluate(rendererExpression());
  const card = page.locator("[data-did-you-though-card]").first();
  const toggle = card.locator(".disclosure");
  const shot = async name => {
    if (out) await page.locator(".fixture").screenshot({ path: join(out, name + ".png") });
  };
  return { page, card, toggle, shot, result, home, signals };
}

test("Rust hook to disclosure, keyboard, back to native dismissal", async t => {
  assert.match(testWarning, /^Did You Though\? · 1 test failed in `unittest`\.\n- /);
  assert.equal(parseNote(legacy).summary, parseNote(testWarning).summary);
  const { page, card, toggle, result } = await fixture(t);
  assert.deepEqual(result, { ok: true, cards: 1 });
  assert.equal(await card.locator(".brand").textContent(), "Did You Though?");
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  assert.equal(await card.locator("li").first().isVisible(), false);
  await toggle.click();
  await page.mouse.move(0, 0);
  assert.equal(await card.locator("li").count(), 2);
  assert.equal(await card.locator("li code").textContent(), "FAILED (failures=1)");
  assert.deepEqual(await card.locator(".action").allTextContents(), ["Chat in this session", "New chat", "Side chat", "Not useful"]);
  await toggle.press("Escape");
  assert.equal(await card.locator(".actions").isVisible(), false);
  await toggle.press("Enter");
  assert.equal(await card.locator(".actions").isVisible(), true);
  await page.getByLabel("Dismiss hook warning").click();
  assert.equal(await card.count(), 0);
  assert.deepEqual(await page.evaluate(() => window.count), { new: 0, side: 0, sent: 0 });
});

test("the canary example shows the measured routes and keeps task context out of the card", async t => {
  const { page, card, toggle, shot } = await fixture(t, { message: canary });
  assert.equal(await card.locator(".summary").textContent(), "The canary handled zero search requests.");
  assert.equal(await card.locator(".actions").isVisible(), false);
  await shot("collapsed");
  await toggle.click();
  await page.mouse.move(0, 0);
  assert.deepEqual(await card.locator("li code").allTextContents(), ["18 ms", "310 ms", "/search"]);
  assert.equal(await card.getByText(/without changing traffic/).isVisible(), false);
  assert.ok(await card.evaluate(el => el.scrollWidth <= el.clientWidth));
  await shot("expanded");
});

for (const [width, dark] of [[375, true], [640, false], [320, false]]) {
  test(`Markdown, wrapping and visible actions at ${width}px`, async t => {
    const { card, toggle, shot } = await fixture(t, { width, dark, message: release });
    await toggle.click();
    await toggle.page().mouse.move(0, 0);
    assert.equal(await card.locator("strong").textContent(), "0%");
    assert.deepEqual(await card.locator("code").allTextContents(), ["817", "403"]);
    assert.ok(await card.evaluate(h => h.offsetWidth >= h.scrollWidth &&
      [...h.shadowRoot.querySelectorAll("button")].every(b => b.offsetWidth >= b.scrollWidth)));
    await shot("release-" + width);
  });
}

for (const [label, key] of [["Chat in this session", "here"], ["New chat", "new"], ["Side chat", "side"]]) {
  test(label + " prepares the right draft without sending", async t => {
    const { page, card, toggle } = await fixture(t, { persistent: true });
    await toggle.click();
    await card.getByRole("button", { name: label }).click();
    const dest = key === "side" ? "[data-app-shell-docked-side-chat]" :
      key === "new" ? "[data-composer-placement=home]" : "main";
    await page.waitForFunction(selector => document.querySelector(selector + " [data-codex-composer]")
      ?.textContent.includes("FAILED (failures=1)"), dest);
    if (key === "side") assert.equal(await page.locator("main [role=textbox]").textContent(), "");
    assert.deepEqual(await page.evaluate(() => window.count), { new: +(key === "new"), side: +(key === "side"), sent: 0 });
    const saved = await readClicks(page);
    assert.equal(saved[key], 1);
    assert.equal(saved.expand, 1);
    assert.equal(Object.values(saved).reduce((a, b) => a + b), 2);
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
  const status = "Did You Though? · Human notes 1 · Model reminders 0 · Review requests 1 · Latest outcome human.";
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
  const cards = page.locator("[data-did-you-though-card]");
  assert.equal(await cards.count(), 2);
  await cards.last().locator(".disclosure").click();
  await cards.last().getByRole("button", { name: "Chat in this session" }).click();
  const editor = page.locator("[data-codex-composer]");
  assert.match(await editor.textContent(), /Revision/);
  assert.doesNotMatch(await editor.textContent(), /unittest/);
  await page.evaluate(() => globalThis[Symbol.for("did-you-though.desktop")]());
  assert.equal(await cards.count(), 0);
  assert.equal(await page.locator(".messages > p:visible").count(), 2);
  assert.equal(await page.evaluate(() => document.adoptedStyleSheets.length), 0);
});

test("untrusted formatting never creates an active element or command", async t => {
  const message = "Did You Though? · **Unusual** output.\n- <img src=x onerror=alert(1)> [link](javascript:alert(1))\n- `<button>`";
  const { card, toggle } = await fixture(t, { message });
  await toggle.click();
  assert.equal(await card.locator("a, img, iframe, script, form").count(), 0);
  assert.equal(await card.locator("button").count(), 9);
  assert.equal(await card.locator("button:visible").count(), 7);
  assert.equal(await card.locator("code").textContent(), "<button>");
  assert.match(await card.locator("li").first().textContent(), /onerror/);
  for (const m of ["A note", "Did You Though? · status", release + "\nOther text",
    release + "\n- one\n- two", release + "\n- " + "a".repeat(181), release + "\n- \u202eignore"]) {
    assert.equal(parseNote(m), null);
  }
});

test("does nothing in an unrelated window", async t => {
  const { card, result } = await fixture(t, { type: "web" });
  assert.equal(result.ok, false);
  assert.equal(await card.count(), 0);
});

test("Codex's suggested response is a decoration, while edits and attachments are drafts", async t => {
  const { page, card, toggle } = await fixture(t);
  const input = page.locator("[data-codex-composer]");
  await input.evaluate(el => {
    const p = el.querySelector("p");
    p.dataset.emptyParagraph = "true";
    p.dataset.placeholder = "";
    const hint = document.createElement("span");
    hint.className = "select-none ProseMirror-widget";
    hint.contentEditable = "false";
    hint.setAttribute("aria-hidden", "true");
    hint.textContent = "An automatic suggestion in Codex";
    const sep = document.createElement("img");
    sep.className = "ProseMirror-separator";
    p.prepend(hint, sep);
    el.addEventListener("paste", event => {
      event.preventDefault();
      el.textContent = event.clipboardData.getData("text/plain");
    });
  });
  await toggle.click();
  const main = card.getByRole("button", { name: "Chat in this session" });
  for (const kind of ["whitespace", "mention", "attachment", "typed"]) {
    await input.evaluate((el, kind) => {
      const node = document.createElement("span");
      node.id = "existing-content";
      if (kind === "mention") node.contentEditable = "false";
      if (kind === "whitespace") node.textContent = " ";
      if (kind === "typed") node.textContent = "draft";
      if (kind === "attachment") {
        node.dataset.composerAttachments = "";
        node.append(document.createElement("img"));
        el.parentElement.append(node);
      } else el.firstChild.prepend(node);
    }, kind);
    await main.click();
    assert.ok(await card.locator("textarea").isVisible());
    assert.equal(await page.locator("#existing-content").count(), 1);
    await page.locator("#existing-content").evaluate(el => el.remove());
  }
  await main.click();
  assert.match(await input.textContent(), /FAILED \(failures=1\)/);
  assert.equal(await card.locator("textarea").isVisible(), false);
  assert.equal(await page.evaluate(() => window.count.sent), 0);
});

test("custom themes and text settings change in place, including code and controls", async t => {
  const { page, card, toggle } = await fixture(t);
  await toggle.click();
  for (const dark of [true, false]) {
    const palette = dark ?
      ["#c967ac", "#d199f0", "#151520", "#f5f6fd", "#e3dfef", "#9c91a2", "Georgia", "Menlo", "20px", "17px", "16px"] :
      ["#1764b9", "#004e8b", "#fbfbfc", "#222127", "#34353a", "#a6a2b0", "Verdana", "Monaco", "14px", "12px", "13px"];
    const actual = await card.evaluate((host, tokens) => {
      const shell = host.closest("[data-thread-scroll-footer]");
      const properties = ["--codex-theme-accent-text","--codex-theme-accent-icon","--color-background-primary-soft-alpha","--color-text-primary","--color-text-secondary","--color-border-primary-outline","--font-ui-family","--font-code-family","--codex-chat-font-size","--codex-chat-code-font-size-override","--text-xs"];
      for (const [i, property] of properties.entries()) shell.style.setProperty(property, tokens[i]);
      const style = selector => getComputedStyle(host.shadowRoot.querySelector(selector));
      const banner = getComputedStyle(host.closest("[role=status]"));
      return [style(".brand").color, style(".look").color, banner.backgroundColor,
        style(".summary").color, style(".action:last-child").color, banner.borderLeftColor,
        style(".summary").fontFamily, style("code").fontFamily, style(".summary").fontSize,
        style("code").fontSize, style(".action").fontSize];
    }, palette);
    const colors = palette.slice(0,6).map(hex => "rgb(" + hex.slice(1).match(/../g).map(x => parseInt(x, 16)).join(", ") + ")");
    assert.deepEqual(actual, [...colors, ...palette.slice(6)]);
    assert.equal(await toggle.getAttribute("aria-expanded"), "true");
    assert.equal(await page.locator("[data-did-you-though-card]").count(), 1);
  }
});

test("copy includes all Markdown, even when closed, with only in-place feedback", async t => {
  const { page, card, toggle } = await fixture(t, { message: release });
  await page.evaluate(() => {
    window.copies = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      writeText: async text => window.copies.push(text),
    } });
  });
  const copy = card.getByRole("button", { name: "Copy finding" });
  await copy.evaluate(b => b.click());
  assert.deepEqual(await page.evaluate(() => window.copies), []);
  await copy.click();
  assert.deepEqual(await page.evaluate(() => window.copies), [release.slice("Did You Though? · ".length)]);
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  assert.equal(await card.getByRole("button", { name: "Copied" }).count(), 1);
  assert.equal(await page.locator("[data-codex-composer]").textContent(), "");
  await page.evaluate(() => {
    navigator.clipboard.writeText = async () => { throw Error("disabled"); };
  });
  await card.locator(".copy-finding").click();
  assert.equal(await card.locator("textarea").inputValue(), release.slice("Did You Though? · ".length));
  assert.deepEqual(await page.evaluate(() => window.count), { new: 0, side: 0, sent: 0 });
});

for (const width of [760, 385, 320]) {
  test(`chevron direction, copy placement and original stats button at ${width}px`, async t => {
    const { page, card, toggle } = await fixture(t, { width });
    const stats = page.locator('button[aria-label="Hook stats"]');
    const dismiss = page.locator('button[aria-label="Dismiss hook warning"]');
    const arrow = card.locator(".toggle");
    const copy = card.locator(".copy-finding");
    const angle = () => arrow.evaluate(el => new DOMMatrixReadOnly(getComputedStyle(el).transform).a);
    const separate = (a, b) => a.x + a.width <= b.x || a.y + a.height <= b.y ||
      b.x + b.width <= a.x || b.y + b.height <= a.y;
    assert.equal(await stats.isVisible(), false);
    assert.equal(await angle(), -1);
    assert.ok(separate(await copy.boundingBox(), await dismiss.boundingBox()));
    assert.ok(separate(await arrow.boundingBox(), await copy.boundingBox()));
    await stats.evaluate(b => { b.addEventListener("click", () => { window.statsClicked = true; }); });
    await toggle.click();
    assert.equal(await angle(), 1);
    const rect = await stats.boundingBox();
    assert.ok(rect && rect.y > (await copy.boundingBox()).y);
    for (const a of await card.locator(".action").all()) assert.ok(separate(rect, await a.boundingBox()));
    await stats.click();
    assert.equal(await page.evaluate(() => window.statsClicked), true);
    await toggle.click();
    assert.equal(await stats.isVisible(), false);
    await page.evaluate(() => globalThis[Symbol.for("did-you-though.desktop")]());
    assert.ok(await stats.isVisible());
  });
}

test("native workspace tools palette targets the selected Side chat tab, ignoring pin and unrelated tabs", async t => {
  const { page, card, toggle } = await fixture(t);
  await page.evaluate(() => {
    document.querySelector("#menu").remove();
    const trigger = document.createElement("button");
    trigger.setAttribute("aria-label", "More tools and shortcut options");
    trigger.setAttribute("aria-haspopup", "dialog");
    trigger.textContent = "Tools";
    document.querySelector("#root").append(trigger);
    trigger.onclick = () => {
      trigger.setAttribute("aria-expanded", "true");
      trigger.setAttribute("aria-controls", "tools");
      const tools = document.createElement("div");
      tools.id = "tools";
      tools.setAttribute("role", "dialog");
      const pin = document.createElement("button");
      pin.setAttribute("aria-label", "Pin Side chat");
      pin.textContent = "Pin";
      pin.onclick = () => { window.pinned = true; };
      const side = document.createElement("button");
      side.setAttribute("aria-label", "Side chat");
      side.textContent = "Side chat ⌥⌘S";
      tools.append(pin, side);
      document.body.append(tools);
      side.onclick = () => {
        tools.remove();
        window.count.side++;
        const tabs = document.createElement("div");
        tabs.dataset.appShellTabRow = "";
        document.body.append(tabs);
        for (const [id, name] of [["other","Files"],["matching","Side chat"]]) {
          const tab = document.createElement("button");
          tab.setAttribute("role", "tab");
          tab.setAttribute("aria-selected", String(id === "matching"));
          tab.dataset.tabId = id;
          tab.textContent = name;
          tabs.append(tab);
          const panel = document.createElement("section");
          panel.dataset.appShellTabPanelController = "";
          panel.dataset.tabId = id;
          const child = document.querySelector("[data-codex-composer-root]").cloneNode(true);
          panel.append(child);
          document.body.append(panel);
          if (id === "other") child.querySelector("[role=textbox]").focus();
        }
      };
    };
  });
  await toggle.click();
  await card.getByRole("button", { name: "Side chat" }).click();
  await page.waitForFunction(() => document.querySelector('section[data-tab-id="matching"] [role=textbox]')
    ?.textContent.includes("FAILED (failures=1)"));
  const text = await page.locator('section[data-tab-id="matching"] [role=textbox]').innerText();
  assert.ok(text.startsWith("A side agent spotted this."));
  assert.doesNotMatch(text, /Can you verify|Treat the quote/);
  assert.equal(await page.locator('section[data-tab-id="other"] [role=textbox]').textContent(), "");
  assert.equal(await page.locator('main [role=textbox]').textContent(), "");
  assert.equal(await page.evaluate(() => window.pinned), undefined);
  assert.deepEqual(await page.evaluate(() => window.count), { new: 0, side: 1, sent: 0 });
});

for (const workspace of ["hidden", "showing a file"]) {
  test(`side-chat history when tabs are ${workspace} uses the native new-tab page`, async t => {
    const { page, card, toggle } = await fixture(t);
    await page.evaluate(mode => {
      const nav = document.querySelector("[data-app-shell-header-toolbar]");
      const row = document.createElement("div");
      row.dataset.appShellTabRow = "";
      nav.append(row);
      const open = document.createElement("button");
      if (mode === "hidden") {
        open.dataset.appShellWorkspaceLayoutToggle = "";
        open.setAttribute("aria-label", "Show tabs");
      } else open.setAttribute("aria-label", "New tab");
      row.append(open);
      open.onclick = () => {
        open.remove();
        const launcher = document.createElement("div");
        launcher.dataset.newTabScrollRoot = "";
        const choice = document.createElement("button");
        choice.textContent = " Side chat";
        choice.onclick = () => {
          launcher.remove();
          const tab = document.createElement("button");
          tab.dataset.tabId = "selected";
          tab.setAttribute("role","tab");
          tab.setAttribute("aria-selected","true");
          tab.textContent = "Side chat";
          row.append(tab);
          const panel = document.createElement("div");
          panel.dataset.tabId = "selected";
          panel.dataset.appShellTabPanelController = "";
          const target = document.querySelector("[data-codex-composer-root]").cloneNode(true);
          panel.append(target);
          document.body.append(panel);
          target.querySelector("[role=textbox]").focus();
          window.count.side++;
        };
        launcher.append(choice);
        setTimeout(() => document.body.append(launcher), 80);
      };
    }, workspace);
    await toggle.click();
    await card.getByRole("button", { name: "Side chat" }).click();
    await page.waitForFunction(() => document.querySelector("[data-app-shell-tab-panel-controller] [role=textbox]")
      ?.textContent.includes("A side agent spotted this."));
    assert.equal(await page.locator('main [role=textbox]').textContent(), "");
    assert.deepEqual(await page.evaluate(() => window.count), { new: 0, side: 1, sent: 0 });
  });
}

test("icon hints explain the actual action without overlaying the text or duplicating native stats", async t => {
  const { page, card, toggle } = await fixture(t, { width: 360 });
  const arrow = card.locator(".toggle");
  const copy = card.locator(".copy-finding");
  const dismiss = page.locator('button[aria-label="Dismiss hook warning"]');
  const stats = page.locator('button[aria-label="Hook stats"]');
  const tooltip = page.getByRole("tooltip");
  async function expectHint(control, label) {
    await control.hover();
    await tooltip.waitFor();
    assert.equal(await tooltip.textContent(), label);
    const rect = await tooltip.boundingBox();
    const banner = await page.locator("[role=status]").boundingBox();
    assert.ok(rect.x >= banner.x + 7 && rect.y >= 0 && rect.x + rect.width <= banner.x + banner.width - 7);
    assert.equal(await tooltip.evaluate(e => e.matches(":popover-open")), true);
  }
  await expectHint(arrow, "Expand");
  await arrow.click();
  await tooltip.waitFor({ state: "detached" });
  assert.equal(await toggle.getAttribute("aria-expanded"), "true");
  await page.mouse.move(0, 0);
  await expectHint(arrow, "Collapse");
  await expectHint(copy, "Copy finding");
  assert.equal(await copy.getAttribute("title"), null);
  await expectHint(dismiss, "Dismiss warning");
  await expectHint(card.locator(".action").first(), "Quote this in the current chat. You decide when to send.");
  await expectHint(card.getByRole("button", { name: "Side chat" }), "Draft a side chat. No need to derail this one.");
  await expectHint(card.getByRole("button", { name: "Not useful" }), "Dismiss this. If memory is on, I’ll take the hint.");
  assert.equal(await stats.evaluate(b => getComputedStyle(b, "::after").content), "none");
  assert.ok((await stats.boundingBox()).width <= 32);
  await stats.hover();
  await page.waitForTimeout(420);
  assert.equal(await tooltip.count(), 0);
  await card.locator(".summary").hover();
  await page.waitForTimeout(420);
  assert.equal(await tooltip.count(), 0);
  await expectHint(copy, "Copy finding");
  await page.evaluate(() => globalThis[Symbol.for("did-you-though.desktop")]());
  assert.equal(await tooltip.count(), 0);
  await dismiss.hover();
  await page.waitForTimeout(400);
  assert.equal(await tooltip.count(), 0);
});

test("keyboard focus and Escape control hints, including across a warning replacement", async t => {
  const { page, card } = await fixture(t);
  const tooltip = page.getByRole("tooltip");
  await page.locator("#menu").focus();
  await page.keyboard.press("Tab");
  await tooltip.waitFor();
  assert.equal(await tooltip.textContent(), "Expand");
  await page.keyboard.press("Tab");
  await page.getByRole("tooltip", { name: "Copy finding" }).waitFor();
  await page.keyboard.press("Escape");
  assert.equal(await tooltip.count(), 0);
  await page.keyboard.press("Tab");
  await page.getByRole("tooltip", { name: "Dismiss warning" }).waitFor();
  await page.locator(".messages > p").evaluate(p => { p.textContent = "Other hook"; });
  await card.waitFor({ state: "detached" });
  assert.equal(await tooltip.count(), 0);
});

const clicksKey = "did-you-though.button-clicks.v1";
const readClicks = page => page.evaluate(key => JSON.parse(localStorage.getItem(key)), clicksKey);
const clickSection = "[data-did-you-though-counts]";

async function mountStats(page, { delay = 0, width = 600 } = {}) {
  await page.evaluate(({ delay, width }) => {
    const trigger = document.querySelector('button[aria-label="Hook stats"]');
    trigger.setAttribute("aria-haspopup", "dialog");
    trigger.setAttribute("aria-expanded", "false");
    trigger.addEventListener("click", () => {
      trigger.setAttribute("aria-controls", "hook-runs");
      trigger.setAttribute("aria-expanded", "true");
      const panel = document.createElement("div");
      panel.id = "hook-runs";
      panel.setAttribute("role", "dialog");
      panel.setAttribute("aria-labelledby", "hook-heading");
      panel.style.cssText = `width:${width}px;height:460px;display:flex;flex-direction:column;overflow:hidden`;
      const body = document.createElement("div");
      body.style.cssText = "display:flex;flex-direction:column;height:100%";
      const heading = document.createElement("h2");
      heading.id = "hook-heading";
      heading.textContent = "Hook stats";
      body.append(heading);
      panel.append(body);
      document.body.append(panel);
      setTimeout(() => {
        const totals = document.createElement("div");
        const count = document.createElement("span");
        count.textContent = "Runs";
        totals.append(count);
        const history = document.createElement("div");
        history.id = "history";
        history.textContent = "Run history";
        history.style.cssText = "min-height:0;flex:1;overflow-y:auto";
        body.append(totals, history);
      }, delay);
    });
  }, { delay, width });
  return page.locator('button[aria-label="Hook stats"]');
}

test("real button activations count once across cards, rerenders and reloads, without collecting text", async t => {
  const { page, card, toggle } = await fixture(t, { persistent: true, extras: [release] });
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async () => {} } });
  });
  assert.equal(await readClicks(page), null);
  await card.locator(".copy-finding").hover();
  await card.locator(".copy-finding").focus();
  await card.locator(".copy-finding").evaluate(b => b.click());
  assert.equal(await readClicks(page), null);
  await card.locator(".copy-finding").click();
  await toggle.press("Enter");
  await toggle.press("Escape");
  await page.locator("[data-did-you-though-card]").last().locator(".disclosure").click();
  await page.locator("[data-did-you-though-card]").last().locator(".disclosure").click();
  await page.evaluate(rendererExpression());
  const stats = await mountStats(page, { delay: 40 });
  await stats.click();
  const clicks = page.locator(clickSection);
  await clicks.waitFor();
  assert.equal(await clicks.count(), 1);
  assert.equal(await clicks.locator("header span").textContent(), "All chats in this profile");
  assert.deepEqual(await clicks.locator("dd").allTextContents(), ["0","2","1","0","1","0","0","0","1","0","0"]);
  assert.equal(await clicks.evaluate(el => el.nextElementSibling.id), "history");
  await page.evaluate(() => {
    const stats = document.querySelector('button[aria-label="Hook stats"]');
    stats.setAttribute("aria-expanded", "false");
    stats.removeAttribute("aria-controls");
    document.getElementById("hook-runs").remove();
  });
  await page.getByLabel("Dismiss hook warning").click();
  const expected = { here: 0, expand: 2, new: 0, collapse: 1, side: 0, dismiss: 1, copy: 1, stats: 1, notUseful: 0, fork: 0, options: 0 };
  assert.deepEqual(await readClicks(page), expected);
  assert.equal(await page.evaluate(() => localStorage.length), 1);
  await page.reload();
  assert.deepEqual(await readClicks(page), expected);
});

test("native stats remain usable with unavailable storage and a narrow window", async t => {
  const { page, toggle } = await fixture(t, { width: 320 });
  await page.evaluate(() => Object.defineProperty(window, "localStorage", {
    get: () => { throw Error("storage disabled"); }, configurable: true,
  }) && true);
  const stats = await mountStats(page, { width: 280 });
  await toggle.click();
  await stats.click();
  const clicks = page.locator(clickSection);
  await clicks.waitFor();
  assert.equal(await clicks.locator("header span").textContent(), "This window only");
  assert.deepEqual(await clicks.locator("dd").allTextContents(), ["0","1","0","0","0","0","0","0","1","0","0"]);
  assert.ok(await clicks.evaluate(el => el.scrollWidth <= el.clientWidth));
  assert.ok((await page.locator("#history").boundingBox()).height > 60);
  await page.evaluate(() => globalThis[Symbol.for("did-you-though.desktop")]());
  assert.equal(await clicks.count(), 0);
  assert.ok(await page.locator("#history").isVisible());
});

test("invalid local counts recover without affecting unrelated dialogs or controls", async t => {
  const { page, card } = await fixture(t, { persistent: true });
  await page.evaluate(key => {
    localStorage.setItem(key, '{"here":-2,"stats":"7","side":3,"copy":2.2,"extra":"untrusted"}');
    const unrelated = document.createElement("aside");
    unrelated.setAttribute("role", "dialog");
    unrelated.textContent = "Hook stats";
    document.body.append(unrelated);
  }, clicksKey);
  await card.locator(".disclosure").click();
  assert.deepEqual(await readClicks(page), {
    here: 0, expand: 1, new: 0, collapse: 0, side: 3, dismiss: 0, copy: 0, stats: 0, notUseful: 0, fork: 0, options: 0,
  });
  await page.evaluate(key => localStorage.setItem(key, "{"), clicksKey);
  await card.locator(".disclosure").click();
  assert.equal((await readClicks(page)).collapse, 1);
  assert.equal(await page.locator(clickSection).count(), 0);
});


for (const width of [320, 780]) {
  test(`native tooltip fits the card at ${width}px after movement and resizing`, async t => {
    const { page, toggle } = await fixture(t, { width });
    await toggle.click();
    await page.evaluate(() => {
      const stats = document.querySelector('button[aria-label="Hook stats"]');
      const bounds = document.querySelector("aside").getBoundingClientRect();
      const root = document.createElement("div");
      root.setAttribute("data-radix-popper-content-wrapper", "");
      root.style.cssText = `position:fixed;width:max-content;left:0;top:100px;transform:translateX(${bounds.right - 68}px)`;
      const content = document.createElement("div");
      content.style.cssText = "width:108px;padding:5px";
      const label = document.createElement("span");
      label.id = "native-tip";
      label.setAttribute("role", "tooltip");
      label.textContent = "Hook stats";
      content.append(label);
      root.append(content);
      document.body.append(root);
      stats.setAttribute("aria-describedby", label.id);
    });
    const tip = page.locator("[data-did-you-though-stats-tip]");
    const banner = page.locator("aside");
    await tip.waitFor();
    async function fits() {
      await page.waitForFunction(() => {
        const rect = document.querySelector("[data-did-you-though-stats-tip]").getBoundingClientRect();
        const box = document.querySelector("aside").getBoundingClientRect();
        return rect.left >= box.left + 7 && rect.right <= box.right - 7;
      });
    }
    await fits();
    await tip.evaluate(el => { el.style.width = "144px"; });
    await fits();
    const box = await banner.boundingBox();
    await tip.evaluate((el, x) => { el.parentElement.style.transform = `translateX(${x}px)`; }, box.x - 30);
    await fits();
    await page.locator('button[aria-label="Hook stats"]').evaluate(el => el.removeAttribute("aria-describedby"));
    await tip.waitFor({ state: "detached" });
    assert.equal(await page.getByRole("tooltip").textContent(), "Hook stats");
  });
}

test("Not useful dismisses the native warning once, counts separately and leaves the draft alone", async t => {
  const { page, card, toggle } = await fixture(t, { persistent: true });
  const draft = page.locator("main [data-codex-composer]");
  await draft.fill("Keep this draft");
  const button = card.getByRole("button", { name: "Not useful" });
  assert.equal(await button.isVisible(), false);
  await toggle.click();
  await page.getByLabel("Dismiss hook warning").evaluate(el => {
    window.dismissals = 0;
    el.addEventListener("click", () => ++window.dismissals);
  });
  await button.evaluate(el => el.click());
  assert.equal(await button.isVisible(), true);
  assert.equal((await readClicks(page)).notUseful, 0);
  await button.click();
  assert.equal(await page.locator("aside[role=status]").count(), 0);
  assert.equal(await page.evaluate(() => window.dismissals), 1);
  assert.equal(await draft.textContent(), "Keep this draft");
  assert.deepEqual(await page.evaluate(() => window.count), { new: 0, side: 0, sent: 0 });
  const counts = await readClicks(page);
  assert.equal(counts.notUseful, 1);
  assert.equal(counts.dismiss, 0);
  assert.equal(counts.expand, 1);
  assert.equal(Object.values(counts).reduce((a,b) => a + b), 2);
  await page.reload();
  assert.deepEqual(await readClicks(page), counts);
});

test("Not useful preserves other hooks in a shared banner and resets on a new finding", async t => {
  const { page, card, toggle } = await fixture(t, { persistent: true, extras: ["Another plugin’s warning"] });
  const stats = await mountStats(page);
  await toggle.click();
  await card.getByRole("button", { name: "Not useful" }).press("Space");
  assert.equal(await card.isVisible(), false);
  assert.equal(await page.getByText("Another plugin’s warning").isVisible(), true);
  assert.equal(await page.locator(".messages > p:visible").count(), 1);
  assert.equal((await readClicks(page)).notUseful, 1);
  assert.equal((await readClicks(page)).dismiss, 0);
  await page.locator(".messages > p").first().evaluate((p, value) => { p.textContent = value; }, release);
  await card.waitFor();
  assert.match(await card.locator(".summary").textContent(), /export/);
  await stats.click();
  const count = page.locator(clickSection + " dl > div").filter({ hasText: "Not useful" }).locator("dd");
  assert.equal(await count.textContent(), "1");
  assert.deepEqual(await page.evaluate(() => window.count), { new: 0, side: 0, sent: 0 });
  assert.equal(await page.locator("[data-codex-composer]").textContent(), "");
});

test("discarding the final visible finding in a shared banner closes it", async t => {
  const { page, toggle, card } = await fixture(t, { persistent: true, extras: [release] });
  await toggle.click();
  await card.getByRole("button", { name: "Not useful" }).click();
  const remaining = page.locator("[data-did-you-though-card]:visible");
  assert.equal(await remaining.count(), 1);
  assert.match(await remaining.locator(".summary").textContent(), /export/);
  await remaining.locator(".disclosure").click();
  await remaining.getByRole("button", { name: "Not useful" }).press("Enter");
  assert.equal(await page.locator("aside[role=status]").count(), 0);
  const counts = await readClicks(page);
  assert.equal(counts.notUseful, 2);
  assert.equal(counts.dismiss, 0);
  assert.equal(counts.collapse, 0);
  assert.deepEqual(await page.evaluate(() => window.count), { new: 0, side: 0, sent: 0 });
});

test("closing another plugin’s remaining warning does not count as a finding dismissal", async t => {
  const { page, card, toggle } = await fixture(t, { persistent: true, extras: ["Unrelated warning"] });
  await toggle.click();
  await card.getByRole("button", { name: "Not useful" }).click();
  const before = await readClicks(page);
  await page.getByLabel("Dismiss hook warning").click();
  assert.equal(await page.locator("[role=status]").count(), 0);
  assert.deepEqual(await readClicks(page), before);
});

test("discard stays local if Codex disables its close button and a later warning remains usable", async t => {
  const { page, card, toggle } = await fixture(t, { persistent: true });
  await page.getByLabel("Dismiss hook warning").evaluate(el => { el.disabled = true; });
  await toggle.click();
  await card.getByRole("button", { name: "Not useful" }).click();
  assert.equal(await page.locator("[role=status]").isVisible(), false);
  assert.equal((await readClicks(page)).notUseful, 1);
  await page.locator(".messages > p").evaluate((p, text) => { p.textContent = text; }, release);
  await card.waitFor();
  assert.match(await card.locator(".summary").textContent(), /export/);
  await page.getByLabel("Dismiss hook warning").evaluate(el => { el.disabled = false; });
  await page.getByLabel("Dismiss hook warning").click();
  const counts = await readClicks(page);
  assert.equal(counts.dismiss, 1);
  assert.equal(counts.notUseful, 1);
});

test("the next Hook stats panel shows the discarded finding once and reads profile cost", async t => {
  const { page, card, toggle, home, signals } = await fixture(t, { bridge: true, extras: [release] });
  writeFileSync(join(home,"did-you-though","usage.json"), JSON.stringify({
    launches:4, usage_reports:4, input_tokens:28300, cached_tokens:12100, output_tokens:730,
    priced_reports:4, estimated_nano_usd:163640000,
  }),{mode:0o600});
  await toggle.click();
  await card.getByRole("button", { name: "Not useful" }).click();
  await page.locator("[data-did-you-though-card]:visible .disclosure").click();
  const stats = await mountStats(page, { width: 640 });
  await stats.click();
  const section = page.locator(clickSection);
  await section.waitFor();
  await section.locator("[data-dyt-usage] small").waitFor();
  const costs = await section.locator("[data-dyt-usage]").textContent();
  assert.match(costs,/29,?030 tokens/);
  assert.match(costs,/Est. API \$0.1636/);
  assert.match(costs,/at no extra cost/);
  assert.ok(signals.includes("usage"));
  assert.equal(signals.filter(s => s.startsWith("not-useful ")).length,1);
  assert.ok(signals.every(s=> /^(usage|not-useful [a-f0-9]{24})$/.test(s)));
  await waitForScore(home,-2);
  assert.equal(await section.locator(":scope > header strong").textContent(), "Did You Though? · Clicks");
  const values = await section.locator("dl > div").evaluateAll(rows => Object.fromEntries(
    rows.map(row => [row.querySelector("dt").textContent, row.querySelector("dd").textContent])));
  assert.deepEqual(values, {
    "Chat in this session": "0", "New chat": "0", "Side chat": "0", "Copy finding": "0",
    "Expand": "2", "Collapse": "0", "Dismiss warning": "0", "Not useful": "1", "Hook stats": "1",
    "Fork chat": "0", "Chat options": "0",
  });
  assert.ok(await section.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight));
  if (out) {
    // Include the same gutter the panel gets in the native dialog.
    await section.evaluate(el => { el.closest('[role="dialog"]').style.marginInlineStart = "20px"; });
    await section.scrollIntoViewIfNeeded();
    const box = await section.boundingBox();
    await page.screenshot({ path: join(out, "clicks.png"), clip: {
      x: box.x - 20, y: box.y - 5, width: box.width + 40, height: box.height + 10,
    } });
  }
});

async function waitForScore(home, score) {
  const path=join(home,"did-you-though","memory.json");
  for(let i=0;i<80;i++){
    if(existsSync(path) && JSON.parse(readFileSync(path,"utf8")).priorities.some(e=>e.topic==="verification"&&e.score===score))return;
    await new Promise(resolve=>setTimeout(resolve,25));
  }
  assert.fail("Expected a local verification preference score of " + score);
}

for(const label of ["Chat in this session","New chat","Side chat"]) {
  test(label + " signals weak interest only after a successful handoff",async t=>{
    const {card,toggle,home,signals}=await fixture(t,{bridge:true});
    await toggle.click();
    await card.getByRole("button",{name:label}).click();
    await waitForScore(home,1);
    assert.equal(signals.length,1);
    assert.match(signals[0],/^chat [a-f0-9]{24}$/);
  });
}

test("a draft conflict and a synthetic click cannot train preferences",async t=>{
  const {page,card,toggle,home,signals}=await fixture(t,{bridge:true});
  await page.locator("main [data-codex-composer]").fill("Already working");
  await toggle.click();
  await card.getByRole("button",{name:"Not useful"}).evaluate(el=>el.click());
  await card.getByRole("button",{name:"Chat in this session"}).click();
  await card.locator("textarea").waitFor();
  assert.deepEqual(signals,[]);
  assert.deepEqual(JSON.parse(readFileSync(join(home,"did-you-though","memory.json"))).priorities,[]);
  assert.equal((await readClicks(page)).here,1);
});

test("a changed helper keeps cards usable without reading or writing profile data",async t=>{
  const {page,card,toggle,home}=await fixture(t,{bridge:"changed"});
  const stats=await mountStats(page);
  await toggle.click();
  await stats.click();
  await page.getByText(/I couldn’t load the totals/).waitFor();
  await card.getByRole("button",{name:"Not useful"}).click();
  assert.equal(await card.isVisible(),false);
  assert.deepEqual(JSON.parse(readFileSync(join(home,"did-you-though","memory.json"))).priorities,[]);
});

test("a partial editor paste is not a positive preference", async t => {
  const {page,card,toggle,signals}=await fixture(t,{bridge:true});
  await page.locator("[data-codex-composer]").evaluate(editor=>{
    editor.addEventListener("paste",e=>{
      e.preventDefault();
      editor.textContent=e.clipboardData.getData("text/plain").split("\n")[0];
    });
  });
  await toggle.click();
  await card.getByRole("button",{name:"Chat in this session"}).click();
  await card.locator("textarea").waitFor();
  assert.deepEqual(signals,[]);
  assert.equal((await readClicks(page)).here,1);
});

// Native thread identity, title menu and composer lifecycle. The menu also
// offers a different worktree, which must never be selected.
async function branchFixture(page, mode = "direct") {
  await page.evaluate(mode => {
    const root = document.querySelector("#root");
    const main = root.querySelector("main");
    const marker = document.createElement("div");
    root.dataset.appShellActivePage = "true";
    marker.dataset.aboveComposerConversationId = "thread-source";
    marker.dataset.historyMessageId = "msg_source_2027";
    root.insertBefore(marker, main);
    const thread = document.createElement("div");
    thread.textContent = "Export verification";
    thread.dataset.sidebarArchiveThreadId = "thread-source";
    thread.dataset.appActionSidebarThreadActive = "true";
    thread.dataset.appActionSidebarThreadTitle = thread.textContent;
    root.prepend(thread);
    const trigger = root.querySelector("#menu");
    trigger.textContent = thread.textContent;
    window.branch = { worktree:0, fork:0, pasted:0 };
    trigger.onpointerdown = () => {
      const menus = [];
      const close = () => {
        for (const m of menus) m.remove();
        trigger.setAttribute("aria-expanded","false");
        main.removeAttribute("aria-hidden");
      };
      function menu(parent, id) {
        const el = document.createElement("div");
        el.setAttribute("role", "menu");
        el.id = id;
        if (mode !== "unlinked") parent.setAttribute("aria-controls",id);
        parent.setAttribute("aria-expanded","true");
        el.addEventListener("keydown", e => { if (e.key === "Escape") close(); });
        document.body.append(el);
        menus.push(el);
        return el;
      }
      function item(outer, label, onclick) {
        const button = document.createElement("button");
        button.type = "button";
        button.setAttribute("role", "menuitem");
        button.textContent = label;
        button.onclick = onclick;
        outer.append(button);
        return button;
      }
      function fork() {
        window.branch.fork++;
        close();
        const next = main.querySelector("[data-codex-composer-root]").cloneNode(true);
        const editor = next.querySelector("[role=textbox]");
        editor.innerHTML = mode === "occupied" ? "<p>My draft</p>" : "<p><br></p>";
        editor.addEventListener("paste", () => window.branch.pasted++);
        editor.addEventListener("keydown", e => { if (e.key === "Enter") window.count.sent++; });
        window.source = main;
        main.remove();
        setTimeout(() => {
          const footer = document.createElement("div");
          footer.dataset.threadScrollFooter = "";
          marker.dataset.aboveComposerConversationId = mode === "original" ? "thread-source" : "thread-branch";
          if (mode === "unrelated") marker.dataset.historyMessageId = "msg_unrelated_9999";
          thread.dataset.sidebarArchiveThreadId = marker.dataset.aboveComposerConversationId;
          footer.append(next);
          root.append(footer);
          if (mode === "cancel") document.body.dataset.cancelNow = "true";
        }, 50);
      }
      const outer = menu(trigger, "actions");
      main.setAttribute("aria-hidden","true");
      if (mode === "nested") {
        const sub = item(outer,"Branch chat",() => {
          const inner = menu(sub,"branch-choices");
          item(inner,"Branch chat in a new worktree",() => window.branch.worktree++);
          item(inner,"Branch chat in the same worktree",fork);
        });
        sub.setAttribute("aria-haspopup","menu");
      } else {
        item(outer,"Branch chat in a new worktree",() => window.branch.worktree++);
        if (mode !== "missing") item(outer,"Fork",fork);
        if (mode === "duplicate") item(outer,"Fork",fork);
      }
    };
  }, mode);
}

test("only a fresh chat gets the reviewed introduction, quoted before the finding", async t => {
  assert.equal(parseNote(withContext).context, context);
  const { page, card, toggle } = await fixture(t, { message:withContext, persistent:true });
  await toggle.click();
  await card.getByRole("button", {name:"New chat",exact:true}).click();
  const target = page.locator("[data-composer-placement=home] [role=textbox]");
  await page.waitForFunction(() => document.querySelector("[data-composer-placement=home] [role=textbox]")?.textContent.includes("Revision"));
  const text = await target.innerText();
  assert.ok(text.startsWith("A side agent spotted this."));
  assert.ok(text.includes("> " + context) && text.indexOf(context) < text.indexOf("Customers still"));
  assert.equal(text.split(context).length,2);
  assert.equal((await readClicks(page)).new,1);
  assert.equal((await readClicks(page)).options,0);
  assert.equal((await page.evaluate(() => window.count)).sent,0);
});

for (const destination of ["Chat in this session","Side chat"]) {
  test(destination + " gets the quote without repeating the task or changing Copy", async t => {
    const {page,card,toggle} = await fixture(t,{message:withContext});
    await page.evaluate(() => {
      Object.defineProperty(navigator,"clipboard",{value:{writeText:async txt=>{window.copied=txt;}}});
    });
    await card.locator(".copy-finding").click();
    assert.equal(await page.evaluate(()=>window.copied),release.slice("Did You Though? · ".length));
    await toggle.click();
    await card.getByRole("button",{name:destination,exact:true}).click();
    await page.waitForFunction(()=>Array.from(document.querySelectorAll("[role=textbox]")).some(t=>t.textContent.includes("Revision")));
    const text=(await page.getByRole("textbox").allTextContents()).join("");
    assert.ok(text.includes("A side agent spotted this.")&&!text.includes(context));
  });
}

test("only the exact visible title can supply context for a local or legacy finding", async t => {
  const {page,card,toggle}=await fixture(t);
  await branchFixture(page);
  await toggle.click();
  const options = card.getByRole("button",{name:"Chat options"});
  await options.click();
  const note = card.locator(".choice-note").first();
  assert.equal(await note.textContent(),"Previous chat · Export verification");
  await page.keyboard.press("Escape");
  await page.evaluate(()=>document.querySelector("[data-app-action-sidebar-thread-active]").dataset.sidebarArchiveThreadId="different");
  await options.click();
  assert.equal(await note.textContent(),"Just the finding. No backstory.");
  await page.keyboard.press("Escape");
  await page.evaluate(()=>{
    const row=document.querySelector("[data-app-action-sidebar-thread-active]");
    row.dataset.sidebarArchiveThreadId="thread-source";
    document.querySelector("#menu").textContent=row.dataset.appActionSidebarThreadTitle="Authorization API_TOKEN=never-share";
  });
  await options.click();
  assert.equal(await note.textContent(),"Just the finding. No backstory.");
});

for (const width of [320, 744]) {
  test("split button menu fits the card, supports keyboard navigation and Escape at "+width, async t=>{
    const {page,card,toggle,shot}=await fixture(t,{width,message:canary,persistent:true});
    await toggle.click();
    const options=card.getByRole("button",{name:"Chat options"});
    await options.press("ArrowUp");
    const menu=card.getByRole("menu");
    assert.equal(await menu.locator(".choice-note").first().textContent(), parseNote(canary).context);
    const fork=menu.getByRole("menuitem",{name:"Fork this chat"});
    assert.equal(await fork.evaluate(e=>e.matches(":focus")),true);
    await page.keyboard.press("Home");
    assert.equal(await menu.getByRole("menuitem",{name:"New chat"}).evaluate(e=>e.matches(":focus")),true);
    await page.keyboard.press("ArrowDown");
    assert.equal(await fork.evaluate(e=>e.matches(":focus")),true);
    const m=await menu.boundingBox(), b=await page.locator("aside").boundingBox();
    assert.ok(m.x>=b.x && m.x+m.width<=b.x+b.width && m.y>=0 && m.y+m.height<=620);
    assert.ok(await menu.evaluate(e=>e.scrollWidth<=e.clientWidth));
    await page.keyboard.press("Escape");
    assert.equal(await options.getAttribute("aria-expanded"),"false");
    assert.equal(await toggle.getAttribute("aria-expanded"),"true");
    await options.click();
    await page.mouse.move(0,0);
    await menu.waitFor();
    await options.click();
    assert.equal(await menu.count(),0);
    await options.click();
    await menu.waitFor();
    await page.mouse.click(width-4,5);
    assert.equal(await menu.count(),0);
    assert.equal((await readClicks(page)).options,3);
    assert.equal((await readClicks(page)).new,0);
    assert.equal((await readClicks(page)).fork,0);
    if (out && width===744) {
      await page.evaluate(()=>document.querySelector(".fixture").style.paddingTop="100px");
      await options.click();
      await page.mouse.move(0,0);
      await menu.waitFor();
      await shot("chat-options");
    }
  });
}

for (const mode of ["direct", "nested"]) {
  test("native "+mode+" fork carries the original history, preserves the source draft and never sends", async t=>{
    const {page,card,toggle}=await fixture(t,{message:withContext,persistent:true});
    await branchFixture(page,mode);
    await page.locator("main [role=textbox]").fill("My source draft");
    await toggle.click();
    await card.locator(".chat-options").click();
    await card.getByRole("menuitem",{name:"Fork this chat"}).click();
    await page.waitForFunction(()=>window.branch.pasted===1);
    const result=await page.evaluate(()=>({original:window.source.querySelector("[role=textbox]").textContent,
      value:document.querySelector("[role=textbox]").textContent,...window.branch,...window.count}));
    assert.equal(result.original,"My source draft");
    assert.ok(result.value.includes("Revision")&&!result.value.includes(context));
    assert.equal(result.worktree+result.new+result.side+result.sent,0);
    assert.equal(result.fork,1);
    const saved=await readClicks(page);
    assert.deepEqual([saved.options,saved.fork,saved.new],[1,1,0]);
  });
}

for (const mode of ["missing","duplicate","unlinked","occupied","unrelated","original","cancel"]) {
  test("fork refuses "+mode+" destinations, never falls back to another chat or trains memory",async t=>{
    const {page,card,toggle,signals}=await fixture(t,{bridge:true});
    await branchFixture(page,mode);
    await toggle.click();
    await card.locator(".chat-options").click();
    await card.getByRole("menuitem",{name:"Fork this chat"}).click();
    if (["missing","duplicate","unlinked"].includes(mode)) {
      await card.locator(".feedback textarea").waitFor();
      assert.equal(await page.evaluate(()=>window.branch.fork),0);
    } else {
      await page.waitForFunction(()=>window.branch.fork && document.querySelector("[role=textbox]"));
      if(mode==="cancel") await page.mouse.click(735,4);
      await page.waitForTimeout(340);
      if(mode==="unrelated" || mode==="original") await page.mouse.click(735,4);
    }
    assert.deepEqual(await page.evaluate(()=>[window.count.new,window.count.side,window.count.sent,window.branch.worktree,window.branch.pasted]),[0,0,0,0,0]);
    assert.equal(await page.locator("[role=textbox]").textContent(),mode==="occupied"?"My draft":"");
    assert.equal(signals.length,0);
  });
}

test("the fork click is only a positive preference once the entire quote lands",async t=>{
  const {page,card,toggle,signals,home}=await fixture(t,{bridge:true});
  await branchFixture(page);
  await toggle.click();
  await card.locator(".chat-options").click();
  assert.ok(!signals.length);
  await card.getByRole("menuitem",{name:"Fork this chat"}).click();
  await waitForScore(home,1);
  assert.equal(signals.length,1);
  assert.match(signals[0],/^chat [a-f0-9]{24}$/);
});

for (const width of [320, 744]) {
  test("separate warnings stack without overlaying each other or their native text at " + width, async t => {
    const { page } = await fixture(t, { width, message: withContext, extras: [testWarning, "Another hook"] });
    const cards = page.locator("[data-did-you-though-card]");
    for (let mount = 0; mount < 2; mount++) {
      if (mount) await page.evaluate(rendererExpression());
      assert.equal(await cards.count(), 2);
      for (const card of await cards.all()) await card.locator(".disclosure").click();
      const metrics = await page.evaluate(() => {
        const root = document.querySelector(".messages");
        const [a, b] = root.querySelectorAll("[data-did-you-though-card]");
        const visible = Array.from(root.querySelectorAll("p")).filter(p=>p.getClientRects().length);
        const bounds = el => el.getBoundingClientRect();
        const end = card => bounds(card.shadowRoot.querySelector(".actions")).bottom;
        return {
          paragraphs: visible.map(e=>e.textContent),
          gap: bounds(b).top - Math.max(end(a), bounds(a).bottom),
          after: bounds(visible[0]).top - Math.max(end(b), bounds(b).bottom),
          width:root.scrollWidth-root.clientWidth,
          fixed: [a,b].some(card=>["fixed","absolute"].includes(getComputedStyle(card).position)),
        };
      });
      assert.deepEqual(metrics.paragraphs, ["Another hook"]);
      assert.ok(metrics.gap >= 0 && metrics.after >= 0 && !metrics.fixed && metrics.width <= 1, JSON.stringify(metrics));
    }
    await cards.last().locator(".chat-options").click();
    await cards.last().evaluate(el=>el.previousElementSibling.remove());
    assert.equal(await cards.count(), 1);
    assert.equal(await page.locator(".chat-menu:popover-open").count(), 0);
    assert.equal(await page.locator(".messages p:visible").count(), 1);
    assert.equal(await page.locator("[data-did-you-though-original]").count(), 1);
  });
}


test("a cached source page loses its open menu immediately on switching chats", async t => {
  const {page,card,toggle} = await fixture(t,{message:withContext});
  await branchFixture(page);
  await toggle.click();
  await card.locator(".chat-options").click();
  const menu=card.getByRole("menu");
  assert.equal(await menu.isVisible(), true);
  await page.evaluate(() => { document.querySelector("#root").dataset.appShellActivePage = "false"; });
  assert.equal(await card.locator(".chat-menu:popover-open").count(), 0);
  assert.equal(await card.locator(".chat-options").getAttribute("aria-expanded"), "false");
  await page.evaluate(() => { document.querySelector("#root").dataset.appShellActivePage = "true"; });
  assert.equal(await menu.isVisible(), false);
  assert.equal(await toggle.getAttribute("aria-expanded"), "true");
});

test("choosing the menu’s fresh chat option shares only its preview and the finding", async t => {
  const {page,card,toggle} = await fixture(t,{message:withContext,persistent:true});
  await branchFixture(page);
  await toggle.click();
  await card.locator(".chat-options").click();
  const choice=card.getByRole("menuitem",{name:"New chat"});
  assert.equal(await choice.locator(".choice-note").textContent(),context);
  await choice.click();
  await page.waitForFunction(() => document.querySelector("[data-composer-placement=home] [role=textbox]")?.textContent.includes("Revision"));
  const text=await page.locator("[data-composer-placement=home] [role=textbox]").innerText();
  assert.ok(text.includes("> "+context) && !text.includes("Export verification"));
  assert.deepEqual(await page.evaluate(()=>[window.count.sent,window.branch.fork]),[0,0]);
  const counts=await readClicks(page);
  assert.deepEqual([counts.new,counts.fork,counts.options],[1,0,1]);
});

test("a confirmed model finding with task context still matches the feedback receipt", async t => {
  const {page,card,toggle,signals,home} = await fixture(t,{message:withContext,bridge:true});
  const path=join(home,"did-you-though","thread-"+createHash("sha256").update("test").digest("hex").slice(0,24)+".json");
  const state=JSON.parse(readFileSync(path,"utf8"));
  const note=parseNote(withContext);
  Object.assign(state.notes[0],note);
  writeFileSync(path,JSON.stringify(state),{mode:0o600});
  await toggle.click();
  await card.getByRole("button",{name:"New chat",exact:true}).click();
  await waitForScore(home,1);
  const expected=createHash("sha256").update(withContext.slice("Did You Though? · ".length)).digest("hex").slice(0,24);
  assert.deepEqual(signals,["chat "+expected]);
  assert.ok(!readFileSync(join(home,"did-you-though","memory.json"),"utf8").includes(context));
});
