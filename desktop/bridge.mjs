// Runs in the user's verified Full Width launcher, never in the renderer.
// Only two operations cross this boundary. No shell, arbitrary filenames,
// editor contents, thread IDs or executable arguments supplied by a page.
export async function attach(connection, script, helper, expected) {
  const { createHash, randomUUID } = await import("node:crypto");
  const { lstat, readFile } = await import("node:fs/promises");
  const { homedir } = await import("node:os");
  const { isAbsolute, dirname } = await import("node:path");
  const { execFile } = await import("node:child_process");
  const binding = "__didYouThough_" + randomUUID().replaceAll("-", "");
  const secret = randomUUID() + "/";
  const fields = ["launches", "usage_reports", "input_tokens", "cached_tokens",
    "output_tokens", "priced_reports", "estimated_nano_usd", "historical_estimates"];
  const env = { HOME: homedir() };
  if (process.env.CODEX_HOME && isAbsolute(process.env.CODEX_HOME)) env.CODEX_HOME = process.env.CODEX_HOME;
  const invoke = async args => {
    const m = await lstat(helper);
    if (!m.isFile() || m.uid !== process.getuid() || (m.mode & 0o022) || m.size > 32 * 1024 * 1024 ||
        createHash("sha256").update(await readFile(helper)).digest("hex") !== expected)
      throw Error("Unexpected local usage helper");
    return new Promise((resolve, reject) => {
      execFile(helper, args, {
        cwd: dirname(helper), env, timeout: 1800, maxBuffer: 4096, shell: false,
      }, (err, text) => err ? reject(err) : resolve(text));
    });
  };
  let lastUsage = 0, reading = false, queue = Promise.resolve(), pending = 0;
  async function refresh() {
    if (reading || Date.now() - lastUsage < 150) return;
    reading = true;
    lastUsage = Date.now();
    let values = null;
    try {
      const { stats } = JSON.parse(await invoke(["usage"]));
      if (fields.every(name => Number.isSafeInteger(stats[name]) && stats[name] >= 0))
        values = Object.fromEntries(fields.map(name => [name, stats[name]]));
    } catch { /* Leave the native statistics available. */ }
    try {
      await connection.evaluate('globalThis[Symbol.for("did-you-though.desktop")]?.usage?.(' + JSON.stringify(values) + ')');
    } finally { reading = false; }
  }
  function onEvent(event) {
    // Runtime.addBinding emits just the requested events without enabling
    // console collection, network inspection or page-wide runtime events.
    if (typeof event.data !== "string" || event.data.length > 768) return;
    let data;
    try { data = JSON.parse(event.data); } catch { return; }
    if (data?.method !== "Runtime.bindingCalled" || data.params?.name !== binding) return;
    const value = data.params.payload;
    if (typeof value !== "string" || !value.startsWith(secret)) return;
    const signal = value.slice(secret.length);
    if (signal === "usage") {
      refresh().catch(() => {});
      return;
    }
    const match = /^(chat|not-useful) ([0-9a-f]{24})$/.exec(signal);
    if (!match || pending >= 8) return;
    pending++;
    queue = queue.then(() => invoke(["feedback", match[1], match[2]]))
      .catch(() => {}).finally(() => pending--);
  }
  // Use only the connection already opened and verified by the launcher.
  // If a host cannot provide it, keep drafts and local click counters usable.
  if (!connection.socket?.addEventListener || !connection.send) return connection.evaluate(script);
  await connection.send("Runtime.addBinding", { name: binding });
  connection.socket.addEventListener("message", onEvent);
  const expression = "((reportDidYouThough) => " + script.trim() + ")" +
    "((send => value => send(" + JSON.stringify(secret) + " + value))(globalThis[" + JSON.stringify(binding) + "]))";
  const card = await connection.evaluate(expression);
  if (card?.ok) {
    connection.didYouThoughActive = true;
    connection.closed.then(() => connection.socket?.removeEventListener("message", onEvent));
  }
  return card;
}
