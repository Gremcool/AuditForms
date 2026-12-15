"""
db.py
-----
SQLite storage for the DARC working paper tool.

Design rules that make the edit trail trustworthy:
  * Nothing is ever overwritten. Every save is a NEW row in `revisions`.
  * `revisions`, `signatures`, `audit_log` and `papers` are append-only: database triggers
    reject any UPDATE or DELETE, even from the app itself.
  * Every audit-log row stores a SHA-256 hash that includes the previous row's hash
    (a hash chain), so a removed or altered entry is detectable with /api/verify.
"""
import hashlib
import json
import os
import secrets
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone

from werkzeug.security import generate_password_hash

DB_FILE = os.getenv("DATABASE_PATH", "darc_forms.db")
_d = os.path.dirname(DB_FILE)
if _d and not os.path.exists(_d):
    os.makedirs(_d, exist_ok=True)


def now_iso():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def canonical(obj):
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def sha(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def connect():
    c = sqlite3.connect(DB_FILE, isolation_level=None, check_same_thread=False, timeout=15)
    c.row_factory = sqlite3.Row
    c.execute("PRAGMA journal_mode=WAL")
    c.execute("PRAGMA foreign_keys=ON")
    c.execute("PRAGMA busy_timeout=15000")
    return c


@contextmanager
def tx():
    """One write transaction. BEGIN IMMEDIATE so two people saving at once are serialised."""
    c = connect()
    try:
        c.execute("BEGIN IMMEDIATE")
        yield c
        c.execute("COMMIT")
    except BaseException:
        try:
            c.execute("ROLLBACK")
        except sqlite3.Error:
            pass
        raise
    finally:
        c.close()


@contextmanager
def read():
    c = connect()
    try:
        yield c
    finally:
        c.close()


SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    display_name TEXT NOT NULL,
    designation TEXT DEFAULT '',
    role TEXT NOT NULL DEFAULT 'user',
    sign_slot TEXT,
    pw_hash TEXT NOT NULL,
    must_change INTEGER NOT NULL DEFAULT 1,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS papers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_by_id INTEGER NOT NULL,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS revisions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    paper_id INTEGER NOT NULL REFERENCES papers(id),
    rev_no INTEGER NOT NULL,
    data TEXT NOT NULL,
    content_hash TEXT NOT NULL,
    saved_by_id INTEGER NOT NULL,
    saved_by TEXT NOT NULL,
    saved_at TEXT NOT NULL,
    reason TEXT NOT NULL,
    UNIQUE (paper_id, rev_no)
);
CREATE TABLE IF NOT EXISTS signatures (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    paper_id INTEGER NOT NULL REFERENCES papers(id),
    rev_no INTEGER NOT NULL,
    slot TEXT NOT NULL,
    user_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    designation TEXT DEFAULT '',
    image TEXT NOT NULL,
    signed_at TEXT NOT NULL,
    content_hash TEXT NOT NULL,
    ip TEXT
);
CREATE TABLE IF NOT EXISTS audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts TEXT NOT NULL,
    user TEXT NOT NULL,
    paper_id INTEGER,
    rev_no INTEGER,
    action TEXT NOT NULL,
    detail TEXT NOT NULL,
    ip TEXT,
    prev_hash TEXT NOT NULL,
    hash TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS custom_sections (
    id TEXT PRIMARY KEY,
    no INTEGER NOT NULL,
    title TEXT NOT NULL,
    note TEXT DEFAULT '',
    kind TEXT NOT NULL,
    cols TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rev_paper ON revisions(paper_id, rev_no);
CREATE INDEX IF NOT EXISTS idx_sig_paper ON signatures(paper_id);
CREATE INDEX IF NOT EXISTS idx_audit_paper ON audit_log(paper_id);
"""

APPEND_ONLY = ["papers", "revisions", "signatures", "audit_log"]

SEED_USERS = [
    # username, display name, designation, role, signing slot
    ("emmanuel", "Emmanuel Uwimana", "", "user", "prepared"),
    ("eugenie", "Eugenie Nyiraneza", "Audit Rank (IAM)", "user", "review1"),
    ("karangwa", "Karangwa Faustin", "Director, Audit, Risk & Compliance (DARC)", "admin", "review2"),
]


def init():
    c = connect()
    try:
        for stmt in [s for s in SCHEMA.split(";") if s.strip()]:
            c.execute(stmt)
        for t in APPEND_ONLY:
            for op in ("UPDATE", "DELETE"):
                c.execute(
                    f"CREATE TRIGGER IF NOT EXISTS {t}_no_{op.lower()} BEFORE {op} ON {t} "
                    f"BEGIN SELECT RAISE(ABORT, '{t} is append-only'); END"
                )
    finally:
        c.close()
    _seed_users()
    with tx() as c:  # passwords are no longer forced to change (older databases may still carry the flag)
        c.execute("UPDATE users SET must_change=0 WHERE must_change<>0")
    _recovery_reset()


def _recovery_reset():
    """
    Lock-out recovery. If the environment variable RESET_ADMIN_PASSWORD is set, that account's password is set to it
    on start-up (default account: karangwa; choose another with RESET_ADMIN_USER). Papers and everything else are untouched.
    Remove the variable afterwards: while it is set, every restart sets the password again.
    """
    pw = os.getenv("RESET_ADMIN_PASSWORD")
    if not pw:
        return
    user = (os.getenv("RESET_ADMIN_USER") or "karangwa").strip().lower()
    if len(pw) < 8:
        print("\n RESET_ADMIN_PASSWORD ignored: it needs at least 8 characters.\n", flush=True)
        return
    with tx() as c:
        r = c.execute("SELECT id, display_name FROM users WHERE username=?", (user,)).fetchone()
        if not r:
            print(f"\n RESET_ADMIN_PASSWORD ignored: there is no account called '{user}'.\n", flush=True)
            return
        c.execute("UPDATE users SET pw_hash=?, active=1, must_change=0 WHERE id=?", (generate_password_hash(pw), r["id"]))
        audit(c, "system (recovery setting)", None, None, "password_reset", {"username": user})
    print(f"\n Recovery: the password for '{user}' was set from RESET_ADMIN_PASSWORD. Remove that variable now.\n", flush=True)


def _seed_users():
    with tx() as c:
        if c.execute("SELECT COUNT(*) FROM users").fetchone()[0]:
            return
        fixed = os.getenv("INITIAL_PASSWORD")
        print("\n" + "=" * 64)
        print(" First start: accounts created. Shown once, copy them now.")
        print(" Anyone can change their own password later from the menu.")
        print("-" * 64)
        for username, name, desig, role, slot in SEED_USERS:
            pw = fixed or secrets.token_urlsafe(9)
            c.execute(
                "INSERT INTO users(username, display_name, designation, role, sign_slot, pw_hash, must_change, created_at) "
                "VALUES (?,?,?,?,?,?,0,?)",
                (username, name, desig, role, slot, generate_password_hash(pw), now_iso()),
            )
            print(f"  {username:<10} {pw if not fixed else '(INITIAL_PASSWORD)'}   {name}")
            audit(c, name, None, None, "user_created", {"username": username, "role": role})
        print("=" * 64 + "\n", flush=True)


def get_meta(key, default=None):
    with read() as c:
        r = c.execute("SELECT value FROM meta WHERE key=?", (key,)).fetchone()
    return r[0] if r else default


def set_meta_if_absent(key, value):
    with tx() as c:
        c.execute("INSERT OR IGNORE INTO meta(key, value) VALUES (?, ?)", (key, value))
    return get_meta(key)


# ---------------------------------------------------------------------------
# Audit log (hash chained)
# ---------------------------------------------------------------------------
def _entry_hash(prev, ts, user, paper_id, rev_no, action, detail):
    return sha("|".join([prev, ts, user, str(paper_id), str(rev_no), action, detail]))


def audit(c, user, paper_id, rev_no, action, detail, ip=None):
    """Append one entry. Must be called inside tx() so it is atomic with the change it records."""
    row = c.execute("SELECT hash FROM audit_log ORDER BY id DESC LIMIT 1").fetchone()
    prev = row[0] if row else "GENESIS"
    ts = now_iso()
    d = canonical(detail)
    h = _entry_hash(prev, ts, user, paper_id, rev_no, action, d)
    c.execute(
        "INSERT INTO audit_log(ts, user, paper_id, rev_no, action, detail, ip, prev_hash, hash) VALUES (?,?,?,?,?,?,?,?,?)",
        (ts, user, paper_id, rev_no, action, d, ip, prev, h),
    )


def verify():
    problems, n_audit, n_rev, n_sig = [], 0, 0, 0
    with read() as c:
        prev = "GENESIS"
        for r in c.execute("SELECT * FROM audit_log ORDER BY id"):
            n_audit += 1
            exp = _entry_hash(prev, r["ts"], r["user"], r["paper_id"], r["rev_no"], r["action"], r["detail"])
            if r["prev_hash"] != prev:
                problems.append(f"Audit entry #{r['id']}: chain broken (an entry before it was removed or changed).")
            if r["hash"] != exp:
                problems.append(f"Audit entry #{r['id']}: content does not match its hash.")
            prev = r["hash"]
        hashes = {}
        for r in c.execute("SELECT paper_id, rev_no, data, content_hash FROM revisions"):
            n_rev += 1
            hashes[(r["paper_id"], r["rev_no"])] = r["content_hash"]
            if sha(r["data"]) != r["content_hash"]:
                problems.append(f"Submission #{r['paper_id']} revision {r['rev_no']}: saved content does not match its hash.")
        for r in c.execute("SELECT id, paper_id, rev_no, content_hash FROM signatures"):
            n_sig += 1
            if hashes.get((r["paper_id"], r["rev_no"])) != r["content_hash"]:
                problems.append(f"Signature #{r['id']} does not match the revision it was applied to.")
    return {"ok": not problems, "checked": {"audit_entries": n_audit, "revisions": n_rev, "signatures": n_sig}, "problems": problems[:20]}
