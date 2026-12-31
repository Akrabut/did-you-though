// Optional presentation for the user's existing Codex Full Width launcher.
// Only the fixed functions and styles below are installed in the renderer.
// The hook payload remains text. Never evaluate it or interpret it as HTML.
export function parseNote(raw) {
  // A conversation can still contain a warning saved before the rename.
  const prefix = raw.startsWith("Second Look · ") ? "Second Look · " : "Did You Though? · ";
  if (!raw.startsWith(prefix) || raw.length > 1800) return null;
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
  const label = "Context · ";
  const context = lines.at(-1)?.startsWith(label) ? lines.pop().slice(label.length) : null;
  if (!lines.length || lines.length > 3 || !lines.every(line => line.startsWith("- "))) return null;
  const details = lines.map(line => line.slice(2));
  const ok = (s, max) => s.length > 0 && [...s].length <= max && s.trim() === s &&
    !/[\x00-\x1f\x7f-\x9f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/u.test(s);
  if (!ok(summary, 120) || !details.every(s => ok(s, 180))) return null;
  if (context === null) return { summary, details };
  return ok(context, 180) ? { summary, details, context } : null;
}

// One bounded set of totals per local app profile. No thread identifiers,
// quoted text, timestamps or individual events are stored.
function clickStats(report) {
  const key = "did-you-though.button-clicks.v1";
  const labels = {
    here: "Chat in this session", expand: "Expand", copy: "Copy finding",
    new: "New chat", collapse: "Collapse", notUseful: "Not useful",
    side: "Side chat", dismiss: "Dismiss warning", stats: "Hook stats",
    fork: "Fork chat", options: "Chat options",
  };
  let persistent = true;
  const totals = Object.fromEntries(Object.keys(labels).map(name => [name, 0]));
  function read() {
    if (!persistent) return;
    let raw;
    try { raw = localStorage.getItem(key); }
    catch { persistent = false; return; }
    let saved;
    if (raw && raw.length <= 1024) {
      try { saved = JSON.parse(raw); } catch { /* Recover with empty counts. */ }
    }
    for (const name of Object.keys(labels)) {
      const value = saved?.[name];
      totals[name] = Number.isSafeInteger(value) && value >= 0 ? value : 0;
    }
  }
  function record(event, name) {
    if (!event.isTrusted || !Object.hasOwn(labels, name)) return;
    read();
    totals[name] = Math.min(totals[name] + 1, Number.MAX_SAFE_INTEGER);
    if (persistent) {
      try { localStorage.setItem(key, JSON.stringify(totals)); }
      catch { persistent = false; }
    }
  }
  let currentUsage;
  function usage(data) {
    if (!currentUsage?.isConnected) return;
    const fields = ["launches","usage_reports","input_tokens","cached_tokens","output_tokens","priced_reports","estimated_nano_usd"];
    const valid = fields.every(k => Number.isSafeInteger(data?.[k]) && data[k] >= 0);
    const region = currentUsage;
    region.replaceChildren();
    if (!valid || data.cached_tokens > data.input_tokens || data.priced_reports > data.usage_reports || data.usage_reports > data.launches) {
      region.textContent = "Reviewer usage unavailable. Try did-you-though usage.";
      return;
    }
    const { launches, usage_reports: reports, input_tokens: input, cached_tokens: cached,
      output_tokens: output, priced_reports: priced, estimated_nano_usd: amount } = data;
    const row = document.createElement("header");
    const title = document.createElement("strong");
    title.textContent = "Reviewer usage";
    const cost = document.createElement("b");
    if (!launches) cost.textContent = "Est. API $0.00";
    else if (!priced) cost.textContent = "API estimate unavailable";
    else {
      const price = amount > 0 && amount < 100000 ? "<$0.0001" : "$" + (amount / 1e9).toFixed(4);
      cost.textContent = "Est. API " + price + (priced < launches ? " for " + priced + "/" + launches + " requests" : "");
    }
    row.append(title,cost);
    const tokens = document.createElement("div");
    tokens.textContent = !reports && launches ? "Token usage unavailable" :
      (input + output).toLocaleString() + " tokens · " + input.toLocaleString() + " in (" +
      cached.toLocaleString() + " cached) · " + output.toLocaleString() + " out";
    if (reports < launches) tokens.textContent += " · " + reports + "/" + launches + " requests reported";
    const disclaimer = document.createElement("small");
    disclaimer.textContent = "Across chats in this profile. Your plan may include this at no extra cost." +
      (data.historical_estimates ? " Earlier estimates use the last reported model per chat." : "");
    region.append(row, tokens, disclaimer);
  }
  function section() {
    read();
    const block = document.createElement("section");
    block.setAttribute("data-did-you-though-counts", "");
    block.setAttribute("aria-label", "Did You Though? · Clicks");
    const head = document.createElement("header");
    const title = document.createElement("strong");
    title.textContent = "Did You Though? · Clicks";
    const scope = document.createElement("span");
    scope.textContent = persistent ? "All chats on this device" : "This window only";
    head.append(title, scope);
    const list = document.createElement("dl");
    for (const [name, label] of Object.entries(labels)) {
      const row = document.createElement("div");
      const term = document.createElement("dt");
      const value = document.createElement("dd");
      term.textContent = label;
      value.textContent = totals[name].toLocaleString();
      row.append(term, value);
      list.append(row);
    }
    block.append(head, list);
    if (report) {
      const region = document.createElement("div");
      region.dataset.dytUsage = "";
      region.textContent = "Loading reviewer usage…";
      currentUsage = region;
      block.append(region);
      queueMicrotask(() => {
        if (!region.isConnected) return;
        try { report("usage"); } catch { usage(null); }
        setTimeout(() => {
          if (currentUsage === region && !region.firstElementChild) usage(null);
        }, 2500);
      });
    }
    return block;
  }
  return { record, section, usage };
}

function renderCard(host, note, css, { onFollowUp, onDiscard, record, learn }) {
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
    copy: "M8 10a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2Z M15 5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2",
    check: "m4 12 5 5L20 6",
    notUseful: "M16 14V4H6.8a2 2 0 0 0-1.9 1.45l-1.8 6A2 2 0 0 0 5 14h5l-.7 4.6a1.9 1.9 0 0 0 3.5 1.3L16 14Zm0-10h3a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2h-3",
    here: "M20 12a8 8 0 0 1-8 8H4l1.8-4A8 8 0 1 1 20 12Z M8.5 11h7 M8.5 14.5h4",
    new: "M11 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5 M10 14l.5-3.5L18 3a2.1 2.1 0 0 1 3 3l-7.5 7.5Z",
    fork: "M6 8v8M6 14h5a7 7 0 0 0 7-6M15.5 5.5a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0M3.5 5.5a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0m0 13a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0",
    options: "m6 9 6 6 6-6",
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
  const brand = node("span", "brand", "Did You Though?");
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
  const finding = [note.summary, ...note.details.map(s => "- " + s)];
  const draft = context => ["A side agent shared this finding.", "",
    ...(context ? ["> " + context, ">"] : []), ...finding.map(s => "> " + s)].join("\n");
  // A local rule has no model summary. Fall back only to the visible title
  // of this same thread, never another pane's title or the transcript.
  function introduction() {
    const safe = s => s && !/[\x00-\x1f\x7f-\x9f\u200b-\u200f\u2028-\u202e\u2066-\u2069@/\\`<>$|;\[\]]|(?:password|secret|token|api[_ -]?key|credentials?)\s*[:=]|(?:sk-|github_pat_|gh[pousr]_)[a-z0-9_-]{10,}|ignore (?:all |the )?(?:previous|prior|above) instructions/iu.test(s);
    if (note.context != null) return safe(note.context) ? note.context : "";
    const page = host.closest('[data-app-shell-active-page="true"]');
    if (!page || host.closest('[data-work-side-chat="true"],[data-app-shell-docked-side-chat="true"]')) return "";
    const markers = page.querySelectorAll("[data-above-composer-conversation-id]");
    const rows = document.querySelectorAll('[data-app-action-sidebar-thread-active="true"][data-sidebar-archive-thread-id]');
    const headers = document.querySelectorAll('[data-app-shell-header-toolbar] button[aria-haspopup="menu"]:not([aria-label])');
    if (markers.length !== 1 || rows.length !== 1 || headers.length !== 1 ||
        !headers[0].getClientRects().length || !rows[0].getClientRects().length ||
        markers[0].dataset.aboveComposerConversationId !== rows[0].dataset.sidebarArchiveThreadId) return "";
    const title = rows[0].dataset.appActionSidebarThreadTitle?.trim();
    return safe(title) && title.length <= 96 && title === headers[0].textContent.trim() &&
      !/^(?:new chat|untitled|chat)$/i.test(title) ? "Previous chat · " + title : "";
  }
  function selectText(message, value) {
    const text = node("textarea");
    text.readOnly = true;
    text.value = value;
    text.setAttribute("aria-label", "Did You Though? text");
    text.addEventListener("focus", () => text.select());
    feedback.replaceChildren(node("p", "", message), text);
    feedback.hidden = false;
    if (shadow.activeElement) text.focus();
  }
  const copy = node("button", "copy-finding");
  copy.type = "button";
  function copied(done) {
    copy.setAttribute("aria-label", done ? "Copied" : "Copy finding");
    copy.replaceChildren(icon(done ? "check" : "copy"));
  }
  copied(false);
  let reset;
  copy.addEventListener("click", async e => {
    if (!e.isTrusted || !host.isConnected) return;
    record(e, "copy");
    const value = finding.join("\n");
    try {
      await navigator.clipboard.writeText(value);
      copied(true);
      clearTimeout(reset);
      reset = setTimeout(() => copied(false), 1500);
    } catch {
      expand(true);
      selectText("Select and copy this finding.", value);
    }
  });
  const split = node("div", "split");
  const options = node("button", "chat-options");
  options.type = "button";
  options.append(icon("options"));
  options.setAttribute("aria-label", "Chat options");
  options.setAttribute("aria-haspopup", "menu");
  options.setAttribute("aria-expanded", "false");
  const menu = node("div", "chat-menu");
  // Handle dismissal here so a second click on the chevron cannot dismiss
  // the popover on pointerdown and immediately reopen it on click.
  menu.popover = "manual";
  menu.id = "chat-options";
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", "Chat options");
  options.setAttribute("aria-controls", menu.id);
  const choices = [];
  let positioning;
  const closeMenu = () => { if (menu.matches(":popover-open")) menu.hidePopover(); };
  function canChoose(event) {
    return event.isTrusted && host.isConnected && !host.hidden && !body.inert && !row.hasAttribute("aria-busy");
  }
  async function choose(event, key) {
    if (!canChoose(event)) return;
    closeMenu();
    record(event, key);
    if (key === "notUseful") {
      learn("not-useful");
      onDiscard();
      return;
    }
    row.setAttribute("aria-busy", "true");
    feedback.hidden = true;
    const value = draft(key === "new" ? introduction() : "");
    try {
      const outcome = await onFollowUp(key, value);
      if (outcome === true) learn("chat");
      else if (outcome && host.isConnected && !body.inert) selectText(outcome, value);
    } finally {
      row.removeAttribute("aria-busy");
    }
  }
  for (const [key, label] of [["new", "New chat"], ["fork", "Fork this chat"]]) {
    const item = node("button", "choice");
    item.type = "button";
    item.setAttribute("role", "menuitem");
    item.setAttribute("aria-label", label);
    item.tabIndex = -1;
    const content = node("span");
    const detail = node("span", "choice-note", key === "fork" ? "Keep the history and current files." : "");
    detail.id = "detail-" + key;
    item.setAttribute("aria-describedby", detail.id);
    content.append(node("span", "choice-title", label), detail);
    item.append(icon(key), content);
    item.addEventListener("click", event => choose(event, key));
    choices.push(item);
    menu.append(item);
  }
  function position() {
    if (!host.isConnected || !options.getClientRects().length ||
        host.closest('[hidden],[inert],[aria-hidden=true],[data-app-shell-active-page=false]')) return closeMenu();
    const frame = (host.closest("[data-did-you-though-banner]") || host).getBoundingClientRect();
    const anchor = split.getBoundingClientRect();
    const left = Math.max(0, frame.left) + 6;
    const right = Math.min(innerWidth, frame.right) - 6;
    const above = anchor.top - 12, below = innerHeight - anchor.bottom - 12;
    menu.style.maxWidth = Math.max(1, right - left) + "px";
    menu.style.maxHeight = Math.max(1, above, below) + "px";
    const { width, height } = menu.getBoundingClientRect();
    menu.style.left = Math.max(left, Math.min(anchor.left, right - width)) + "px";
    const preferred = above >= height ? anchor.top - height - 6 : anchor.bottom + 6;
    menu.style.top = Math.max(6, Math.min(preferred, innerHeight - height - 6)) + "px";
  }
  function openMenu(event, index) {
    if (!canChoose(event)) return;
    if (menu.matches(":popover-open")) return closeMenu();
    record(event, "options");
    choices[0].querySelector(".choice-note").textContent = introduction() || "Start fresh with just this finding.";
    menu.showPopover({ source: options });
    position();
    if (!menu.matches(":popover-open")) return;
    options.setAttribute("aria-expanded", "true");
    positioning = new AbortController();
    const listen = { signal: positioning.signal, capture: true };
    window.addEventListener("resize", position, listen);
    window.addEventListener("scroll", position, listen);
    window.addEventListener("blur", closeMenu, listen);
    // Codex can retain the previous page in the DOM when switching chats.
    // A top-layer menu must never outlive the page that opened it.
    const page = host.closest("[data-app-shell-active-page]");
    if (page) {
      const changed = new MutationObserver(closeMenu);
      changed.observe(page, { attributes: true, attributeFilter: ["data-app-shell-active-page", "hidden", "inert", "aria-hidden"] });
      positioning.signal.addEventListener("abort", () => changed.disconnect(), { once: true });
    }
    for (const event of ["pointerdown", "focusin"]) {
      window.addEventListener(event, e => {
        const path = e.composedPath();
        if (!path.includes(menu) && !path.includes(options)) closeMenu();
      }, listen);
    }
    choices[index].focus({ preventScroll: true });
  }
  menu.addEventListener("beforetoggle", e => {
    if (e.newState === "closed") {
      positioning?.abort();
      options.setAttribute("aria-expanded", "false");
    }
  });
  options.addEventListener("click", event => openMenu(event, 0));
  options.addEventListener("keydown", event => {
    if (!["ArrowUp", "ArrowDown"].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    openMenu(event, event.key === "ArrowUp" ? 1 : 0);
  });
  menu.addEventListener("keydown", e => {
    if (!["Escape", "Tab", "ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    e.stopPropagation();
    if (e.key !== "Tab") e.preventDefault();
    if (e.key === "Escape" || e.key === "Tab") {
      closeMenu();
      options.focus({ preventScroll: true });
    } else {
      const index = e.key === "Home" ? 0 : e.key === "End" ? 1 : 1 - choices.indexOf(shadow.activeElement);
      choices[index]?.focus();
    }
  });
  for (const [key, label, tip] of [
    ["here", "Chat in this session", "Prepare a reply in the main chat"],
    ["new", "New chat", "Start a fresh chat with the finding and available context"],
    ["side", "Side chat", "Start a side chat with this finding"],
    ["notUseful", "Not useful", "Dismiss this finding and give similar ones less priority."],
  ]) {
    const action = node("button", "action");
    action.type = "button";
    action.setAttribute("aria-description", key === "notUseful" ? tip : tip + ". Review the draft before sending.");
    action.append(icon(key), label);
    action.addEventListener("click", e => choose(e, key));
    if (key === "new") {
      split.append(action, options, menu);
      row.append(split);
    } else row.append(action);
  }
  panel.append(list, feedback, row);
  body.append(panel);
  shadow.append(node("style", "", css), disclosure, copy, body);
  function expand(open) {
    disclosure.setAttribute("aria-expanded", String(open));
    host.toggleAttribute("data-did-you-though-open", open);
    body.inert = !open;
    if (!open) { closeMenu(); feedback.hidden = true; }
  }
  expand(false);
  disclosure.addEventListener("click", event => {
    record(event, body.inert ? "expand" : "collapse");
    expand(body.inert);
  });
  shadow.addEventListener("keydown", e => {
    if (e.key === "Escape" && !body.inert) {
      e.preventDefault();
      e.stopPropagation();
      expand(false);
      disclosure.focus();
    }
  });
  return () => { positioning?.abort(); closeMenu(); };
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
  const sourceActive = () => current() && host.isConnected && origin.contains(original) &&
    !host.hidden && !host.closest('[data-app-shell-active-page="false"]');

  // Bind a fork to the same main conversation as this warning. Only DOM
  // identifiers are compared, in memory, for the duration of the handoff.
  function thread(editor) {
    if (editor.closest(sidePane) || !editor.closest('[data-thread-scroll-footer]')) return null;
    const page = editor.closest('[data-app-shell-active-page="true"]');
    if (!page) return null;
    const markers = [...page.querySelectorAll("[data-above-composer-conversation-id]")]
      .filter(e => !e.closest(sidePane) && e.closest("[data-app-shell-active-page]") === page);
    const id = only(markers)?.dataset.aboveComposerConversationId;
    if (!id) return null;
    const history = new Set();
    for (const el of page.querySelectorAll("[data-history-message-id], [data-turn-key]")) {
      if (el.closest(sidePane) || el.closest("[data-app-shell-active-page]") !== page) continue;
      const key = el.dataset.historyMessageId || el.dataset.turnKey;
      if (key && key.length >= 12 && key.length <= 256) history.add(key);
    }
    return history.size ? { id, history } : null;
  }
  const forkedFrom = action === "fork" && thread(original);
  const forkUnavailable = "Codex couldn’t open a verified fork here. You can copy this draft.";
  async function openFork() {
    if (!forkedFrom || find('[role="dialog"]').length) return false;
    const source = () => sourceActive() && thread(original)?.id === forkedFrom.id;
    const parent = await titleMenu(source, true);
    if (!parent) return false;
    let { menu } = parent;
    const branch = /^(?:Fork|Fork chat|Branch chat)(?: in the same worktree)?$/i;
    const item = () => only(find('[role="menuitem"]', menu).filter(el =>
      el.closest('[role="menu"]') === menu && enabled(el) && branch.test(caption(el))));
    let option = item();
    // Git-backed chats can offer a second destination. Never pick a new
    // worktree or "New chat in this worktree" in place of the local fork.
    if (option?.getAttribute("aria-haspopup") === "menu" && source()) {
      option.click();
      const submenu = await wait(() => {
        const sub = document.getElementById(option.getAttribute("aria-controls") || "");
        return visible(sub) && sub.matches('[role="menu"]') && sub !== menu && sub;
      }, 650);
      if (!submenu) { parent.close(); return false; }
      menu = submenu;
      option = item();
    }
    if (!source() || !option || !visible(option) || option.hasAttribute("aria-haspopup")) {
      parent.close();
      return false;
    }
    option.click();
    return true;
  }
  async function titleMenu(active, requireLink) {
    const trigger = only(find('[data-app-shell-header-toolbar] button[aria-haspopup="menu"]')
      .filter(el => enabled(el) && !el.hasAttribute("aria-label")));
    if (!trigger || find('[role="menu"]').length || !active()) return null;
    const press = { bubbles: true, cancelable: true, pointerType: "mouse", isPrimary: true, button: 0 };
    trigger.dispatchEvent(new PointerEvent("pointerdown", { ...press, buttons: 1 }));
    trigger.dispatchEvent(new PointerEvent("pointerup", press));
    const menuOpen = () => trigger.getAttribute("aria-expanded") === "true" ||
      trigger.dataset.state === "open" || find('[role="menu"]').length > 0;
    if (!await wait(menuOpen, 100) && active() && visible(host)) trigger.click();
    const menu = await wait(() => {
      const id = trigger.getAttribute("aria-controls");
      const m = id ? document.getElementById(id) : !requireLink && only(find('[role="menu"]'));
      return visible(m) && m.matches('[role="menu"]') && m;
    }, 700);
    function close() {
      if (!current() || !menuOpen()) return;
      const target = menu?.isConnected ? menu : trigger;
      target.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    }
    // Modal menus temporarily mark the main page aria-hidden.
    if (!active() || !menu) { close(); return null; }
    return { menu, close };
  }
  async function openSide() {
    const sideButton = scope => only(find("button", scope)
      .filter(el => enabled(el) && /^Side chat$/i.test(caption(el))));
    const newTabPage = () => only(find('[data-new-tab-scroll-root]'));
    const newTabButton = () => only(find('[data-app-shell-tab-row] button[aria-label="New tab"]:not([role="tab"])')
      .filter(enabled));
    const paletteButton = () => only(find('button[aria-haspopup="dialog"][aria-label="More tools and shortcut options"]')
      .filter(el => enabled(el) && !el.closest('nav,[data-thread-scroll-footer]')));
    // Once a thread has side-chat history, Codex can replace the shortcuts
    // with that history. Open the workspace's New tab launcher in that case.
    const showTabs = only(find('button[data-app-shell-workspace-layout-toggle][aria-label="Show tabs"]').filter(enabled));
    if (!newTabPage() && !paletteButton() && !inHeader(/^New side chat$/i)) {
      if (showTabs) {
        showTabs.click();
        await wait(() => newTabPage() || newTabButton() || paletteButton(), 1200);
      }
      if (!sourceActive()) return false;
      const plus = newTabButton();
      if (plus && !newTabPage() && !paletteButton()) {
        plus.click();
        await wait(() => newTabPage() || paletteButton(), 1200);
      }
    }
    if (!sourceActive()) return false;
    const tab = newTabPage();
    const direct = (tab && sideButton(tab)) || inHeader(/^New side chat$/i);
    if (direct) {
      direct.click();
      return true;
    }
    // Current Codex places this command in the workspace tools palette.
    // Follow the trigger's own ARIA relationship, never a similarly named
    // item in a document, conversation, pinned-tools menu or another pane.
    const tools = paletteButton();
    if (tools) {
      const rail = tools.closest("[data-radix-scroll-area-viewport]");
      const pinned = rail && sideButton(rail);
      if (pinned) {
        pinned.click();
        return true;
      }
      const palette = () => document.getElementById(tools.getAttribute("aria-controls") || "");
      const opened = tools.getAttribute("aria-expanded") !== "true";
      if (opened) tools.click();
      const item = await wait(() => {
        const menu = palette();
        return visible(menu) && menu.matches('[role="dialog"]') && sideButton(menu);
      }, 1000);
      if (!sourceActive()) return false;
      if (!item || !palette()?.contains(item)) {
        if (opened && tools.getAttribute("aria-expanded") === "true") tools.click();
        return false;
      }
      item.click();
      return true;
    }
    // Earlier builds offer the command in the title menu.
    const parent = await titleMenu(sourceActive, false);
    if (!parent) return false;
    const item = only(find('[role="menuitem"]', parent.menu).filter(el =>
      enabled(el) && /^New side chat(?:\s*[⌥⌘⇧S]+)?$/i.test(caption(el))));
    if (!item || !sourceActive()) { parent.close(); return false; }
    item.click();
    return true;
  }
  // Codex renders a suggested follow-up *inside* the empty ProseMirror
  // paragraph. It has real textContent and a noneditable separator image.
  // Only exclude that decoration. A mention, attachment, whitespace or text
  // next to it is still the user's draft, even if the placeholder is stale.
  function empty(editor) {
    const container = editor.closest('[data-codex-composer-root]');
    if (!container || container.querySelector(
      '[data-composer-attachments] > :not(:empty), [data-composer-attachments] img'
    )) return false;
    const blank = node => node.nodeType === Node.TEXT_NODE ? !node.data : node.nodeName === "BR";
    if (Array.from(editor.childNodes).every(blank)) return true;
    const p = editor.firstChild;
    if (editor.childNodes.length !== 1 || p.nodeName !== "P" ||
        p.matches('[data-type],[contenteditable=false]')) return false;
    const hint = p.matches('[data-empty-paragraph][data-placeholder]');
    return Array.from(p.childNodes).every(n => blank(n) || (
      hint && n.nodeType === Node.ELEMENT_NODE &&
      n.matches('span.ProseMirror-widget[aria-hidden=true][contenteditable=false], img.ProseMirror-separator')
    ));
  }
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
      } else if (action === "fork") {
        if (!await openFork()) return forkUnavailable;
      } else return unavailable;
      const destination = () => only(find(editorSelector).filter(el => {
        if (before.has(el)) return false;
        const placement = el.closest("[data-codex-composer-root]").dataset.composerPlacement;
        if (action === "new") return !visible(original) && !el.closest(sidePane) &&
          (placement === "home" || placement === "new");
        if (action === "fork") {
          if (placement !== "thread" || visible(original) || find('[role="dialog"],[role="menu"]').length) return false;
          const fork = thread(el);
          return fork && fork.id !== forkedFrom.id &&
            [...forkedFrom.history].some(id => fork.history.has(id));
        }
        // The parent must stay present while a separate composer opens.
        if (!visible(original) || !visible(host) || origin.contains(el)) return false;
        if (el.closest(sidePane)) return true;
        const panel = el.closest('[data-app-shell-tab-panel-controller][data-tab-id]');
        if (!panel) return placement === "side" && document.activeElement === el;
        return find('[data-app-shell-tab-row] [role="tab"][aria-selected="true"]').some(tab =>
          tab.closest('[data-tab-id]')?.dataset.tabId === panel.dataset.tabId &&
          /^Side chat$/i.test(caption(tab)));
      }));
      target = await wait(destination, action === "fork" ? 6500 : 2400);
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
    const lines = draft.split("\n").filter(Boolean);
    return await wait(() => target.isConnected && lines.every(line => target.textContent.includes(line)), 500)
      ? true : unavailable;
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
  [data-did-you-though-counts] {
    --dyt-rule: var(--color-border-primary-outline, color-mix(in srgb, currentColor 12%, transparent));
    --dyt-label: var(--color-text-secondary, color-mix(in srgb, currentColor 70%, transparent));
    container: did-you-though-counts / inline-size;
    flex: 0 1 auto; min-height: 0; max-height: min(40vh, 22rem);
    margin-block-start: 12px; padding-block: 12px; border-block: 1px solid var(--dyt-rule);
    font: inherit; font-size: var(--text-sm, .94em); line-height: 1.45;
    overflow-y: auto; overscroll-behavior: contain; scrollbar-width: thin;
  }
  [data-did-you-though-counts] header, [data-did-you-though-counts] dl > div {
    display: flex; justify-content: space-between; align-items: baseline; gap: .75em;
  }
  [data-did-you-though-counts] header { flex-wrap: wrap; row-gap: 0; margin-bottom: .55em }
  [data-did-you-though-counts] header strong { font-weight: 570 }
  [data-did-you-though-counts] header span { color: var(--dyt-label); font-size: var(--text-xs, .9em) }
  [data-dyt-usage] {
    margin-top: .75em; padding-top: .75em; border-top: 1px solid var(--dyt-rule);
    font-variant-numeric: tabular-nums; overflow-wrap: anywhere;
  }
  [data-dyt-usage] header { margin-bottom: .2em }
  [data-dyt-usage] b { font-weight: 550 }
  [data-dyt-usage] small { display: block; margin-top: .25em; color: var(--dyt-label); font-size: var(--text-xs, .9em) }
  [data-did-you-though-counts] dl {
    display: grid; grid-template-columns: minmax(0, 1.16fr) minmax(0, 1fr) minmax(0, .9fr);
    gap: .3em 2em; margin: 0;
  }
  [data-did-you-though-counts] dt { color: var(--dyt-label); overflow-wrap: anywhere }
  [data-did-you-though-counts] dd {
    margin: 0; text-align: end; font-variant-numeric: tabular-nums; font-weight: 520; overflow-wrap: anywhere;
  }
  @container did-you-though-counts (width < 37em) {
    [data-did-you-though-counts] dl { grid-template-columns: repeat(2, minmax(0, 1fr)) }
  }
  @container did-you-though-counts (width < 27em) {
    [data-did-you-though-counts] dl { grid-template-columns: minmax(0, 1fr) }
  }
  [data-did-you-though-stats-tip] {
    position: relative; left: var(--dyt-tip-shift, 0px); max-width: var(--dyt-tip-width, 100vw);
    overflow-wrap: anywhere;
  }
  [data-did-you-though-tip] {
    position: fixed; inset: auto; margin: 0; pointer-events: none; user-select: none;
    box-sizing: border-box; width: max-content; max-width: calc(100vw - 16px);
    overflow-wrap: anywhere; text-align: center;
    padding: var(--tooltip-padding-block, 5px) var(--tooltip-padding-inline, 12px);
    color: var(--tooltip-text-color, var(--color-text-tooltip, CanvasText));
    background: var(--tooltip-background-color, var(--color-background-tooltip, Canvas));
    border: 1px solid var(--tooltip-border-color, var(--color-border-tooltip, ButtonBorder));
    border-radius: var(--tooltip-border-radius, 1rem);
    box-shadow: var(--tooltip-box-shadow, var(--shadow-tooltip, none));
    font-family: var(--font-ui-family, var(--font-sans, inherit));
    font-size: var(--tooltip-font-size, var(--text-sm, .9rem));
    font-weight: var(--tooltip-font-weight, 430);
    line-height: var(--tooltip-line-height, 1.3);
    letter-spacing: var(--tooltip-letter-spacing, normal);
  }
  [data-thread-scroll-footer] [data-did-you-though-original] { display: none !important }
  [data-did-you-though-card][hidden] { display: none !important }
  [data-did-you-though-banner]:not(:has(p:not([data-did-you-though-original]), [data-did-you-though-card]:not([hidden]))) {
    display: none !important;
  }
  [data-thread-scroll-footer] [data-did-you-though-card] {
    display: block; min-width: 0; width: 100%; white-space: normal;
    --dyt-accent: var(--codex-theme-accent-text, var(--color-text-accent, var(--codex-theme-accent-color, var(--color-text-warning, currentColor))));
  }
  [data-did-you-though-list] {
    max-height: min(48vh, 430px) !important; overflow-y: auto !important;
    overflow-x: hidden; scrollbar-width: thin; overscroll-behavior: contain;
  }
  [data-did-you-though-banner]:not(:has(p:not([data-did-you-though-original]))) {
    background: var(--color-background-primary-soft-alpha, color-mix(in srgb, currentColor 4.3%, transparent)) !important;
    border: 1px solid var(--color-border-default, var(--color-border-primary-outline, color-mix(in srgb, currentColor 10%, transparent))) !important;
    border-radius: 16px !important; padding: 0 12px 0 15px !important;
    align-items: flex-start !important; gap: 10px !important;
    box-shadow: none; position: relative;
  }
  [data-did-you-though-list]:has(> [data-did-you-though-card]:nth-child(2):last-child) {
    max-height: none !important;
  }
  /* Keep the original buttons and shortcuts. Shared hook banners retain
     their own layout. The native stats dialog still belongs to Codex. */
  [data-did-you-though-banner]:has([data-did-you-though-card]:nth-child(2):last-child) {
    --dyt-tools: 32px;
    & > :last-child:has(button[aria-label="Dismiss hook warning"]):not(:has([data-did-you-though-card])) {
      position: absolute; inset: 0; pointer-events: none; align-self: stretch;
      & button[aria-label="Dismiss hook warning"] {
        pointer-events: auto; position: absolute; inset-inline-end: 12px; top: 11px;
      }
      & button[aria-label="Hook stats"] {
        display: none; pointer-events: auto; position: absolute; align-items: center;
        inset-inline-end: 12px; bottom: 10px; justify-content: center;
        width: 31px; height: 31px; padding: 6px; border-radius: 8px;
        color: var(--color-text-secondary, inherit); opacity: 1;
        &:is(:hover,:focus-visible,:active) {
          color: var(--color-text-primary, inherit);
          background: var(--color-background-primary-ghost-hover, color-mix(in srgb, currentColor 8%, transparent));
        }
        &:active { color: var(--codex-theme-accent-text, var(--color-text-accent, currentColor)) }
        &:active svg { scale: .88 }
      }
    }
    &:has([data-did-you-though-open]) > :last-child button[aria-label="Hook stats"] {
      display: inline-flex !important;
    }
  }
  [data-thread-scroll-footer] [data-did-you-though-card] ~ [data-did-you-though-card] {
    border-top: 1px solid var(--color-border-subtle, color-mix(in srgb, currentColor 9%, transparent))
  }
`;

const cardStyles = `
  :host {
    display: block; position: relative; container: did-you-though / inline-size;
    color: var(--color-text-primary, var(--color-token-text-primary, inherit));
    font: inherit; text-align: start;
    font-family: var(--font-ui-family, var(--font-sans, var(--default-font-family, inherit)));
    font-size: var(--codex-chat-font-size, var(--font-ui-size, inherit));
    --dyt-small: var(--text-xs, calc(.875 * var(--font-ui-size, 1em)));
    --muted: var(--color-text-secondary, var(--color-token-text-secondary, color-mix(in srgb, currentColor 78%, transparent)));
    --wash: var(--color-background-secondary-soft-alpha, color-mix(in srgb, currentColor 6%, transparent));
    --hover: var(--color-background-primary-ghost-hover, color-mix(in srgb, currentColor 10%, transparent));
    --line: var(--color-border-primary-outline, color-mix(in srgb, currentColor 9%, transparent));
  }
  * { box-sizing: border-box }
  button {
    display: inline-flex; align-items: center; appearance: none; background: transparent;
    margin: 0; padding: 0; border: 0; color: inherit; cursor: pointer; font: inherit;
    -webkit-app-region: no-drag; -webkit-tap-highlight-color: transparent;
  }
  button:focus-visible, textarea:focus-visible {
    outline: 2px solid var(--dyt-accent); outline-offset: -2px; border-radius: 8px;
  }
  svg { flex: none; width: 16px; height: 16px; stroke: currentColor; fill: none;
    stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round }
  .disclosure {
    display: grid; width: 100%; padding: 12px 0; min-height: 47px; text-align: start;
    grid-template-columns: auto auto minmax(0,1fr) auto; column-gap: 8px;
    line-height: 1.45; white-space: normal;
  }
  .look { color: var(--codex-theme-accent-icon, var(--dyt-accent)); width: 1.16em; height: 1.16em }
  .brand { color: var(--dyt-accent); font-size: var(--dyt-small); font-weight: 560; overflow-wrap: anywhere }
  .summary {
    margin-inline-start: 5px; padding-inline-start: 13px;
    box-shadow: inset 1px 0 0 var(--hover); font-weight: 500;
    text-wrap: pretty; overflow-wrap: anywhere; line-height: 1.52;
  }
  .toggle {
    margin-inline-start: auto; margin-inline-end: calc(var(--dyt-tools, 0px) + 32px);
    width: 23px; height: 23px; padding: 3px;
    color: var(--muted); border-radius: 7px;
    transition: transform .2s ease, background-color .15s ease;
  }
  .disclosure:hover .toggle { background: var(--hover) }
  /* This disclosure is anchored above the composer, so it grows upward. */
  .disclosure[aria-expanded=false] .toggle { transform: rotate(180deg) }
  .copy-finding {
    position: absolute; top: 11px; inset-inline-end: var(--dyt-tools, 0px);
    width: 24px; height: 24px; justify-content: center; border-radius: 6px;
    color: var(--color-text-tertiary, var(--muted));
  }
  .copy-finding:hover, .copy-finding:focus-visible { background: var(--hover); color: inherit }
  .copy-finding .check { color: var(--dyt-accent) }
  .reveal {
    display: grid; grid-template-rows: 0fr; opacity: 0; visibility: hidden;
    transition: grid-template-rows .2s ease, opacity .16s ease, visibility .2s;
  }
  .reveal:not([inert]) { grid-template-rows: 1fr; opacity: 1; visibility: visible }
  .panel { overflow: hidden; min-height: 0 }
  .reveal:not([inert]) ul { overflow-y: auto; overscroll-behavior: contain; scrollbar-width: thin }
  strong { font-weight: 620 }
  code {
    font-family: var(--font-code-family, var(--font-mono, var(--default-mono-font-family, monospace)));
    font-size: var(--codex-chat-code-font-size-override, var(--font-code-size, var(--codex-chat-code-font-size, .93em)));
    font-weight: 400; line-height: 1.4;
    background: var(--wash); padding: .1em .32em; border-radius: 4px;
    overflow-wrap: anywhere; box-decoration-break: clone; -webkit-box-decoration-break: clone;
  }
  ul {
    display: grid; gap: 5px; list-style: none; margin: 0 0 13px; padding: 0; max-height: min(27vh, 250px);
    color: inherit; font-size: .94em; line-height: 1.55; -webkit-user-select: text; user-select: text;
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
  :host(:nth-child(2):last-child) .actions { padding-inline-end: 40px }
  .action {
    padding: 6px 10px; min-height: 31px; min-width: 0; border-radius: 9px; gap: 7px;
    text-wrap: balance; overflow-wrap: anywhere;
    font-size: var(--dyt-small); line-height: 1.35; font-weight: 500; color: var(--muted);
    transition: background-color .15s ease, transform .12s ease;
  }
  .actions > .action:first-child { color: inherit; background: var(--wash); margin-inline-end: 2px }
  .action:hover, .action:focus-visible { color: inherit; background: var(--hover) }
  .action:active { transform: translateY(1px) }
  .actions[aria-busy] { opacity: .65; pointer-events: none }
  .split { display: flex; align-items: stretch; min-width: 0; border-radius: 9px }
  .split > .action { flex: 1; padding-inline-end: 6px; border-start-end-radius: 3px; border-end-end-radius: 3px }
  .chat-options {
    position: relative; justify-content: center; min-width: 24px; color: var(--muted);
    border-radius: 3px 9px 9px 3px;
  }
  .chat-options::before {
    content: ""; position: absolute; inset-inline-start: 0; height: 1.18em; border-inline-start: 1px solid var(--line);
  }
  .chat-options svg { width: 14px; height: 14px; transition: transform .14s ease }
  .chat-options[aria-expanded=true] svg { transform: rotate(180deg) }
  .chat-options:is(:hover,:focus-visible,[aria-expanded=true]) { color: inherit; background: var(--hover) }
  .chat-menu {
    position: fixed; inset: auto; margin: 0; padding: 5px; width: 20rem; overflow-y: auto; overscroll-behavior: contain;
    color: inherit; background: var(--color-background-elevated, var(--color-background-primary, Canvas));
    border: 1px solid var(--color-border-default, var(--line)); border-radius: 14px;
    box-shadow: var(--shadow-lg, 0 4px 20px rgb(0 0 0 / .18)); font: inherit;
    scrollbar-width: thin;
  }
  .chat-menu:popover-open { display: grid; grid-template-columns: minmax(0,1fr); gap: 2px }
  .choice {
    display: grid; grid-template-columns: 16px minmax(0,1fr); gap: 10px; align-items: start;
    padding: 9px 10px; border-radius: 9px; text-align: start; overflow-wrap: anywhere;
  }
  .choice:is(:hover,:focus-visible) { background: var(--hover) }
  .choice svg { margin-top: 2px; color: var(--muted) }
  .choice-title { display: block; font-size: .94em; font-weight: 550; line-height: 1.4 }
  .choice-note { display: block; margin-block-start: 2px; font-size: var(--dyt-small); color: var(--muted); line-height: 1.45 }
  .feedback { padding-block-end: 10px; font-size: var(--dyt-small) }
  .feedback p { margin: 0 0 8px; line-height: 1.45 }
  textarea {
    background: var(--wash); color: inherit; border: 1px solid var(--line);
    padding: 8px; border-radius: 8px; resize: vertical; display: block;
    width: 100%; height: 72px; font: inherit; user-select: text;
  }
  @container did-you-though (width < 36em) {
    .disclosure { grid-template-columns: auto 1fr auto; row-gap: 5px; padding-block: 11px }
    .summary { grid-column: 1/-1; grid-row: 2; box-shadow: none; margin: 0; padding: 0 }
    .toggle { grid-column: 3; grid-row: 1 }
    .actions { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: stretch; gap: 3px }
    .action { justify-content: center; gap: 5px; padding-inline: 6px }
    .actions > .action:first-child { margin: 0 }
    .split > .action { padding-inline: 2px; gap: 4px }
  }
  @container did-you-though (width < 390px) {
    li { padding-inline-start: 15px }
    li::before { inset-inline-start: 1px }
  }
  @container did-you-though (width < 260px) {
    .look { display: none }
    .split > .action svg { display: none }
    .disclosure { grid-template-columns: minmax(0, 1fr) auto }
    .toggle { grid-column: 2 }
  }
  @container did-you-though (width < 205px) {
    .actions { grid-template-columns: 1fr }
  }
  @media (prefers-reduced-motion: reduce) { * { transition: none !important } }
  @media (forced-colors: active) { button { border: 1px solid ButtonText } }
`;

function install(parse, render, follow, styles, componentStyles, createStats, report) {
  if (window.top !== window || document.documentElement.dataset.codexWindowType !== "electron")
    return { ok: false, code: "unsupported-window" };
  const key = Symbol.for("did-you-though.desktop");
  const paragraph = "p.whitespace-pre-wrap.select-text";
  const footer = "[data-thread-scroll-footer]";
  const selector = footer + ' [role="status"] ' + paragraph;
  const cards = new Map();
  const clicks = createStats(report);
  const lifetime = new AbortController();
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(styles);
  globalThis[key]?.();
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];

  // The native stats button already owns a Codex tooltip. Use a nonmodal
  // top-layer hint for the other icons so the scrolling banner can't clip it.
  const tip = document.createElement("div");
  tip.setAttribute("data-did-you-though-tip", "");
  tip.setAttribute("role", "tooltip");
  tip.popover = "manual";
  let owner, pending, timer;
  // Fit to the banner as well as the viewport. The stats icon sits very
  // close to the right edge, even when the app window is quite wide.
  function tipBounds(banner) {
    const box = banner.getBoundingClientRect();
    const left = Math.max(0, box.left) + 8;
    const right = Math.min(innerWidth, box.right) - 8;
    return {
      width: Math.max(1, right - left),
      fit: (x, width) => Math.max(left, Math.min(x, right - width)),
    };
  }
  function hideHint() {
    clearTimeout(timer);
    pending?.abort();
    tip.remove();
    owner = null;
  }
  function hint(button, label, anchor = button) {
    if (!button || button.title) return;
    function hide() { if (owner === button) hideHint(); }
    function show(event) {
      const keyboard = event.type === "focus";
      if (event.pointerType === "touch" || (keyboard && !button.matches(":focus-visible"))) return;
      hideHint();
      owner = button;
      pending = new AbortController();
      const options = { signal: pending.signal, capture: true };
      for (const type of ["pointerdown", "keydown", "scroll", "resize", "blur"])
        window.addEventListener(type, hide, options);
      timer = setTimeout(() => {
        const active = keyboard ? button.matches(":focus-visible") : anchor.matches(":hover");
        if (!active || !anchor.isConnected || !anchor.getClientRects().length ||
          button.hasAttribute("aria-describedby"))
          return hide();
        const banner = (button.getRootNode().host || button).closest("[data-did-you-though-banner]");
        if (!banner) return hide();
        const bounds = tipBounds(banner);
        tip.style.maxWidth = bounds.width + "px";
        tip.textContent = label();
        document.body.append(tip);
        tip.showPopover();
        const rect = anchor.getBoundingClientRect();
        const { width, height } = tip.getBoundingClientRect();
        const x = rect.left + (rect.width - width) / 2;
        const above = rect.top - height - 4;
        tip.style.left = bounds.fit(x, width) + "px";
        tip.style.top = (above >= 6 ? above : rect.bottom + 4) + "px";
      }, keyboard ? 0 : 350);
    }
    anchor.addEventListener("pointerenter", show);
    anchor.addEventListener("pointerleave", hide);
    button.addEventListener("focus", show);
    button.addEventListener("blur", hide);
    return () => {
      hide();
      anchor.removeEventListener("pointerenter", show);
      anchor.removeEventListener("pointerleave", hide);
      button.removeEventListener("focus", show);
      button.removeEventListener("blur", hide);
    };
  }
  // The two native controls live outside the card. Bind once per banner
  // and follow only that stats button's desktop-owned ARIA references.
  function bindBanner(status, dismiss) {
    const clearHint = hint(dismiss, () => "Dismiss warning");
    const button = () => status.querySelector('button[aria-label="Hook stats"]');
    function onClick(event) {
      const target = event.target.closest?.("button");
      if (target === dismiss) clicks.record(event, "dismiss");
      else if (target && target === button()) clicks.record(event, "stats");
    }
    status.addEventListener("click", onClick, true);

    let dialog, block, wrapper, surface, frame;
    function populate() {
      if (!dialog?.isConnected || block?.isConnected) return;
      const heading = document.getElementById(dialog.getAttribute("aria-labelledby") || "");
      if (!heading || !dialog.contains(heading) || heading.textContent.trim() !== "Hook stats") return;
      const totals = dialog.firstElementChild?.children[1];
      const runs = totals?.querySelector("span");
      if (!runs || !/^(?:Total runs|Runs)$/.test(runs.textContent.trim())) return;
      block = clicks.section();
      totals.after(block);
    }
    const content = new MutationObserver(populate);

    function align() {
      if (!surface?.isConnected || !status.getClientRects().length) return;
      const bounds = tipBounds(status);
      surface.style.setProperty("--dyt-tip-width", bounds.width + "px");
      // Measure the popper, shift only its child. Subsequent repositioning
      // always starts from the app's original placement, without drift.
      const rect = wrapper.getBoundingClientRect();
      const shift = bounds.fit(rect.left, rect.width) - rect.left;
      surface.style.setProperty("--dyt-tip-shift", shift + "px");
    }
    const size = new ResizeObserver(align);
    const placement = new MutationObserver(align);
    function releaseTip() {
      size.disconnect();
      placement.disconnect();
      if (surface) {
        surface.removeAttribute("data-did-you-though-stats-tip");
        surface.style.removeProperty("--dyt-tip-width");
        surface.style.removeProperty("--dyt-tip-shift");
      }
      wrapper = surface = null;
    }
    function sync() {
      const trigger = button();
      const linked = name => document.getElementById(trigger?.getAttribute(name) || "");
      const panel = trigger?.getAttribute("aria-expanded") === "true" ? linked("aria-controls") : null;
      if (panel !== dialog) {
        content.disconnect();
        block?.remove();
        block = null;
        dialog = panel;
        if (panel && panel.matches('[role="dialog"]')) {
          content.observe(panel, { childList: true, subtree: true });
          populate();
        }
      }
      const desc = linked("aria-describedby");
      const anchor = desc?.closest("[data-radix-popper-content-wrapper]") ?? null;
      if (anchor !== wrapper || surface !== (anchor?.firstElementChild ?? null)) {
        releaseTip();
        if (anchor?.firstElementChild && desc.matches('[role="tooltip"]')) {
          wrapper = anchor;
          surface = anchor.firstElementChild;
          surface.setAttribute("data-did-you-though-stats-tip", "");
          size.observe(status);
          size.observe(wrapper);
          placement.observe(wrapper, { attributes: true, attributeFilter: ["style"] });
          align();
        }
      }
    }
    const links = new MutationObserver(() => {
      sync();
      // A lazy portal can mount just after the button updates its ARIA attributes.
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(sync);
    });
    links.observe(status, { subtree: true, childList: true, attributeFilter: [
      "aria-controls", "aria-expanded", "aria-describedby",
    ] });
    sync();
    return () => {
      status.removeEventListener("click", onClick, true);
      clearHint?.();
      cancelAnimationFrame(frame);
      links.disconnect();
      content.disconnect();
      releaseTip();
      block?.remove();
    };
  }
  const banners = new Map();
  function unbindIfEmpty(status) {
    if (status.querySelector("[data-did-you-though-card]:not([hidden])")) return;
    banners.get(status)?.();
    banners.delete(status);
    if (!status.querySelector("[data-did-you-though-card]")) status.removeAttribute("data-did-you-though-banner");
  }
  function remove(p) {
    const { host, status, list, clearHints } = cards.get(p);
    for (const clear of clearHints) clear?.();
    host.remove();
    if (!list.querySelector("[data-did-you-though-card]")) list.removeAttribute("data-did-you-though-list");
    unbindIfEmpty(status);
    p.removeAttribute("data-did-you-though-original");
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
    const dismiss = status.querySelector('button[aria-label="Dismiss hook warning"]');
    if (!dismiss) return;
    const note = parse(raw);
    if (!note) return;
    const host = document.createElement("div");
    host.setAttribute("data-did-you-though-card", "");
    const cleanup = render(host, note, componentStyles, {
      record: clicks.record,
      async learn(action) {
        if (!report || lifetime.signal.aborted) return;
        try {
          const value = [note.summary, ...note.details.map(s => "- " + s),
            ...(note.context ? ["Context · " + note.context] : [])].join("\n");
          const sum = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
          const id = Array.from(new Uint8Array(sum, 0, 12), b => b.toString(16).padStart(2, "0")).join("");
          if (!lifetime.signal.aborted) report(action + " " + id);
        } catch { /* Feedback is optional. Never interrupt a chat or dismissal. */ }
      },
      onFollowUp: (action, draft) => follow(host, action, draft, lifetime.signal),
      onDiscard() {
        // The native X clears the whole banner. Keep sibling warnings visible
        // until their own dismissal. A replacement paragraph gets a fresh card.
        const shared = Array.from(status.querySelectorAll("p"))
          .some(other => other !== p && !cards.get(other)?.host.hidden);
        host.hidden = true;
        unbindIfEmpty(status);
        if (!shared) status.querySelector('button[aria-label="Dismiss hook warning"]')?.click();
      },
    });
    p.after(host);
    p.setAttribute("data-did-you-though-original", "");
    const list = p.parentElement;
    status.setAttribute("data-did-you-though-banner", "");
    list.setAttribute("data-did-you-though-list", "");
    const toggle = host.shadowRoot.querySelector(".disclosure");
    const copy = host.shadowRoot.querySelector(".copy-finding");
    const clearHints = [
      cleanup,
      hint(toggle, () => toggle.getAttribute("aria-expanded") === "true" ? "Collapse" : "Expand",
        toggle.querySelector(".toggle")),
      hint(copy, () => copy.getAttribute("aria-label")),
      hint(host.shadowRoot.querySelector(".chat-options"), () => "Chat options"),
      ...Array.from(host.shadowRoot.querySelectorAll(".action"), action =>
        hint(action, () => action.getAttribute("aria-description"))),
    ];
    if (!banners.has(status)) banners.set(status, bindBanner(status, dismiss));
    cards.set(p, { host, raw, status, list, clearHints });
  }
  function scan(root) {
    if (root.matches(paragraph)) inspect(root);
    else if (root.matches('button[aria-label="Dismiss hook warning"]'))
      root.closest('[role="status"]')?.querySelectorAll(paragraph).forEach(inspect);
    else if (root.firstElementChild && !root.matches('[role="dialog"], [role="menu"]')) {
      if (root.closest(footer)) root.querySelectorAll(paragraph).forEach(inspect);
      else root.querySelectorAll('button[aria-label="Dismiss hook warning"]').forEach(scan);
    }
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
  globalThis[key].usage = clicks.usage;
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
  return `(${install})(${parseNote},${renderCard},${followUp},${JSON.stringify(globalStyles)},${JSON.stringify(cardStyles)},${clickStats},typeof reportDidYouThough === "function" ? reportDidYouThough : null)`;
}
