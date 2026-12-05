import hmac
import json
import logging
import os
from typing import Annotated

import psycopg
from fastapi import Depends, FastAPI, Header, HTTPException, Query, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from . import repository as repo
from . import services
from .db import connect
from .models import Company, Control, Jobs, Page, Settings, Source

app = FastAPI(title="InternRadar", version="2.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=os.getenv("RADAR_CORS_ORIGINS", "").split(","),
    allow_methods=["GET", "POST", "DELETE", "PATCH"],
    allow_headers=["Authorization", "Content-Type"],
)
logger = logging.getLogger("internradar.api")


def database():
    with connect() as db:
        yield db


DB = Annotated[psycopg.Connection, Depends(database)]


def identity(db: DB, authorization: Annotated[str, Header()] = ""):
    token = authorization.removeprefix("Bearer ")
    if not authorization.startswith("Bearer ") or len(token) < 32:
        raise HTTPException(401, "A valid workspace token is required")
    keys = {
        **json.loads(os.getenv("RADAR_USER_KEYS", "{}")),
        "Owner": os.environ["RADAR_ADMIN_TOKEN"],
    }
    name = next(
        (
            n
            for n, key in keys.items()
            if hmac.compare_digest(token.encode(), key.encode())
        ),
        None,
    )
    if not name:
        raise HTTPException(401, "Unknown workspace token")
    user = db.execute("SELECT * FROM users WHERE name=%s", (name,)).fetchone()
    if not user:
        user = db.execute(
            """INSERT INTO users(name) VALUES(%s) ON CONFLICT(name) DO UPDATE SET name=excluded.name
            RETURNING *""",
            (name,),
        ).fetchone()
    return dict(user, operator=name == "Owner")


User = Annotated[dict, Depends(identity)]


def operator(user: User):
    if not user["operator"]:
        raise HTTPException(403, "An operator token is required to manage sources")


Operator = Annotated[None, Depends(operator)]


@app.exception_handler(psycopg.errors.UniqueViolation)
def conflict(request, exc):
    return JSONResponse(
        {"detail": "This company or career board already exists"}, status_code=409
    )


@app.exception_handler(psycopg.OperationalError)
def unavailable(request, exc):
    logger.error(
        json.dumps({"event": "database_unavailable", "path": request.url.path})
    )
    return JSONResponse({"detail": "Database temporarily unavailable"}, status_code=503)


@app.get("/api/health")
def health(db: DB):
    db.execute("SELECT 1 FROM migrations LIMIT 1")
    return {"status": "ok", "database": "postgresql"}


@app.get("/api/settings")
def settings(user: User):
    return user


@app.patch("/api/settings")
def update_settings(data: Settings, db: DB, user: User):
    db.execute(
        "UPDATE users SET notifications_enabled=%s WHERE id=%s",
        (data.notifications_enabled, user["id"]),
    )
    return dict(user, notifications_enabled=data.notifications_enabled)


@app.get("/api/dashboard")
def dashboard(db: DB, user: User):
    return db.execute(
        """SELECT (SELECT count(*) FROM user_companies WHERE user_id=%s) tracked,
        (SELECT count(*) FROM jobs) discovered,(SELECT count(*) FROM jobs WHERE status='active') active,
        (SELECT count(*) FROM jobs WHERE first_seen>=now()-interval '24 hours') new,
        count(*) FILTER(WHERE status='success') successful,count(*) FILTER(WHERE status='failed') failed,
        max(finished_at) FILTER(WHERE status='success') last_success,
        (SELECT min(next_scan) FROM monitoring_config WHERE enabled AND lease IS NULL) next_scan
        FROM monitoring_logs""",
        (user["id"],),
    ).fetchone()


@app.get("/api/companies")
def companies(
    db: DB,
    user: User,
    paging: Annotated[Page, Depends()],
    q: str = Query("", max_length=180),
    tracked: bool = False,
):
    return repo.companies(
        db, user["id"], q.strip(), tracked, False, paging.page, paging.limit
    )


@app.post("/api/companies", status_code=201)
def add_company(data: Company, db: DB, auth: Operator):
    return repo.create_company(db, data)


@app.get("/api/companies/{cid}")
def company(cid: int, db: DB, user: User):
    return repo.required(
        db.execute(repo.COMPANIES + " WHERE c.id=%s", (user["id"], cid)).fetchone()
    )


@app.post("/api/companies/{cid}/track", status_code=204)
def track(cid: int, db: DB, user: User):
    repo.required(db.execute("SELECT id FROM companies WHERE id=%s", (cid,)).fetchone())
    db.execute(
        "INSERT INTO user_companies(user_id,company_id) VALUES(%s,%s) ON CONFLICT DO NOTHING",
        (user["id"], cid),
    )
    return Response(status_code=204)


@app.delete("/api/companies/{cid}/track", status_code=204)
def untrack(cid: int, db: DB, user: User):
    db.execute(
        "DELETE FROM user_companies WHERE user_id=%s AND company_id=%s",
        (user["id"], cid),
    )
    return Response(status_code=204)


@app.post("/api/companies/{cid}/source")
def set_source(cid: int, data: Source, db: DB, auth: Operator):
    return services.set_source(cid, data, db)


@app.post("/api/companies/{cid}/discover")
def discover(cid: int, db: DB, auth: Operator):
    return services.discover(cid, db)


@app.get("/api/jobs")
def jobs(db: DB, user: User, filters: Annotated[Jobs, Query()]):
    return repo.jobs(db, filters)


@app.post("/api/jobs/search")
def search_jobs(filters: Jobs, db: DB, user: User):
    return repo.jobs(db, filters)


@app.get("/api/jobs/{jid}")
def job(jid: int, db: DB, user: User):
    return repo.required(db.execute(repo.JOB + " WHERE j.id=%s", (jid,)).fetchone())


@app.get("/api/monitoring/status")
def status(
    db: DB,
    user: User,
    paging: Annotated[Page, Depends()],
    q: str = Query("", max_length=180),
):
    return repo.companies(
        db, user["id"], q.strip(), False, True, paging.page, paging.limit
    )


@app.get("/api/monitoring/logs")
def logs(
    db: DB,
    user: User,
    paging: Annotated[Page, Depends()],
    company_id: int | None = None,
):
    query = """SELECT l.id,l.company_id,c.name AS company,c.provider,l.status,l.started_at,l.finished_at,
        l.duration_ms,l.found,l.added,l.updated,l.closed,l.error FROM monitoring_logs l JOIN companies c ON c.id=l.company_id"""
    args = []
    if company_id is not None:
        query += " WHERE c.id=%s"
        args.append(company_id)
    return repo.paged(db, query, args, "l.id DESC", paging.page, paging.limit)


@app.post("/api/monitoring/{action}", status_code=202)
def control(action: str, data: Control, db: DB, auth: Operator):
    return services.control(action, data, db)


@app.get("/api/notifications")
def notifications(db: DB, user: User, paging: Annotated[Page, Depends()]):
    return repo.paged(
        db,
        """SELECT n.id,n.created_at,n.read_at,j.id AS job_id,j.payload->>'title' AS title,
        c.name AS company FROM notifications n JOIN jobs j ON j.id=n.job_id JOIN companies c ON c.id=j.company_id
        WHERE n.user_id=%s""",
        [user["id"]],
        "n.id DESC",
        paging.page,
        paging.limit,
    )


@app.post("/api/notifications/{nid}/read")
def read(nid: int, db: DB, user: User):
    return repo.required(
        db.execute(
            """UPDATE notifications SET read_at=coalesce(read_at,now())
        WHERE id=%s AND user_id=%s RETURNING id,read_at""",
            (nid, user["id"]),
        ).fetchone()
    )
