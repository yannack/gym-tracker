#!/usr/bin/env python3
"""
Gym Tracker Self-Hosted HTTPS Sync Server (Zero Dependencies, Python 3.10+)
License: AGPL-3.0-or-later

Stores the latest Gym Tracker backup JSON atomically on disk, supports CORS +
Chrome Private Network Access (PNA) preflights, and exposes Prometheus metrics
for backup freshness alerting.
"""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import hmac
import json
import os
from pathlib import Path
import signal
import sys
import threading
import time
from urllib.parse import urlsplit

STATE_FILENAME = "gym-tracker-state.json"
META_FILENAME = "meta.json"


def _atomic_write_text(path: Path, text: str) -> None:
    tmp_path = path.with_suffix(path.suffix + f".tmp.{os.getpid()}.{threading.get_ident()}")
    tmp_path.write_text(text, encoding="utf-8")
    os.replace(tmp_path, path)


class SyncStore:
    def __init__(self, data_dir: Path, token: str, cors_origin: str, max_bytes: int):
        self.data_dir = Path(data_dir)
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.state_path = self.data_dir / STATE_FILENAME
        self.meta_path = self.data_dir / META_FILENAME
        self.token = token
        self.cors_origin = cors_origin
        self.max_bytes = max_bytes
        self.lock = threading.Lock()
        self.requests_total: dict[tuple[str, int], int] = {}
        self.last_success_ts = 0.0
        self.log_count = 0
        self.backup_bytes = 0
        self._load_persisted_meta()

    def _load_persisted_meta(self) -> None:
        if self.meta_path.exists():
            try:
                meta = json.loads(self.meta_path.read_text(encoding="utf-8"))
                self.last_success_ts = float(meta.get("last_success_timestamp", 0.0))
                self.log_count = int(meta.get("log_count", 0))
                self.backup_bytes = int(meta.get("bytes", 0))
                return
            except Exception:
                pass
        if self.state_path.exists():
            try:
                raw = self.state_path.read_bytes()
                parsed = json.loads(raw.decode("utf-8"))
                logs = parsed.get("state", {}).get("logs", [])
                self.last_success_ts = float(self.state_path.stat().st_mtime)
                self.log_count = len(logs) if isinstance(logs, list) else 0
                self.backup_bytes = len(raw)
            except Exception:
                pass

    def verify_bearer(self, auth_header: str | None) -> bool:
        if not self.token or not auth_header:
            return False
        prefix = "Bearer "
        if not auth_header.startswith(prefix):
            return False
        provided = auth_header[len(prefix) :].strip()
        return hmac.compare_digest(provided.encode("utf-8"), self.token.encode("utf-8"))

    def save_backup(self, raw_bytes: bytes) -> dict:
        try:
            payload = json.loads(raw_bytes.decode("utf-8"))
        except Exception as exc:
            raise ValueError(f"Invalid JSON: {exc}") from exc

        if not isinstance(payload, dict) or payload.get("format") != "gym-tracker-backup":
            raise ValueError("Payload must be a gym-tracker-backup JSON object")

        state = payload.get("state")
        if not isinstance(state, dict) or not isinstance(state.get("logs"), list):
            raise ValueError("Backup state.logs must be a list")

        now_ts = time.time()
        pretty = json.dumps(payload, indent=2, ensure_ascii=False) + "\n"
        encoded_len = len(pretty.encode("utf-8"))
        log_count = len(state["logs"])

        meta = {
            "last_success_timestamp": now_ts,
            "log_count": log_count,
            "bytes": encoded_len,
        }

        with self.lock:
            _atomic_write_text(self.state_path, pretty)
            _atomic_write_text(self.meta_path, json.dumps(meta, indent=2) + "\n")
            self.last_success_ts = now_ts
            self.log_count = log_count
            self.backup_bytes = encoded_len

        return {
            "status": "ok",
            "syncedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(now_ts)),
            "logCount": log_count,
        }

    def read_backup(self) -> bytes | None:
        with self.lock:
            if not self.state_path.exists():
                return None
            return self.state_path.read_bytes()

    def record_request(self, method: str, status: int) -> None:
        with self.lock:
            key = (method, status)
            self.requests_total[key] = self.requests_total.get(key, 0) + 1

    def render_metrics(self) -> str:
        with self.lock:
            lines = [
                "# HELP gym_sync_last_success_timestamp_seconds Unix timestamp of the last successful Gym Tracker sync.",
                "# TYPE gym_sync_last_success_timestamp_seconds gauge",
                f"gym_sync_last_success_timestamp_seconds {self.last_success_ts:.3f}",
                "# HELP gym_sync_backup_logs_total Number of workout log entries in the latest synced backup.",
                "# TYPE gym_sync_backup_logs_total gauge",
                f"gym_sync_backup_logs_total {self.log_count}",
                "# HELP gym_sync_backup_bytes Size in bytes of the latest synced backup JSON file.",
                "# TYPE gym_sync_backup_bytes gauge",
                f"gym_sync_backup_bytes {self.backup_bytes}",
                "# HELP gym_sync_requests_total Total HTTP requests handled by gym-sync.",
                "# TYPE gym_sync_requests_total counter",
            ]
            for (method, status), count in sorted(self.requests_total.items()):
                lines.append(
                    f'gym_sync_requests_total{{method="{method}",status="{status}"}} {count}'
                )
        return "\n".join(lines) + "\n"


def _make_handler(store: SyncStore):
    class GymSyncHandler(BaseHTTPRequestHandler):
        server_version = "GymSync/1.0"

        def log_message(self, format: str, *args) -> None:
            # Keep stdout logs concise without leaking any headers/tokens
            sys.stdout.write(f"[gym-sync] {self.address_string()} - {format % args}\n")
            sys.stdout.flush()

        def _send_cors_headers(self) -> None:
            self.send_header("Access-Control-Allow-Origin", store.cors_origin)
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
            self.send_header("Access-Control-Allow-Private-Network", "true")
            self.send_header("Access-Control-Max-Age", "86400")
            self.send_header("Vary", "Origin")

        def _send_json(self, status: int, body: dict, include_cors: bool = True) -> None:
            raw = json.dumps(body).encode("utf-8")
            store.record_request(self.command, status)
            self.send_response(status)
            if include_cors:
                self._send_cors_headers()
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def do_OPTIONS(self) -> None:
            path = urlsplit(self.path).path
            if path != "/sync":
                self._send_json(404, {"error": "Not found"})
                return
            store.record_request("OPTIONS", 204)
            self.send_response(204)
            self._send_cors_headers()
            self.send_header("Content-Length", "0")
            self.end_headers()

        def do_GET(self) -> None:
            path = urlsplit(self.path).path
            if path == "/health":
                self._send_json(200, {"status": "ok"}, include_cors=False)
                return

            if path == "/metrics":
                body = store.render_metrics().encode("utf-8")
                store.record_request("GET", 200)
                self.send_response(200)
                self.send_header("Content-Type", "text/plain; version=0.0.4; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return

            if path == "/sync":
                if not store.verify_bearer(self.headers.get("Authorization")):
                    self._send_json(401, {"error": "Unauthorized"})
                    return
                raw = store.read_backup()
                if raw is None:
                    self._send_json(404, {"error": "No backup stored yet"})
                    return
                store.record_request("GET", 200)
                self.send_response(200)
                self._send_cors_headers()
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)
                return

            self._send_json(404, {"error": "Not found"})

        def do_POST(self) -> None:
            path = urlsplit(self.path).path
            if path != "/sync":
                self._send_json(404, {"error": "Not found"})
                return

            if not store.verify_bearer(self.headers.get("Authorization")):
                self._send_json(401, {"error": "Unauthorized"})
                return

            try:
                content_length = int(self.headers.get("Content-Length", "0"))
            except ValueError:
                self._send_json(400, {"error": "Invalid Content-Length header"})
                return

            if content_length <= 0:
                self._send_json(400, {"error": "Empty request body"})
                return

            if content_length > store.max_bytes:
                self._send_json(413, {"error": "Payload too large"})
                return

            raw = self.rfile.read(content_length)
            try:
                result = store.save_backup(raw)
            except ValueError as exc:
                self._send_json(400, {"error": str(exc)})
                return

            self._send_json(200, result)

    return GymSyncHandler


def create_server(
    host: str = "0.0.0.0",
    port: int = 8080,
    token: str = "",
    data_dir: str | Path = "/data",
    cors_origin: str = "*",
    max_bytes: int = 5 * 1024 * 1024,
) -> ThreadingHTTPServer:
    store = SyncStore(
        data_dir=Path(data_dir),
        token=token,
        cors_origin=cors_origin,
        max_bytes=max_bytes,
    )
    handler_cls = _make_handler(store)
    httpd = ThreadingHTTPServer((host, port), handler_cls)
    httpd.daemon_threads = True
    return httpd


def main() -> None:
    host = os.environ.get("GYM_SYNC_HOST", "0.0.0.0")
    port = int(os.environ.get("GYM_SYNC_PORT", "8080"))
    token = os.environ.get("GYM_SYNC_TOKEN", "").strip()
    data_dir = os.environ.get("GYM_SYNC_DATA_DIR", "/data")
    cors_origin = os.environ.get("GYM_SYNC_CORS_ORIGIN", "*")
    max_bytes = int(os.environ.get("GYM_SYNC_MAX_BYTES", str(5 * 1024 * 1024)))

    if not token:
        sys.stderr.write("[gym-sync] ERROR: GYM_SYNC_TOKEN must be set.\n")
        sys.exit(1)

    httpd = create_server(
        host=host,
        port=port,
        token=token,
        data_dir=data_dir,
        cors_origin=cors_origin,
        max_bytes=max_bytes,
    )

    def _shutdown(signum, _frame):
        sys.stdout.write(f"[gym-sync] Received signal {signum}, shutting down...\n")
        sys.stdout.flush()
        threading.Thread(target=httpd.shutdown, daemon=True).start()

    signal.signal(signal.SIGTERM, _shutdown)
    signal.signal(signal.SIGINT, _shutdown)

    sys.stdout.write(
        f"[gym-sync] Listening on {host}:{port} (data_dir={data_dir}, cors_origin={cors_origin})\n"
    )
    sys.stdout.flush()
    httpd.serve_forever()


if __name__ == "__main__":
    main()
