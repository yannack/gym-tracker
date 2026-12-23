import http.client
import json
import os
import tempfile
import threading
import unittest
from pathlib import Path

import server as sync_server


def make_valid_backup(log_count=1):
    logs = [
        {
            "id": f"2026-12-{10 + i:02d}:ex-press",
            "date": f"2026-12-{10 + i:02d}",
            "updatedAt": f"2026-12-{10 + i:02d}T18:00:00.000Z",
            "exerciseId": "ex-press",
            "weightLb": 40,
            "sets": 3,
            "reps": 10,
        }
        for i in range(log_count)
    ]
    return {
        "format": "gym-tracker-backup",
        "backupVersion": 1,
        "exportedAt": "2026-12-20T18:00:00.000Z",
        "state": {
            "schemaVersion": 1,
            "lastBackupAt": "2026-12-20T18:00:00.000Z",
            "logs": logs,
        },
    }


class TestGymSyncServer(unittest.TestCase):
    def setUp(self):
        self.tmp_dir = tempfile.TemporaryDirectory()
        self.data_dir = Path(self.tmp_dir.name)
        self.token = "test-secret-token-42"
        self.cors_origin = "https://gym-tracker.brehon.fr"
        self.httpd = sync_server.create_server(
            host="127.0.0.1",
            port=0,
            token=self.token,
            data_dir=self.data_dir,
            cors_origin=self.cors_origin,
            max_bytes=1024 * 64,
        )
        self.port = self.httpd.server_address[1]
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        self.thread.join(timeout=2)
        self.tmp_dir.cleanup()

    def request(self, method, path, body=None, headers=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        try:
            conn.request(method, path, body=body, headers=headers or {})
            resp = conn.getresponse()
            raw = resp.read()
            return resp.status, dict(resp.getheaders()), raw
        finally:
            conn.close()

    def test_health_endpoint_is_unauthenticated(self):
        status, _, raw = self.request("GET", "/health")
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(raw)["status"], "ok")

    def test_options_preflight_includes_cors_and_private_network_access_headers(self):
        status, headers, _ = self.request(
            "OPTIONS",
            "/sync",
            headers={
                "Origin": self.cors_origin,
                "Access-Control-Request-Method": "POST",
                "Access-Control-Request-Private-Network": "true",
            },
        )
        self.assertEqual(status, 204)
        lower = {k.lower(): v for k, v in headers.items()}
        self.assertEqual(lower.get("access-control-allow-origin"), self.cors_origin)
        self.assertEqual(lower.get("access-control-allow-private-network"), "true")
        self.assertIn("Authorization", lower.get("access-control-allow-headers", ""))
        self.assertIn("POST", lower.get("access-control-allow-methods", ""))

    def test_sync_rejects_missing_or_wrong_bearer_token(self):
        payload = json.dumps(make_valid_backup()).encode("utf-8")

        status_missing, _, _ = self.request("POST", "/sync", body=payload)
        self.assertEqual(status_missing, 401)

        status_wrong, _, _ = self.request(
            "POST",
            "/sync",
            body=payload,
            headers={"Authorization": "Bearer wrong-token"},
        )
        self.assertEqual(status_wrong, 401)

        status_get_wrong, _, _ = self.request(
            "GET",
            "/sync",
            headers={"Authorization": "Bearer wrong-token"},
        )
        self.assertEqual(status_get_wrong, 401)

    def test_get_sync_returns_404_before_first_upload(self):
        status, _, _ = self.request(
            "GET",
            "/sync",
            headers={"Authorization": f"Bearer {self.token}"},
        )
        self.assertEqual(status, 404)

    def test_post_and_get_sync_roundtrip_writes_file_atomically_and_updates_metrics(self):
        payload = make_valid_backup(log_count=3)
        raw_body = json.dumps(payload).encode("utf-8")

        status, headers, raw = self.request(
            "POST",
            "/sync",
            body=raw_body,
            headers={
                "Authorization": f"Bearer {self.token}",
                "Content-Type": "application/json",
            },
        )
        self.assertEqual(status, 200)
        lower = {k.lower(): v for k, v in headers.items()}
        self.assertEqual(lower.get("access-control-allow-origin"), self.cors_origin)
        self.assertEqual(lower.get("access-control-allow-private-network"), "true")
        resp_json = json.loads(raw)
        self.assertEqual(resp_json["status"], "ok")
        self.assertEqual(resp_json["logCount"], 3)

        # Saved file exists on disk with expected contents
        saved_path = self.data_dir / "gym-tracker-state.json"
        self.assertTrue(saved_path.exists())
        self.assertEqual(len(json.loads(saved_path.read_text("utf-8"))["state"]["logs"]), 3)

        # GET /sync returns the stored JSON
        get_status, _, get_raw = self.request(
            "GET",
            "/sync",
            headers={"Authorization": f"Bearer {self.token}"},
        )
        self.assertEqual(get_status, 200)
        self.assertEqual(len(json.loads(get_raw)["state"]["logs"]), 3)

        # /metrics exposes Prometheus gauges
        m_status, _, m_raw = self.request("GET", "/metrics")
        self.assertEqual(m_status, 200)
        metrics_text = m_raw.decode("utf-8")
        self.assertIn("gym_sync_last_success_timestamp_seconds ", metrics_text)
        self.assertIn("gym_sync_backup_logs_total 3", metrics_text)
        for line in metrics_text.splitlines():
            if line.startswith("gym_sync_last_success_timestamp_seconds "):
                ts = float(line.split()[1])
                self.assertGreater(ts, 1_700_000_000)

    def test_post_rejects_invalid_json_and_oversized_payloads(self):
        status_bad, _, _ = self.request(
            "POST",
            "/sync",
            body=b'{"not_a_backup": true}',
            headers={"Authorization": f"Bearer {self.token}"},
        )
        self.assertEqual(status_bad, 400)

        oversized = b"{" + (b"a" * (1024 * 70)) + b"}"
        status_big, _, _ = self.request(
            "POST",
            "/sync",
            body=oversized,
            headers={"Authorization": f"Bearer {self.token}"},
        )
        self.assertEqual(status_big, 413)

    def test_last_success_timestamp_persists_across_server_restarts(self):
        raw_body = json.dumps(make_valid_backup(log_count=2)).encode("utf-8")
        status, _, _ = self.request(
            "POST",
            "/sync",
            body=raw_body,
            headers={"Authorization": f"Bearer {self.token}"},
        )
        self.assertEqual(status, 200)

        # Restart a brand-new server instance pointing at the same data_dir
        self.httpd.shutdown()
        self.httpd.server_close()
        self.thread.join(timeout=2)

        self.httpd = sync_server.create_server(
            host="127.0.0.1",
            port=0,
            token=self.token,
            data_dir=self.data_dir,
            cors_origin=self.cors_origin,
            max_bytes=1024 * 64,
        )
        self.port = self.httpd.server_address[1]
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()

        m_status, _, m_raw = self.request("GET", "/metrics")
        self.assertEqual(m_status, 200)
        metrics_text = m_raw.decode("utf-8")
        self.assertIn("gym_sync_backup_logs_total 2", metrics_text)
        ts_val = 0.0
        for line in metrics_text.splitlines():
            if line.startswith("gym_sync_last_success_timestamp_seconds "):
                ts_val = float(line.split()[1])
        self.assertGreater(ts_val, 1_700_000_000)


if __name__ == "__main__":
    unittest.main()
