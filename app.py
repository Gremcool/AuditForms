"""
app.py
------
DARC Standard Compliance Audit Working Paper: online form.

Run locally:   python app.py            (then open http://localhost:8000)
Production:    gunicorn app:app         (see Procfile; set DATABASE_PATH to a persistent volume)
"""
import base64
import io
import json
import os
import re
import secrets
import threading
import time
from datetime import datetime, timedelta
from functools import wraps

from flask import Flask, jsonify, request, send_file, send_from_directory, session
from werkzeug.middleware.proxy_fix import ProxyFix
from werkzeug.security import check_password_hash, generate_password_hash

import db
import defn
import export
import schema

db.init()
db.start_backup_thread()

app = Flask(__name__, static_folder="static", static_url_path="/static")
app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1)
app.config.update(
    SECRET_KEY=os.getenv("SECRET_KEY") or db.set_meta_if_absent("secret_key", secrets.token_hex(32)),
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SAMESITE="Lax",
    SESSION_COOKIE_SECURE=os.getenv("COOKIE_SECURE", "1") != "0",
    PERMANENT_SESSION_LIFETIME=timedelta(hours=12),
    MAX_CONTENT_LENGTH=900 * 1024 * 1024,  # only the restore upload may be large; everything else is capped below
)

DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_fails = {}  # (ip, username) -> [timestamps]


# ---------------------------------------------------------------------------
# helpers
# ---------------------------------------------------------------------------
def _first_version_id(c, tid):
    r = c.execute("SELECT id FROM template_versions WHERE template_id=? ORDER BY version LIMIT 1", (tid,)).fetchone()
    return r["id"] if r else None


def load_template(tid, version_id=None):
    """(meta, sections) of a paper type: its latest version, or one specific version. (None, None) if it does not exist."""
    with db.read() as c:
        row = c.execute("SELECT id, name, description, active FROM templates WHERE id=?", (tid,)).fetchone()
        if not row:
            return None, None
        row = dict(row)
        v = None
        if version_id:
            v = c.execute("SELECT id, version, definition FROM template_versions WHERE id=? AND template_id=?", (version_id, tid)).fetchone()
        if not v:
            v = c.execute("SELECT id, version, definition FROM template_versions WHERE template_id=? ORDER BY version DESC LIMIT 1", (tid,)).fetchone()
    if not v:
        return None, None
    d = json.loads(v["definition"])
    meta = schema.template_meta(tid, row)
    meta.update(name=row["name"], active=bool(row["active"]))
    if row["description"]:
        meta["description"] = row["description"]
    meta.update(d.get("header") or {})
    meta["version_id"], meta["version"] = v["id"], v["version"]
    return meta, d["sections"]


def paper_template(p):
    """The paper type exactly as it was when this paper was started (older papers use the first saved version)."""
    vid = p["template_version_id"]
    if not vid:
        with db.read() as c:
            vid = _first_version_id(c, p["template_id"])
    return load_template(p["template_id"], vid)


def list_templates(include_archived=False):
    with db.read() as c:
        rows = [dict(r) for r in c.execute("SELECT id, name, description, active FROM templates ORDER BY rowid")]
    out = []
    for r in rows:
        m = schema.template_meta(r["id"], r)
        m.update(name=r["name"], active=bool(r["active"]))
        if r["description"]:
            m["description"] = r["description"]
        out.append(m)
    return [m for m in out if include_archived or m.get("active", True)]


def ensure_versions():
    """Make sure every paper type is stored with at least one saved version (also upgrades older databases)."""
    now = db.now_iso()
    with db.tx() as c:
        for tid, t in schema.TEMPLATES.items():
            if not c.execute("SELECT 1 FROM templates WHERE id=?", (tid,)).fetchone():
                c.execute("INSERT INTO templates(id, name, description, active, created_by, created_at) VALUES (?,?,?,1,'system',?)",
                          (tid, t["name"], t["description"], now))
        for r in c.execute("SELECT id, name, description, active FROM templates").fetchall():
            if c.execute("SELECT 1 FROM template_versions WHERE template_id=?", (r["id"],)).fetchone():
                continue
            custom = [dict(x) for x in c.execute(
                "SELECT id, no, title, note, kind, cols, active FROM custom_sections WHERE template_id=? ORDER BY no, rowid", (r["id"],))]
            c.execute("INSERT INTO template_versions(template_id, version, definition, note, created_by, created_at) VALUES (?,?,?,?,?,?)",
                      (r["id"], 1, defn.canonical(defn.snapshot(r["id"], dict(r), custom)), "Original version", "system", now))


ensure_versions()


def slot_defaults():
    out = {}
    with db.read() as c:
        for r in c.execute("SELECT sign_slot, display_name, designation FROM users WHERE active=1 AND sign_slot IS NOT NULL ORDER BY id"):
            out.setdefault(r["sign_slot"], {"name": r["display_name"], "designation": r["designation"] or ""})
    return out


def err(msg, code=400, **extra):
    return jsonify({"error": msg, **extra}), code


def ip():
    return request.access_route[0] if request.access_route else request.remote_addr


def current_user():
    uid = session.get("uid")
    if not uid:
        return None
    with db.read() as c:
        u = c.execute("SELECT * FROM users WHERE id=? AND active=1", (uid,)).fetchone()
    return u


def public_user(u):
    return {
        "id": u["id"], "username": u["username"], "name": u["display_name"], "designation": u["designation"],
        "role": u["role"], "slot": u["sign_slot"], "must_change": False,
    }


def login_required(fn=None, admin=False, allow_pending=False):
    def deco(f):
        @wraps(f)
        def wrapper(*a, **kw):
            u = current_user()
            if not u:
                return err("Please sign in.", 401)
            if admin and u["role"] != "admin":
                return err("Only an administrator can do this.", 403)
            return f(u, *a, **kw)
        return wrapper
    return deco(fn) if fn else deco


@app.before_request
def csrf_guard():
    if request.path.startswith("/api/") and request.method not in ("GET", "HEAD", "OPTIONS"):
        if (request.content_length or 0) > 4 * 1024 * 1024 and not request.path.startswith("/api/restore/"):
            return err("That is too large to save.", 413)
        if request.headers.get("X-Requested-With") != "darc":
            return err("Request blocked.", 403)


@app.after_request
def headers(resp):
    resp.headers["X-Content-Type-Options"] = "nosniff"
    resp.headers["X-Frame-Options"] = "DENY"
    resp.headers["Referrer-Policy"] = "same-origin"
    resp.headers["Content-Security-Policy"] = (
        "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; "
        "font-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
    )
    if request.path.startswith("/api/") or request.path == "/":
        resp.headers["Cache-Control"] = "no-store"
    return resp


@app.errorhandler(Exception)
def unexpected(e):
    from werkzeug.exceptions import HTTPException
    import sqlite3
    if isinstance(e, HTTPException):
        if request.path.startswith("/api/"):
            return err(e.description or "Request failed.", e.code or 400)
        return e
    if isinstance(e, sqlite3.OperationalError) and "locked" in str(e).lower():
        return err("The system is busy for a moment. Please try again.", 503)
    app.logger.exception("Unhandled error on %s", request.path)
    return err("Something went wrong on the server. Your work was not lost; try again in a moment.", 500)


@app.errorhandler(413)
def too_big(_):
    return err("That is too large to save.", 413)


# ---------------------------------------------------------------------------
# pages
# ---------------------------------------------------------------------------
@app.get("/")
def index():
    return send_from_directory("static", "index.html")


@app.get("/healthz")
def healthz():
    try:
        with db.read() as c:
            c.execute("SELECT 1").fetchone()
        return "ok"
    except Exception:
        return "database unavailable", 503


@app.get("/api/templates")
@login_required
def get_templates(u):
    return jsonify({"templates": list_templates(include_archived=(u["role"] == "admin" and request.args.get("all") == "1"))})


@app.get("/api/schema")
@login_required
def get_schema(u):
    tid = request.args.get("template") or "compliance"
    meta, secs = load_template(tid)
    if not meta:
        return err("That paper type does not exist.", 404)
    return jsonify({"template": meta, "sections": secs, "slot_defaults": slot_defaults()})


# ---------------------------------------------------------------------------
# auth
# ---------------------------------------------------------------------------
@app.get("/api/me")
def me():
    u = current_user()
    return jsonify({"user": public_user(u) if u else None})


@app.post("/api/login")
def login():
    b = request.get_json(silent=True) or {}
    username = str(b.get("username", "")).strip().lower()
    key = (ip(), username)
    now = time.time()
    recent = [t for t in _fails.get(key, []) if now - t < 300]
    if len(recent) >= 5:
        return err("Too many attempts. Wait five minutes and try again.", 429)
    with db.read() as c:
        u = c.execute("SELECT * FROM users WHERE username=? AND active=1", (username,)).fetchone()
    if not u or not check_password_hash(u["pw_hash"], str(b.get("password", ""))):
        recent.append(now)
        _fails[key] = recent
        with db.tx() as c:
            db.audit(c, username or "unknown", None, None, "login_failed", {}, ip())
        return err("Username or password is not correct.", 401)
    _fails.pop(key, None)
    session.clear()
    session.permanent = True
    session["uid"] = u["id"]
    with db.tx() as c:
        db.audit(c, u["display_name"], None, None, "login", {}, ip())
    return jsonify({"user": public_user(u)})


@app.post("/api/logout")
def logout():
    session.clear()
    return jsonify({"ok": True})


def _check_new_password(pw, old):
    if len(pw) < 10:
        return "Use at least 10 characters."
    if pw == old:
        return "Choose a password different from the current one."
    if pw.lower() in ("password123", "1234567890"):
        return "That password is too easy to guess."
    return None


@app.post("/api/change-password")
@login_required(allow_pending=True)
def change_password(u):
    b = request.get_json(silent=True) or {}
    old, new = str(b.get("old", "")), str(b.get("new", ""))
    if not check_password_hash(u["pw_hash"], old):
        return err("Current password is not correct.", 400)
    msg = _check_new_password(new, old)
    if msg:
        return err(msg)
    with db.tx() as c:
        c.execute("UPDATE users SET pw_hash=?, must_change=0 WHERE id=?", (generate_password_hash(new), u["id"]))
        db.audit(c, u["display_name"], None, None, "password_changed", {}, ip())
    return jsonify({"ok": True})


# ---------------------------------------------------------------------------
# submissions
# ---------------------------------------------------------------------------
def _sig_summary(sigs, latest_hash):
    """slot -> {'state': 'valid'|'stale', ...} using the latest signature per slot."""
    out = {}
    for s in sigs:
        out[s["slot"]] = s  # later rows override earlier ones (ordered by id)
    return {k: ("valid" if v["content_hash"] == latest_hash else "stale") for k, v in out.items()}


_SUMMARY = {}  # (paper_id, rev_no) -> small summary. Revisions never change, so a summary never goes stale.


def _summarise(d):
    s1 = d.get("s1", {})
    return {"wp_ref": s1.get("wp_ref", ""), "title": s1.get("engagement_title", ""), "entity": s1.get("entity", ""),
            "form_date": (d.get("_meta") or {}).get("form_date", ""), "review_status": schema.review_status_of(d)}


@app.get("/api/papers")
@login_required
def list_papers(u):
    q = (request.args.get("q") or "").strip().lower()
    with db.read() as c:
        rows = c.execute(
            "SELECT p.id, p.template_id, p.created_at, p.created_by, r.rev_no, r.content_hash, r.saved_at, r.saved_by "
            "FROM papers p JOIN revisions r ON r.paper_id = p.id "
            "AND r.rev_no = (SELECT MAX(rev_no) FROM revisions WHERE paper_id = p.id) "
            "ORDER BY p.id DESC LIMIT 2000"
        ).fetchall()
        for r in rows:  # only papers not seen before are read and parsed
            if (r["id"], r["rev_no"]) not in _SUMMARY:
                row = c.execute("SELECT data FROM revisions WHERE paper_id=? AND rev_no=?", (r["id"], r["rev_no"])).fetchone()
                _SUMMARY[(r["id"], r["rev_no"])] = _summarise(json.loads(row["data"]))
        sigs = c.execute("SELECT paper_id, slot, content_hash FROM signatures ORDER BY id").fetchall()
    by_paper = {}
    for s in sigs:
        by_paper.setdefault(s["paper_id"], []).append(s)
    names = {m["id"]: m["name"] for m in list_templates(include_archived=True)}
    out = []
    for r in rows:
        sm = _SUMMARY[(r["id"], r["rev_no"])]
        item = {
            "id": r["id"], "wp_ref": sm["wp_ref"], "title": sm["title"], "entity": sm["entity"], "form_date": sm["form_date"],
            "created_at": r["created_at"], "created_by": r["created_by"], "rev_no": r["rev_no"],
            "saved_at": r["saved_at"], "saved_by": r["saved_by"], "review_status": sm["review_status"],
            "template_id": r["template_id"], "template_name": names.get(r["template_id"], r["template_id"]),
            "signatures": _sig_summary(by_paper.get(r["id"], []), r["content_hash"]),
        }
        hay = " ".join([item["wp_ref"], item["title"], item["entity"], item["created_by"], item["form_date"], str(item["id"]), item["template_name"]]).lower()
        if not q or q in hay:
            out.append(item)
    return jsonify({"papers": out[:1000], "total": len(out)})


def _validate_head(data, sections):
    head = next((s for s in sections if s["id"] == "s1"), None)
    for f in (head or {}).get("fields", []):
        if not f.get("req"):
            continue
        v = data["s1"].get(f["k"])
        ok = bool(v.get("from")) if f.get("type") == "daterange" else bool(v)
        if not ok:
            return f"{f['label']} is required."
    if not DATE_RE.match(data["_meta"]["form_date"]):
        return "Choose the date this form is for."
    return None


@app.post("/api/papers")
@login_required
def create_paper(u):
    b = request.get_json(silent=True) or {}
    tid = str(b.get("template") or "compliance")
    meta, secs = load_template(tid)
    if not meta or not meta.get("active", True):
        return err("That paper type is not available.", 404)
    try:
        data = schema.normalize(b.get("data"), secs)
    except ValueError as e:
        return err(str(e))
    msg = _validate_head(data, secs)
    if msg:
        return err(msg)
    text = db.canonical(data)
    h = db.sha(text)
    client_id = str(b.get("client_id") or "")[:64] or None
    with db.tx() as c:
        if client_id:  # a double-click or a network retry must never create the paper twice
            dup = c.execute("SELECT id FROM papers WHERE created_by_id=? AND client_id=?", (u["id"], client_id)).fetchone()
            if dup:
                return jsonify({"id": dup["id"], "rev_no": 1, "duplicate": True})
        pid = c.execute(
            "INSERT INTO papers(created_by_id, created_by, created_at, template_id, template_version_id, client_id) VALUES (?,?,?,?,?,?)",
            (u["id"], u["display_name"], db.now_iso(), tid, meta["version_id"], client_id)
        ).lastrowid
        c.execute(
            "INSERT INTO revisions(paper_id, rev_no, data, content_hash, saved_by_id, saved_by, saved_at, reason) VALUES (?,?,?,?,?,?,?,?)",
            (pid, 1, text, h, u["id"], u["display_name"], db.now_iso(), "Initial submission"),
        )
        db.audit(c, u["display_name"], pid, 1, "created",
                 {"wp_ref": data["s1"]["wp_ref"], "form_date": data["_meta"]["form_date"], "hash": h, "template": meta["name"]}, ip())
    return jsonify({"id": pid, "rev_no": 1})


def _load_paper(c, pid):
    p = c.execute("SELECT * FROM papers WHERE id=?", (pid,)).fetchone()
    if not p:
        return None, None
    revs = c.execute(
        "SELECT rev_no, content_hash, saved_by, saved_at, reason FROM revisions WHERE paper_id=? ORDER BY rev_no", (pid,)
    ).fetchall()
    return p, [dict(r) for r in revs]


@app.get("/api/papers/<int:pid>")
@login_required
def get_paper(u, pid):
    with db.read() as c:
        p, revs = _load_paper(c, pid)
        if not p:
            return err("Submission not found.", 404)
        latest = revs[-1]["rev_no"]
        want = request.args.get("rev", type=int) or latest
        r = c.execute("SELECT data, content_hash FROM revisions WHERE paper_id=? AND rev_no=?", (pid, want)).fetchone()
        if not r:
            return err("Revision not found.", 404)
        sigs = c.execute(
            "SELECT id, rev_no, slot, name, designation, image, signed_at, content_hash FROM signatures WHERE paper_id=? ORDER BY id", (pid,)
        ).fetchall()
    tmeta, secs = paper_template(p)
    return jsonify({
        "schema": {"template": tmeta, "sections": secs, "slot_defaults": slot_defaults()},
        "id": pid, "template": p["template_id"], "created_at": p["created_at"], "created_by": p["created_by"],
        "latest_rev": latest, "rev_no": want, "content_hash": r["content_hash"],
        "data": json.loads(r["data"]), "revisions": revs, "signatures": [dict(s) for s in sigs],
    })


@app.put("/api/papers/<int:pid>")
@login_required
def revise_paper(u, pid):
    b = request.get_json(silent=True) or {}
    reason = str(b.get("reason", "")).strip()
    if len(reason) < 3:
        return err("Say why you are changing this submission (it is kept in the audit trail).")
    with db.read() as c:
        prow = c.execute("SELECT template_id, template_version_id FROM papers WHERE id=?", (pid,)).fetchone()
    if not prow:
        return err("Submission not found.", 404)
    meta, secs = paper_template(prow)
    try:
        data = schema.normalize(b.get("data"), secs)
    except ValueError as e:
        return err(str(e))
    msg = _validate_head(data, secs)
    if msg:
        return err(msg)
    text = db.canonical(data)
    h = db.sha(text)
    with db.tx() as c:
        last = c.execute("SELECT rev_no, data, content_hash FROM revisions WHERE paper_id=? ORDER BY rev_no DESC LIMIT 1", (pid,)).fetchone()
        if not last:
            return err("Submission not found.", 404)
        if int(b.get("base_rev") or 0) != last["rev_no"]:
            return err(f"Someone saved revision {last['rev_no']} while you were editing. Open the latest version and apply your changes again.", 409,
                       latest_rev=last["rev_no"])
        if h == last["content_hash"]:
            return jsonify({"unchanged": True, "rev_no": last["rev_no"]})
        changes = schema.diff(json.loads(last["data"]), data, secs)
        n = last["rev_no"] + 1
        c.execute(
            "INSERT INTO revisions(paper_id, rev_no, data, content_hash, saved_by_id, saved_by, saved_at, reason) VALUES (?,?,?,?,?,?,?,?)",
            (pid, n, text, h, u["id"], u["display_name"], db.now_iso(), reason[:500]),
        )
        db.audit(c, u["display_name"], pid, n, "revised",
                 {"reason": reason[:500], "hash": h, "n_changes": len(changes), "changes": changes[:400]}, ip())
    return jsonify({"id": pid, "rev_no": n})


_DOCX_CACHE = {}          # a saved revision never changes, so its finished file can be reused
_DOCX_ORDER = []
_DOCX_LOCK = threading.Lock()
_DOCX_SLOTS = threading.BoundedSemaphore(2)  # at most two files are built at once; everything else stays responsive


@app.get("/api/papers/<int:pid>/download")
@login_required
def download(u, pid):
    want = request.args.get("rev", type=int)
    with db.tx() as c:
        p = c.execute("SELECT * FROM papers WHERE id=?", (pid,)).fetchone()
        if not p:
            return err("Submission not found.", 404)
        latest = c.execute("SELECT MAX(rev_no) FROM revisions WHERE paper_id=?", (pid,)).fetchone()[0]
        n = want or latest
        r = c.execute("SELECT * FROM revisions WHERE paper_id=? AND rev_no=?", (pid, n)).fetchone()
        if not r:
            return err("Revision not found.", 404)
        first = c.execute("SELECT saved_at, saved_by FROM revisions WHERE paper_id=? AND rev_no=1", (pid,)).fetchone()
        sigs = [dict(s) for s in c.execute(
            "SELECT id, slot, name, designation, image, signed_at, content_hash FROM signatures WHERE paper_id=? ORDER BY id", (pid,))]
        db.audit(c, u["display_name"], pid, n, "downloaded", {"format": "docx", "hash": r["content_hash"]}, ip())
    data = json.loads(r["data"])
    meta = {"id": pid, "rev_no": n, "latest_rev": latest, "content_hash": r["content_hash"], "created_at": p["created_at"],
            "created_by": p["created_by"], "saved_at": r["saved_at"], "saved_by": r["saved_by"]}
    tmeta, secs = paper_template(p)
    key = (pid, n, r["content_hash"], max([s["id"] for s in sigs] or [0]), db.sha(json.dumps(secs, sort_keys=True)))
    with _DOCX_LOCK:
        blob = _DOCX_CACHE.get(key)
    if blob is None:
        with _DOCX_SLOTS:
            buf = export.build_docx(data, meta, sigs, secs, tmeta)
        blob = buf.getvalue()
        with _DOCX_LOCK:
            _DOCX_CACHE[key] = blob
            _DOCX_ORDER.append(key)
            while len(_DOCX_ORDER) > 40:
                _DOCX_CACHE.pop(_DOCX_ORDER.pop(0), None)
    buf = io.BytesIO(blob)
    ref = re.sub(r"[^A-Za-z0-9._-]", "_", data["s1"].get("wp_ref") or f"submission-{pid}")
    return send_file(buf, as_attachment=True, download_name=f"{ref}_rev{n}.docx",
                     mimetype="application/vnd.openxmlformats-officedocument.wordprocessingml.document")


@app.get("/api/papers/<int:pid>/audit")
@login_required
def paper_audit(u, pid):
    with db.read() as c:
        if not c.execute("SELECT 1 FROM papers WHERE id=?", (pid,)).fetchone():
            return err("Submission not found.", 404)
        rows = c.execute("SELECT id, ts, user, rev_no, action, detail, ip FROM audit_log WHERE paper_id=? ORDER BY id", (pid,)).fetchall()
    out = []
    for r in rows:
        d = dict(r)
        d["detail"] = json.loads(r["detail"])
        out.append(d)
    return jsonify({"entries": out})


@app.get("/api/verify")
@login_required
def verify(u):
    return jsonify(db.verify())


# ---------------------------------------------------------------------------
# signing
# ---------------------------------------------------------------------------
def _valid_png(data_url):
    pre = "data:image/png;base64,"
    if not isinstance(data_url, str) or not data_url.startswith(pre) or len(data_url) > 300_000:
        return False
    try:
        raw = base64.b64decode(data_url[len(pre):], validate=True)
    except Exception:
        return False
    return raw[:8] == b"\x89PNG\r\n\x1a\n"


@app.post("/api/papers/<int:pid>/sign")
@login_required
def sign(u, pid):
    b = request.get_json(silent=True) or {}
    slot = b.get("slot")
    if slot not in schema.SLOTS:
        return err("Unknown sign-off line.")
    if u["sign_slot"] != slot:
        return err(f"Your account signs the '{schema.SLOT_LABEL.get(u['sign_slot'], 'n/a')}' line only.", 403)
    if not check_password_hash(u["pw_hash"], str(b.get("password", ""))):
        return err("Password is not correct.", 403)
    if not _valid_png(b.get("image")):
        return err("Add your signature first.")
    with db.tx() as c:
        last = c.execute("SELECT rev_no, data, content_hash FROM revisions WHERE paper_id=? ORDER BY rev_no DESC LIMIT 1", (pid,)).fetchone()
        if not last:
            return err("Submission not found.", 404)
        if int(b.get("rev_no") or 0) != last["rev_no"]:
            return err("This submission changed. Reload it and review the latest revision before signing.", 409)
        dup = c.execute("SELECT 1 FROM signatures WHERE paper_id=? AND slot=? AND content_hash=?", (pid, slot, last["content_hash"])).fetchone()
        if dup:
            return err("This line is already signed on the current revision.", 409)
        data = json.loads(last["data"])
        trow = c.execute("SELECT template_id, template_version_id FROM papers WHERE id=?", (pid,)).fetchone()
        so = schema.signoff_section(paper_template(trow)[1] or [])
        desig = ((data.get(so["id"]) if so else {}) or {}).get(slot, {}).get("designation") or u["designation"] or ""
        c.execute(
            "INSERT INTO signatures(paper_id, rev_no, slot, user_id, name, designation, image, signed_at, content_hash, ip) VALUES (?,?,?,?,?,?,?,?,?,?)",
            (pid, last["rev_no"], slot, u["id"], u["display_name"], desig, b["image"], db.now_iso(), last["content_hash"], ip()),
        )
        db.audit(c, u["display_name"], pid, last["rev_no"], "signed",
                 {"slot": slot, "label": schema.SLOT_LABEL[slot], "hash": last["content_hash"]}, ip())
    return jsonify({"ok": True})


# ---------------------------------------------------------------------------
# administration (people)
# ---------------------------------------------------------------------------
def _clean_username(raw):
    return re.sub(r"[^a-z0-9._-]", "", str(raw or "").lower())[:40]


@app.get("/api/users")
@login_required(admin=True)
def users(u):
    with db.read() as c:
        rows = c.execute("SELECT id, username, display_name, designation, role, sign_slot, active FROM users ORDER BY id").fetchall()
    return jsonify({"users": [dict(r) for r in rows], "slots": [{"k": k, "label": schema.SLOT_LABEL[k]} for k in schema.SLOTS]})


@app.post("/api/users")
@login_required(admin=True)
def add_user(u):
    b = request.get_json(silent=True) or {}
    name = str(b.get("name", "")).strip()[:100]
    username = _clean_username(b.get("username")) or _clean_username(name.split(" ")[0] if name else "")
    if not username or not name:
        return err("Enter the person's full name.")
    password = str(b.get("password") or "").strip() or secrets.token_urlsafe(9)
    if len(password) < 8:
        return err("The password needs at least 8 characters.")
    slot = b.get("slot") if b.get("slot") in schema.SLOTS else None
    role = "admin" if b.get("role") == "admin" else "user"
    with db.tx() as c:
        if c.execute("SELECT 1 FROM users WHERE username=?", (username,)).fetchone():
            return err(f"The username '{username}' is already taken. Change it and try again.", 409)
        c.execute(
            "INSERT INTO users(username, display_name, designation, role, sign_slot, pw_hash, must_change, created_at) VALUES (?,?,?,?,?,?,0,?)",
            (username, name, str(b.get("designation", "")).strip()[:150], role, slot, generate_password_hash(password), db.now_iso()),
        )
        db.audit(c, u["display_name"], None, None, "user_created", {"username": username, "role": role, "slot": slot}, ip())
    return jsonify({"username": username, "name": name, "password": password})


@app.post("/api/users/<int:uid>/update")
@login_required(admin=True)
def update_user(u, uid):
    b = request.get_json(silent=True) or {}
    slot = b.get("slot") if b.get("slot") in schema.SLOTS else None
    role = "admin" if b.get("role") == "admin" else "user"
    if uid == u["id"] and role != "admin":
        return err("You cannot remove your own administrator access.")
    with db.tx() as c:
        t = c.execute("SELECT username FROM users WHERE id=?", (uid,)).fetchone()
        if not t:
            return err("User not found.", 404)
        c.execute("UPDATE users SET sign_slot=?, role=? WHERE id=?", (slot, role, uid))
        db.audit(c, u["display_name"], None, None, "user_updated", {"username": t["username"], "role": role, "slot": slot}, ip())
    return jsonify({"ok": True})


@app.post("/api/users/<int:uid>/reset")
@login_required(admin=True)
def reset_user(u, uid):
    b = request.get_json(silent=True) or {}
    password = str(b.get("password") or "").strip() or secrets.token_urlsafe(9)
    if len(password) < 8:
        return err("The password needs at least 8 characters.")
    with db.tx() as c:
        t = c.execute("SELECT username, display_name FROM users WHERE id=?", (uid,)).fetchone()
        if not t:
            return err("User not found.", 404)
        c.execute("UPDATE users SET pw_hash=?, must_change=0 WHERE id=?", (generate_password_hash(password), uid))
        db.audit(c, u["display_name"], None, None, "password_reset", {"username": t["username"]}, ip())
    return jsonify({"username": t["username"], "name": t["display_name"], "password": password})


@app.post("/api/users/<int:uid>/active")
@login_required(admin=True)
def set_active(u, uid):
    on = 1 if (request.get_json(silent=True) or {}).get("active") else 0
    if uid == u["id"] and not on:
        return err("You cannot deactivate your own account.")
    with db.tx() as c:
        t = c.execute("SELECT username FROM users WHERE id=?", (uid,)).fetchone()
        if not t:
            return err("User not found.", 404)
        c.execute("UPDATE users SET active=? WHERE id=?", (on, uid))
        db.audit(c, u["display_name"], None, None, "user_active" if on else "user_deactivated", {"username": t["username"]}, ip())
    return jsonify({"ok": True})


# ---------------------------------------------------------------------------
# administration (paper types and their sections)
# ---------------------------------------------------------------------------
def _defn_changes(old, new):
    """Plain-language list of what changed between two versions of a paper type (kept in the history)."""
    out = []
    o = {s["id"]: s for s in old["sections"]}
    n = {s["id"]: s for s in new["sections"]}
    for s in new["sections"]:
        if s["id"] not in o:
            out.append(f"Added section \u201c{s['short']}\u201d")
    for s in old["sections"]:
        if s["id"] not in n:
            out.append(f"Removed section \u201c{s['short']}\u201d")
    for s in new["sections"]:
        a = o.get(s["id"])
        if a and a["title"] != s["title"]:
            out.append(f"Renamed \u201c{a['short']}\u201d to \u201c{s['short']}\u201d")
        elif a and defn.canonical(a) != defn.canonical(s):
            out.append(f"Changed \u201c{s['short']}\u201d")
    if [x["id"] for x in old["sections"] if x["id"] in n] != [x["id"] for x in new["sections"] if x["id"] in o]:
        out.append("Reordered sections")
    if defn.canonical(old.get("header")) != defn.canonical(new.get("header")):
        out.append("Changed the heading at the top of the paper")
    return out[:80]


@app.get("/api/admin/templates")
@login_required(admin=True)
def admin_templates(u):
    out = []
    with db.read() as c:
        for m in list_templates(include_archived=True):
            m = dict(m)
            m["papers"] = c.execute("SELECT COUNT(*) FROM papers WHERE template_id=?", (m["id"],)).fetchone()[0]
            v = c.execute("SELECT version, created_by, created_at FROM template_versions WHERE template_id=? ORDER BY version DESC LIMIT 1", (m["id"],)).fetchone()
            m["version"] = v["version"] if v else 1
            m["edited"] = bool(v and v["version"] > 1)
            m["edited_by"], m["edited_at"] = (v["created_by"], v["created_at"]) if v and v["version"] > 1 else (None, None)
            out.append(m)
    return jsonify({"templates": out})


@app.post("/api/templates")
@login_required(admin=True)
def add_template(u):
    b = request.get_json(silent=True) or {}
    name = str(b.get("name", "")).strip()[:80]
    if len(name) < 3:
        return err("Give the paper type a name.")
    with db.tx() as c:
        if any(m["name"].lower() == name.lower() for m in list_templates(include_archived=True)):
            return err("A paper type with that name already exists.", 409)
        n = c.execute("SELECT COUNT(*) FROM templates").fetchone()[0]
        tid = f"t{n + 1}"
        row = {"id": tid, "name": name, "description": str(b.get("description", "")).strip()[:300], "active": 1}
        c.execute("INSERT INTO templates(id, name, description, active, created_by, created_at) VALUES (?,?,?,1,?,?)",
                  (tid, name, row["description"], u["display_name"], db.now_iso()))
        snap = defn.snapshot(tid, row)
        snap["header"]["title"] = name.upper()
        c.execute("INSERT INTO template_versions(template_id, version, definition, note, created_by, created_at) VALUES (?,?,?,?,?,?)",
                  (tid, 1, defn.canonical(snap), "Created", u["display_name"], db.now_iso()))
        db.audit(c, u["display_name"], None, None, "template_added", {"id": tid, "name": name}, ip())
    return jsonify({"id": tid})


@app.post("/api/templates/<tid>/active")
@login_required(admin=True)
def set_template_active(u, tid):
    on = 1 if (request.get_json(silent=True) or {}).get("active") else 0
    with db.tx() as c:
        if not c.execute("SELECT id FROM templates WHERE id=?", (tid,)).fetchone():
            return err("Paper type not found.", 404)
        c.execute("UPDATE templates SET active=? WHERE id=?", (on, tid))
        db.audit(c, u["display_name"], None, None, "template_restored" if on else "template_archived", {"id": tid}, ip())
    return jsonify({"ok": True})


@app.get("/api/templates/<tid>/definition")
@login_required(admin=True)
def get_definition(u, tid):
    with db.read() as c:
        row = c.execute("SELECT id, name, description, active FROM templates WHERE id=?", (tid,)).fetchone()
        if not row:
            return err("Paper type not found.", 404)
        vs = c.execute("SELECT version, created_by, created_at, note, definition FROM template_versions WHERE template_id=? ORDER BY version DESC", (tid,)).fetchall()
    meta, _ = load_template(tid)
    latest = json.loads(vs[0]["definition"])
    return jsonify({
        "id": tid, "name": row["name"], "description": row["description"] or "", "active": bool(row["active"]),
        "builtin": tid in schema.TEMPLATES, "version": vs[0]["version"], "definition": latest,
        "versions": [{"version": v["version"], "created_by": v["created_by"], "created_at": v["created_at"], "note": v["note"]} for v in vs],
        "original": defn.original(tid), "slot_defaults": slot_defaults(),
    })


def _save_version(c, u, tid, definition, note, name=None, description=None):
    last = c.execute("SELECT version, definition FROM template_versions WHERE template_id=? ORDER BY version DESC LIMIT 1", (tid,)).fetchone()
    old = json.loads(last["definition"])
    try:  # compare like with like: the stored original has not been through the editor's tidy-up yet
        old_cmp = defn.clean_definition(old)
    except ValueError:
        old_cmp = old
    same = defn.canonical(old_cmp) == defn.canonical(definition)
    changes = [] if same else _defn_changes(old_cmp, definition)
    row = c.execute("SELECT name, description FROM templates WHERE id=?", (tid,)).fetchone()
    renamed = (name is not None and name != row["name"]) or (description is not None and description != (row["description"] or ""))
    if same and not renamed:
        return last["version"], False, []
    n = last["version"]
    if not same:
        n = last["version"] + 1
        c.execute("INSERT INTO template_versions(template_id, version, definition, note, created_by, created_at) VALUES (?,?,?,?,?,?)",
                  (tid, n, defn.canonical(definition), (note or "")[:300], u["display_name"], db.now_iso()))
    if renamed:
        c.execute("UPDATE templates SET name=?, description=? WHERE id=?", (name, description, tid))
        if name != row["name"]:
            changes.insert(0, f"Renamed the paper type to \u201c{name}\u201d")
    db.audit(c, u["display_name"], None, None, "template_edited", {"id": tid, "version": n, "note": (note or "")[:300], "changes": changes}, ip())
    return n, True, changes


@app.put("/api/templates/<tid>/definition")
@login_required(admin=True)
def put_definition(u, tid):
    b = request.get_json(silent=True) or {}
    try:
        clean = defn.clean_definition(b.get("definition"))
    except ValueError as e:
        return err(str(e))
    name = str(b.get("name") or "").strip()[:80]
    if len(name) < 3:
        return err("Give the paper type a name.")
    description = str(b.get("description") or "").strip()[:300]
    with db.tx() as c:
        if not c.execute("SELECT id FROM templates WHERE id=?", (tid,)).fetchone():
            return err("Paper type not found.", 404)
        last = c.execute("SELECT MAX(version) FROM template_versions WHERE template_id=?", (tid,)).fetchone()[0]
        if int(b.get("base_version") or 0) != last:
            return err("Someone else changed this paper type while you were editing. Reload the page to see their changes.", 409)
        clash = c.execute("SELECT 1 FROM templates WHERE lower(name)=lower(?) AND id<>?", (name, tid)).fetchone()
        if clash:
            return err("Another paper type already has that name.", 409)
        n, changed, changes = _save_version(c, u, tid, clean, str(b.get("note") or "").strip(), name, description)
    return jsonify({"version": n, "changed": changed, "changes": changes})


@app.post("/api/templates/<tid>/reset")
@login_required(admin=True)
def reset_template(u, tid):
    orig = defn.original(tid)
    if not orig:
        return err("Only the built-in paper types have an original to go back to.", 400)
    with db.tx() as c:
        n, changed, changes = _save_version(c, u, tid, orig, "Reset to the original wording")
    return jsonify({"version": n, "changed": changed})


# ---------------------------------------------------------------------------
# backup and restore
# ---------------------------------------------------------------------------
_RESTORE = {}  # token -> {"dir", "path", "admin", "exp", "summary", "label"}
_NAME_RE = re.compile(r"^[A-Za-z0-9._-]+\.db$")


def _drop_restore_token(tok):
    import shutil
    ent = _RESTORE.pop(tok, None)
    if ent:
        shutil.rmtree(ent["dir"], ignore_errors=True)


def _sweep_restore_tokens():
    now = time.time()
    for t in [t for t, e in _RESTORE.items() if e["exp"] < now]:
        _drop_restore_token(t)


def _zip_response(zip_path, name):
    resp = send_file(zip_path, as_attachment=True, download_name=name, mimetype="application/zip")
    resp.call_on_close(lambda: os.path.exists(zip_path) and os.remove(zip_path))
    return resp


@app.get("/api/backup")
@app.get("/api/backup/download")
@login_required(admin=True)
def download_backup(u):
    import tempfile
    from datetime import datetime as _dt
    tmp = tempfile.NamedTemporaryFile(suffix=".zip", delete=False)
    tmp.close()
    manifest = db.make_backup_zip(tmp.name)
    with db.tx() as c:
        db.audit(c, u["display_name"], None, None, "backup_downloaded", {"counts": manifest["counts"]}, ip())
    return _zip_response(tmp.name, _dt.now().strftime("darc_backup_%Y-%m-%d_%H%M.zip"))


@app.get("/api/backups")
@login_required(admin=True)
def list_backups(u):
    with db.read() as c:
        counts = db._counts(c)
    return jsonify({"backups": db.list_backups(), "info": db.backup_info(), "now": counts})


@app.get("/api/backups/<folder>/<name>")
@login_required(admin=True)
def download_stored_backup(u, folder, name):
    import tempfile
    if not _NAME_RE.match(name) or folder not in ("auto", "before_restore"):
        return err("Backup not found.", 404)
    path = os.path.join(db.BEFORE_DIR if folder == "before_restore" else db.BACKUP_DIR, name)
    if not os.path.isfile(path):
        return err("Backup not found.", 404)
    tmp = tempfile.NamedTemporaryFile(suffix=".zip", delete=False)
    tmp.close()
    db.make_backup_zip(tmp.name, source_db=path)
    return _zip_response(tmp.name, name.replace(".db", ".zip"))


@app.post("/api/restore/inspect")
@login_required(admin=True)
def restore_inspect(u):
    import tempfile
    _sweep_restore_tokens()
    work = tempfile.mkdtemp(prefix="darc_restore_")
    try:
        if request.files.get("file"):
            up = os.path.join(work, "upload.bin")
            request.files["file"].save(up)
            label = os.path.basename(request.files["file"].filename or "uploaded file")
            path, manifest = db.extract_database(up, work)
            os.remove(up)
        else:
            b = request.get_json(silent=True) or {}
            folder, name = str(b.get("folder") or ""), str(b.get("name") or "")
            if not _NAME_RE.match(name) or folder not in ("auto", "before_restore"):
                raise ValueError("Choose a backup file to restore.")
            src = os.path.join(db.BEFORE_DIR if folder == "before_restore" else db.BACKUP_DIR, name)
            if not os.path.isfile(src):
                raise ValueError("That backup is no longer on the server.")
            import shutil
            path = os.path.join(work, "restore.db")
            shutil.copyfile(src, path)
            manifest, label = None, name
        summary = db.inspect_database(path, manifest)
    except ValueError as e:
        import shutil
        shutil.rmtree(work, ignore_errors=True)
        return err(str(e), 400)
    except Exception:
        import shutil
        shutil.rmtree(work, ignore_errors=True)
        app.logger.exception("restore inspect failed")
        return err("That file could not be read as a backup.", 400)
    tok = secrets.token_urlsafe(24)
    _RESTORE[tok] = {"dir": work, "path": path, "admin": u["id"], "exp": time.time() + 900, "summary": summary, "label": label}
    with db.read() as c:
        now_counts = db._counts(c)
    return jsonify({"token": tok, "label": label, "summary": summary, "now": now_counts})


@app.post("/api/restore/apply")
@login_required(admin=True)
def restore_apply(u):
    b = request.get_json(silent=True) or {}
    ent = _RESTORE.get(str(b.get("token") or ""))
    if not ent or ent["admin"] != u["id"] or ent["exp"] < time.time():
        return err("That restore has expired. Choose the backup again.", 400)
    if str(b.get("confirm") or "").strip().upper() != "RESTORE":
        return err("Type RESTORE in the box to confirm.", 400)
    if not check_password_hash(u["pw_hash"], str(b.get("password") or "")):
        return err("Your password is not correct.", 403)
    try:
        safety = db.restore_database(ent["path"])
        ensure_versions()
        _SUMMARY.clear()
        with _DOCX_LOCK:
            _DOCX_CACHE.clear()
            _DOCX_ORDER.clear()
        with db.tx() as c:
            db.audit(c, u["display_name"], None, None, "database_restored",
                     {"from": ent["label"], "counts": ent["summary"]["counts"], "safety_copy": os.path.basename(safety)}, ip())
    except Exception as e:
        app.logger.exception("restore failed")
        return err("The restore could not be completed and nothing was changed: " + str(e)[:150], 500)
    finally:
        _drop_restore_token(str(b.get("token") or ""))
    session.clear()
    return jsonify({"ok": True, "safety_copy": os.path.basename(safety), "counts": ent["summary"]["counts"]})


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.getenv("PORT", "8000")), debug=False)
