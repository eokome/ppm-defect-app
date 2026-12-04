-- Sample data for testing the MVP. Run after schema.sql.
-- Replace these with your own test data if your group has different records.

INSERT INTO product_specification (spec_id, spec_version, requirements_text) VALUES
  ('SPEC-A', '1.0', 'Sample specification for testing');

INSERT INTO production_order (order_id, spec_id, customer_order_ref, quantity_ordered, due_date, order_status) VALUES
  ('PO-1001', 'SPEC-A', 'CUST-554', 40, '2026-12-15', 'In progress'),
  ('PO-1002', 'SPEC-A', 'CUST-561', 12, '2026-12-20', 'Open');

INSERT INTO employee (employee_id, name, role) VALUES
  ('E-101', 'Maria Lopez', 'Assembler'),
  ('E-210', 'Sam Carter', 'Shop-Floor Supervisor'),
  ('E-305', 'Priya Shah', 'Quality Control Inspector');

INSERT INTO assembly (assembly_id, order_id, unit_tag, current_status) VALUES
  ('A-0007', 'PO-1001', 'U-0007', 'Assembled'),
  ('A-0008', 'PO-1001', 'U-0008', 'Assembled');

INSERT INTO activity_log (log_id, assembly_id, employee_id, activity_type, activity_time, notes) VALUES
  ('LOG-0001', 'A-0007', 'E-101', 'Assembled', '2026-12-01 09:10:00', 'Sample entry');
