"""SQLite release checks. Never print database contents, even on failure."""
import os
import sqlite3
import time
from contextlib import closing
from itertools import zip_longest


DB_NAME = "family-finance.db"
REQUIRED = {
    "families", "users", "user_preferences", "categories", "institutions",
    "transactions", "holdings", "holding_events", "sessions", "action_tokens",
    "login_attempts", "__drizzle_migrations",
}


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def reader(path, *, stopped=False):
    require(not path.is_symlink() and path.is_file() and path.stat().st_size, "Missing database")
    # Never ignore an outstanding WAL. A cleanly stopped app may have no sidecars.
    uri = path.as_uri() + "?mode=ro"
    if stopped and not path.with_name(path.name + "-wal").exists():
        uri += "&immutable=1"
    db = sqlite3.connect(uri, uri=True, timeout=5)
    db.execute("PRAGMA trusted_schema=OFF")
    db.execute("BEGIN")
    return closing(db)


def tables(db):
    return {row[0] for row in db.execute(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT GLOB 'sqlite_*'"
    )}


def check(db):
    require(db.execute("PRAGMA integrity_check").fetchall() == [("ok",)], "SQLite integrity failure")
    require(db.execute("PRAGMA foreign_key_check").fetchone() is None, "Broken foreign key")
    require(REQUIRED <= tables(db), "Missing ledger table")
    require(db.execute("SELECT count(*) FROM families").fetchone() == (1,), "Expected one family")
    require(db.execute("SELECT 1 FROM users WHERE role='admin' AND status='active'").fetchone(),
            "No active administrator")
    require(db.execute("SELECT 1 FROM __drizzle_migrations").fetchone(), "No migration history")


def quote(name):
    return '"' + name.replace('"', '""') + '"'


def compare(before, after):
    """Allow additional tables/columns and appended migrations only."""
    check(before)
    check(after)
    require(tables(before) <= tables(after), "Table removed")
    for name in sorted(tables(before)):
        table = quote(name)
        if name == "__drizzle_migrations":
            sql = "SELECT hash, created_at FROM __drizzle_migrations ORDER BY created_at"
            old = before.execute(sql).fetchall()
            require(after.execute(sql).fetchmany(len(old)) == old, "Migration history changed")
            continue
        info = before.execute(f"PRAGMA table_info({table})").fetchall()
        columns = [row[1] for row in info]
        keys = [row[1] for row in sorted(info, key=lambda row: row[5]) if row[5]]
        require(keys, "Table without stable primary key")
        require(set(columns) <= {r[1] for r in after.execute(f"PRAGMA table_info({table})")},
                "Column removed")
        fields = ", ".join(quote(c) for c in columns)
        order = ", ".join(quote(k) for k in keys)
        sql = f"SELECT {fields} FROM {table} ORDER BY {order}"
        for left, right in zip_longest(before.execute(sql), after.execute(sql)):
            require(left == right and all(type(a) is type(b) for a, b in zip(left, right)),
                    "Existing ledger data changed")


def verify(original, candidate):
    with reader(original) as before, reader(candidate) as after:
        compare(before, after)


def backup(source, target, *, stopped=False):
    """Copy a consistent snapshot including committed WAL pages, never overwrite."""
    deadline = time.monotonic() + 90

    def progress(*_):
        require(time.monotonic() < deadline, "Database backup timed out")

    with reader(source, stopped=stopped) as db:
        check(db)
        with target.open("xb"):
            os.chmod(target, 0o600)
        with closing(sqlite3.connect(target)) as dest:
            db.backup(dest, pages=256, progress=progress)
            require(dest.execute("PRAGMA journal_mode=DELETE").fetchone() == ("delete",),
                    "Backup is not self-contained")
            compare(db, dest)
    with target.open("rb") as f:
        os.fsync(f.fileno())
