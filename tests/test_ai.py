"""The AI summary request, checked against a stand-in for Ollama."""
import http.server
import json
import os
import threading

import pytest

from alarmlens.ai import ai_summary, warm_up
from alarmlens.load import load_alarm_log
from alarmlens.metrics import analyze

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


@pytest.fixture
def ollama():
    asked = []

    class Handler(http.server.BaseHTTPRequestHandler):
        def do_POST(self):
            asked.append(json.loads(self.rfile.read(int(self.headers["Content-Length"]))))
            self.send_response(200)
            self.end_headers()
            self.wfile.write(json.dumps({"response": " Fine. ", "done": True}).encode())

        def log_message(self, *args):
            pass

    server = http.server.HTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{server.server_port}", asked
    server.shutdown()


def test_summary_and_warm_up(ollama):
    url, asked = ollama
    a = analyze(load_alarm_log(os.path.join(ROOT, "sample", "alarm_log_sample.csv")))
    assert warm_up(url=url)
    assert ai_summary(a, url=url) == ("Fine.", None)
    load, ask = asked
    assert "prompt" not in load and load["keep_alive"] == ask["keep_alive"]
    assert "Fix chattering alarms first" in ask["prompt"] and ask["options"]["num_predict"] > 0


def test_no_ollama_is_not_a_crash():
    a = analyze(load_alarm_log(os.path.join(ROOT, "sample", "alarm_log_sample.csv")))
    assert not warm_up(url="http://127.0.0.1:9", timeout=2)
    assert "skipped" in ai_summary(a, url="http://127.0.0.1:9", timeout=2)[1]
