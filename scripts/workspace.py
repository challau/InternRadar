"""Start one local web/API/worker stack. Use Python 3.11+ on macOS, Linux or WSL."""

import argparse
import fcntl
import hashlib
import json
import os
import secrets
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from urllib.parse import quote

ROOT = Path(__file__).resolve().parents[1]
STATE = ROOT / ".radar"
PYTHON = ROOT / ".venv/bin/python"
os.chdir(ROOT)


def run(*args, **kwargs):
    return subprocess.run(args, check=True, **kwargs)


def python_env():
    requirement = ROOT / "backend/requirements.txt"
    digest = hashlib.sha256(requirement.read_bytes()).hexdigest()
    marker = ROOT / ".venv/.radar-requirements"
    if not PYTHON.exists():
        run(sys.executable, "-m", "venv", ROOT / ".venv")
    if not marker.exists() or marker.read_text() != digest:
        run(
            PYTHON,
            "-m",
            "pip",
            "install",
            "--disable-pip-version-check",
            "-r",
            requirement,
        )
        marker.write_text(digest)


def database_url(use_environment=True):
    if use_environment and os.getenv("DATABASE_URL"):
        return os.environ["DATABASE_URL"]
    for command in ("initdb", "pg_ctl"):
        if not shutil.which(command):
            raise SystemExit(
                "Install PostgreSQL server tools (initdb and pg_ctl) or export DATABASE_URL. See README.md."
            )
    cluster = STATE / "postgres"
    if not (cluster / "PG_VERSION").exists():
        run(
            "initdb",
            "-D",
            cluster,
            "-U",
            "internradar",
            "--auth-local=trust",
            "--auth-host=scram-sha-256",
            "--encoding=UTF8",
            "--locale=C",
            stdout=subprocess.DEVNULL,
        )
    if subprocess.run(
        ["pg_ctl", "-D", cluster, "status"], stdout=subprocess.DEVNULL
    ).returncode:
        sockets = tempfile.mkdtemp(prefix="internradar-pg-")
        run(
            "pg_ctl",
            "-D",
            cluster,
            "-l",
            STATE / "postgres.log",
            "-o",
            f"-c listen_addresses='' -c unix_socket_permissions=0700 -k {sockets}",
            "-w",
            "start",
        )
    pidfile = (cluster / "postmaster.pid").read_text().splitlines()
    return f"postgresql://internradar@/postgres?host={quote(pidfile[4], safe='')}&port={int(pidfile[3])}"


def available(preferred=0, fixed=False):
    with socket.socket() as sock:
        try:
            sock.bind(("127.0.0.1", preferred))
        except OSError:
            if fixed:
                raise SystemExit(
                    f"Port {preferred} is busy. Unset PORT for automatic selection."
                )
            sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def prepare():
    STATE.mkdir(mode=0o700, exist_ok=True)
    with (STATE / "bootstrap.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        python_env()
        secret = STATE / "operator.key"
        if not secret.exists():
            with open(
                os.open(secret, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "w"
            ) as handle:
                handle.write(secrets.token_urlsafe(48))
        os.environ.setdefault("RADAR_ADMIN_TOKEN", secret.read_text().strip())
        member_keys = json.loads(os.getenv("RADAR_USER_KEYS", "{}"))
        if not isinstance(member_keys, dict) or "Owner" in member_keys:
            raise SystemExit(
                "RADAR_USER_KEYS must map member names to tokens. Owner is reserved."
            )
        keys = [os.environ["RADAR_ADMIN_TOKEN"], *member_keys.values()]
        if any(
            not isinstance(key, str) or not 32 <= len(key) <= 256 or not key.isascii()
            for key in keys
        ) or len(set(keys)) != len(keys):
            raise SystemExit(
                "Use unique ASCII profile tokens between 32 and 256 characters."
            )
        os.environ["DATABASE_URL"] = database_url()
        run(PYTHON, "-c", "from backend.db import migrate; migrate()")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "mode", choices=["dev", "start", "prepare", "worker"], default="dev", nargs="?"
    )
    mode = parser.parse_args().mode
    prepare()
    if mode == "prepare":
        return
    if mode == "worker":
        os.execv(PYTHON, [str(PYTHON), "-m", "backend.monitor"])
    launch_lock = None
    if mode == "dev":
        launch_lock = (STATE / "dev.lock").open("a+")
        try:
            fcntl.flock(launch_lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            launch_lock.seek(0)
            print(
                "InternRadar is already starting or running:",
                launch_lock.read().strip(),
                flush=True,
            )
            return
    api_port = available()
    port = available(int(os.getenv("PORT") or 4317), bool(os.getenv("PORT")))
    os.environ.update(
        RADAR_API_URL=f"http://127.0.0.1:{api_port}",
        RADAR_WEB_ORIGIN=f"http://127.0.0.1:{port}",
        NEXT_TELEMETRY_DISABLED="1",
    )
    if launch_lock:
        launch_lock.seek(0)
        launch_lock.truncate()
        launch_lock.write(os.environ["RADAR_WEB_ORIGIN"])
        launch_lock.flush()
    children = []

    def stop(*_):
        raise KeyboardInterrupt

    signal.signal(signal.SIGTERM, stop)
    try:
        for command in (
            [
                PYTHON,
                "-m",
                "uvicorn",
                "backend.api:app",
                "--host",
                "127.0.0.1",
                "--port",
                str(api_port),
            ],
            [PYTHON, "-m", "backend.monitor"],
            [
                "node",
                "node_modules/next/dist/bin/next",
                mode,
                "web",
                "-H",
                "127.0.0.1",
                "-p",
                str(port),
                *(["--webpack"] if mode == "dev" else []),
            ],
        ):
            children.append(subprocess.Popen(command))
        print(f"InternRadar: http://127.0.0.1:{port}", flush=True)
        while all(p.poll() is None for p in children):
            time.sleep(0.5)
        raise SystemExit(
            next(p.returncode or 1 for p in children if p.poll() is not None)
        )
    except KeyboardInterrupt:
        pass
    finally:
        for child in reversed(children):
            if child.poll() is None:
                child.terminate()
        for child in children:
            try:
                child.wait(timeout=8)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()


if __name__ == "__main__":
    main()
