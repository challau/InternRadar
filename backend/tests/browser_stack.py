"""Run the production build and real scheduler against a new, empty database."""

import os
import subprocess
import sys
import time
from urllib.request import urlopen

from backend.tests.database import isolated_database
from scripts.workspace import ROOT, available


def main():
    with isolated_database():
        port = available()
        origin = f"http://127.0.0.1:{port}"
        env = {
            **os.environ,
            "PORT": str(port),
            "RADAR_TEST_URL": origin,
            "RADAR_USER_KEYS": "{}",
            "RADAR_PROFILE_REQUIRED": "0",
            "REDIS_URL": "",
        }
        app = subprocess.Popen(
            [sys.executable, "scripts/workspace.py", "start"], cwd=ROOT, env=env
        )
        try:
            for _ in range(120):
                if app.poll() is not None:
                    raise RuntimeError("Test workspace exited before readiness")
                try:
                    with urlopen(origin + "/api/health", timeout=2) as r:
                        if r.status == 200:
                            break
                except OSError:
                    pass
                time.sleep(0.4)
            else:
                raise RuntimeError("Test workspace did not become ready")
            subprocess.run(
                [
                    "node_modules/.bin/playwright",
                    "test",
                    "-c",
                    "web/playwright.config.ts",
                ],
                cwd=ROOT,
                env=env,
                check=True,
            )
        finally:
            app.terminate()
            app.wait(timeout=35)


if __name__ == "__main__":
    main()
