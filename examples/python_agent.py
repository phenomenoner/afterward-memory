"""Python ≥ 3.9, standard library only. Two new stdio sessions, one temporary workspace."""

import base64
import hashlib
import json
from contextlib import contextmanager
from itertools import count
from pathlib import Path
import os
import shutil
import subprocess
import tempfile

CLI = Path(__file__).resolve().parents[1] / "afterward.mjs"


@contextmanager
def session(directory):
    path = Path(directory)
    args = ["node", "--disable-warning=ExperimentalWarning", str(CLI), "mcp",
            "--workspace", str(path), "--home", str(path / "data"),
            "--profile", "demo", "--mode", "normal", "--audience", "project"]
    with subprocess.Popen(args, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                          text=True, encoding="utf-8") as child:
        ids = count(1)

        def request(method, params, notification=False):
            envelope = {"jsonrpc": "2.0", "method": method, "params": params}
            if not notification:
                envelope["id"] = next(ids)
            child.stdin.write(json.dumps(envelope, allow_nan=False) + "\n")
            child.stdin.flush()
            if notification:
                return None
            reply = json.loads(child.stdout.readline())
            if reply.get("id") != envelope["id"] or "error" in reply:
                raise RuntimeError(reply.get("error", "Mismatched MCP response"))
            return reply["result"]

        def call(name, **params):
            reply = request("tools/call", {"name": "afterward_" + name, "arguments": params})
            value = reply["structuredContent"]
            if reply["isError"]:
                raise RuntimeError(value["error"]["code"])
            return value

        try:
            request("initialize", {"protocolVersion": "2025-11-25", "capabilities": {},
                                    "clientInfo": {"name": "local-example", "version": "1"}})
            request("notifications/initialized", {}, True)
            yield call
        finally:
            child.stdin.close()
            try:
                child.wait(timeout=8)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()
            if child.returncode:
                raise RuntimeError("Afterward exited with code %s" % child.returncode)


def run():
    root = Path(tempfile.gettempdir()).resolve()
    directory = Path(tempfile.mkdtemp(prefix="afterward-python-", dir=root))
    try:
        raw = bytes([0, 255, 15, 0, 96, 0, 104, 251])
        embedding = {"space": "example-signal.v1", "values": [0.8, 0.2, 0.05]}
        with session(directory) as call:
            saved = call("observe", source="tool", kind="episode", key="audio/window",
                         requires=["local-review"], embedding=embedding, sourceId="window-0001",
                         payload={"format": "bytes", "schema": "pcm8.v1",
                                  "value": base64.b64encode(raw).decode("ascii")})
        with session(directory) as call:
            missing = call("prepare", embedding=embedding, view="refs")
            assert missing["decision"] == "ignore"
            references = call("prepare", embedding=embedding, facts=["local-review"],
                              maxBytes=512, limit=1, view="refs")
            card = references["cards"][0]
            assert card["id"] == saved["id"] and "payload" not in card
            data = call("fetch", id=card["id"], revision=card["revision"])["payload"]
            assert data["format"] == "bytes" and data["schema"] == "pcm8.v1"
            restored = base64.b64decode(data["value"], validate=True)
            assert hashlib.sha256(restored).hexdigest() == data["sha256"]
            assert restored == raw
            print("PASS two fresh MCP sessions, %d binary bytes, SHA-256 verified" % len(restored))
    finally:
        if os.environ.get("AFTERWARD_KEEP_TEST_OUTPUT") != "1":
            if directory.resolve().parent != root or not directory.name.startswith("afterward-python-"):
                raise RuntimeError("Unexpected demo path")
            shutil.rmtree(directory)


if __name__ == "__main__":
    run()
