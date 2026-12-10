// Front end for the defective assembly MVP.
// Builds the page with DOM methods (not innerHTML) so database text is never run as HTML.

const $ = (sel) => document.querySelector(sel);
const SECTIONS = ['orders', 'assembly', 'defect', 'inspection', 'decision'];
const ALREADY_DECIDED_TEXT = 'A decision was already recorded for this inspection. Record a new inspection to decide again.';
let assemblyId = null;
let employees = [];

// Small helpers ------------------------------------------------------------

async function api(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Something went wrong.');
  return data;
}

function say(msg) {
  $('#error').textContent = '';
  $('#message').textContent = msg;
}

function fail(err) {
  $('#message').textContent = '';
  // "Error:" so errors are not shown by color alone
  $('#error').textContent = `Error: ${err.message}`;
}

function el(tag, text, attrs = {}) {
  const node = document.createElement(tag);
  if (text !== undefined && text !== null) node.textContent = text;
  Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, v));
  return node;
}

function formObject(form) {
  const data = {};
  new FormData(form).forEach((v, k) => { data[k] = v; });
  return data;
}

function fillEmployeeSelects() {
  document.querySelectorAll('select.employee-select').forEach((sel) => {
    const keep = sel.value;
    sel.replaceChildren(el('option', 'Select employee', { value: '' }));
    employees.forEach((e) => sel.appendChild(el('option', `${e.employee_id} ${e.name} (${e.role})`, { value: e.employee_id })));
    if (keep) sel.value = keep;
  });
}

// Routing ------------------------------------------------------------------

function route() {
  const name = location.hash.slice(1) || 'orders';
  const current = SECTIONS.includes(name) ? name : 'orders';
  SECTIONS.forEach((s) => { $('#' + s).hidden = s !== current; });
  $('#message').textContent = '';
  $('#error').textContent = '';
  const loader = {
    assembly: loadAssemblyDetail,
    defect: loadDefectView,
    inspection: loadInspectionView,
    decision: loadDecisionView,
  }[current];
  if (loader) loader().catch(fail);
}

window.addEventListener('hashchange', route);

async function openAssembly(id) {
  assemblyId = id;
  location.hash = '#assembly';
  route();
}

// Screen 1: orders -----------------------------------------------------------

function renderOrders(rows) {
  const body = $('#orders-body');
  body.replaceChildren();
  if (!rows.length) {
    // Text goes in a cell that spans all 7 columns, so screen readers read it
    const row = el('tr');
    row.appendChild(el('td', 'No production orders match your search.', { colspan: '7' }));
    body.appendChild(row);
    return;
  }
  rows.forEach((o) => {
    const tr = el('tr');
    [o.order_id, o.spec_id, o.customer_order_ref, o.quantity_ordered, String(o.due_date).slice(0, 10), o.order_status]
      .forEach((v) => tr.appendChild(el('td', v)));
    // Name each button with its order, e.g. "Open PO-1001", so they are not all just "Open"
    const btn = el('button', 'Open', { type: 'button', 'aria-label': `Open ${o.order_id}` });
    btn.addEventListener('click', () => showOrderAssemblies(o.order_id, o.order_id).catch(fail));
    const cell = el('td');
    cell.appendChild(btn);
    tr.appendChild(cell);
    body.appendChild(tr);
  });
}

async function showOrderAssemblies(orderId) {
  const rows = await api('GET', `/api/orders/${encodeURIComponent(orderId)}/assemblies`);
  const box = $('#order-assemblies');
  box.replaceChildren(el('h3', `Assemblies in ${orderId}`));
  if (!rows.length) {
    box.appendChild(el('p', 'No assemblies recorded for this order.'));
    return;
  }
  const list = el('ul');
  rows.forEach((a) => {
    const btn = el('button', `${a.unit_tag} (${a.current_status})`, { type: 'button' });
    btn.addEventListener('click', () => openAssembly(a.assembly_id));
    list.appendChild(el('li')).appendChild(btn);
  });
  box.appendChild(list);
}

$('#order-search').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const f = formObject(e.target);
    const qs = new URLSearchParams({ order_id: f.order_id || '', status: f.status || 'All', due_before: f.due_before || '' });
    const rows = await api('GET', `/api/orders?${qs}`);
    renderOrders(rows);
    say(`Showing ${rows.length} order(s).`);
  } catch (err) { fail(err); }
});

// Screen 2: assembly detail ----------------------------------------------------

$('#assembly-find').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const tag = formObject(e.target).unit_tag;
    const row = await api('GET', `/api/assemblies?unit_tag=${encodeURIComponent(tag)}`);
    await openAssembly(row.assembly_id);
  } catch (err) { fail(err); }
});

async function loadAssemblyDetail() {
  if (!assemblyId) {
    $('#assembly-detail').hidden = true;
    return;
  }
  const a = await api('GET', `/api/assemblies/${encodeURIComponent(assemblyId)}`);
  $('#assembly-detail').hidden = false;
  $('#assembly-path').textContent = `Production Orders > ${a.order_id} > Assembly ${a.unit_tag}`;

  const facts = $('#assembly-facts');
  facts.replaceChildren();
  const li = a.latest_inspection;
  [
    ['Order ID', a.order_id],
    ['Unit tag', a.unit_tag],
    ['Current status', a.current_status],
    ['Latest inspection', li ? `${li.result} (${li.inspected_by || 'unknown'})` : 'None yet'],
  ].forEach(([k, v]) => {
    facts.appendChild(el('dt', k));
    facts.appendChild(el('dd', v));
  });

  const body = $('#activity-body');
  body.replaceChildren();
  a.activity.forEach((r) => {
    const tr = el('tr');
    [String(r.activity_time).slice(0, 16), r.activity_type, r.employee || '', r.notes || '']
      .forEach((v) => tr.appendChild(el('td', v)));
    body.appendChild(tr);
  });

  const decided = li && li.decision_count > 0;
  const canDecide = li && li.result === 'Fail' && !decided;
  $('#go-decision').disabled = !canDecide;
  let reason = '';
  if (!canDecide) reason = decided ? ALREADY_DECIDED_TEXT : 'Rework or reject is available only after a failed inspection.';
  $('#decision-hint').textContent = reason;
}

$('#go-defect').addEventListener('click', () => { location.hash = '#defect'; });
$('#go-inspection').addEventListener('click', () => { location.hash = '#inspection'; });
$('#go-decision').addEventListener('click', () => { location.hash = '#decision'; });

// Screen 3: report defect --------------------------------------------------------

async function loadDefectView() {
  if (!assemblyId) throw new Error('Choose an assembly first (Assembly Detail).');
  if (!employees.length) employees = await api('GET', '/api/employees');
  fillEmployeeSelects();
  const a = await api('GET', `/api/assemblies/${encodeURIComponent(assemblyId)}`);
  $('#defect-assembly').textContent = `Assembly ${a.unit_tag}`;
}

$('#defect-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const f = formObject(e.target);
    const body = {
      assembly_id: assemblyId,
      employee_id: f.employee_id,
      activity_time: f.activity_time ? new Date(f.activity_time).toISOString() : undefined,
      notes: f.notes,
    };
    const res = await api('POST', '/api/defects', body);
    e.target.reset();
    say(res.message);
  } catch (err) { fail(err); }
});

// Screen 4: inspection ---------------------------------------------------------

async function loadInspectionView() {
  if (!assemblyId) throw new Error('Choose an assembly first (Assembly Detail).');
  if (!employees.length) employees = await api('GET', '/api/employees');
  fillEmployeeSelects();
  const a = await api('GET', `/api/assemblies/${encodeURIComponent(assemblyId)}`);
  $('#inspection-assembly').textContent = `Assembly ${a.unit_tag}`;
  const reqs = await api('GET', `/api/assemblies/${encodeURIComponent(assemblyId)}/requests`);
  const sel = $('#request-select');
  sel.replaceChildren(el('option', reqs.length ? 'Select request' : 'No open requests', { value: '' }));
  reqs.forEach((r) => sel.appendChild(el('option', `${r.request_id} (${r.request_type})`, { value: r.request_id })));
}

$('#request-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const f = formObject(e.target);
    const res = await api('POST', '/api/inspection-requests', {
      assembly_id: assemblyId,
      request_type: f.request_type,
      requested_by: f.requested_by,
    });
    say(res.message);
    await loadInspectionView();
    $('#request-select').value = res.request_id;
  } catch (err) { fail(err); }
});

$('#inspection-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const f = formObject(e.target);
    const res = await api('POST', '/api/inspections', {
      request_id: f.request_id,
      inspected_by: f.inspected_by,
      inspected_at: f.inspected_at ? new Date(f.inspected_at).toISOString() : undefined,
      result: f.result,
      reworkable: f.reworkable,
    });
    e.target.reset();
    say(res.message);
    await loadInspectionView();
  } catch (err) { fail(err); }
});

// Screen 5: rework or reject ----------------------------------------------------

async function loadDecisionView() {
  if (!assemblyId) throw new Error('Choose an assembly first (Assembly Detail).');
  if (!employees.length) employees = await api('GET', '/api/employees');
  fillEmployeeSelects();
  const a = await api('GET', `/api/assemblies/${encodeURIComponent(assemblyId)}`);
  $('#decision-assembly').textContent = `Assembly ${a.unit_tag}`;
  const li = a.latest_inspection;
  const summary = $('#decision-summary');
  summary.replaceChildren();
  [
    ['Latest inspection', li ? String(li.inspected_at).slice(0, 16) : 'None'],
    ['Result', li ? li.result : 'None'],
    ['Reworkable', li ? (li.reworkable === null ? 'Not applicable' : li.reworkable ? 'Yes' : 'No') : 'None'],
    ['Inspected by', li ? li.inspected_by || '' : ''],
  ].forEach(([k, v]) => {
    summary.appendChild(el('dt', k));
    summary.appendChild(el('dd', v));
  });
  const decided = li && li.decision_count > 0;
  const ok = li && li.result === 'Fail' && !decided;
  $('#decision-submit').disabled = !ok;
  // Show the reason next to the button (linked by aria-describedby) instead of only in the message area
  let reason = '';
  if (!ok) reason = decided ? ALREADY_DECIDED_TEXT : 'A decision needs a failed inspection first.';
  $('#decision-submit-hint').textContent = reason;
}

$('#decision-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const f = formObject(e.target);
    const res = await api('POST', '/api/decisions', {
      assembly_id: assemblyId,
      decision: f.decision,
      assigned_to: f.assigned_to,
      authorized_by: f.authorized_by,
    });
    e.target.reset();
    say(res.message);
    await loadDecisionView();
  } catch (err) { fail(err); }
});

// Start ---------------------------------------------------------------------------

route();
