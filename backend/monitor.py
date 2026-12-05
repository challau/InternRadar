import json
import logging
import os
import re
import subprocess
import uuid
from datetime import datetime, timezone

import redis
from apscheduler.schedulers.blocking import BlockingScheduler
from psycopg.types.json import Jsonb

from .db import ROOT, connect

log = logging.getLogger("internradar.monitor")
EXCLUDE = re.compile(
    r"\b(senior|sr\.?|principal|director|chief|head of|staff engineer|lead engineer|(?:internship|intern|co-op) (?:program )?(?:manager|coordinator|recruiter))\b",
    re.I,
)
ENTRY = re.compile(
    r"\b(freshers?|junior|entry[- ]level|early[- ]career|new[- ]grad(?:uates?)?|graduate (?:engineer|trainee|associate|program|scheme)|university graduate|(?:engineer|developer) I)\b",
    re.I,
)


def early_career(row):
    years = row.get("experience_min_years")
    if (
        EXCLUDE.search(row["title"])
        or (years is not None and years > 2)
        or row["experience_level"] == "senior"
    ):
        return False
    return (
        row["job_type"] in ("internship", "graduate", "fresher")
        or row["job_type"] != "apprenticeship"
        and (
            row["experience_level"] in ("entry", "fresher")
            or years is not None
            or bool(ENTRY.search(row["title"]))
        )
    )


class FeedError(Exception):
    def __init__(self, message, retry_seconds=0):
        super().__init__(message)
        self.retry_seconds = retry_seconds


def fetch(company):
    result = subprocess.run(
        ["node", ROOT / "provider.mjs"],
        input=json.dumps(
            {
                "source": {
                    "provider": company["provider"],
                    "board_id": company["board_id"],
                    "career_url": company["career_url"],
                }
            }
        ),
        text=True,
        capture_output=True,
        timeout=110,
    )
    if result.returncode:
        try:
            error = json.loads(result.stderr.strip().splitlines()[-1])
        except (IndexError, ValueError):
            raise FeedError("Provider adapter exited without a valid response")
        raise FeedError(error["message"], error.get("retrySeconds") or 0)
    return [r for r in json.loads(result.stdout) if early_career(r)]


def claim():
    with connect() as db:
        db.execute("""WITH expired AS (
            SELECT company_id,lease FROM monitoring_config WHERE NOT enabled AND lease_until<now()
            FOR UPDATE SKIP LOCKED
        ), released AS (
            UPDATE monitoring_config m SET lease=NULL,lease_until=NULL FROM expired e
            WHERE m.company_id=e.company_id RETURNING e.lease
        ) UPDATE monitoring_logs SET status='failed',error='Worker lease expired while paused',
            finished_at=now(),duration_ms=least(2147483647,extract(epoch from now()-started_at)*1000)::int
            WHERE status='running' AND token IN (SELECT lease FROM released)""")
        task = db.execute("""SELECT c.id,c.name,c.provider,c.board_id,c.career_url,m.lease
            FROM monitoring_config m JOIN companies c ON c.id=m.company_id
            WHERE m.enabled AND m.next_scan<=now() AND (m.lease IS NULL OR m.lease_until<now())
            ORDER BY m.next_scan,c.id LIMIT 1 FOR UPDATE OF m SKIP LOCKED""").fetchone()
        if not task:
            return None
        if task["lease"]:
            db.execute(
                """UPDATE monitoring_logs SET status='failed',error='Worker lease expired',
                finished_at=now(),duration_ms=least(2147483647,extract(epoch from now()-started_at)*1000)::int
                WHERE token=%s AND status='running'""",
                (task["lease"],),
            )
        task["lease"] = uuid.uuid4()
        db.execute(
            "UPDATE monitoring_config SET lease=%s,lease_until=now()+interval '4 minutes' WHERE company_id=%s",
            (task["lease"], task["id"]),
        )
        db.execute(
            "INSERT INTO monitoring_logs(company_id,token,status) VALUES(%s,%s,'running')",
            (task["id"], task["lease"]),
        )
        return task


def reconcile(db, task, rows):
    existing = {
        row["external_id"]: row
        for row in db.execute(
            "SELECT id,external_id,status,payload,misses FROM jobs WHERE company_id=%s AND provider=%s",
            (task["id"], task["provider"]),
        )
    }
    added = updated = closed = 0
    for row in rows:
        key = row["external_job_id"]
        old = existing.pop(key, None)
        status = "closed" if row["status"] == "expired" else "active"
        if old:
            changed = row != old["payload"] or old["status"] != status
            closed += int(old["status"] == "active" and status == "closed")
            updated += int(changed and status == "active")
            db.execute(
                """UPDATE jobs SET payload=%s,status=%s,misses=0,last_seen=now(),
                updated_at=CASE WHEN %s THEN now() ELSE updated_at END WHERE id=%s""",
                (Jsonb(row), status, changed, old["id"]),
            )
        else:
            job = db.execute(
                """INSERT INTO jobs(company_id,provider,external_id,payload,status)
                VALUES(%s,%s,%s,%s,%s) RETURNING id""",
                (task["id"], task["provider"], key, Jsonb(row), status),
            ).fetchone()
            added += 1
            if status == "active":
                db.execute(
                    """INSERT INTO notifications(user_id,job_id) SELECT u.id,%s FROM users u
                    JOIN user_companies t ON t.user_id=u.id WHERE t.company_id=%s AND u.notifications_enabled
                    ON CONFLICT DO NOTHING""",
                    (job["id"], task["id"]),
                )
    for old in existing.values():
        if old["status"] == "active":
            closing = old["misses"] >= 1
            closed += int(closing)
            db.execute(
                """UPDATE jobs SET misses=misses+1,status=CASE WHEN %s THEN 'closed' ELSE status END,
                updated_at=CASE WHEN %s THEN now() ELSE updated_at END WHERE id=%s""",
                (closing, closing, old["id"]),
            )
    return len(rows), added, updated, closed


def finish(task, rows=None, error=None, retry_seconds=0):
    with connect() as db:
        config = db.execute(
            "SELECT * FROM monitoring_config WHERE company_id=%s AND lease=%s FOR UPDATE",
            (task["id"], task["lease"]),
        ).fetchone()
        if not config:
            return
        counts = (None,) * 4 if error else reconcile(db, task, rows)
        failures = config["failures"] + 1 if error else 0
        delay = (
            max(retry_seconds, min(3600, 60 * 2 ** min(6, failures - 1)))
            if error
            else config["interval_minutes"] * 60
        )
        db.execute(
            """UPDATE monitoring_config SET failures=%s, lease=NULL,lease_until=NULL,
            next_scan=CASE WHEN enabled THEN now()+make_interval(secs=>%s) END,
            retry_after=CASE WHEN %s>0 THEN now()+make_interval(secs=>%s) END,
            last_success=CASE WHEN %s THEN last_success ELSE now() END WHERE company_id=%s""",
            (failures, delay, retry_seconds, retry_seconds, bool(error), task["id"]),
        )
        db.execute(
            """UPDATE monitoring_logs SET status=%s,finished_at=clock_timestamp(),
            duration_ms=(extract(epoch from clock_timestamp()-started_at)*1000)::int,found=%s,added=%s,updated=%s,closed=%s,error=%s
            WHERE token=%s""",
            ("failed" if error else "success", *counts, error, task["lease"]),
        )
    log.info(
        json.dumps(
            {
                "event": "scan_finished",
                "company": task["id"],
                "counts": counts,
                "error": error,
            }
        )
    )


def run_one(fetcher=fetch, cache=None):
    task = claim()
    if not task:
        return
    try:
        key = "internradar:provider-cooldown:" + task["provider"]
        if cache:
            ttl = cache.ttl(key)
            if ttl > 0:
                raise FeedError("Provider rate limit remains active", ttl)
        rows = fetcher(task)
        finish(task, rows)
    except Exception as exc:
        seconds = max(0, int(getattr(exc, "retry_seconds", 0)))
        if cache and seconds:
            try:
                cache.set(key, "limited", ex=seconds, nx=True)
            except redis.RedisError:
                log.exception("Redis cooldown write failed")
        finish(task, error=str(exc)[:600] or type(exc).__name__, retry_seconds=seconds)


def serve():
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    logging.getLogger("apscheduler").setLevel(logging.ERROR)
    cache = (
        redis.Redis.from_url(
            os.environ["REDIS_URL"], socket_timeout=2, socket_connect_timeout=2
        )
        if os.getenv("REDIS_URL")
        else None
    )
    scheduler = BlockingScheduler(timezone="UTC")
    # Independent slots keep quick boards moving while a slower provider times out.
    for slot in range(4):
        scheduler.add_job(
            run_one,
            "interval",
            seconds=5,
            kwargs={"cache": cache},
            id=f"collector-{slot}",
            next_run_time=datetime.now(timezone.utc),
            max_instances=1,
            coalesce=True,
        )
    scheduler.start()


if __name__ == "__main__":
    serve()
