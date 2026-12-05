"""A disposable database on the development cluster. Never reuse the application database."""

import os
import uuid
from contextlib import contextmanager
from unittest.mock import patch

import psycopg
from psycopg import sql
from psycopg.conninfo import make_conninfo

from backend.db import migrate
from scripts.workspace import database_url


@contextmanager
def isolated_database():
    base = os.environ.get("RADAR_TEST_ADMIN_DSN") or database_url(use_environment=False)
    name = "radar_test_" + uuid.uuid4().hex
    with psycopg.connect(base, autocommit=True) as admin:
        admin.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(name)))
        try:
            with patch.dict(
                os.environ, {"DATABASE_URL": make_conninfo(base, dbname=name)}
            ):
                with patch("backend.db.seed"):
                    migrate()
                yield os.environ["DATABASE_URL"]
        finally:
            admin.execute(
                sql.SQL("DROP DATABASE {} WITH (FORCE)").format(sql.Identifier(name))
            )
