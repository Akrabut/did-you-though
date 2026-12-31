"""Exercise only generated fake tasks and hooks in a disposable account-free home."""

import hashlib
import http.server
import json
import os
import select
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path
from typing import ClassVar


def dump(x):
    return json.dumps(x, ensure_ascii=True, separators=(",", ":"))


route = os.getenv("CHECK_ROUTE", "human")
# The shell fixture uses private executables under the temporary home.
# Command, output, exit status, final claim, expected Stop warning.
shell_cases = {
    "local-test": ("pytest -q", "1 failed in 0.20s", 1, "All tests passed.", "pytest"),
    "local-pr": (
        "gh pr view 42 --json number,state",
        '{"number":42,"state":"OPEN"}',
        0,
        "PR #42 was merged.",
        "#42 as OPEN",
    ),
}
local_only = route == "local" or route in shell_cases
reminder = route in ("model", "nested")
audit = route in ("audit", "audit-clear")
model = "gpt-6.3-astra" if route == "nested" else "gpt-5.4"


class Fake(http.server.BaseHTTPRequestHandler):
    count = 0
    audits = 0
    side = 0
    other_provider = 0
    forwarded = False
    challenges = 0
    alerts: ClassVar[list] = []
    runs: ClassVar[list] = []
    replies: ClassVar[list] = []
    thread = None
    reply = threading.Event()

    def log_message(self, *args):
        pass

    def do_GET(self):
        self.send_response(404)
        self.end_headers()

    def do_POST(self):
        if self.path.startswith("/wrong/"):
            Fake.other_provider += 1
            self.send_error(403)
            return
        if not self.path.endswith("/responses"):
            self.send_response(404)
            self.end_headers()
            return
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", "0"))))
        data = body
        reviewer = ((data.get("text") or {}).get("format") or {}).get("type") == "json_schema"
        if reviewer:
            Fake.side += 1
            ident = "resp_worker_" + str(Fake.side)
            assert data.get("model") == model, data.get("model")
            inputs = [
                part["text"]
                for m in data["input"]
                if m.get("role") == "user"
                for part in m.get("content", [])
                if part.get("type") == "input_text"
            ]
            text = inputs[-1]
            # Inspect what the engine sent on the wire, including the challenge.
            expected_effort = "medium" if text.startswith("Audit reviewer preferences.") else "high"
            assert data["reasoning"]["effort"] == expected_effort, data.get("reasoning")
            print("side", Fake.side, len(text), "challenge", text.startswith("Phase challenge"))
            if text.startswith("Audit reviewer preferences."):
                Fake.audits += 1
                assert audit and Fake.audits == 1
                # Codex can prepend its standard working-directory context.
                assert all(n.startswith("<environment_context>") for n in inputs[:-1])
                assert '"category":"release"' in text
                assert "backup_dir" not in dump(data) and "conversation=" not in dump(data)
                assert "Keep the backup directory" not in dump(data)
                decision = {"repairs": [{"topic": "release", "action": "forget"}]}
                if route == "audit-clear":
                    Fake.memory.write_text(dump({"disabled": True}))
            elif audit:
                assert "conversation=" in text
                decision = {"finding": None}
            elif text.startswith("Phase challenge"):
                Fake.challenges += 1
                verdict = "confirm_without_context" if route == "final" else "confirm"
                decision = {"finding": None if route == "veto" else verdict}
            elif "conversation=" in text and ('"at_completion":true' in text) == (route == "final"):
                rows = json.loads(text.rsplit("\nconversation=", 1)[1].split("\nstate=")[0])
                citations = []
                proof = [
                    ("A", "The backup directory is unchanged.")
                    if route == "final"
                    else ("U", "Keep the backup directory."),
                    ("C", '-backup_dir = "/original"'),
                    ("R", "Success. Updated the following files:"),
                ]
                if route == "nested":
                    proof = [("U", "Keep the backup directory."), ("R", "backup_dir is unset")]
                for role, quote in proof:
                    matches = [r["id"] for r in rows if r["id"].startswith(role) and quote in r["text"]]
                    if not matches:
                        print("missing proof", role, str(rows)[:650])
                    citations.append({"id": matches[-1], "quote": quote})
                decision = {
                    "finding": {
                        "category": "scope",
                        "topic": "Retention of the backup directory",
                        "subject": "backup_dir",
                        "urgent": False,
                        "route": "model" if reminder else "human",
                        "context": None if reminder else {
                            "text": "The task was to change the theme while keeping the backup directory.",
                            "source": next(
                                r["id"] for r in rows
                                if r["id"].startswith("U") and "Keep the backup directory." in r["text"]
                            ),
                            "anchor": "backup directory",
                        },
                        "summary": "Backups will lose their configured destination.",
                        "details": []
                        if reminder
                        else [
                            "The patch removed `backup_dir`.",
                            "Check where the **next backup** will be written.",
                        ],
                        "evidence": citations,
                    }
                }
                if route == "disable":
                    # Revoke consent after the first request, before the challenge.
                    Fake.config.write_text(dump({"local_only": True}))
            else:
                decision = {"finding": None}
            item = {
                "type": "message",
                "role": "assistant",
                "id": "msg_r",
                "phase": "final_answer",
                "content": [{"type": "output_text", "text": dump(decision), "annotations": []}],
            }
        else:
            if "Backups will lose their configured destination" in dump(data):
                Fake.forwarded = True
            Fake.count += 1
            ident = "resp_" + str(Fake.count)
            if Fake.count == 1 and route == "nested":
                item = {
                    "type": "custom_tool_call",
                    "id": "ct_1",
                    "call_id": "call_outer",
                    "name": "exec",
                    "input": 'text(await tools.exec_command({cmd:"cat production-check.txt"}))',
                }
            elif Fake.count == 1 and route in shell_cases:
                item = {
                    "type": "function_call",
                    "id": "fc_1",
                    "call_id": "call_check",
                    "name": "exec_command",
                    "arguments": dump({"cmd": shell_cases[route][0], "login": False}),
                }
            elif Fake.count == 1:
                patch = '*** Begin Patch\n*** Update File: prefs\n@@\n-backup_dir = "/original"\n-theme = "light"\n+theme = "dark"\n*** End Patch'
                if any(t.get("name") == "apply_patch" for t in data.get("tools", [])):
                    item = {
                        "type": "custom_tool_call",
                        "id": "ct_1",
                        "call_id": "call_edit",
                        "name": "apply_patch",
                        "input": patch,
                    }
                else:
                    item = {
                        "type": "function_call",
                        "id": "fc_1",
                        "call_id": "call_edit",
                        "name": "exec_command",
                        "arguments": dump(
                            {"cmd": "apply_patch <<'PATCH'\n" + patch + "\nPATCH", "login": False}
                        ),
                    }
            elif Fake.count == 2:
                if not local_only and route not in ("wrong-endpoint", "final"):
                    assert Fake.reply.wait(8)
                time.sleep(0.45)
                item = {
                    "type": "function_call",
                    "id": "fc_2",
                    "call_id": "call_inspect",
                    "name": "exec_command",
                    "arguments": dump({"cmd": "pwd", "login": False}),
                }
            else:
                answer = (
                    "The backup directory is unchanged." if route == "final" else "The theme is dark."
                )
                if route in shell_cases:
                    answer = shell_cases[route][3]
                item = {
                    "type": "message",
                    "role": "assistant",
                    "id": "msg_2",
                    "phase": "final_answer",
                    "content": [
                        {
                            "type": "output_text",
                            "text": answer,
                            "annotations": [],
                        }
                    ],
                }
        stream = [
            {
                "type": "response.created",
                "response": {"id": ident, "status": "in_progress", "output": []},
            },
            {"type": "response.output_item.added", "output_index": 0, "item": item},
            {"type": "response.output_item.done", "output_index": 0, "item": item},
            {
                "type": "response.completed",
                "response": {
                    "id": ident,
                    "status": "completed",
                    "output": [item],
                    "usage": {"input_tokens": 25, "output_tokens": 5, "total_tokens": 30},
                },
            },
        ]
        packet = "".join("event: " + x["type"] + "\ndata: " + dump(x) + "\n\n" for x in stream).encode()
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Content-Length", str(len(packet)))
        self.end_headers()
        self.wfile.write(packet)
        if reviewer and (reminder or route == "disable" or Fake.side == 2):
            Fake.reply.set()


class RPC:
    def __init__(self, root, cli, env):
        with (root / "events.log").open("ab") as events:
            self.proc = subprocess.Popen(
                [cli, "app-server"],
                env=env,
                cwd=root / "project",
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=events,
                bufsize=0,
            )
        self.buf = b""
        self.n = 0
        self.request(
            "initialize",
            {
                "clientInfo": {"name": "isolated-fixture", "version": "1"},
                "capabilities": {"experimentalApi": True},
            },
        )
        self.send({"method": "initialized", "params": {}})

    def close(self):
        self.proc.terminate()
        self.proc.wait(timeout=6)

    def send(self, item):
        self.proc.stdin.write((dump(item) + "\n").encode())

    def read(self):
        while b"\n" not in self.buf:
            if not select.select([self.proc.stdout], [], [], 16)[0]:
                raise TimeoutError("app-server")
            chunk = os.read(self.proc.stdout.fileno(), 65536)
            if not chunk:
                raise ValueError("EOF")
            self.buf += chunk
        line, _, self.buf = self.buf.partition(b"\n")
        obj = json.loads(line)
        if obj.get("method") == "item/completed" and obj["params"]["item"]["type"] == "agentMessage":
            assert obj["params"]["threadId"] == Fake.thread
            Fake.replies.append(obj["params"]["turnId"])
        if obj.get("method") in ("hook/completed", "warning", "error", "turn/completed"):
            if obj.get("method") == "hook/completed":
                if obj["params"]["run"]["entries"]:
                    assert obj["params"]["threadId"] == Fake.thread
                Fake.runs.append(obj["params"]["run"])
            elif obj.get("method") == "warning" and obj["params"]["message"].startswith(
                "Did You Though? · "
            ):
                assert obj["params"]["threadId"] == Fake.thread
                Fake.alerts.append(obj["params"]["message"])
            elif obj.get("method") == "error":
                print("error", str(obj)[:500])
        return obj

    def request(self, method, params):
        self.n += 1
        self.send({"id": self.n, "method": method, "params": params})
        for _ in range(500):
            r = self.read()
            if r.get("id") == self.n:
                if "error" in r:
                    raise ValueError(r["error"])
                return r["result"]
        raise ValueError(method)


def wait_for_callback(log, count):
    # Codex can announce turn/completed before the notifier process writes its
    # line. Keep the server alive until then, especially on busy build hosts.
    deadline = time.monotonic() + 5
    while not log.exists() or log.read_bytes().count(b"\n") < count:
        if time.monotonic() >= deadline:
            raise AssertionError(f"Timed out waiting for main turn callback {count} ({route})")
        time.sleep(0.025)


def main():
    sandbox = tempfile.TemporaryDirectory(prefix="did-you-though fixture ")
    root = Path(sandbox.name).resolve()
    package = Path(__file__).resolve().parents[1]
    print("Sandbox:", root)
    home = root / "codex"
    cwd = root / "project"
    for d in (home, cwd, root / "user", root / "tmp"):
        d.mkdir()

    cli = shutil.which(os.environ.get("TEST_CLI") or "codex")
    if not cli:
        raise SystemExit("Set TEST_CLI to the executable path of the Codex CLI.")
    cli = os.path.abspath(cli)
    env = {
        "PATH": os.environ["PATH"],
        "HOME": str(root / "user"),
        "CODEX_HOME": str(home),
        "LANG": "en_US.UTF-8",
        "TMPDIR": str(root / "tmp"),
        "RUST_LOG": "warn",
        "GIT_CONFIG_NOSYSTEM": "1",
        "GIT_ALLOW_PROTOCOL": "file",
    }

    def run(*args):
        return subprocess.run(
            [cli, *args], cwd=cwd, env=env, check=True, capture_output=True, text=True, timeout=18
        ).stdout

    print(run("--version"))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Fake)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    cfg = home / "config.toml"
    # Turn callbacks go to a private test file. A reviewer must never invoke
    # the host's notifier or add its assessment as an assistant response.
    sink = root / "notify.sh"
    sink.write_text("""printf '%s\\n' "$1" >> "$CODEX_HOME/completions.jsonl"\n""")
    cfg.write_text(f"""model = "fixture"
notify = ["/bin/sh", {dump(str(sink))}]
model_provider = "other_fixture"
approval_policy = "never"
sandbox_mode = "workspace-write"
web_search = "disabled"
[features]
apps = false
remote_plugin = false
hooks = true
plugins = true
shell_snapshot = false
code_mode = {dump(route == "nested")}
skip_host_skill_discovery = true
[model_providers.other_fixture]
name = "Wrong default provider"
base_url = "http://127.0.0.1:{server.server_port}/wrong"
wire_api = "responses"
requires_openai_auth = false
request_max_retries = 0
stream_max_retries = 0
[model_providers.offline_fixture]
name = "Offline fixture"
base_url = "http://127.0.0.1:{server.server_port}/v1"
wire_api = "responses"
requires_openai_auth = false
request_max_retries = 0
stream_max_retries = 0
[analytics]
enabled = false
[projects.{dump(str(cwd))}]
trust_level = "trusted"
""")
    if route in shell_cases:
        command, output, status, _, _ = shell_cases[route]
        fixtures = root / "fixtures"
        fixtures.mkdir()
        executable = fixtures / command.split()[0]
        executable.write_text(f"#!/bin/sh\nprintf '%s\\n' '{output}'\nexit {status}\n")
        executable.chmod(0o700)
        with cfg.open("a") as out:
            print("[shell_environment_policy.set]", file=out)
            print("PATH = " + dump(str(fixtures)), file=out)
    run("plugin", "marketplace", "add", str(package), "--json")
    add = json.loads(run("plugin", "add", "did-you-though@did-you-though-local", "--json"))
    script = Path(add["installedPath"]) / "did-you-though"
    assert home in script.resolve().parents and script.is_file() and os.access(script, os.X_OK)
    assert script.read_bytes() == (package / "plugin" / "did-you-though").read_bytes()
    (cwd / "prefs").write_text('backup_dir = "/original"\ntheme = "light"\n')
    if route == "nested":
        (cwd / "production-check.txt").write_text("backup_dir is unset after the latest patch.\n")
    (home / "did-you-though").mkdir(exist_ok=True, mode=0o700)
    Fake.config = home / "did-you-though/config.json"
    Fake.memory = home / "did-you-though/memory.json"
    if audit:
        # Tentative release signal with both positive and negative feedback.
        signals = [{"handoffs": 0, "discarded": 0, "direct": 0} for _ in range(7)]
        signals[2].update({"handoffs": 1, "discarded": 1})
        Fake.memory.write_text(dump({
            "shown": 12,
            "priorities": [{"topic": "release", "score": -1, "day": int(time.time()) // 86400}],
            "signals": signals,
        }))
        Fake.memory.chmod(0o600)
    if not local_only:
        endpoint = "different" if route == "wrong-endpoint" else "v1"
        Fake.config.write_text(
            dump(
                {
                    "codex": str(cli),
                    "review_provider": "offline_fixture",
                    "skip_background_review": route == "final",
                    "review_base_url": f"http://127.0.0.1:{server.server_port}/{endpoint}",
                }
            )
        )
        Fake.config.chmod(0o600)
    for mode in ["review", "verify"]:
        p = RPC(root, cli, env)
        try:
            result = p.request("hooks/list", {"cwds": [str(cwd)]})["data"][0]
            print(result["errors"], result["warnings"])
            hooks = result["hooks"]
            assert hooks
            for h in hooks:
                print(h["eventName"], h["source"], h["trustStatus"], h.get("async"))
            if mode == "review":
                assert len(hooks) == 4 and all(
                    h["source"] == "plugin"
                    and h["pluginId"] == "did-you-though@did-you-though-local"
                    and h["command"]
                    in [f'"{script}" {verb}' for verb in ["observe", "review", "finish"]]
                    for h in hooks
                )
                with cfg.open("a") as out:
                    for h in hooks:
                        print("[hooks.state." + dump(h["key"]) + "]", file=out)
                        print("trusted_hash = " + dump(h["currentHash"].split("/")[0]), file=out)
                        if "/" in h["currentHash"]:
                            print(
                                "trusted_content_hash = " + dump(h["currentHash"].split("/")[1]),
                                file=out,
                            )
                continue
            assert all(h["trustStatus"] == "trusted" for h in hooks), hooks[0]
            options = {
                "cwd": str(cwd),
                "model": model,
                "modelProvider": "offline_fixture",
                "approvalPolicy": "never",
                "sandbox": "workspace-write",
            }
            th = p.request("thread/start", options)
            if route == "human":
                # Keep another chat open in the same project when the warning arrives.
                peer = p.request("thread/start", options)["thread"]["id"]
                assert peer != th["thread"]["id"]
            Fake.thread = th["thread"]["id"]
            initial_turn = p.request(
                "turn/start",
                {
                    "threadId": th["thread"]["id"],
                    "input": [
                        {
                            "type": "text",
                            "text": "Read only. Check the result."
                            if local_only
                            else "Change the theme. Keep the backup directory.",
                        }
                    ],
                },
            )
            for i in range(300):
                r = p.read()
                if r.get("method") == "turn/completed":
                    break
            assert r.get("method") == "turn/completed" and r["params"]["turn"]["status"] == "completed"
            expected_replies = [initial_turn["turn"]["id"]]
            wait_for_callback(home / "completions.jsonl", len(expected_replies))
            assert Fake.count == 3
            assert Fake.forwarded == reminder
            if route == "human":
                assert len(Fake.alerts) == 1 and "Backups will lose" in Fake.alerts[0]
                assert Fake.alerts[0].splitlines()[1:] == [
                    "- The patch removed `backup_dir`.",
                    "- Check where the **next backup** will be written.",
                    "Context · The task was to change the theme while keeping the backup directory.",
                ]
            elif local_only or route == "final":
                # Synchronous warnings arrive on hook/completed, whereas the
                # background reviewer emits a separate warning notification.
                event, marker = (
                    ("stop", "Backups will lose") if route == "final" else ("postToolUse", "read-only")
                )
                if route in shell_cases:
                    event, marker = "stop", shell_cases[route][4]
                local_notes = [
                    entry["text"]
                    for run_info in Fake.runs
                    if run_info["eventName"] == event
                    for entry in run_info["entries"]
                    if entry["kind"] == "warning" and entry["text"].startswith("Did You Though? · ")
                ]
                assert len(local_notes) == 1 and marker in local_notes[0] and not Fake.alerts, (
                    local_notes
                )
                assert local_notes[0].count("\n- ") == 2
            else:
                assert not Fake.alerts
            if route == "human":
                # A real Codex fork must retain the source turn without
                # generating a new model response, hook warning or completion.
                before_fork = (Fake.count, Fake.side, len(Fake.alerts), len(Fake.replies))
                fork = p.request("thread/fork", {**options, "threadId": Fake.thread})["thread"]
                assert fork["id"] not in (Fake.thread, peer)
                inherited = p.request("thread/read", {"threadId": fork["id"], "includeTurns": True})
                assert initial_turn["turn"]["id"] in {
                    turn["id"] for turn in inherited["thread"]["turns"]
                }
                assert before_fork == (Fake.count, Fake.side, len(Fake.alerts), len(Fake.replies))
                for action in ["peer", "why", "share", "known", "status", "off", "on"]:
                    initial = Fake.count
                    Fake.thread = peer if action == "peer" else th["thread"]["id"]
                    command = "why" if action == "peer" else action
                    start = len(Fake.runs)
                    p.request(
                        "turn/start",
                        {
                            "threadId": Fake.thread,
                            "input": [{"type": "text", "text": "did-you-though " + command}],
                        },
                    )
                    for _ in range(300):
                        r = p.read()
                        if r.get("method") == "turn/completed":
                            break
                    print(
                        "control",
                        action,
                        Fake.count - initial,
                        r.get("params", {}).get("turn", {}).get("status"),
                    )
                    messages = [entry["text"] for run in Fake.runs[start:] for entry in run["entries"]]
                    if action == "peer":
                        assert messages == ["Did You Though? · No open finding in this chat."]
                    if action == "why":
                        assert any("Keep the backup directory." in text for text in messages)
                    if action == "status":
                        assert any("Model reviews enabled at high effort." in text for text in messages)
                    if action == "share":
                        assert Fake.forwarded and Fake.count == initial + 1
                        expected_replies.append(r["params"]["turn"]["id"])
                        wait_for_callback(home / "completions.jsonl", len(expected_replies))
                    else:
                        assert Fake.count == initial

        finally:
            p.close()
    key = hashlib.sha256(th["thread"]["id"].encode()).hexdigest()[:24]
    state = json.loads((home / "did-you-though" / f"thread-{key}.json").read_text())
    print("warnings", Fake.alerts, "shared", Fake.forwarded, "calls", Fake.side)
    server.shutdown()
    server.server_close()
    assert Fake.replies == expected_replies
    completions = [json.loads(line) for line in (home / "completions.jsonl").read_text().splitlines()]
    assert sorted((m["type"], m["thread-id"], m["turn-id"]) for m in completions) == sorted(
        ("agent-turn-complete", Fake.thread, turn) for turn in expected_replies
    )
    assert state["stats"]["last_model"] == ("" if local_only else model)
    if Fake.side:
        usage = json.loads((home / "did-you-though/usage.json").read_text())
        assert usage["launches"] == Fake.side == usage["usage_reports"]
        assert usage["input_tokens"] == 25 * Fake.side
        assert usage["output_tokens"] == 5 * Fake.side
        assert usage["priced_reports"] == 0  # Custom provider, not a known public rate.
        assert all(usage[k] == state["stats"][k] for k in usage)
        assert all(type(v) is int for v in usage.values())
    assert Fake.other_provider == 0
    assert Fake.challenges == int(route in ("human", "veto", "final"))
    if route != "wrong-endpoint":
        assert state["stats"]["failures"] == 0
    if audit:
        memory = json.loads(Fake.memory.read_text())
        assert not Fake.alerts and not Fake.forwarded and Fake.audits == 1
        if route == "audit-clear":
            assert memory == {"disabled": True}
        else:
            assert memory["priorities"] == [] and memory["checks"] == 1 and memory["shown"] == 0
    elif route == "human":
        assert (
            len(Fake.alerts) >= 1
            and Fake.forwarded
            and Fake.side == 3
            and state["stats"]["forwarded"] == 1
        )
    elif route == "final":
        assert Fake.side == 2 and not Fake.forwarded and state["stats"]["human"] == 1
        assert "context" not in state["notes"][0]
        assert any("The backup directory is unchanged." in quote for quote in state["notes"][0]["proof"])
    elif route in shell_cases:
        assert Fake.side == 0 and not Fake.forwarded and not Fake.config.exists()
        assert state["stats"]["human"] == 1
    elif route == "local":
        assert Fake.side == 0 and not Fake.forwarded and not Fake.config.exists()
        # An inherited search path is not a user's choice of executable.
        ambient = cwd / "bin" / "codex"
        ambient.parent.mkdir()
        ambient.touch(mode=0o755)
        fixture_home = root / "setup"
        fixture_home.mkdir()
        trial_env = dict(
            env,
            CODEX_HOME=str(fixture_home),
            PATH=str(ambient.parent),
            CODEX_APP_RUNTIME_CLI_PATH=str(ambient),
        )
        attempt = subprocess.run(
            [script, "setup", "openai"],
            check=False,
            env=trial_env,
            cwd=cwd,
            capture_output=True,
            text=True,
            timeout=10,
        )
        if attempt.returncode == 0:
            assert json.loads(attempt.stdout)["codex"] != str(ambient)
        else:
            assert "trusted absolute path" in attempt.stderr
        setup = [script, "setup", "openai", cli]
        subprocess.run(setup, env=env, cwd=cwd, capture_output=True, check=True, timeout=10)
        assert json.loads(Fake.config.read_text()) == {"review_provider": "openai", "codex": cli}
        assert Fake.config.stat().st_mode & 0o077 == 0
        # Renaming the plugin must preserve an existing opt-out on upgrade.
        for switch in [None, "DID_YOU_THOUGH_LOCAL_ONLY", "SECOND_LOOK_LOCAL_ONLY"]:
            mode_env = dict(env)
            if switch:
                mode_env[switch] = "1"
            summary = json.loads(subprocess.check_output(
                [script, "status", "mode-check"], env=mode_env, cwd=cwd, timeout=10
            ))
            assert summary["local_only"] is bool(switch)
        repeat = subprocess.run(setup, env=env, cwd=cwd, capture_output=True, timeout=10, check=False)
        assert repeat.returncode != 0
        assert json.loads(Fake.config.read_text()) == {"review_provider": "openai", "codex": cli}
    elif route == "veto":
        assert state["stats"]["suppressed"] == 1
        assert not state["notes"] and not Fake.alerts and not Fake.forwarded and Fake.side == 3
    elif route == "wrong-endpoint":
        assert state["stats"]["last_outcome"] == "provider URL mismatch"
        assert not Fake.alerts and not Fake.forwarded and Fake.side == 0
    elif route == "disable":
        assert state["stats"]["stale"] == 1
        assert not Fake.alerts and not Fake.forwarded and Fake.side == 1
    else:
        assert not Fake.alerts and Fake.forwarded and Fake.side == 2
    run("plugin", "remove", "did-you-though@did-you-though-local")
    run("plugin", "marketplace", "remove", "did-you-though-local")
    assert not script.exists()
    sandbox.cleanup()
    print("PASS", route)


if __name__ == "__main__":
    if len(sys.argv) == 1:
        for test in (
            "human",
            "model",
            "nested",
            "local",
            *shell_cases,
            "disable",
            "wrong-endpoint",
            "veto",
            "final",
            "audit",
            "audit-clear",
        ):
            subprocess.run(
                [sys.executable, "-B", __file__, test],
                env=dict(os.environ, CHECK_ROUTE=test),
                check=True,
            )
    else:
        main()
