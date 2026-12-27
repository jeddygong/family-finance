import sqlite3
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase

from ledger import REQUIRED, backup, verify


class DatabaseTests(TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.source = Path(tmp.name) / "ledger.db"
        self.dest = self.source.with_name("snapshot.db")
        self.db = sqlite3.connect(self.source)
        self.addCleanup(self.db.close)
        self.db.execute("PRAGMA journal_mode=WAL")
        for table in REQUIRED - {"users", "__drizzle_migrations"}:
            self.db.execute(f'CREATE TABLE {table}(id INTEGER PRIMARY KEY, amount INTEGER)')
            self.db.execute(f'INSERT INTO {table} VALUES(1, 1500)')
        self.db.executescript("""
            CREATE TABLE users(id INTEGER PRIMARY KEY, role TEXT, status TEXT);
            INSERT INTO users VALUES(1, 'admin', 'active');
            CREATE TABLE __drizzle_migrations(hash TEXT, created_at INTEGER);
            INSERT INTO __drizzle_migrations VALUES('initial', 1);
        """)

    def test_live_wal_and_additive_schema(self):
        self.db.execute("INSERT INTO transactions VALUES(2, 750)")
        self.db.commit()
        backup(self.source, self.dest)
        self.assertEqual(self.dest.stat().st_mode & 0o777, 0o600)
        self.db.execute("ALTER TABLE transactions ADD COLUMN memo TEXT")
        self.db.execute("INSERT INTO __drizzle_migrations VALUES('second', 2)")
        self.db.commit()
        verify(self.dest, self.source)
        with self.assertRaises(FileExistsError):
            backup(self.source, self.dest)

    def test_rejects_silent_changes(self):
        backup(self.source, self.dest)
        for sql in (
            "UPDATE transactions SET amount=1501",
            "DELETE FROM holding_events",
            "UPDATE users SET status='removed'",
            "UPDATE __drizzle_migrations SET hash='different'",
            "DROP TABLE categories",
            "ALTER TABLE holdings RENAME COLUMN amount TO missing",
        ):
            with self.subTest(sql=sql):
                self.db.execute("BEGIN")
                self.db.execute(sql)
                self.db.commit()
                with self.assertRaises(RuntimeError):
                    verify(self.dest, self.source)
                with sqlite3.connect(self.dest) as snapshot:
                    snapshot.backup(self.db)
                snapshot.close()

    def test_rejects_missing_file_and_broken_references(self):
        with self.assertRaises(RuntimeError):
            backup(self.dest, self.source)
        self.assertFalse(self.dest.exists())
        self.db.executescript("""
            CREATE TABLE extra(id INTEGER PRIMARY KEY REFERENCES users(id));
            INSERT INTO extra VALUES(2);
        """)
        with self.assertRaisesRegex(RuntimeError, "foreign key"):
            backup(self.source, self.dest)
