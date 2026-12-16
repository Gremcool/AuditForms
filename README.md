# RMS DARC Working Papers (one app for every paper type)

One link, one login, many kinds of audit working paper. Fill in, submit, review, edit with a full
edit trail, sign, and download as Word. Flask + SQLite, no external services.

## Paper types
- **Standard Compliance Audit** (12 sections, the DARC template).
- **Financial and Compliance Audit** (from the PDF template). Tick Financial and/or Compliance on the first
  step and Part A and/or Part B are added as steps automatically.
- **Your own types.** Administrators open **Paper types**, name a new type and build it in the editor: add tables, lists of
  lines, questions with answer choices and checklists, and reword every heading, column, line and note. A column can be
  text, a dropdown, a date or an amount. It appears on the "New working paper" screen immediately. No code change, no re-upload.
- **Reword or reduce any form, including the built-in ones.** Paper types > Edit: change any wording, remove sections or
  columns you do not need, move sections up or down, add new ones. Nothing changes until you press Save changes.
  Every save is a new *version*; **papers already submitted keep the version they were filled in with**, so their wording,
  sections, signatures and Word download never change. "Go back to the original wording" is under *Versions*.
- **Extra pages inside any paper:** the last step, "Additional pages", lets anyone add as many pages as they like
  (title, notes, optional table).

## Using it
- Choose a paper type, then fill it in one step at a time. The panel on the left shows progress; a step turns
  green with a tick when complete. On a phone it becomes a row of numbered circles.
- **Submit** saves it with the form date you chose and the exact time. The form is blank again for the next one.
- **Submissions** lists everything (search, filter by paper type and sign-off status).
- **Edit** needs a reason and creates a new revision; earlier revisions stay readable. **History and changes**
  shows who changed what, with before/after text.
- **Sign:** each account signs its own line, confirmed with the password. Any later edit marks signatures out of date.
- **Download Word** gives a .docx laid out like the paper. **Print or save as PDF** uses the browser.
- A **How it works** animated guide opens on first sign-in and from the top bar.

## Run locally
    python -m pip install -r requirements.txt
    COOKIE_SECURE=0 python app.py        # http://localhost:8000   (PowerShell: $env:COOKIE_SECURE="0"; python app.py)

The first start prints a one-time starting password for emmanuel, eugenie and karangwa. Nobody is forced to change it;
anyone can change their own from the menu under their name.

## Deploy on Railway
1. Push this folder to GitHub and create a Railway project from it (the `Procfile` is included).
2. Add a **Volume** mounted at `/data` and set variables:
   - `DATABASE_PATH=/data/darc_forms.db`   (without a volume, data is lost on every redeploy)
   - `SECRET_KEY=<long random string>` (optional)
3. Updating is safe: an older database is upgraded automatically on start and nothing is lost.

| Variable | Purpose |
|---|---|
| `DATABASE_PATH` | Where the data file lives (use the volume). |
| `BACKUP_HOURS` / `BACKUP_KEEP` / `BACKUP_DIR` | Automatic backup every N hours (default 6), keep the last N (default 20), folder (default `backups` next to the database). `BACKUP_HOURS=0` turns it off. |
| `INITIAL_PASSWORD` | Give all three starting accounts the same starting password on a brand-new database. |
| `RESET_ADMIN_PASSWORD` (+ optional `RESET_ADMIN_USER`) | Lock-out recovery. Sets that account's password on start-up (default `karangwa`). Remove the variable afterwards. |
| `COOKIE_SECURE=0` | Only for plain-http local testing. |

## Backup and restore (administrators: the **Backup** tab)
- **Back up:** press *Download backup (zip)*. You get one zip with everything in it: every paper, revision, signature,
  the change history, people and paper types, plus a plain-language READ ME. Keep it on another computer, a drive or your email.
- **Restore:** *Restore from a backup*, choose that same zip (do not unzip it). The system first shows what is inside
  (how many papers, people, when it was made, and a tamper check), then asks for your password and the word RESTORE.
  It saves a safety copy of the current state first, so a restore can itself be undone (*Automatic backups > Restore this one*).
  Backups made by older versions of the app restore too. After a restore everyone signs in again with the accounts as they were
  in the backup. If you are locked out of every admin account, use `RESET_ADMIN_PASSWORD` (below) first, then restore.
- **Automatic copies:** the system also saves a copy every 6 hours and keeps the last 20 on the same volume. Those live on the
  same disk as the data, so still download a zip regularly, and turn on Railway's own volume backups.
- Files that are not a backup of this system, damaged, or altered after being made are refused with a clear message.

## Safety and load
- Saved revisions, signatures and the audit log cannot be altered or deleted (database triggers), and the audit log is
  hash-chained. The Backup page's tamper check verifies every saved version and signature.
- Double-clicking Submit or a network retry never creates a paper twice. Two people editing the same paper cannot overwrite
  each other. If the connection drops, typed answers stay on the device.
- Load-tested under gunicorn: 300 full-size papers (about 63 KB each) created by 24 people at once, then 40 people using
  it at the same time for 20 seconds (2,300+ requests): no failures, no duplicates, typical response about a quarter of a second,
  integrity check clean afterwards. Twelve people saving the same paper at the same instant: exactly one save wins and the
  others get a clear "someone saved first" message. Word files are the heaviest operation (a few seconds when many are
  requested together). The submissions list shows the newest 1,000 papers.

## People (administrator)
**People** tab: type a name and press Add person (username and password are suggested, ready to copy).
Change roles and sign-off lines, reset passwords, deactivate accounts.

## Files
`app.py` server and API · `db.py` storage, upgrades, backups · `schema.py` the paper types as data ·
`defn.py` editing and versions of paper types · `export.py` Word download · `static/` front end (index.html, app.js, builder.js, style.css, fonts)
