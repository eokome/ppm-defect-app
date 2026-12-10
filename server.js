// Defective assembly handling MVP: Express server and API routes (MySQL).
// Table and column names follow the consolidated PPM ERD (lowercase, snake_case).

const express = require('express');
const path = require('path');
const mysql = require('mysql2/promise');

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Connection string comes from the DATABASE_URL environment variable, never from the code.
// Format: mysql://USER:PASSWORD@HOST:PORT/DATABASE
const pool = mysql.createPool({
  uri: process.env.DATABASE_URL,
  waitForConnections: true,
  connectionLimit: 10,
  ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: false } : undefined,
  dateStrings: true,
});

// Small helpers ---------------------------------------------------------------

// Lets async route handlers pass errors to Express.
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const bad = (res, msg) => res.status(400).json({ error: msg });
const conflict = (res, msg) => res.status(409).json({ error: msg });

const ALREADY_DECIDED = 'A decision was already recorded for this inspection. Record a new inspection to decide again.';

// Creates IDs like "LOG-M3X9K2AB" for text primary keys. Keep under the column length.
const newId = (prefix) =>
  `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.toUpperCase();

// Turns a value from the browser into a Date that mysql2 can store in a DATETIME column.
const toDate = (value) => (value ? new Date(value) : new Date());

// Runs several statements together. Either all succeed or none are saved.
async function inTransaction(fn) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

// Latest inspection result for an assembly (rule R-2 depends on it).
async function latestInspection(db, assemblyId) {
  const [rows] = await db.query(
    `SELECT r.inspection_id, r.request_id, r.result, r.reworkable, r.inspected_at,
            e.name AS inspected_by,
            (SELECT COUNT(*) FROM rework_decision d WHERE d.inspection_id = r.inspection_id) AS decision_count
       FROM inspection_record r
       JOIN inspection_request ir ON ir.request_id = r.request_id
       LEFT JOIN employee e ON e.employee_id = r.inspected_by
      WHERE ir.assembly_id = ?
      ORDER BY r.inspected_at DESC
      LIMIT 1`,
    [assemblyId]
  );
  return rows[0] || null;
}

// Health check (Railway uses this to confirm the app is running).
app.get('/api/health', (req, res) => res.json({ ok: true }));

// Reference data ----------------------------------------------------------------

app.get('/api/employees', wrap(async (req, res) => {
  const [rows] = await pool.query('SELECT employee_id, name, role FROM employee ORDER BY name');
  res.json(rows);
}));

// Screen 1: Production Order Search (rule: read only)

app.get('/api/orders', wrap(async (req, res) => {
  const { order_id = '', status = 'All', due_before = '' } = req.query;
  const where = [];
  const params = [];
  if (order_id) {
    params.push(`%${order_id}%`);
    where.push('order_id LIKE ?');
  }
  if (status && status !== 'All') {
    params.push(status);
    where.push('order_status = ?');
  }
  if (due_before) {
    params.push(due_before);
    where.push('due_date <= ?');
  }
  const sql = `SELECT order_id, spec_id, customer_order_ref, quantity_ordered, due_date, order_status
                 FROM production_order
                 ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
                ORDER BY due_date`;
  const [rows] = await pool.query(sql, params);
  res.json(rows);
}));

// Assemblies in one order (gap G1: added so the Open button has a target)
app.get('/api/orders/:id/assemblies', wrap(async (req, res) => {
  const [rows] = await pool.query(
    'SELECT assembly_id, unit_tag, current_status FROM assembly WHERE order_id = ? ORDER BY unit_tag',
    [req.params.id]
  );
  res.json(rows);
}));

// Find one assembly by unit tag (used by Screen 2)
app.get('/api/assemblies', wrap(async (req, res) => {
  const tag = String(req.query.unit_tag || '').trim();
  if (!tag) return bad(res, 'Enter a unit tag.');
  const [rows] = await pool.query(
    'SELECT assembly_id, order_id, unit_tag, current_status FROM assembly WHERE unit_tag = ?',
    [tag]
  );
  if (!rows.length) return res.status(404).json({ error: 'No assembly with that unit tag.' });
  res.json(rows[0]);
}));

// Screen 2: Assembly Detail

app.get('/api/assemblies/:id', wrap(async (req, res) => {
  const id = req.params.id;
  const [a] = await pool.query(
    'SELECT assembly_id, order_id, unit_tag, current_status FROM assembly WHERE assembly_id = ?',
    [id]
  );
  if (!a.length) return res.status(404).json({ error: 'Assembly not found.' });

  const [activity] = await pool.query(
    `SELECT l.activity_time, l.activity_type, e.name AS employee, l.notes
       FROM activity_log l
       LEFT JOIN employee e ON e.employee_id = l.employee_id
      WHERE l.assembly_id = ?
      ORDER BY l.activity_time`,
    [id]
  );
  const latest = await latestInspection(pool, id);
  res.json({ ...a[0], activity, latest_inspection: latest });
}));

// Inspection requests on this assembly that have no result yet (used by Screen 4)
app.get('/api/assemblies/:id/requests', wrap(async (req, res) => {
  const [rows] = await pool.query(
    `SELECT ir.request_id, ir.request_type
       FROM inspection_request ir
      WHERE ir.assembly_id = ?
        AND NOT EXISTS (SELECT 1 FROM inspection_record r WHERE r.request_id = ir.request_id)
      ORDER BY ir.request_id`,
    [req.params.id]
  );
  res.json(rows);
}));

// Screen 3: Report Defect (rule R-1)

app.post('/api/defects', wrap(async (req, res) => {
  const { assembly_id, employee_id, activity_time, notes } = req.body;
  const text = String(notes || '').trim();
  if (!assembly_id || !employee_id || !text) {
    return bad(res, 'Assembly, reporting employee, and description are required.');
  }
  const [exists] = await pool.query('SELECT 1 FROM assembly WHERE assembly_id = ?', [assembly_id]);
  if (!exists.length) return res.status(404).json({ error: 'Assembly not found.' });

  await inTransaction(async (conn) => {
    await conn.query(
      `INSERT INTO activity_log (log_id, assembly_id, employee_id, activity_type, activity_time, notes)
       VALUES (?, ?, ?, 'Defect reported', ?, ?)`,
      [newId('LOG'), assembly_id, employee_id, toDate(activity_time), text]
    );
    await conn.query("UPDATE assembly SET current_status = 'Defective' WHERE assembly_id = ?", [assembly_id]);
  });
  res.status(201).json({ message: 'Defect saved. Assembly is now Defective.' });
}));

// Screen 4: Inspection (rules R-3, R-4)

app.post('/api/inspection-requests', wrap(async (req, res) => {
  const { assembly_id, request_type, requested_by } = req.body;
  if (!assembly_id || !requested_by) return bad(res, 'Assembly and requested by are required.');
  if (!['Initial', 'Re-inspection'].includes(request_type)) return bad(res, 'Choose a request type.');

  const id = newId('REQ');
  await pool.query(
    `INSERT INTO inspection_request (request_id, assembly_id, requested_by, request_type)
     VALUES (?, ?, ?, ?)`,
    [id, assembly_id, requested_by, request_type]
  );
  res.status(201).json({ request_id: id, message: 'Inspection request submitted.' });
}));

app.post('/api/inspections', wrap(async (req, res) => {
  const { request_id, inspected_by, inspected_at, result, reworkable } = req.body;
  if (!request_id || !inspected_by) return bad(res, 'Request and inspector are required.');
  if (!['Pass', 'Fail'].includes(result)) return bad(res, 'Choose Pass or Fail.');
  if (result === 'Fail' && !['Yes', 'No'].includes(reworkable)) {
    return bad(res, 'Choose Yes or No for reworkable when the result is Fail.');
  }

  const [reqRow] = await pool.query('SELECT assembly_id FROM inspection_request WHERE request_id = ?', [request_id]);
  if (!reqRow.length) return res.status(404).json({ error: 'Inspection request not found.' });
  const assemblyId = reqRow[0].assembly_id;

  const [already] = await pool.query('SELECT 1 FROM inspection_record WHERE request_id = ?', [request_id]);
  if (already.length) {
    return conflict(res, 'This request already has a result. Submit a new request for re-inspection.');
  }

  // Only a quality control inspector can record a result (matches the wireframe's inspector role).
  const [insp] = await pool.query('SELECT role FROM employee WHERE employee_id = ?', [inspected_by]);
  if (!insp.length || !/inspector|quality/i.test(insp[0].role || '')) {
    return bad(res, 'Only a quality control inspector can record an inspection result.');
  }

  const inspectionId = newId('INS');
  const now = new Date();
  const canRework = result === 'Fail' ? reworkable === 'Yes' : null;

  await inTransaction(async (conn) => {
    await conn.query(
      `INSERT INTO inspection_record (inspection_id, request_id, inspected_by, result, reworkable, inspected_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [inspectionId, request_id, inspected_by, result, canRework, toDate(inspected_at)]
    );
    // Gap G2: Inventory gets a hold on Fail and a release on Pass (DFD Process 2.0).
    await conn.query(
      `INSERT INTO inventory_hold_event (hold_event_id, assembly_id, inspection_id, decision_id, event_type, event_time)
       VALUES (?, ?, ?, NULL, ?, ?)`,
      [newId('HLD'), assemblyId, inspectionId, result === 'Fail' ? 'Hold' : 'Release', now]
    );
    // Gap G6 (proposed): a Pass sets the status to Inspected. A Fail keeps it Defective.
    if (result === 'Pass') {
      await conn.query("UPDATE assembly SET current_status = 'Inspected' WHERE assembly_id = ?", [assemblyId]);
    }
    await conn.query(
      `INSERT INTO activity_log (log_id, assembly_id, employee_id, activity_type, activity_time, notes)
       VALUES (?, ?, ?, 'Inspection recorded', ?, ?)`,
      [newId('LOG'), assemblyId, inspected_by, now, `Result: ${result}`]
    );
  });
  res.status(201).json({ inspection_id: inspectionId, message: 'Inspection result saved.' });
}));

// Screen 5: Rework or Reject Decision (rules R-2, R-5, R-6, R-7)

app.post('/api/decisions', wrap(async (req, res) => {
  const { assembly_id, decision, assigned_to, authorized_by } = req.body;
  if (!assembly_id || !authorized_by) return bad(res, 'Authorized by is required.');
  if (!['Rework', 'Reject'].includes(decision)) return bad(res, 'Choose Rework or Reject.');
  if (decision === 'Rework' && !assigned_to) return bad(res, 'Assign the rework to an assembler.');

  const [a] = await pool.query('SELECT current_status FROM assembly WHERE assembly_id = ?', [assembly_id]);
  if (!a.length) return res.status(404).json({ error: 'Assembly not found.' });
  if (a[0].current_status === 'Rejected') {
    return conflict(res, 'This assembly is already rejected and cannot be reworked.');
  }

  // R-2: a decision needs a failed latest inspection.
  const latest = await latestInspection(pool, assembly_id);
  if (!latest || latest.result !== 'Fail') {
    return conflict(res, 'A decision needs a failed inspection first.');
  }
  if (latest.decision_count > 0) {
    return conflict(res, ALREADY_DECIDED);
  }
  // MySQL returns BOOLEAN columns as 1 or 0.
  if (decision === 'Rework' && !latest.reworkable) {
    return conflict(res, 'This failed inspection is marked not reworkable. Reject it instead.');
  }

  // R-7: only a supervisor can authorize.
  const [auth] = await pool.query('SELECT role FROM employee WHERE employee_id = ?', [authorized_by]);
  if (!auth.length || !/supervisor/i.test(auth[0].role || '')) {
    return bad(res, 'Only a supervisor can authorize a decision.');
  }
  if (decision === 'Rework') {
    const [asg] = await pool.query('SELECT 1 FROM employee WHERE employee_id = ?', [assigned_to]);
    if (!asg.length) return bad(res, 'Assigned employee not found.');
  }

  const decisionId = newId('DEC');
  const now = new Date();
  const newStatus = decision === 'Rework' ? 'Rework' : 'Rejected';

  const saved = await inTransaction(async (conn) => {
    // Lock the assembly row so two decisions can't be saved at the same time.
    await conn.query('SELECT assembly_id FROM assembly WHERE assembly_id = ? FOR UPDATE', [assembly_id]);
    // One decision per inspection. A new inspection is needed to decide again.
    const [prior] = await conn.query(
      'SELECT decision_id FROM rework_decision WHERE inspection_id = ? LIMIT 1',
      [latest.inspection_id]
    );
    if (prior.length) return false;

    await conn.query(
      `INSERT INTO rework_decision (decision_id, inspection_id, authorized_by, assigned_to, decision, decided_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [decisionId, latest.inspection_id, authorized_by, decision === 'Rework' ? assigned_to : null, decision, now]
    );
    await conn.query('UPDATE assembly SET current_status = ? WHERE assembly_id = ?', [newStatus, assembly_id]);
    await conn.query(
      `INSERT INTO activity_log (log_id, assembly_id, employee_id, activity_type, activity_time, notes)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [newId('LOG'), assembly_id, authorized_by, decision === 'Rework' ? 'Rework decided' : 'Rejected', now,
        decision === 'Rework' ? `Assigned to ${assigned_to}` : null]
    );
    if (decision === 'Reject') {
      await conn.query(
        `INSERT INTO inventory_hold_event (hold_event_id, assembly_id, inspection_id, decision_id, event_type, event_time)
         VALUES (?, ?, ?, ?, 'Rejected', ?)`,
        [newId('HLD'), assembly_id, latest.inspection_id, decisionId, now]
      );
    }
    return true;
  });

  if (!saved) {
    return conflict(res, ALREADY_DECIDED);
  }

  res.status(201).json({
    decision_id: decisionId,
    message: decision === 'Rework'
      ? 'Decision saved. Assembly is now in Rework.'
      : 'Decision saved. Assembly is rejected and Inventory has a rejection record.',
  });
}));

// Error handler ----------------------------------------------------------------

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Server error. Check the server log.' });
});

const port = process.env.PORT || 3000;
app.listen(port, () => console.log(`Listening on port ${port}`));