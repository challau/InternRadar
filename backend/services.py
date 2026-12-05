"""Company source onboarding and schedule changes shared by the HTTP routes."""

import json
import subprocess

from fastapi import HTTPException

from . import repository as repo
from .db import ROOT, identify
from .models import Control, Source


def set_source(cid: int, data: Source, db):
    current = repo.required(
        db.execute(
            "SELECT provider FROM companies WHERE id=%s FOR UPDATE", (cid,)
        ).fetchone()
    )
    if current["provider"]:
        raise HTTPException(409, "This company already has a board")
    board = identify([str(data.career_url)])[0]
    if not board:
        raise HTTPException(422, "This URL has no supported career board")
    db.execute(
        "UPDATE companies SET career_url=%s,provider=%s,board_id=%s WHERE id=%s",
        (board["careerUrl"], board["provider"], board["boardId"], cid),
    )
    if board["provider"] == "smartrecruiters":
        db.execute(
            "UPDATE monitoring_config SET interval_minutes=greatest(interval_minutes,60) WHERE company_id=%s",
            (cid,),
        )
    return {"id": cid, "provider": board["provider"]}


def discover(cid: int, db):
    row = repo.required(
        db.execute(
            "SELECT name,website,provider FROM companies WHERE id=%s", (cid,)
        ).fetchone()
    )
    if row["provider"] or not row["website"]:
        raise HTTPException(
            409, "Discovery requires a company website and an unconnected board"
        )
    try:
        proc = subprocess.run(
            ["node", ROOT / "provider.mjs"],
            input=json.dumps(dict(row, action="discover")),
            text=True,
            capture_output=True,
            timeout=30,
        )
        if proc.returncode:
            raise HTTPException(502, "Company website lookup failed")
        result = json.loads(proc.stdout)
    except subprocess.TimeoutExpired:
        raise HTTPException(504, "Company website lookup timed out")
    board = result.get("source") or {}
    db.execute(
        """UPDATE companies SET career_url=coalesce(%s,career_url),provider=%s,board_id=%s,
        discovery_status=%s,discovery_message=%s,discovery_at=now() WHERE id=%s AND provider IS NULL""",
        (
            board.get("careerUrl") or result.get("careers_url"),
            board.get("provider"),
            board.get("boardId"),
            result["status"],
            result.get("message"),
            cid,
        ),
    )
    if board.get("provider") == "smartrecruiters":
        db.execute(
            "UPDATE monitoring_config SET interval_minutes=greatest(interval_minutes,60) WHERE company_id=%s",
            (cid,),
        )
    return {
        "status": result["status"],
        "message": result.get("message") or "Official board found",
    }


def control(action: str, data: Control, db):
    if action not in ("start", "stop", "scan-now", "retry"):
        raise HTTPException(404, "Unknown monitoring action")
    row = repo.required(
        db.execute(
            """SELECT c.provider,m.*,now() AS current_time FROM monitoring_config m
        JOIN companies c ON c.id=m.company_id WHERE c.id=%s FOR UPDATE OF m""",
            (data.company_id,),
        ).fetchone()
    )
    if not row["provider"]:
        raise HTTPException(409, "Connect a supported career board first")
    interval = data.interval_minutes or row["interval_minutes"]
    if row["provider"] == "smartrecruiters" and interval < 60:
        raise HTTPException(422, "SmartRecruiters requires at least 60 minutes")
    if action in ("scan-now", "retry"):
        if not row["enabled"] or row["lease"]:
            raise HTTPException(
                409, "Enable monitoring and wait for the current scan to finish"
            )
        if action == "retry" and not row["failures"]:
            raise HTTPException(409, "This source has no failed scan to retry")
    if (
        action != "stop"
        and row["retry_after"]
        and row["retry_after"] > row["current_time"]
    ):
        raise HTTPException(429, "Provider rate limit is active")
    db.execute(
        """UPDATE monitoring_config SET enabled=%s,interval_minutes=%s,
        next_scan=CASE WHEN %s='stop' THEN NULL WHEN %s='start' AND enabled
        THEN least(next_scan,now()+make_interval(mins=>%s)) ELSE now() END WHERE company_id=%s""",
        (action != "stop", interval, action, action, interval, data.company_id),
    )
    return {"action": action, "company_id": data.company_id}
