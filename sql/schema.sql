-- PPM Defective Assembly MVP: MySQL schema from the consolidated ERD (page 6).
-- Run this once on an empty MySQL database.
-- Table and column names must match server.js.

CREATE TABLE product_specification (
  spec_id          VARCHAR(40) PRIMARY KEY,
  spec_version     VARCHAR(20),
  requirements_text TEXT
);

CREATE TABLE production_order (
  order_id           VARCHAR(40) PRIMARY KEY,
  spec_id            VARCHAR(40),
  customer_order_ref VARCHAR(60),
  quantity_ordered   INT,
  due_date           DATE,
  order_status       VARCHAR(30),
  FOREIGN KEY (spec_id) REFERENCES product_specification(spec_id)
);

CREATE TABLE employee (
  employee_id VARCHAR(40) PRIMARY KEY,
  name        VARCHAR(100),
  role        VARCHAR(60)
);

CREATE TABLE assembly (
  assembly_id    VARCHAR(40) PRIMARY KEY,
  order_id       VARCHAR(40),
  unit_tag       VARCHAR(60) UNIQUE,
  current_status VARCHAR(30),
  FOREIGN KEY (order_id) REFERENCES production_order(order_id)
);

CREATE TABLE activity_log (
  log_id        VARCHAR(40) PRIMARY KEY,
  assembly_id   VARCHAR(40),
  employee_id   VARCHAR(40),
  activity_type VARCHAR(40),
  activity_time DATETIME,
  notes         TEXT,
  FOREIGN KEY (assembly_id) REFERENCES assembly(assembly_id),
  FOREIGN KEY (employee_id) REFERENCES employee(employee_id)
);

CREATE TABLE inspection_request (
  request_id   VARCHAR(40) PRIMARY KEY,
  assembly_id  VARCHAR(40),
  requested_by VARCHAR(40),
  request_type VARCHAR(20),
  FOREIGN KEY (assembly_id) REFERENCES assembly(assembly_id),
  FOREIGN KEY (requested_by) REFERENCES employee(employee_id)
);

CREATE TABLE inspection_record (
  inspection_id VARCHAR(40) PRIMARY KEY,
  request_id    VARCHAR(40) NOT NULL,
  inspected_by  VARCHAR(40),
  result        VARCHAR(10),
  reworkable    BOOLEAN NULL,          -- NULL for Pass results
  inspected_at  DATETIME,
  FOREIGN KEY (request_id) REFERENCES inspection_request(request_id),
  FOREIGN KEY (inspected_by) REFERENCES employee(employee_id)
);

CREATE TABLE rework_decision (
  decision_id   VARCHAR(40) PRIMARY KEY,
  inspection_id VARCHAR(40),
  authorized_by VARCHAR(40),
  assigned_to   VARCHAR(40) NULL,      -- NULL for Reject decisions
  decision      VARCHAR(10),
  decided_at    DATETIME,
  FOREIGN KEY (inspection_id) REFERENCES inspection_record(inspection_id),
  FOREIGN KEY (authorized_by) REFERENCES employee(employee_id),
  FOREIGN KEY (assigned_to) REFERENCES employee(employee_id)
);

CREATE TABLE inventory_hold_event (
  hold_event_id VARCHAR(40) PRIMARY KEY,
  assembly_id   VARCHAR(40),
  inspection_id VARCHAR(40),
  decision_id   VARCHAR(40) NULL,      -- NULL for Hold/Release events (gap G2)
  event_type    VARCHAR(20),
  event_time    DATETIME,
  FOREIGN KEY (assembly_id) REFERENCES assembly(assembly_id),
  FOREIGN KEY (inspection_id) REFERENCES inspection_record(inspection_id),
  FOREIGN KEY (decision_id) REFERENCES rework_decision(decision_id)
);
