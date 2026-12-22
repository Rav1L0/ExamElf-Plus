#!/usr/bin/env python3
"""Локальный HTTP-сервер для раздачи ZPK (для Zepp zpkd1:// обычно нужен HTTPS-туннель/хостинг)."""
import http.server
import os
import socket
import sys

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
DEFAULT_ZPK = os.path.normpath(os.path.join(SCRIPT_DIR, "..", "release", "ExamElfPlus-watch-v1.0.0.zpk"))

PORT = int(os.environ.get("PORT", "38787"))
ZPK_PATH = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else DEFAULT_ZPK)
ZPK_NAME = os.path.basename(ZPK_PATH)


def get_lan_ip():
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        return "127.0.0.1"


class Handler(http.server.SimpleHTTPRequestHandler):
    def _send_zpk(self, send_body=True):
        with open(ZPK_PATH, "rb") as f:
            data = f.read()
        self.send_response(200)
        self.send_header("Content-Type", "application/zip")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        if send_body:
            self.wfile.write(data)
            print(f"[OK] Отдан {ZPK_NAME} ({len(data)} байт) -> {self.client_address[0]}", flush=True)

    def do_HEAD(self):
        if self.path == f"/{ZPK_NAME}":
            self._send_zpk(send_body=False)
            return
        self.send_error(404)

    def do_GET(self):
        if self.path == f"/{ZPK_NAME}":
            self._send_zpk(send_body=True)
            return
        if self.path in ("/", "/index.html"):
            ip = get_lan_ip()
            qr_url = f"zpkd1://{ip}:{PORT}/{ZPK_NAME}"
            html = f"""<!doctype html><html lang="ru"><meta charset="utf-8">
<title>ExamElf+ Watch Installer</title>
<body style="font-family:sans-serif;max-width:600px;margin:40px auto;padding:0 16px">
<h2>ExamElf+ для часов</h2>
<p>Примечание: современные версии Zepp при сканировании <code>zpkd1://</code> требуют HTTPS.
Проще всего скачать <code>.zpk</code> из GitHub Releases и сформировать QR с <code>zpkd1://github.com/...</code>.</p>
<p>Локальная ссылка: <code>{qr_url}</code></p>
<p><a href="/{ZPK_NAME}">Скачать {ZPK_NAME}</a></p>
</body></html>"""
            body = html.encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        self.send_error(404)

    def log_message(self, fmt, *args):
        print(f"[HTTP] {self.client_address[0]} - {fmt % args}", flush=True)


if __name__ == "__main__":
    if not os.path.isfile(ZPK_PATH):
        print(f"Файл не найден: {ZPK_PATH}", file=sys.stderr)
        sys.exit(1)
    ip = get_lan_ip()
    print(f"Сервер запущен: http://{ip}:{PORT}/")
    print(f"Файл: {ZPK_PATH}")
    print(f"Ссылка (HTTP): zpkd1://{ip}:{PORT}/{ZPK_NAME}")
    print("Нажми Ctrl+C для остановки.")
    http.server.ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()
