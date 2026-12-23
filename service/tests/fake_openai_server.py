"""An HTTP stand-in for OpenAI's Responses API, on this machine. It answers with invented replies and keeps what it was
sent."""

import http.client
import json
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from time import sleep


class FakeOpenAI:
    def __init__(self, port):
        self.port = port
        self.replies = []
        self.requests = []

    def connect(self, seconds):
        return http.client.HTTPConnection("127.0.0.1", self.port, timeout=seconds)


@contextmanager
def fake_openai():
    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, *_args):
            pass

        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            fake.requests.append({"path": self.path, "headers": dict(self.headers), "body": body})
            reply = fake.replies.pop(0)
            sleep(reply.get("delay", 0))
            data = reply["raw"] if "raw" in reply else json.dumps(reply.get("body", {})).encode()
            try:
                self.send_response(reply.get("status", 200))
                chunked = reply.get("chunked", False)
                self.send_header(*(("Transfer-Encoding", "chunked") if chunked else ("Content-Length", str(len(data)))))
                if reply.get("close"):
                    self.send_header("Connection", "close")
                self.end_headers()
                for start in range(0, len(data), size := reply.get("piece", len(data) or 1)):
                    piece = data[start : start + size]
                    self.wfile.write(b"%x\r\n%b\r\n" % (len(piece), piece) if chunked else piece)
                    sleep(reply.get("pause", 0))
                if chunked:
                    self.wfile.write(b"0\r\n\r\n")
            except BrokenPipeError, ConnectionResetError:
                pass

    # Its threads are daemons, so closing it never waits for a request left open.
    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        fake = FakeOpenAI(server.server_port)
        Thread(target=server.serve_forever, args=(0.01,), daemon=True).start()
        yield fake
        server.shutdown()
