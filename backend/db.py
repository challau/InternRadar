import csv
import json
import os
import subprocess
from pathlib import Path
from urllib.parse import urlparse

import psycopg
from psycopg.rows import dict_row

ROOT = Path(__file__).resolve().parent


def connect():
    return psycopg.connect(
        os.environ["DATABASE_URL"],
        row_factory=dict_row,
        connect_timeout=5,
        options="-c search_path=radar,pg_catalog -c statement_timeout=60000",
    )


def identify(urls):
    proc = subprocess.run(
        ["node", ROOT / "provider.mjs"],
        input=json.dumps({"action": "identify", "urls": urls}),
        capture_output=True,
        text=True,
        check=True,
        timeout=10,
    )
    return json.loads(proc.stdout)


def web_url(value):
    try:
        url = urlparse(value or "")
        if (
            url.scheme in ("https", "http")
            and url.hostname
            and not url.username
            and not url.password
        ):
            return value
    except ValueError:
        pass
    return None


def migrate():
    with connect() as db:
        db.execute("SELECT pg_advisory_xact_lock(162734611)")
        db.execute("CREATE SCHEMA IF NOT EXISTS radar")
        db.execute(
            "CREATE TABLE IF NOT EXISTS radar.migrations(name text primary key, installed_at timestamptz default now())"
        )
        for file in sorted((ROOT / "migrations").glob("*.sql")):
            if not db.execute(
                "SELECT 1 FROM migrations WHERE name=%s", (file.name,)
            ).fetchone():
                db.execute(file.read_text())
                db.execute("INSERT INTO migrations(name) VALUES(%s)", (file.name,))
        if not db.execute(
            "SELECT 1 FROM migrations WHERE name='directory-v1'"
        ).fetchone():
            seed(db)
            db.execute("INSERT INTO migrations(name) VALUES('directory-v1')")


def seed(db):
    catalog = {}
    for line in (ROOT / "data/directory.jsonl").read_text().splitlines():
        row = json.loads(line)
        name = row["name"].strip()
        if name:
            catalog.setdefault(name.lower(), dict(row, name=name, india=False))
    with (ROOT / "data/india.csv").open(encoding="utf-8-sig") as stream:
        for row in csv.DictReader(stream):
            name = row["name"].strip()
            entry = catalog.setdefault(name.lower(), {})
            entry.update(name=name, website=row["website"], india=True)
            if row["type"] == "Indian" and not entry.get("country"):
                entry["country"] = "India"
    boards = [r for r in catalog.values() if r.get("career_url")]
    for row, board in zip(
        boards, identify([r["career_url"] for r in boards]), strict=True
    ):
        row["board"] = board
    with db.cursor() as cur:
        cur.executemany(
            """INSERT INTO companies(name,website,country,career_url,provider,board_id,india_watchlist)
            VALUES(%s,%s,%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING""",
            [
                (
                    r["name"],
                    web_url(r.get("website")),
                    r.get("country"),
                    r.get("career_url"),
                    (r.get("board") or {}).get("provider"),
                    (r.get("board") or {}).get("boardId"),
                    r["india"],
                )
                for r in catalog.values()
            ],
        )
    db.execute("""INSERT INTO monitoring_config(company_id,enabled,interval_minutes,next_scan)
        SELECT id,provider IS NOT NULL,CASE WHEN provider='smartrecruiters' THEN 60 ELSE 15 END,
        CASE WHEN provider IS NOT NULL THEN now() END FROM companies""")
