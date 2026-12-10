# PPM Defective Assembly Handling (Group 6 MVP)

Five screens from the Group 6 wireframes, backed by the consolidated PPM database (MySQL):

1. Production order search (read only)
2. Assembly detail (with activity log and latest inspection)
3. Report defect (writes to `activity_log`, sets assembly status)
4. Inspection (writes to `inspection_request`, `inspection_record`, `inventory_hold_event`)
5. Rework or reject decision (writes to `rework_decision`, `inventory_hold_event` on reject)

## Business rules enforced on the server

- R-1: Defect report needs an employee and a description.
- R-2: A rework or reject decision needs a failed latest inspection. Rework also needs a reworkable result.
- R-3: Requests, results, and decisions are inserted as new rows. Nothing is overwritten.
- R-4: Reworkable is required when the result is Fail.
- R-5 and R-6: Decision must be Rework or Reject. Rework needs an assignee.
- R-7: The person who authorizes a decision must have a role containing "supervisor".
- A rejected assembly cannot receive another decision.
- One decision per inspection: once a Rework or Reject is saved for a failed inspection, a second decision on that inspection is refused. Record a new inspection to decide again.

## Run locally

1. Install Node.js 18 or later.
2. Copy `.env.example` to `.env` and set `DATABASE_URL` to your MySQL connection string.
3. `npm install`
4. `npm start`, then open http://localhost:3000

## Deploy to Railway

1. In Railway, create a project and add a MySQL database (your PPM database). If your PPM database is already on Railway, use that one.
2. Add a new service from this repo (or upload this folder). Railway detects Node.js.
3. In the app service, add the variable `DATABASE_URL` and reference the MySQL service's connection URL (`MYSQL_URL` or `MYSQL_PUBLIC_URL`). Do not paste it into the code or the repo.
4. Leave `DATABASE_SSL` unset, or set it to `false`, unless Railway requires SSL for your connection.
5. Set the start command to `npm start` if Railway asks.
6. Open the generated Railway URL. Check `/api/health` first; it should return `{"ok":true}`.

## Assumptions to check before you test

- **Table names** are lowercase versions of the ERD names: `production_order`, `assembly`, `activity_log`, `employee`, `inspection_request`, `inspection_record`, `rework_decision`, `inventory_hold_event`. If your database uses other names, search and replace them in `server.js`.
- **Columns** match the ERD attribute names. `reworkable` is a BOOLEAN (MySQL stores it as TINYINT(1)). Date and time fields are DATETIME.
- **Primary keys** are VARCHAR. The app creates IDs such as `LOG-...`. Make sure the columns are long enough (about 20 characters). If your keys are integers or UUIDs, change `newId` in `server.js`.
- **Time zone:** the app sends Date values to MySQL. Make sure the server and database use the same time zone, or set `timezone` in the pool options.
- **Status values** (`Defective`, `Inspected`, `Rework`, `Rejected`) and the Pass/Fail status rule are proposals from the mapping document (gaps G3 and G6). Confirm them with the group.
- **Inventory events** are recorded as Hold on Fail, Release on Pass, and Rejected on reject (gap G2). `inventory_hold_event.decision_id` must allow NULL. That is a schema change, so get instructor approval first.
- **Employee roles**: rule R-7 looks for "supervisor" in `employee.role`. Adjust it if your role values differ.
- **Seed data** must exist before testing: at least one production order, one assembly, two employees (one supervisor), and one assembler.

## Testing checklist (for Part B)

- Retrieval: search orders, open an order, open an assembly by unit tag.
- Transaction: report a defect, submit an inspection request, record a Fail with reworkable Yes, then record a Rework decision.
- Business rule: try a decision before any failed inspection (expect a message), and try to save a Fail without choosing reworkable (expect a message).
- Database check: confirm the new rows appear in dBeaver.

## Notes

- This code was written without being run against your database. Run it locally against a copy of your database first, and fix any column or table name mismatches before you deploy.
- Do not commit `.env` to GitHub.
