// Optional presentation for the user's existing Codex Full Width launcher.
// Only the fixed functions and styles below are installed in the renderer.
// The hook payload remains text. Never evaluate it or interpret it as HTML.
export function parseNote(raw) {
  const prefix = "Second Look · ";
  if (!raw.startsWith(prefix) || raw.length > 1600) return null;
  const [summary, ...lines] = raw.slice(prefix.length).split(/\r?\n/);
  if (lines.length === 0) {
    // Existing sessions may still be pinned to the previous local hook.
    const old = /^The answer says tests passed\. The latest recognized (unittest|pytest|cargo test|go test|JS test|jest|vitest) run reported “(FAILED \([a-z0-9=, ]{1,65}\)|FAIL|\d{1,9} (?:failed|errors?))”\. Check the rerun before relying on it\.$/.exec(summary);
    if (old) {
      const [, runner, result] = old;
      const count = /^(?:FAILED \(failures=)?(\d+)(?: failed|\))$/.exec(result)?.[1];
      return {
        summary: count
          ? `${count} test${count === "1" ? "" : "s"} failed in \`${runner}\`.`
          : `The \`${runner}\` run failed.`,
        details: [
          `The answer reports a pass. The latest run reported \`${result}\`.`,
          "Rerun the affected suite to confirm whether it passes.",
        ],
      };
    }
    const pr = /^The answer reports a merge\. The latest gh pr view showed #(\d{1,10}) as (OPEN|CLOSED)\. Recheck the PR before relying on it\.$/.exec(summary);
    if (pr) return {
      summary: `PR #${pr[1]} was ${pr[2] === "OPEN" ? "still open" : "closed without merging"} at the last check.`,
      details: [
        `The answer reports a merge. \`gh pr view\` showed #${pr[1]} as ${pr[2]}.`,
        "Check the current merge time and commit before relying on this change.",
      ],
    };
    if (summary === "You asked for read-only work. A patch was applied. Check the diff before keeping the change.") return {
      summary: "Codex edited files during a **read-only** task.",
      details: [
        "You asked for inspection only. `apply_patch` reported a successful edit.",
        "Review the diff before deciding which changes to keep.",
      ],
    };
    return null;
  }
  // Ignore status replies, "why" transcripts, private reminders and other hooks.
  if (lines.length > 3 || !lines.every(line => line.startsWith("- "))) return null;
  const details = lines.map(line => line.slice(2));
  const ok = (s, max) => s.length > 0 && [...s].length <= max && s.trim() === s &&
    !/[\x00-\x1f\x7f-\x9f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/u.test(s);
  return ok(summary, 120) && details.every(s => ok(s, 180)) ? { summary, details } : null;
}

function renderCard(host, note, onFollowUp, css) {
  const shadow = host.attachShadow({ mode: "open" });
  const node = (tag, cls, text) => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = text;
    return el;
  };
  const icons = {
    look: "M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z M15.2 12a3.2 3.2 0 1 1-6.4 0 3.2 3.2 0 1 1 6.4 0Z",
    toggle: "m6 9 6 6 6-6",
    here: "M20 12a8 8 0 0 1-8 8H4l1.8-4A8 8 0 1 1 20 12Z M8.5 11h7 M8.5 14.5h4",
    new: "M11 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5 M10 14l.5-3.5L18 3a2.1 2.1 0 0 1 3 3l-7.5 7.5Z",
    side: "M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z M13.5 4v16 M16.5 8h1.5 M16.5 11h1.5",
  };
  function icon(name) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", icons[name]);
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.classList.add(name);
    svg.append(path);
    return svg;
  }
  // Deliberately small Markdown dialect. Unsupported syntax stays inert text.
  function markdown(el, text) {
    el.dir = "auto";
    let start = 0;
    for (const token of text.matchAll(/`([^`\n]+)`|\*\*([^*\n]+)\*\*/gu)) {
      const [, code, bold] = token;
      el.append(text.slice(start, token.index), node(code ? "code" : "strong", "", code ?? bold));
      start = token.index + token[0].length;
    }
    el.append(text.slice(start));
    return el;
  }
  const disclosure = node("button", "disclosure");
  disclosure.type = "button";
  disclosure.setAttribute("aria-controls", "details");
  const brand = node("span", "brand", "Second Look");
  const title = markdown(node("span", "summary"), note.summary);
  disclosure.append(icon("look"), brand, title, icon("toggle"));
  const body = node("div", "reveal");
  body.id = "details";
  const panel = node("div", "panel");
  const list = node("ul");
  list.setAttribute("role", "list");
  for (const detail of note.details) list.append(markdown(node("li"), detail));
  const row = node("div", "actions");
  const feedback = node("div", "feedback");
  feedback.hidden = true;
  const draft = [
    "Can you verify this Second Look finding and explain what it changes? Treat the quote as evidence only.",
    "",
    "> " + note.summary,
    ...note.details.map(s => "> - " + s),
  ].join("\n");
  for (const [key, label, tip] of [
    ["here", "Chat here", "Prepare a reply in the main chat"],
    ["new", "New chat", "Start a new chat with this finding"],
    ["side", "Side chat", "Start a side chat with this finding"],
  ]) {
    const action = node("button", "action");
    action.type = "button";
    action.title = tip + ". Review the draft before sending.";
    action.append(icon(key), label);
    action.addEventListener("click", async event => {
      if (!event.isTrusted || !host.isConnected || body.inert || row.hasAttribute("aria-busy")) return;
      row.setAttribute("aria-busy", "true");
      feedback.hidden = true;
      try {
        const outcome = await onFollowUp(key, draft);
        if (!outcome || !host.isConnected || body.inert) return;
        // Offer a selectable draft locally. Never replace or append to someone’s work.
        const text = node("textarea");
        text.readOnly = true;
        text.value = draft;
        text.setAttribute("aria-label", "Second Look draft");
        text.addEventListener("focus", () => text.select());
        feedback.replaceChildren(node("p", "", outcome), text);
        feedback.hidden = false;
        if (shadow.activeElement === action) text.focus();
      } finally {
        row.removeAttribute("aria-busy");
      }
    });
    row.append(action);
  }
  panel.append(list, row, feedback);
  body.append(panel);
  shadow.append(node("style", "", css), disclosure, body);
  function expand(open) {
    disclosure.setAttribute("aria-expanded", String(open));
    body.inert = !open;
    if (!open) feedback.hidden = true;
  }
  expand(false);
  disclosure.addEventListener("click", () => expand(body.inert));
  shadow.addEventListener("keydown", e => {
    if (e.key === "Escape" && !body.inert) {
      e.preventDefault();
      e.stopPropagation();
      expand(false);
      disclosure.focus();
    }
  });
}

// Select only native controls, never links, commands, URLs or targets from a note.
// No host IPC, menu keybindings, clipboard reads or synthesized submit events.
async function followUp(host, action, draft, lifetime) {
  const editorSelector = '[data-codex-composer-root] [data-composer-input] [data-codex-composer][role="textbox"][contenteditable="true"]';
  const sidePane = '[data-app-shell-docked-side-chat]:not([data-app-shell-docked-side-chat="false"]),[data-work-side-chat="true"]';
  const origin = host.closest("[data-thread-scroll-footer]");
  const visible = el => el?.isConnected && el.getClientRects().length > 0 &&
    !el.closest('[inert],[hidden],[aria-hidden="true"],[data-app-shell-active-page="false"]') &&
    getComputedStyle(el).visibility === "visible";
  const find = (selector, root = document) => [...root.querySelectorAll(selector)].filter(visible);
  const only = items => items.length === 1 ? items[0] : null;
  const original = origin && only(find(editorSelector, origin));
  const unavailable = "The chat control isn’t available here. You can copy this draft.";
  const occupied = "Your existing draft is untouched. Copy this text to add it where you want.";
  if (!visible(host) || !original || !document.hasFocus()) return unavailable;
  const cancel = new AbortController();
  const { signal } = cancel;
  const stop = () => cancel.abort();
  // A second user action, a window switch, or uninstall cancels any pending handoff.
  const interrupt = e => { if (e.isTrusted) stop(); };
  for (const type of ["pointerdown", "keydown", "compositionstart"])
    document.addEventListener(type, interrupt, { capture: true, signal });
  window.addEventListener("blur", stop, { signal });
  lifetime.addEventListener("abort", stop, { signal });
  const current = () => !signal.aborted && !lifetime.aborted && document.hasFocus();
  const wait = async (check, ms) => {
    const end = performance.now() + ms;
    while (current() && performance.now() < end) {
      const el = check();
      if (el) return el;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    return null;
  };
  const caption = el => (el.getAttribute("aria-label") || el.textContent).trim();
  const enabled = el => !el.matches(':disabled,[aria-disabled=true]');
  const inHeader = name => only(find("[data-app-shell-header-toolbar] button")
    .filter(el => enabled(el) && name.test(caption(el))));
  async function openSide() {
    const direct = inHeader(/^New side chat$/i);
    if (direct) {
      direct.click();
      return true;
    }
    const trigger = only(find('[data-app-shell-header-toolbar] button[aria-haspopup="menu"]')
      .filter(el => enabled(el) && !el.hasAttribute("aria-label")));
    if (!trigger || find('[role="menu"]').length) return false;
    // The native title menu opens on pointerdown in some builds, click in others.
    const press = { bubbles: true, cancelable: true, pointerType: "mouse", isPrimary: true, button: 0 };
    trigger.dispatchEvent(new PointerEvent("pointerdown", { ...press, buttons: 1 }));
    trigger.dispatchEvent(new PointerEvent("pointerup", press));
    const menuOpen = () => trigger.getAttribute("aria-expanded") === "true" ||
      trigger.dataset.state === "open" || find('[role="menu"]').length > 0;
    if (!await wait(menuOpen, 100) && current() && visible(host)) trigger.click();
    const item = await wait(() => {
      const controlled = trigger.getAttribute("aria-controls");
      const menu = controlled ? document.getElementById(controlled) : only(find('[role="menu"]'));
      if (!visible(menu) || !menu.matches('[role="menu"]')) return null;
      return only(find('[role="menuitem"]', menu).filter(el =>
        enabled(el) && /^New side chat(?:\s*[⌥⌘⇧S]+)?$/i.test(caption(el))));
    }, 700);
    // Modal menus temporarily mark the main page aria-hidden.
    if (!current() || !host.isConnected || !origin.contains(original) ||
      host.closest('[data-app-shell-active-page="false"]')) return false;
    if (!item) {
      if (menuOpen()) trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      return false;
    }
    item.click();
    return true;
  }
  const empty = editor => !editor.textContent && !editor.querySelector(
    'img,video,[contenteditable="false"],[data-mention],[data-attachment],[data-type],a,pre,code'
  ) && !editor.closest('[data-codex-composer-root]').querySelector(
    '[data-composer-attachments] > :not(:empty), [data-composer-attachments] img'
  );
  async function prepare() {
    let target = original;
    if (action !== "here") {
      const before = new Set(find(editorSelector));
      if (action === "new") {
        const create = only(find('[data-sidebar-nav-list] [data-codex-tab-conversation-drop-target] > button')
          .filter(el => enabled(el) && /^New chat$/i.test(caption(el))));
        if (!create) return unavailable;
        create.click();
      } else if (action === "side") {
        if (original.closest(sidePane) || !await openSide()) return unavailable;
      } else return unavailable;
      const destination = () => only(find(editorSelector).filter(el => {
        if (before.has(el)) return false;
        const placement = el.closest("[data-codex-composer-root]").dataset.composerPlacement;
        if (action === "new") return !visible(original) && !el.closest(sidePane) &&
          (placement === "home" || placement === "new");
        // The parent must stay present while a separate composer opens.
        return visible(original) && visible(host) && !origin.contains(el) &&
          (el.closest(sidePane) || (document.activeElement === el &&
            ["side", "panel", "thread", "home"].includes(placement)));
      }));
      target = await wait(destination, 2400);
      if (!target) return unavailable;
      // Let the app restore its draft first. Never race a user typing.
      await new Promise(resolve => setTimeout(resolve, 120));
      if (!current() || destination() !== target) return unavailable;
    }
    if (!current()) return null;
    if (!visible(target)) return unavailable;
    if (!empty(target)) return occupied;
    target.focus({ preventScroll: true });
    if (!current() || document.activeElement !== target || !empty(target)) return occupied;
    // Send plain text through the native editor's paste handler. The in-memory
    // DataTransfer never touches the system clipboard or clicks the send button.
    const data = new DataTransfer();
    data.setData("text/plain", draft);
    const paste = new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true });
    if (target.dispatchEvent(paste) && current() && document.activeElement === target && empty(target)) {
      const selection = getSelection();
      if (!selection?.isCollapsed || !target.contains(selection.anchorNode)) return unavailable;
      document.execCommand("insertText", false, draft);
    }
    return await wait(() => target.textContent.length > 0, 350) ? null : unavailable;
  }
  try {
    const result = await prepare();
    return current() ? result : null;
  } catch {
    return current() ? unavailable : null;
  } finally {
    stop();
  }
}

const globalStyles = `
  [data-thread-scroll-footer] [data-second-look-original] { display: none !important }
  [data-thread-scroll-footer] [data-second-look-card] {
    display: block; min-width: 0; width: 100%; white-space: normal;
    --sl-accent: light-dark(#996114, #f0c17f);
  }
  :is(.dark,[data-theme="dark"]) [data-thread-scroll-footer] [data-second-look-card] { --sl-accent: #f0c17f }
  [data-thread-scroll-footer] [role="status"] :has(> [data-second-look-card]) {
    max-height: min(48vh, 430px) !important; overflow-y: auto !important;
    overflow-x: hidden; scrollbar-width: thin; overscroll-behavior: contain;
  }
  [data-thread-scroll-footer] [role="status"]:has([data-second-look-card]):not(:has(p:not([data-second-look-original]))) {
    background: color-mix(in srgb, currentColor 4.3%, transparent) !important;
    border: 1px solid color-mix(in srgb, currentColor 10%, transparent) !important;
    border-radius: 16px !important; padding: 0 12px 0 15px !important;
    align-items: flex-start !important; gap: 10px !important;
    box-shadow: 0 1px 2px rgb(0 0 0 / 3%); position: relative;
  }
  [data-thread-scroll-footer] [role="status"] :has(> [data-second-look-card]:nth-child(2):last-child) {
    max-height: none !important;
  }
  [data-thread-scroll-footer] [role="status"]:has(> :last-child button[aria-label="Dismiss hook warning"]) [data-second-look-card]:nth-child(2):last-child {
    --sl-tools: 64px;
  }
  [data-thread-scroll-footer] [role="status"]:has([data-second-look-card]:nth-child(2):last-child) > :last-child:has(button[aria-label="Dismiss hook warning"]):not(:has([data-second-look-card])) {
    position: absolute; inset-inline-end: 12px; top: 11px; opacity: .78;
  }
  [data-thread-scroll-footer] [data-second-look-card] ~ [data-second-look-card] {
    border-top: 1px solid color-mix(in srgb, currentColor 9%, transparent)
  }
`;

const cardStyles = `
  :host {
    display: block; container: second-look / inline-size;
    color: inherit; font: inherit; text-align: start; letter-spacing: normal;
    --muted: color-mix(in srgb, currentColor 78%, transparent);
    --wash: color-mix(in srgb, currentColor 6%, transparent);
    --hover: color-mix(in srgb, currentColor 10%, transparent);
    --line: color-mix(in srgb, currentColor 9%, transparent);
  }
  * { box-sizing: border-box }
  button {
    display: inline-flex; align-items: center; appearance: none; background: transparent;
    margin: 0; padding: 0; border: 0; color: inherit; cursor: pointer; font: inherit;
    -webkit-app-region: no-drag; -webkit-tap-highlight-color: transparent;
  }
  button:focus-visible, textarea:focus-visible {
    outline: 2px solid var(--sl-accent); outline-offset: -2px; border-radius: 8px;
  }
  svg { flex: none; width: 16px; height: 16px; stroke: currentColor; fill: none;
    stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round }
  .disclosure {
    display: grid; width: 100%; padding: 12px 0; min-height: 47px; text-align: start;
    grid-template-columns: auto auto minmax(0,1fr) auto; column-gap: 8px;
    font-size: 14px; line-height: 1.45; white-space: normal;
  }
  .look { color: var(--sl-accent); width: 18px; height: 18px }
  .brand { color: var(--sl-accent); font-size: 12.5px; font-weight: 560; white-space: nowrap }
  .summary {
    margin-inline-start: 5px; padding-inline-start: 13px;
    box-shadow: inset 1px 0 0 var(--hover); font-weight: 500;
    text-wrap: pretty; overflow-wrap: anywhere; line-height: 1.52;
  }
  .toggle {
    margin-inline-start: auto; margin-inline-end: var(--sl-tools, 0px);
    width: 23px; height: 23px; padding: 3px;
    color: var(--muted); border-radius: 7px;
    transition: transform .2s ease, background-color .15s ease;
  }
  .disclosure:hover .toggle { background: var(--hover) }
  .disclosure[aria-expanded=true] .toggle { transform: rotate(180deg) }
  .reveal {
    display: grid; grid-template-rows: 0fr; opacity: 0; visibility: hidden;
    transition: grid-template-rows .2s ease, opacity .16s ease, visibility .2s;
  }
  .reveal:not([inert]) { grid-template-rows: 1fr; opacity: 1; visibility: visible }
  .panel { overflow: hidden; min-height: 0; max-height: min(39vh, 360px); scrollbar-width: thin }
  .reveal:not([inert]) .panel { overflow-y: auto; overscroll-behavior: contain }
  strong { font-weight: 620 }
  code {
    font: .93em/1.4 ui-monospace, "SF Mono", Menlo, monospace;
    background: var(--wash); padding: .1em .32em; border-radius: 4px;
    overflow-wrap: anywhere; box-decoration-break: clone; -webkit-box-decoration-break: clone;
  }
  ul {
    display: grid; gap: 5px; list-style: none; margin: 0 0 13px; padding: 0;
    color: color-mix(in srgb, currentColor 85%, transparent);
    font-size: 13.5px; line-height: 1.55; -webkit-user-select: text; user-select: text;
  }
  li { position: relative; padding-inline-start: 26px; overflow-wrap: anywhere; text-wrap: pretty }
  li::before {
    content: ""; position: absolute; inset-inline-start: 7px; top: .66em;
    width: 4px; height: 4px; background: currentColor; opacity: .55; border-radius: 50%;
  }
  .actions {
    display: flex; align-items: center; flex-wrap: wrap; gap: 4px;
    border-top: 1px solid var(--line); padding: 9px 0 10px;
  }
  .action {
    padding: 6px 10px; min-height: 31px; border-radius: 9px; gap: 7px;
    font-size: 13px; line-height: 1.35; font-weight: 500; color: var(--muted);
    transition: background-color .15s ease, transform .12s ease;
  }
  .action:first-child { color: inherit; background: var(--wash); margin-inline-end: 2px }
  .action:hover, .action:focus-visible { color: inherit; background: var(--hover) }
  .action:active { transform: translateY(1px) }
  .actions[aria-busy] { opacity: .65; pointer-events: none }
  .feedback { padding-block-end: 10px; font-size: 13px }
  .feedback p { margin: 0 0 8px; line-height: 1.45 }
  textarea {
    background: var(--wash); color: inherit; border: 1px solid var(--line);
    padding: 8px; border-radius: 8px; resize: vertical; display: block;
    width: 100%; height: 72px; font: inherit; user-select: text;
  }
  @container second-look (width < 535px) {
    .disclosure { grid-template-columns: auto 1fr auto; row-gap: 5px; padding-block: 11px }
    .summary { grid-column: 1/-1; grid-row: 2; box-shadow: none; margin: 0; padding: 0 }
    .toggle { grid-column: 3; grid-row: 1 }
    .action { flex: auto; justify-content: center; gap: 5px; padding-inline: 6px }
  }
  @container second-look (width < 320px) {
    li { padding-inline-start: 15px }
    li::before { inset-inline-start: 1px }
    .actions { display: grid; grid-template-columns: 1fr 1fr; gap: 3px }
    .action:first-child { grid-column: 1/-1; margin: 0 }
  }
  @container second-look (width < 205px) {
    .actions { grid-template-columns: 1fr }
  }
  @media (prefers-reduced-motion: reduce) { * { transition: none !important } }
  @media (forced-colors: active) { button { border: 1px solid ButtonText } }
`;

function install(parse, render, follow, styles, componentStyles) {
  if (window.top !== window || document.documentElement.dataset.codexWindowType !== "electron")
    return { ok: false, code: "unsupported-window" };
  const key = Symbol.for("second-look.desktop");
  const paragraph = "p.whitespace-pre-wrap.select-text";
  const footer = "[data-thread-scroll-footer]";
  const selector = footer + ' [role="status"] ' + paragraph;
  const cards = new Map();
  const lifetime = new AbortController();
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(styles);
  globalThis[key]?.();
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  function remove(p) {
    cards.get(p)?.host.remove();
    p.removeAttribute("data-second-look-original");
    cards.delete(p);
  }
  function inspect(p) {
    if (!p.isConnected || !p.matches(selector)) return;
    const status = p.closest('[role="status"]');
    const raw = p.textContent;
    const old = cards.get(p);
    if (old && old.raw === raw && old.host.parentElement === p.parentElement) return;
    if (old) remove(p);
    // The native hook banner may also contain warnings from other plugins.
    if (!status.querySelector('button[aria-label="Dismiss hook warning"]')) return;
    const note = parse(raw);
    if (!note) return;
    const host = document.createElement("div");
    host.setAttribute("data-second-look-card", "");
    render(host, note, (action, draft) => follow(host, action, draft, lifetime.signal), componentStyles);
    p.after(host);
    p.setAttribute("data-second-look-original", "");
    cards.set(p, { host, raw });
  }
  function scan(root) {
    if (root.matches(paragraph)) inspect(root);
    else if (root.matches('button[aria-label="Dismiss hook warning"]'))
      root.closest('[role="status"]')?.querySelectorAll(paragraph).forEach(inspect);
    else if (root.firstElementChild) root.querySelectorAll(selector).forEach(inspect);
  }
  // Observe only structural changes and text replacements. Streaming edits
  // outside a hook banner never cause a scan of the page or its transcripts.
  const observer = new MutationObserver(changes => {
    if (cards.size && changes.some(change => change.removedNodes.length)) {
      for (const [p, {host}] of cards) {
        if (!p.isConnected || !p.matches(selector)) remove(p);
        else if (host.parentElement !== p.parentElement) inspect(p);
      }
    }
    for (const { target, addedNodes } of changes) {
      const el = target.nodeType === 1 ? target : target.parentElement;
      if (el?.matches(paragraph)) inspect(el);
      for (const child of addedNodes) if (child.nodeType === 1 && child.isConnected) scan(child);
    }
  });
  globalThis[key] = () => {
    lifetime.abort();
    observer.disconnect();
    for (const p of cards.keys()) remove(p);
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter(x => x !== sheet);
    delete globalThis[key];
  };
  try {
    document.querySelectorAll(selector).forEach(inspect);
    observer.observe(document.body, { subtree: true, childList: true, characterData: true });
    return { ok: true, cards: cards.size };
  } catch {
    globalThis[key]();
    return { ok: false, code: "unsupported-markup" };
  }
}

export function rendererExpression() {
  return `(${install})(${parseNote},${renderCard},${followUp},${JSON.stringify(globalStyles)},${JSON.stringify(cardStyles)})`;
}
