"""Small HTTP stand-in for llama-server. Run as a child process on invented input."""

import json
import os
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from time import monotonic, sleep

scenario_path, record_path, *args = sys.argv[1:]
scenario = json.loads(Path(scenario_path).read_text())
key = os.environ.get("LLAMA_API_KEY")


def record(**event):
    with Path(record_path).open("a") as log:
        log.write(json.dumps(event) + "\n")


record(
    argv=args,
    has_key=bool(key),
    pid=os.getpid(),
    llama_env=sorted(name for name in os.environ if name.startswith("LLAMA_")),
)
if scenario.get("exit"):
    print("Could not load pretend model.", flush=True)
    sys.exit(1)

ready_at = monotonic() + scenario.get("loading", 0)
replies = iter(scenario.get("replies", []))


class Handler(BaseHTTPRequestHandler):
    def send_json(self, status, body):
        data = json.dumps(body).encode()
        try:
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
        except BrokenPipeError, ConnectionResetError:
            pass

    def log_message(self, *_args):
        pass

    def do_GET(self):
        ready = monotonic() >= ready_at
        status = 200 if ready else 503
        record(path=self.path, headers=dict(self.headers), body=None, status=status)
        self.send_json(status, {"status": "ok"} if ready else {"error": {"message": "Loading model"}})

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        record(path=self.path, headers=dict(self.headers), body=body)
        if not key or self.headers.get("Authorization") != f"Bearer {key}":
            self.send_json(401, {})
            return
        reply = next(replies, {})
        if reply.get("drop"):
            # Its reason, then where it was, as in a real crash.
            print("Lost the pretend reply.", *(f"{number} pretend frame" for number in range(20)), sep="\n", flush=True)
            return  # The connection closes without an answer, as when the server fails mid-reply.
        sleep(reply.get("delay", 0))
        self.send_json(reply.get("status", 200), reply.get("body", {}))


with ThreadingHTTPServer((args[args.index("--host") + 1], int(args[args.index("--port") + 1])), Handler) as server:
    server.serve_forever()
