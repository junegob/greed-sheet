#!/usr/bin/env python3
"""Serves web/ on http://localhost:8000 for development.

Like the real server, it fetches gear sets from xivgear once and keeps them (in .cache/, delete it to refresh).
"""
import functools, http.server, pathlib, re, urllib.error, urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
CACHE = ROOT / ".cache"
SHEET = re.compile(r"/xivgear/(?:bis/((?:[\w+-][\w.+-]*/){1,3}[\w+-][\w.+-]*\.json)|sl/([0-9a-f-]{36}))")


class Handler(http.server.SimpleHTTPRequestHandler):
    def do_GET(self):
        match = SHEET.fullmatch(self.path)
        if not match:
            return super().do_GET()
        bis, link = match.groups()
        file = CACHE / (bis or link).replace("/", "_")
        if not file.exists():
            url = f"https://staticbis.xivgear.app/{bis}" if bis else f"https://api.xivgear.app/shortlink/{link}"
            try:
                with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "greed-sheet-dev"}), timeout=15) as r:
                    data = r.read()
            except urllib.error.HTTPError as e:
                if e.code != 404:
                    return self.send_error(502)
                data = b""
            except OSError:
                return self.send_error(502)
            CACHE.mkdir(exist_ok=True)
            file.write_bytes(data)
        data = file.read_bytes()
        self.send_response(200 if data else 404)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


if __name__ == "__main__":
    print("http://localhost:8000")
    http.server.ThreadingHTTPServer(("127.0.0.1", 8000), functools.partial(Handler, directory=ROOT / "web")).serve_forever()
