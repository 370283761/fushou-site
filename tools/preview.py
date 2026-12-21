"""Build a static night preview in isolation, without the configured live API."""
import argparse
import os
import shutil
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory

from build import ROOT, build


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8123)
    parser.add_argument("--worker-port", type=int, help="Local M2 Worker port with guest access enabled")
    args = parser.parse_args()
    os.environ["FUSHOU_API_BASE"] = f"http://127.0.0.1:{args.worker_port}" if args.worker_port else ""
    os.environ["FUSHOU_WEB_GUEST"] = "true" if args.worker_port else "false"
    with TemporaryDirectory(prefix="fushou-preview-") as folder:
        output = Path(folder)
        build(output)
        shutil.copytree(ROOT / "assets", output / "assets")
        if args.worker_port:
            shutil.copyfile(ROOT / "docs/night-architecture.svg", output / "night-architecture.svg")
        handler = partial(SimpleHTTPRequestHandler, directory=folder)
        with ThreadingHTTPServer(("127.0.0.1", args.port), handler) as server:
            print(f"夜航本地预览 http://127.0.0.1:{server.server_port}/", flush=True)
            try:
                server.serve_forever()
            except KeyboardInterrupt:
                pass


if __name__ == "__main__":
    main()
