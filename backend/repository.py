from fastapi import HTTPException

from .db import identify

COMPANIES = """SELECT c.*,m.enabled,m.interval_minutes,m.last_success,m.next_scan,m.retry_after,
 l.status as scan_status,l.started_at,l.duration_ms,l.found,l.added,l.updated,l.closed,l.error,
 EXISTS(SELECT FROM user_companies t WHERE t.company_id=c.id AND t.user_id=%s) as tracked
 FROM companies c JOIN monitoring_config m ON m.company_id=c.id
 LEFT JOIN LATERAL (SELECT * FROM monitoring_logs WHERE company_id=c.id ORDER BY id DESC LIMIT 1) l ON true"""
JOB = """SELECT j.id,j.company_id,c.name AS company,j.provider,j.status,j.first_seen,j.last_seen,j.updated_at,
 j.payload FROM jobs j JOIN companies c ON c.id=j.company_id"""


def required(row):
    if row is None:
        raise HTTPException(404, "Record not found")
    return row


def paged(db, sql, args, order, page, limit):
    total = db.execute(
        "SELECT count(*) AS n FROM (" + sql + ") result", args
    ).fetchone()["n"]
    items = db.execute(
        sql + " ORDER BY " + order + " LIMIT %s OFFSET %s",
        [*args, limit, (page - 1) * limit],
    ).fetchall()
    return dict(items=items, total=total, page=page, limit=limit)


def companies(db, uid, search, tracked, monitoring, page, limit):
    conditions, args = [], [uid]
    if search:
        conditions.append("(c.name ILIKE %s OR c.country ILIKE %s)")
        args.extend(["%" + search + "%"] * 2)
    if tracked:
        conditions.append(
            "EXISTS(SELECT FROM user_companies t WHERE t.company_id=c.id AND t.user_id=%s)"
        )
        args.append(uid)
    if monitoring:
        conditions.append("c.provider IS NOT NULL")
    sql = COMPANIES + (" WHERE " + " AND ".join(conditions) if conditions else "")
    return paged(db, sql, args, "m.enabled DESC,lower(c.name),c.id", page, limit)


def create_company(db, data):
    career = str(data.career_url) if data.career_url else None
    board = identify([career])[0] if career else None
    row = db.execute(
        """INSERT INTO companies(name,website,country,career_url,provider,board_id)
        VALUES(%s,%s,%s,%s,%s,%s) RETURNING id""",
        (
            data.name,
            str(data.website),
            data.country,
            career,
            board and board["provider"],
            board and board["boardId"],
        ),
    ).fetchone()
    interval = 60 if board and board["provider"] == "smartrecruiters" else 15
    db.execute(
        "INSERT INTO monitoring_config(company_id,interval_minutes) VALUES(%s,%s)",
        (row["id"], interval),
    )
    return row


def jobs(db, filters):
    conditions, args = [], []
    for val, expr in [
        (filters.q, "j.payload->>'title'"),
        (filters.company, "c.name"),
        (filters.location, "j.payload->>'location_text'"),
    ]:
        if val:
            conditions.append(f"({expr}) ILIKE %s")
            args.append("%" + val + "%")
    if filters.country:
        conditions.append("""(j.payload->>'country' ILIKE %s OR EXISTS(SELECT FROM
            jsonb_array_elements_text(j.payload->'countries') country WHERE country ILIKE %s))""")
        args.extend([filters.country] * 2)
    for value, expr in [
        (filters.company_id, "j.company_id"),
        (filters.mode, "j.payload->>'work_mode'"),
        (filters.experience, "j.payload->>'experience_level'"),
    ]:
        if value is not None:
            conditions.append(f"({expr})=%s")
            args.append(value)
    if filters.kind:
        conditions.append(
            "(j.payload->>'job_type'=%s OR j.payload->>'employment_type'=%s)"
        )
        args.extend([filters.kind] * 2)
    if filters.status != "all":
        conditions.append("j.status=%s")
        args.append(filters.status)
    if filters.new_only:
        conditions.append("j.first_seen >= now()-interval '24 hours'")
    if filters.posted_since:
        conditions.append("(j.payload->>'posted_at')::date >= %s")
        args.append(filters.posted_since)
    sql = JOB + (" WHERE " + " AND ".join(conditions) if conditions else "")
    return paged(
        db, sql, args, "j.first_seen DESC,j.id DESC", filters.page, filters.limit
    )
