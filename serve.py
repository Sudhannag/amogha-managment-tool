#!/usr/bin/env python3
import http.server
import socketserver
import os

PORT = 3001
DIR  = os.path.dirname(os.path.abspath(__file__))

class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=DIR, **kwargs)

    def log_message(self, format, *args):
        print(f"  {self.address_string()} — {format % args}")

with socketserver.TCPServer(("", PORT), Handler) as httpd:
    print(f"KitchenOS server running at http://localhost:{PORT}")
    httpd.serve_forever()
