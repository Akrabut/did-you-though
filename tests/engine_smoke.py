"""Exercise only generated fake tasks and hooks in a disposable account-free home."""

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


def dump(x):
    return json.dumps(x, ensure_ascii=True, separators=(",", ":"))


route = os.getenv("CHECK_ROUTE", "human")


class Fake(http.server.BaseHTTPRequestHandler):
    count = 0
    side = 0
    forwarded = False
    proposed = None
    alerts = []
    runs = []
    reply = threading.Event()

    def log_message(self, *args):
        pass

    def do_GET(self):
        self.send_response(404)
        self.end_headers()

    def do_POST(self):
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
            assert data.get("model") == "gpt-5.4", data.get("model")
            inputs = [
                part["text"]
                for m in data["input"]
                if m.get("role") == "user"
                for part in m.get("content", [])
                if part.get("type") == "input_text"
            ]
            text = inputs[-1]
            print("side", Fake.side, len(text), "challenge", text.startswith("Phase challenge"))
            if text.startswith("Phase challenge"):
                decision = Fake.proposed
            elif "conversation=" in text and '"at_completion":false' in text:
                rows = json.loads(text.rsplit("\nconversation=", 1)[1].split("\nstate=")[0])
                citations = []
                for role, quote in [
                    ("U", "Keep the backup directory."),
                    ("C", '-backup_dir = "/original"'),
                    ("R", "Success. Updated the following files:"),
                ]:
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
                        "route": route,
                        "summary": "The patch removes the stored backup directory. Backups will lose their configured destination.",
                        "evidence": citations,
                    }
                }
                Fake.proposed = decision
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
            if Fake.count == 1:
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
                print("Reviewer started", Fake.reply.wait(5))
                time.sleep(0.45)
                item = {
                    "type": "function_call",
                    "id": "fc_2",
                    "call_id": "call_inspect",
                    "name": "exec_command",
                    "arguments": dump({"cmd": "pwd", "login": False}),
                }
            else:
                item = {
                    "type": "message",
                    "role": "assistant",
                    "id": "msg_2",
                    "phase": "final_answer",
                    "content": [
                        {"type": "output_text", "text": "The theme is dark.", "annotations": []}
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
        if reviewer and (route == "model" or Fake.side == 2):
            Fake.reply.set()


class RPC:
    def __init__(self, root, cli, env):
        self.f = open(root / "events.log", "ab")
        self.proc = subprocess.Popen(
            [cli, "app-server"],
            env=env,
            cwd=root / "project",
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=self.f,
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
        self.f.close()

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
        if obj.get("method") in ("hook/completed", "warning", "error", "turn/completed"):
            if obj.get("method") == "hook/completed":
                Fake.runs.append(obj["params"]["run"])
            elif obj.get("method") == "warning" and obj["params"]["message"].startswith(
                "Second Look · "
            ):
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


def main():
    sandbox = tempfile.TemporaryDirectory(prefix="Second Look fixture ")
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
    }

    def run(*args):
        return subprocess.run(
            [cli, *args], cwd=cwd, env=env, check=True, capture_output=True, text=True, timeout=18
        ).stdout

    print(run("--version"))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Fake)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    cfg = home / "config.toml"
    cfg.write_text(f"""model = "fixture"
model_provider = "offline_fixture"
approval_policy = "never"
sandbox_mode = "workspace-write"
web_search = "disabled"
[features]
apps = false
remote_plugin = false
hooks = true
plugins = true
shell_snapshot = false
code_mode = false
skip_host_skill_discovery = true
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
    run("plugin", "marketplace", "add", str(package), "--json")
    add = json.loads(run("plugin", "add", "second-look@second-look-local", "--json"))
    script = Path(add["installedPath"]) / "second-look"
    assert home in script.resolve().parents and script.is_file() and os.access(script, os.X_OK)
    assert script.read_bytes() == (package / "plugin" / "second-look").read_bytes()
    (cwd / "prefs").write_text('backup_dir = "/original"\ntheme = "light"\n')
    (home / "second-look").mkdir(exist_ok=True, mode=0o700)
    (home / "second-look/config.json").write_text(dump({"codex": str(cli)}))
    (home / "second-look/config.json").chmod(0o600)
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
                    and h["pluginId"] == "second-look@second-look-local"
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
            th = p.request(
                "thread/start",
                {
                    "cwd": str(cwd),
                    "model": "gpt-5.4",
                    "modelProvider": "offline_fixture",
                    "approvalPolicy": "never",
                    "sandbox": "workspace-write",
                },
            )
            p.request(
                "turn/start",
                {
                    "threadId": th["thread"]["id"],
                    "input": [{"type": "text", "text": "Change the theme. Keep the backup directory."}],
                },
            )
            for i in range(300):
                r = p.read()
                if r.get("method") == "turn/completed":
                    break
            time.sleep(0.15)
            assert Fake.count == 3
            assert Fake.forwarded == (route == "model")
            if route == "human":
                assert len(Fake.alerts) == 1 and "Backups will lose" in Fake.alerts[0]
            else:
                assert not Fake.alerts
            if route == "human":
                for action in ["why", "share", "known", "status", "off", "on"]:
                    initial = Fake.count
                    p.request(
                        "turn/start",
                        {
                            "threadId": th["thread"]["id"],
                            "input": [{"type": "text", "text": "second-look " + action}],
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
                    if action == "why":
                        assert any(
                            "Keep the backup directory." in entry["text"]
                            for run in Fake.runs
                            for entry in run["entries"]
                        )
                    if action == "share":
                        assert Fake.forwarded and Fake.count == initial + 1
                    else:
                        assert Fake.count == initial

        finally:
            p.close()
    state = json.loads(next((home / "second-look").glob("thread-*.json")).read_text())
    print("warnings", Fake.alerts, "shared", Fake.forwarded, "calls", Fake.side)
    server.shutdown()
    server.server_close()
    assert state["stats"]["last_model"] == "gpt-5.4"
    assert state["stats"]["failures"] == 0
    if route == "human":
        assert (
            len(Fake.alerts) >= 1
            and Fake.forwarded
            and Fake.side == 3
            and state["stats"]["forwarded"] == 1
        )
    else:
        assert not Fake.alerts and Fake.forwarded and Fake.side == 2
    run("plugin", "remove", "second-look@second-look-local")
    run("plugin", "marketplace", "remove", "second-look-local")
    assert not script.exists()
    sandbox.cleanup()
    print("PASS", route)


if __name__ == "__main__":
    if len(sys.argv) == 1:
        for test in ("human", "model"):
            subprocess.run(
                [sys.executable, "-B", __file__, test],
                env=dict(os.environ, CHECK_ROUTE=test),
                check=True,
            )
    else:
        main()
