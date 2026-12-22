"""Keep the model server alive only while the service holds its pipe open. Standard library only: it runs in
isolated mode, outside the service's package."""

import os
import select
import signal
import subprocess
import sys


def main() -> int:
    stopping = False

    def stop(_signum, _frame):
        nonlocal stopping
        stopping = True

    signal.signal(signal.SIGTERM, stop)
    fd = sys.stdin.fileno()
    with subprocess.Popen(sys.argv[1:], stdin=subprocess.DEVNULL) as server:
        try:
            while not stopping and server.poll() is None:
                ready, _, _ = select.select([fd], [], [], 0.1)
                if ready and not os.read(fd, 1):
                    break
        finally:
            if server.poll() is None:
                server.terminate()
                try:
                    server.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    server.kill()
                    server.wait()
        return server.returncode


if __name__ == "__main__":
    sys.exit(main())
