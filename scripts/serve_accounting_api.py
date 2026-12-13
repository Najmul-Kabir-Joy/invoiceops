"""Serves the bundled accounting API for `npm start` (scripts/start.mjs).

accounting_api.py is used unchanged: this imports it and serves its own Handler class, on
127.0.0.1 only (its own main() listens on every network interface; security sanity test S7).

    python3 scripts/serve_accounting_api.py [port]     (default: the module's PORT, 8080)

Exit codes when the port cannot be opened, so the start script can say why (Lead QA A1):
3 = the port is already in use by another program; 4 = permission to open it was refused;
5 = any other error opening it. Ctrl+C or SIGTERM stops it quietly with one line (Lead QA A2).
"""

import errno
import os
import signal
import sys
from http.server import ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import accounting_api as api  # noqa: E402  (the path is set first)

PORT_IN_USE, PERMISSION_REFUSED, OTHER_ERROR = 3, 4, 5


def stop(*_):
    raise KeyboardInterrupt


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else api.PORT
    try:
        server = ThreadingHTTPServer(("127.0.0.1", port), api.Handler)
    except OSError as error:
        if error.errno == errno.EADDRINUSE:
            sys.exit(PORT_IN_USE)
        if error.errno in (errno.EACCES, errno.EPERM):
            sys.exit(PERMISSION_REFUSED)
        print("Could not open port %d: %s" % (port, error.strerror or error), file=sys.stderr, flush=True)
        sys.exit(OTHER_ERROR)

    signal.signal(signal.SIGTERM, stop)
    print("Mock Accounting API listening on http://127.0.0.1:%d (this computer only)" % port, flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        # A second signal while stopping must not print a traceback either.
        signal.signal(signal.SIGINT, signal.SIG_IGN)
        signal.signal(signal.SIGTERM, signal.SIG_IGN)
        server.server_close()
        print("Accounting API stopped.", flush=True)


if __name__ == "__main__":
    main()
