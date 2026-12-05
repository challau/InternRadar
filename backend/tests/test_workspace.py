import json
import shutil
import subprocess
import tempfile
import time
import redis
import os
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient
from backend.api import app
from backend.db import connect, migrate
from backend.monitor import FeedError, claim, early_career, finish, run_one
from backend.tests.database import isolated_database

OWNER = "test-owner-token-for-isolated-database-000"
MEMBER = "test-member-token-for-isolated-database-00"
H = {"Authorization": "Bearer " + OWNER}
M = {"Authorization": "Bearer " + MEMBER}


class WorkspaceTests(unittest.TestCase):
    def setUp(self):
        self.env = patch.dict(
            os.environ,
            {
                "RADAR_ADMIN_TOKEN": OWNER,
                "RADAR_USER_KEYS": json.dumps({"Member": MEMBER}),
            },
        )
        self.env.start()
        self.addCleanup(self.env.stop)
        cm = isolated_database()
        cm.__enter__()
        self.addCleanup(cm.__exit__, None, None, None)
        self.api = TestClient(app)
        self.addCleanup(self.api.close)
        self.cid = self.api.post(
            "/api/companies",
            headers=H,
            json={
                "name": "Adapter fixture",
                "website": "https://example.org",
                "career_url": "https://jobs.lever.co/radar-fixture",
            },
        ).json()["id"]
        self.target = {"company_id": self.cid}

    def due(self):
        with connect() as db:
            db.execute(
                "UPDATE monitoring_config SET next_scan=now(),retry_after=NULL WHERE company_id=%s",
                (self.cid,),
            )

    def sample(self, title="Software Intern"):
        return {
            "title": title,
            "job_type": "internship",
            "experience_level": "student",
            "external_job_id": "fixture-123",
            "country": "India",
            "countries": ["India"],
            "employment_type": "internship",
            "work_mode": "remote",
            "location_text": "Bengaluru",
            "posted_at": "2026-11-01",
            "application_url": "https://jobs.lever.co/radar-fixture/fixture-123",
            "status": "active",
        }

    def test_workflow_repeated_missing_failures_updates_and_privacy(self):
        self.assertEqual(
            self.api.post(f"/api/companies/{self.cid}/track", headers=M).status_code,
            204,
        )
        self.assertEqual(
            self.api.post(
                "/api/monitoring/start", headers=H, json=self.target
            ).status_code,
            202,
        )
        task = claim()
        self.assertIsNone(claim())
        finish(task, [self.sample()])
        self.assertEqual(
            self.api.get("/api/notifications", headers=M).json()["total"], 1
        )
        self.assertEqual(
            self.api.get("/api/notifications", headers=H).json()["total"], 0
        )
        for title in ["Software Intern", "Developer Intern"]:
            self.due()
            run_one(lambda _: [self.sample(title)])
        logs = self.api.get("/api/monitoring/logs", headers=H).json()["items"]
        self.assertEqual([x["updated"] for x in logs], [1, 0, 0])
        self.assertTrue(all(x["duration_ms"] is not None for x in logs))
        filters = {
            "q": "Developer",
            "kind": "internship",
            "mode": "remote",
            "country": "India",
            "location": "Bengaluru",
            "company_id": self.cid,
            "experience": "student",
            "posted_since": "2026-01-01",
        }
        self.assertEqual(
            self.api.post("/api/jobs/search", headers=H, json=filters).json()["total"],
            1,
        )
        self.due()

        def fail(_):
            raise FeedError("HTTP 429", 300)

        run_one(fail)
        self.assertEqual(
            self.api.post(
                "/api/monitoring/retry", headers=H, json=self.target
            ).status_code,
            429,
        )
        self.assertEqual(self.api.get("/api/jobs", headers=H).json()["total"], 1)
        for total in [1, 0]:
            self.due()
            run_one(lambda _: [])
            self.assertEqual(
                self.api.get("/api/jobs", headers=H).json()["total"], total
            )
        self.assertEqual(
            self.api.get("/api/jobs?status=closed", headers=H).json()["total"], 1
        )
        self.assertEqual(
            self.api.post(
                "/api/monitoring/stop", headers=H, json=self.target
            ).status_code,
            202,
        )
        self.assertIsNone(claim())

    def test_boundaries_and_sources(self):
        self.assertEqual(self.api.get("/api/companies").status_code, 401)
        self.assertEqual(
            self.api.post(
                "/api/monitoring/start", headers=M, json=self.target
            ).status_code,
            403,
        )
        self.assertEqual(self.api.get("/api/jobs?limit=0", headers=H).status_code, 422)
        self.assertEqual(
            self.api.get("/api/companies/9999", headers=H).status_code, 404
        )
        created = self.api.post(
            "/api/companies",
            headers=H,
            json={"name": "Second fixture", "website": "https://example.org"},
        ).json()
        self.assertEqual(
            self.api.post(
                "/api/monitoring/start", headers=H, json={"company_id": created["id"]}
            ).status_code,
            409,
        )
        path = "/api/companies/" + str(created["id"]) + "/source"
        self.assertEqual(
            self.api.post(
                path, headers=H, json={"career_url": "https://example.org/careers"}
            ).status_code,
            422,
        )
        self.assertEqual(
            self.api.post(
                path,
                headers=H,
                json={"career_url": "https://jobs.ashbyhq.com/radar-fixture"},
            ).status_code,
            200,
        )
        self.assertEqual(
            self.api.post(
                path, headers=H, json={"career_url": "https://jobs.ashbyhq.com/other"}
            ).status_code,
            409,
        )
        self.assertEqual(
            self.api.get("/api/companies?limit=1&page=2", headers=H).json()["total"], 2
        )
        self.assertEqual(
            self.api.patch(
                "/api/settings", headers=M, json={"notifications_enabled": False}
            ).json()["notifications_enabled"],
            False,
        )
        self.assertEqual(
            self.api.get("/api/settings", headers=H).json()["notifications_enabled"],
            True,
        )
        migrate()
        self.assertEqual(self.api.get("/api/companies", headers=H).json()["total"], 2)

    def test_lease_recovery_and_stale_result(self):
        self.api.post("/api/monitoring/start", headers=H, json=self.target)
        first = claim()
        with connect() as db:
            db.execute(
                "UPDATE monitoring_config SET lease_until=now()-interval '1 second'"
            )
        second = claim()
        self.assertNotEqual(first["lease"], second["lease"])
        finish(first, [self.sample()])
        self.assertEqual(self.api.get("/api/jobs", headers=H).json()["total"], 0)
        finish(second, [self.sample()])
        self.assertEqual(self.api.get("/api/dashboard", headers=H).json()["failed"], 1)

    @unittest.skipUnless(shutil.which("redis-server"), "Redis server is optional")
    def test_provider_cooldown_is_shared_through_redis(self):
        with tempfile.TemporaryDirectory() as directory:
            socket = directory + "/redis.sock"
            server = subprocess.Popen(
                [
                    "redis-server",
                    "--port",
                    "0",
                    "--unixsocket",
                    socket,
                    "--save",
                    "",
                    "--appendonly",
                    "no",
                ],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            try:
                cache = redis.Redis(unix_socket_path=socket, socket_timeout=2)
                for _ in range(50):
                    try:
                        if cache.ping():
                            break
                    except redis.ConnectionError:
                        time.sleep(0.05)
                self.api.post("/api/monitoring/start", headers=H, json=self.target)

                def limited(_):
                    raise FeedError("429 from provider", 90)

                run_one(limited, cache)
                self.assertGreater(cache.ttl("internradar:provider-cooldown:lever"), 0)
                self.due()
                run_one(lambda _: self.fail("provider should be cooling down"), cache)
                latest = self.api.get("/api/monitoring/logs", headers=H).json()[
                    "items"
                ][0]
                self.assertIn("Provider rate limit remains active", latest["error"])
            finally:
                server.terminate()
                server.wait(timeout=5)

    def test_rejects_senior_and_internship_management(self):
        self.assertTrue(early_career(self.sample()))
        for title in ["Senior Software Engineer", "Internship Program Manager"]:
            self.assertFalse(early_career(self.sample(title)))


if __name__ == "__main__":
    unittest.main()
