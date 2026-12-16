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
    created_at TEXT NOT NULL,
    template_id TEXT NOT NULL DEFAULT 'compliance',
    client_id TEXT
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
CREATE TABLE IF NOT EXISTS templates (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT DEFAULT '',
    active INTEGER NOT NULL DEFAULT 1,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS custom_sections (
    template_id TEXT NOT NULL DEFAULT 'compliance',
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
CREATE TABLE IF NOT EXISTS template_versions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    template_id TEXT NOT NULL,
    version INTEGER NOT NULL,
    definition TEXT NOT NULL,
    note TEXT DEFAULT '',
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE (template_id, version)
);
CREATE INDEX IF NOT EXISTS idx_rev_paper ON revisions(paper_id, rev_no);
CREATE INDEX IF NOT EXISTS idx_sig_paper ON signatures(paper_id);
CREATE INDEX IF NOT EXISTS idx_audit_paper ON audit_log(paper_id);
"""

APPEND_ONLY = ["papers", "revisions", "signatures", "audit_log", "template_versions"]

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
    _migrate()
    _seed_users()
    with tx() as c:  # passwords are no longer forced to change (older databases may still carry the flag)
        c.execute("UPDATE users SET must_change=0 WHERE must_change<>0")
    _recovery_reset()


def _migrate():
    """Bring a database made by an older version up to date without touching any data."""
    c = connect()
    try:
        def cols(t):
            return {r[1] for r in c.execute(f"PRAGMA table_info({t})")}
        if "template_id" not in cols("papers"):
            c.execute("ALTER TABLE papers ADD COLUMN template_id TEXT NOT NULL DEFAULT 'compliance'")
        if "template_version_id" not in cols("papers"):
            c.execute("ALTER TABLE papers ADD COLUMN template_version_id INTEGER")
        if "client_id" not in cols("papers"):
            c.execute("ALTER TABLE papers ADD COLUMN client_id TEXT")
        if "template_id" not in cols("custom_sections"):
            c.execute("ALTER TABLE custom_sections ADD COLUMN template_id TEXT NOT NULL DEFAULT 'compliance'")
        c.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_papers_client ON papers(created_by_id, client_id) WHERE client_id IS NOT NULL")
    finally:
        c.close()


# ---------------------------------------------------------------------------
# Backups: a consistent copy of the whole database, kept on the same volume
# ---------------------------------------------------------------------------
BACKUP_DIR = os.getenv("BACKUP_DIR") or os.path.join(os.path.dirname(os.path.abspath(DB_FILE)), "backups")
BACKUP_HOURS = float(os.getenv("BACKUP_HOURS", "6"))
BACKUP_KEEP = int(os.getenv("BACKUP_KEEP", "20"))


def backup_now(dest=None):
    """Write a consistent snapshot using SQLite's online backup (safe while the app is in use). Returns the file path."""
    os.makedirs(BACKUP_DIR, exist_ok=True)
    path = dest or os.path.join(BACKUP_DIR, datetime.now(timezone.utc).strftime("darc_%Y%m%d_%H%M%S.db"))
    src = connect()
    try:
        out = sqlite3.connect(path)
        try:
            src.backup(out)
        finally:
            out.close()
    finally:
        src.close()
    if not dest:
        files = sorted(f for f in os.listdir(BACKUP_DIR) if f.startswith("darc_") and f.endswith(".db"))
        for old in files[:-BACKUP_KEEP]:
            try:
                os.remove(os.path.join(BACKUP_DIR, old))
            except OSError:
                pass
    return path


def backup_info():
    try:
        files = sorted(f for f in os.listdir(BACKUP_DIR) if f.startswith("darc_") and f.endswith(".db"))
    except OSError:
        files = []
    return {"count": len(files), "latest": files[-1] if files else None, "every_hours": BACKUP_HOURS, "keep": BACKUP_KEEP}


def start_backup_thread():
    import threading
    import time

    def loop():
        time.sleep(30)
        while True:
            try:
                backup_now()
            except Exception as e:  # never let a backup problem take the app down
                print("backup failed:", e, flush=True)
            time.sleep(max(0.05, BACKUP_HOURS) * 3600)
    if BACKUP_HOURS > 0:
        threading.Thread(target=loop, daemon=True, name="backups").start()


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


def _open_ro(path):
    c = sqlite3.connect(f"file:{path}?mode=ro", uri=True, timeout=15)
    c.row_factory = sqlite3.Row
    return c


def verify(path=None):
    """Re-check every saved revision, signature and audit entry. With a path, checks a backup file instead of the live data."""
    problems, n_audit, n_rev, n_sig = [], 0, 0, 0
    c = _open_ro(path) if path else connect()
    try:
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
    finally:
        c.close()
    return {"ok": not problems, "checked": {"audit_entries": n_audit, "revisions": n_rev, "signatures": n_sig}, "problems": problems[:20]}


# ---------------------------------------------------------------------------
# Zip backups and restore
# ---------------------------------------------------------------------------
BEFORE_DIR = os.path.join(BACKUP_DIR, "before_restore")
MAX_RESTORE_BYTES = 800 * 1024 * 1024
REQUIRED_TABLES = {"users", "papers", "revisions", "signatures", "audit_log"}
APP_NAME = "RMS DARC working papers"
README_TXT = (
    "RMS DARC working papers: backup\r\n"
    "==============================\r\n\r\n"
    "This zip holds a complete copy of the system at the time it was made: every paper, revision, signature,\r\n"
    "the change history, the people and the paper types.\r\n\r\n"
    "To put it back (for example after something was lost):\r\n"
    "  1. Sign in as an administrator and open the Backup page.\r\n"
    "  2. Under 'Restore from a backup', choose THIS zip file (do not unzip it).\r\n"
    "  3. Check the summary, type your password, and press Restore.\r\n\r\n"
    "Keep this file somewhere safe (a second computer, email, or cloud drive). It contains confidential audit information.\r\n"
)


def _counts(c):
    def n(t):
        try:
            return c.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0]
        except sqlite3.Error:
            return 0
    return {"papers": n("papers"), "revisions": n("revisions"), "signatures": n("signatures"), "people": n("users"),
            "paper_types": n("templates"), "history_entries": n("audit_log")}


def make_backup_zip(dest_zip, source_db=None):
    """Write a zip containing a consistent snapshot of the database (or of an existing backup file) plus a manifest."""
    import tempfile
    import zipfile
    tmpdir = tempfile.mkdtemp(prefix="darc_zip_")
    try:
        dbfile = os.path.join(tmpdir, "database.db")
        if source_db:
            import shutil as _sh
            _sh.copyfile(source_db, dbfile)
        else:
            backup_now(dbfile)
        c = _open_ro(dbfile)
        try:
            counts = _counts(c)
        finally:
            c.close()
        h = hashlib.sha256()
        with open(dbfile, "rb") as f:
            for chunk in iter(lambda: f.read(1 << 20), b""):
                h.update(chunk)
        manifest = {"app": APP_NAME, "format": 1, "created_at": now_iso(), "database_file": "database.db",
                    "database_sha256": h.hexdigest(), "database_bytes": os.path.getsize(dbfile), "counts": counts}
        with zipfile.ZipFile(dest_zip, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as z:
            z.writestr("READ ME FIRST.txt", README_TXT)
            z.writestr("manifest.json", json.dumps(manifest, indent=2))
            z.write(dbfile, "database.db")
        return manifest
    finally:
        import shutil
        shutil.rmtree(tmpdir, ignore_errors=True)


def _extract_zip(zip_path, out):
    import zipfile
    manifest = None
    with zipfile.ZipFile(zip_path) as z:
        names = {i.filename: i for i in z.infolist() if not i.is_dir()}
        if "manifest.json" in names and names["manifest.json"].file_size < 1_000_000:
            try:
                manifest = json.loads(z.read("manifest.json").decode("utf-8"))
            except Exception:
                manifest = None
        cand = [i for n, i in names.items() if os.path.basename(n).lower().endswith(".db") and not os.path.basename(n).startswith(".")]
        if not cand:
            raise ValueError("This zip does not contain a database file. Choose the backup zip that was downloaded from the Backup page.")
        info = max(cand, key=lambda i: i.file_size)
        if info.file_size > MAX_RESTORE_BYTES:
            raise ValueError("That backup is too large to restore here.")
        written = 0
        with z.open(info) as src, open(out, "wb") as dst:
            for chunk in iter(lambda: src.read(1 << 20), b""):
                written += len(chunk)
                if written > MAX_RESTORE_BYTES:
                    raise ValueError("That backup is too large to restore here.")
                dst.write(chunk)
    return out, manifest


def extract_database(upload_path, workdir):
    """Accept a backup zip or a raw .db file. Returns (path_to_db, manifest_or_None). Raises ValueError with a readable message."""
    import shutil
    import zipfile
    out = os.path.join(workdir, "restore.db")
    if zipfile.is_zipfile(upload_path):
        try:
            return _extract_zip(upload_path, out)
        except (zipfile.BadZipFile, EOFError, OSError):
            raise ValueError("This backup zip is damaged (it did not download or copy completely). Use another copy of the backup.")
    with open(upload_path, "rb") as f:
        if f.read(16) != b"SQLite format 3\x00":
            raise ValueError("That file is not a backup. Choose the zip that was downloaded from the Backup page.")
    shutil.copyfile(upload_path, out)
    return out, None


def inspect_database(path, manifest=None):
    """Check that a file really is a healthy, untampered backup of this system. Returns a summary or raises ValueError."""
    if manifest and manifest.get("database_sha256"):
        h = hashlib.sha256()
        with open(path, "rb") as f:
            for chunk in iter(lambda: f.read(1 << 20), b""):
                h.update(chunk)
        if h.hexdigest() != manifest["database_sha256"]:
            raise ValueError("This backup file was changed or damaged after it was made, so it cannot be trusted. Use another backup.")
    try:
        c = _open_ro(path)
    except sqlite3.Error:
        raise ValueError("That file could not be opened as a backup.")
    try:
        try:
            ok = c.execute("PRAGMA integrity_check").fetchone()[0]
        except sqlite3.Error:
            raise ValueError("That file is damaged and cannot be read.")
        if ok != "ok":
            raise ValueError("That backup file is damaged (the database check failed).")
        tables = {r[0] for r in c.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        if not REQUIRED_TABLES <= tables:
            raise ValueError("That file is a database, but not a backup of this system.")
        counts = _counts(c)
        last = c.execute("SELECT MAX(saved_at) FROM revisions").fetchone()[0]
        admins = c.execute("SELECT COUNT(*) FROM users WHERE role='admin' AND active=1").fetchone()[0]
    finally:
        c.close()
    if not admins:
        raise ValueError("That backup has no active administrator, so nobody could sign in after restoring it.")
    v = verify(path)
    if not v["ok"]:
        raise ValueError("The tamper check failed for this backup: " + (v["problems"][0] if v["problems"] else "records do not match"))
    return {"counts": counts, "made_at": (manifest or {}).get("created_at"), "last_activity": last, "tamper_check": "passed",
            "checked": v["checked"], "has_manifest": bool(manifest)}


def restore_database(src_path):
    """Replace everything in the live database with the contents of src_path. A safety copy of what was there is kept first."""
    os.makedirs(BEFORE_DIR, exist_ok=True)
    safety = os.path.join(BEFORE_DIR, datetime.now(timezone.utc).strftime("before_restore_%Y%m%d_%H%M%S.db"))
    backup_now(safety)
    olds = sorted(f for f in os.listdir(BEFORE_DIR) if f.endswith(".db"))
    for f in olds[:-10]:
        try:
            os.remove(os.path.join(BEFORE_DIR, f))
        except OSError:
            pass
    src = _open_ro(src_path)
    dst = connect()
    try:
        src.backup(dst)
    finally:
        src.close()
        dst.close()
    init()  # bring an older backup up to date, re-create protections, keep recovery settings working
    return safety


def list_backups():
    out = []
    for folder, kind in ((BACKUP_DIR, "automatic"), (BEFORE_DIR, "before a restore")):
        try:
            names = sorted(f for f in os.listdir(folder) if f.endswith(".db"))
        except OSError:
            names = []
        for f in names:
            p = os.path.join(folder, f)
            try:
                st = os.stat(p)
            except OSError:
                continue
            out.append({"name": f, "kind": kind, "bytes": st.st_size,
                        "made_at": datetime.fromtimestamp(st.st_mtime, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                        "folder": "before_restore" if kind != "automatic" else ""})
    out.sort(key=lambda x: x["made_at"], reverse=True)
    return out
