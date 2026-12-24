"""Local authenticated HTTPS WebDAV fixture; never connects to external storage."""
import base64
import html
import pathlib
import ssl
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote, urlsplit

root = pathlib.Path(sys.argv[1]).resolve()

class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def target(self):
        if self.headers.get("Authorization") != "Basic " + base64.b64encode(b"test:test").decode():
            self.send_error(401)
            return None
        p = root / unquote(urlsplit(self.path).path).lstrip("/")
        if not p.resolve().is_relative_to(root):
            self.send_error(403)
            return None
        return p

    def do_MKCOL(self):
        p = self.target()
        if p is None: return
        if p.exists(): self.send_error(405); return
        p.mkdir(parents=True)
        self.send_response(201); self.end_headers()

    def do_PUT(self):
        p = self.target()
        if p is None: return
        if p.exists() and self.headers.get("If-None-Match") == "*":
            self.send_error(412); return
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(self.rfile.read(int(self.headers["Content-Length"])))
        self.send_response(201); self.end_headers()

    def do_GET(self):
        p = self.target()
        if p is None: return
        if p.name == "redirect":
            self.send_response(302); self.send_header("Location", "https://example.invalid/leak"); self.end_headers(); return
        if not p.is_file(): self.send_error(404); return
        data = p.read_bytes()
        self.send_response(200); self.send_header("Content-Length", str(len(data))); self.end_headers(); self.wfile.write(data)

    def do_DELETE(self):
        p = self.target()
        if p is None: return
        if not p.exists(): self.send_error(404); return
        if p.is_file(): p.unlink()
        else: self.send_error(403); return
        self.send_response(204); self.end_headers()

    def do_PROPFIND(self):
        p = self.target()
        if p is None: return
        if not p.is_dir(): self.send_error(404); return
        hrefs = [self.path] + [self.path.rstrip("/") + "/" + f.name for f in p.iterdir()]
        xml = '<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">' + ''.join('<d:response><d:href>' + html.escape(href) + '</d:href></d:response>' for href in hrefs) + '</d:multistatus>'
        self.send_response(207); self.send_header("Content-Length", str(len(xml.encode()))); self.end_headers(); self.wfile.write(xml.encode())

server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
ctx.load_cert_chain(sys.argv[2], sys.argv[3])
server.socket = ctx.wrap_socket(server.socket, server_side=True)
print(server.server_port, flush=True)
server.serve_forever()
