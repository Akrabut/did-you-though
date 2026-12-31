// Optional adapter for a known, user-owned Codex Full Width launcher.
// This script never starts an app, opens a port, or modifies the signed bundle.
import { createHash, randomUUID } from "node:crypto";
import { lstat, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { rendererExpression } from "./did-you-though.mjs";
import { attach } from "./bridge.mjs";

const root = join(homedir(), "Library", "Application Support", "CodexFullWidth");
// Each entry identifies the exact original file and the successful probe.
const hooks = new Map([
  ["86f8a9ed8064eb1c0a55264085f267b4dee2ae4e3c74d59ae3df8f875ae5a2a8", "        if (result?.ok) return result;"],
  ["73b08fddb9891845b8d69712e4fa27d3e09a358aecb502b8ba9ba4186b6f1215", "\n    return result;\n"],
]);
const digest = text => createHash("sha256").update(text).digest("hex");

// Share only the launcher's already verified connection, after its own probe
// succeeds. A missing, modified or incompatible card cannot break the launcher.
export function withCard(source, script, helperHash) {
  const hook = hooks.get(digest(source));
  if (!hook || source.split(hook).length !== 2) throw Error("Unexpected Full Width launcher layout");
  const release = "    connection.close();";
  if (source.split(release).length !== 2 || !/^[0-9a-f]{64}$/.test(helperHash))
    throw Error("Unexpected launcher or helper digest");
  const addition = `        if (result?.ok) {
          // Optional Did You Though? card. Only load the exact local build.
          try {
            const { readFile } = await import("node:fs/promises");
            const { createHash } = await import("node:crypto");
            const file = new URL("./did-you-though.renderer.js", import.meta.url);
            const js = await readFile(file, "utf8");
            if (createHash("sha256").update(js).digest("hex") !== "${digest(script)}") {
              return { ...result, didYouThough: false };
            }
            const { fileURLToPath } = await import("node:url");
            const helper = fileURLToPath(new URL("./did-you-though-helper", import.meta.url));
            const attach = ${attach};
            const card = await withTimeout(attach(connection, js, helper, "${helperHash}"), timeoutMs, "Did You Though? timed out");
            return { ...result, didYouThough: card?.ok === true };
          } catch {
            return { ...result, didYouThough: false };
          }
        }`;
  return source.replace(hook, () => "\n" + addition + "\n")
    .replace(release, "    if (!connection.didYouThoughActive) connection.close();");
}

async function checked(path, isDir = false, binary = false) {
  const stat = await lstat(path);
  if ((isDir ? !stat.isDirectory() : !stat.isFile()) || stat.uid !== process.getuid() || (stat.mode & 0o022))
    throw Error("Expected an owner-controlled, regular Full Width path");
  if (!isDir) return readFile(path, binary ? undefined : "utf8");
}

async function optional(path, binary = false) {
  try { return await checked(path, false, binary); }
  catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

async function replace(path, expected, text) {
  const temp = path + "." + randomUUID();
  const binary = Buffer.isBuffer(text);
  await writeFile(temp, text, { flag: "wx", mode: binary ? 0o700 : 0o600 });
  try {
    const before = await optional(path, binary);
    if (before !== expected && !(binary && before && expected?.equals(before)))
      throw Error("File changed during installation");
    await rename(temp, path);
  } finally {
    await unlink(temp).catch(error => { if (error.code !== "ENOENT") throw error; });
  }
}

export async function update(action, directory = root) {
  if (!["install", "remove", "check"].includes(action))
    throw Error("Use node desktop/full-width.mjs install, check or remove");
  await checked(directory, true);
  const launcher = join(directory, "cdp-launcher.mjs");
  const backup = join(directory, "cdp-launcher.before-did-you-though.mjs");
  const file = join(directory, "did-you-though.renderer.js");
  const helper = join(directory,"did-you-though-helper");
  const current = await checked(launcher);
  const prior = await optional(backup);
  const oldScript = await optional(file);
  const oldHelper = await optional(helper,true);
  const source = prior ?? current;
  if (!hooks.has(digest(source)))
    throw Error("This Full Width version has not been checked for compatibility");
  if (prior === null && (oldScript !== null || oldHelper !== null))
    throw Error("Found adapter files without a launcher backup");
  if (current !== source && (!oldScript || !oldHelper || current !== withCard(source, oldScript, digest(oldHelper))))
    throw Error("Full Width was edited independently. Leaving it untouched.");
  if (action === "remove") {
    if (current !== source) await replace(launcher, current, source);
    if (oldScript !== null) await unlink(file);
    if (oldHelper !== null) await unlink(helper);
    if (prior !== null) await unlink(backup);
    return "removed";
  }
  const script = rendererExpression() + "\n";
  const executable = await checked(new URL("../plugin/did-you-though", import.meta.url), false, true);
  const target = withCard(source, script, digest(executable));
  const active = current === target && script === oldScript && executable.equals(oldHelper);
  if (action === "check") return active ? "current" : current === source ? "absent" : "older";
  if (active) return "current";
  if (prior === null) await replace(backup, null, source);
  if (current !== source) await replace(launcher, current, source);
  if (!oldHelper || !executable.equals(oldHelper)) await replace(helper, oldHelper, executable);
  if (oldScript !== script) await replace(file, oldScript, script);
  await replace(launcher, source, target);
  return "installed";
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const status = await update(process.argv[2]);
  console.log("Did You Though? desktop companion", status);
}
