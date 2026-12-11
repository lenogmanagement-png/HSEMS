-- Dummy world for the HSEMS tutorial. Loaded into a THROWAWAY database only
-- (see capture.mjs), never a real one. Every name is invented and marked
-- DEMO; ids start at 900001 so nothing could ever match a real record.
DO $$
DECLARE s record;
BEGIN
  FOR s IN SELECT sequencename FROM pg_sequences WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER SEQUENCE %I RESTART WITH 900001', s.sequencename);
  END LOOP;
END $$;

INSERT INTO hse_locations (name, code, sort_order, active) VALUES
  ('DEMO Teluk Plant', 'DTP', 1, 1),
  ('DEMO Bukit Refinery', 'DBR', 2, 1),
  ('DEMO Muara Terminal', 'DMT', 3, 1);

INSERT INTO hse_projects (location_id, name, active)
SELECT l.id, p.name, 1 FROM hse_locations l
JOIN (VALUES ('DTP', 'Turnaround 2026'), ('DTP', 'Routine Maintenance'),
             ('DBR', 'Tank Cleaning'), ('DMT', 'Jetty Upgrade')) p(code, name) ON p.code = l.code;

INSERT INTO safe_manhours_projects (name, plant, client, project_reference, contract_start_date, contract_end_date, hidden, location_id, location, sub_location, project_status, remark)
SELECT p.name, l.code, 'Demo Petrochem Sdn Bhd', p.ref, '2026-01-01', '2027-06-30', false, l.id, l.name, p.sub, p.status, null
FROM hse_locations l JOIN (VALUES
  ('DTP', 'DEMO Turnaround Maintenance', 'CTR-DEMO-0001', 'Unit 100', 'ongoing'),
  ('DTP', 'DEMO Routine Mechanical Support', 'CTR-DEMO-0002', 'Utilities', 'ongoing'),
  ('DBR', 'DEMO Tank Cleaning Services', 'CTR-DEMO-0003', 'Tank Farm', 'ongoing'),
  ('DMT', 'DEMO Jetty Upgrade Works', 'CTR-DEMO-0004', 'Jetty 2', 'completed')
) p(code, name, ref, sub, status) ON p.code = l.code;

-- Manhours, January to November 2026, three workforce types per project.
INSERT INTO safe_manhours (project_id, year, month, workforce_type, manhours, location_id)
SELECT p.id, 2026, m, w.t, (w.base + (p.id % 7) * 180 + m * 37)::numeric, p.location_id
FROM safe_manhours_projects p
CROSS JOIN generate_series(1, 11) m
CROSS JOIN (VALUES ('full_time', 2400), ('contract', 5200), ('freelance', 900)) w(t, base)
WHERE NOT (p.project_status = 'completed' AND m > 9);

INSERT INTO incident_register (reference_no, incident_date, incident_type, location, severity, severity_score, description, investigator, corrective_action, project_name, incident_time, immediate_action, status, location_id) VALUES
  ('INC-DEMO-001', '2026-02-12', 'near_miss', 'DEMO Teluk Plant', 'low', 2, 'Spanner dropped from scaffold level 2, landed inside barricaded zone.', 'Demo Safety Officer', 'Tool lanyards issued to all scaffold crew.', 'DEMO Turnaround Maintenance', '10:20', 'Area cleared and work stopped for toolbox talk.', 'closed', (SELECT id FROM hse_locations WHERE code='DTP')),
  ('INC-DEMO-002', '2026-04-03', 'first_aid_case', 'DEMO Bukit Refinery', 'low', 2, 'Minor cut on left hand while handling tank manway bolts.', 'Demo Safety Officer', 'Cut resistant gloves made mandatory for manway work.', 'DEMO Tank Cleaning Services', '14:05', 'First aid given on site.', 'closed', (SELECT id FROM hse_locations WHERE code='DBR')),
  ('INC-DEMO-003', '2026-06-21', 'spill', 'DEMO Muara Terminal', 'medium', 3, 'Hydraulic oil leak from crane hose, about 5 litres on jetty deck.', 'Demo HSE Lead', 'Crane hoses inspected weekly.', 'DEMO Jetty Upgrade Works', '09:40', 'Spill kit used, waste bagged as scheduled waste.', 'closed', (SELECT id FROM hse_locations WHERE code='DMT')),
  ('INC-DEMO-004', '2026-08-14', 'medical_treatment_case', 'DEMO Teluk Plant', 'medium', 3, 'Worker twisted ankle stepping off a platform ladder.', 'Demo HSE Lead', 'Ladder landing anti slip strips installed.', 'DEMO Turnaround Maintenance', '16:30', 'Sent to panel clinic, returned to light duty.', 'open', (SELECT id FROM hse_locations WHERE code='DTP')),
  ('INC-DEMO-005', '2026-10-02', 'near_miss', 'DEMO Bukit Refinery', 'low', 2, 'Forklift reversed without banksman near pedestrian walkway.', 'Demo Safety Officer', 'Banksman required for every forklift reverse.', 'DEMO Tank Cleaning Services', '11:15', 'Forklift stopped, operator briefed.', 'open', (SELECT id FROM hse_locations WHERE code='DBR'));

INSERT INTO uauc_reports (observation_date, company, reporter, activity_during_observation, location, sub_location, observation, classification, checklist_category, case_specific, gaps, stop_work, corrective_action_immediate, status, date_report_closed, location_id)
SELECT d::date, 'Lenog', r.reporter, r.activity, l.name, r.sub, r.obs, r.cls, r.cat, r.cs, r.gap, r.stop, r.fix, r.status,
       CASE WHEN r.status = 'closed' THEN d::date + 2 END, l.id
FROM (VALUES
  ('2026-01-15', 'DTP', 'Demo Supervisor A', 'Scaffold erection', 'Unit 100', 'Worker on scaffold without harness hooked', 'unsafe_act', 'Working at Height', 'Working at Height', 'HARNESS', true, 'Work stopped, harness hooked before resuming', 'closed'),
  ('2026-02-09', 'DBR', 'Demo Supervisor B', 'Tank entry', 'Tank Farm', 'Gas test record not displayed at entry point', 'unsafe_condition', 'Confined Space', 'Confined Space', 'GAS DETECTOR', false, 'Gas test redone and record posted', 'closed'),
  ('2026-03-18', 'DMT', 'Demo Supervisor C', 'Lifting', 'Jetty 2', 'Tag line missing on suspended load', 'unsafe_act', 'Lifting', 'Lifting', 'GENERAL', true, 'Lift paused, tag line fitted', 'closed'),
  ('2026-05-06', 'DTP', 'Demo Supervisor A', 'Hot work', 'Utilities', 'Fire extinguisher not at hot work area', 'unsafe_condition', 'Welding', 'Welding', 'FIRE EXTINGUISHER', false, 'Extinguisher placed before work continued', 'closed'),
  ('2026-07-22', 'DBR', 'Demo Supervisor B', 'Housekeeping', 'Tank Farm', 'Damaged grating left uncovered', 'unsafe_condition', 'Grating', 'Grating', 'DAMAGED GRATING', false, 'Area barricaded', 'open'),
  ('2026-09-10', 'DTP', 'Demo Supervisor A', 'Grinding', 'Unit 100', 'Worker grinding without face shield', 'unsafe_act', 'PPE', 'PPE', 'FACE SHIELD', true, 'Face shield issued', 'closed'),
  ('2026-11-04', 'DMT', 'Demo Supervisor C', 'Excavation', 'Jetty 2', 'Excavation edge without barricade', 'unsafe_condition', 'Excavation', 'Excavation', 'BARRICADE', false, 'Barricade installed', 'open')
) r(d, code, reporter, activity, sub, obs, cls, cat, cs, gap, stop, fix, status)
JOIN hse_locations l ON l.code = r.code;

INSERT INTO inspection_schedule (inspection_date, type, inspection_type, work_activity, location, sub_location, inspected_by, inspection_time, project_title, finding, result, corrective_action_immediate, corrective_action_due_date, case_status, location_id)
SELECT r.d::date, 'Site Inspection', 'Site Inspection', r.act, l.name, r.sub, 'Demo Safety Officer', '10:00', r.proj, r.finding, r.result, r.fix, CASE WHEN r.result = 'fail' THEN r.d::date + 7 END, r.cs, l.id
FROM (VALUES
  ('2026-03-04', 'DTP', 'Unit 100', 'Scaffolding works', 'DEMO Turnaround Maintenance', 'All scaffold tags valid', 'pass', null, 'closed'),
  ('2026-06-11', 'DBR', 'Tank Farm', 'Tank cleaning', 'DEMO Tank Cleaning Services', 'Two expired gas detectors in use', 'fail', 'Replace detectors before next entry', 'closed'),
  ('2026-09-17', 'DMT', 'Jetty 2', 'Lifting operations', 'DEMO Jetty Upgrade Works', 'Lifting plan complete and briefed', 'pass', null, 'closed'),
  ('2026-11-20', 'DTP', 'Utilities', 'Hot work', 'DEMO Routine Mechanical Support', 'Fire watch absent for 20 minutes', 'fail', 'Assign a dedicated fire watch', 'open')
) r(d, code, sub, act, proj, finding, result, fix, cs)
JOIN hse_locations l ON l.code = r.code;

INSERT INTO boc_reports (boc_date, worker_name, worker_ic, area, unit, location, boc_time, behaviour, category, rate, findings, action, case_status) VALUES
  ('2026-10-08', 'DEMO Worker Ali', '900101-01-0001', 'Area 3', 'Unit 100', 'DEMO Teluk Plant', '09:30', 'undesired', 'PPE', 'Minor', 'Safety glasses on helmet, not on eyes', 'Coached on the spot', 'closed'),
  ('2026-11-12', 'DEMO Worker Bala', '900101-01-0002', 'Tank Farm', 'Tank 5', 'DEMO Bukit Refinery', '15:10', 'desired', 'Behaviour Safety', 'Low', 'Stopped a colleague walking under a load', 'Recognised in toolbox talk', 'closed'),
  ('2026-12-02', 'DEMO Worker Chong', '900101-01-0003', 'Jetty', 'Jetty 2', 'DEMO Muara Terminal', '11:45', 'undesired', 'WAH', 'Major', 'Climbed outside scaffold handrail', 'Work stopped, retrained', 'open');

INSERT INTO hse_toolbox_meetings (meeting_date, meeting_time, location, sub_location, title, topics, led_by, wl_ws, checklist, ref_no, attendance_token, attendance_open)
VALUES
  ('2026-12-07', '07:30', 'DEMO Teluk Plant', 'Unit 100', 'Daily Attendance Form / TBM', '["Working at height", "Housekeeping"]', 'Demo Supervisor A', 'Demo Work Leader', '[]', 'TBM-DEMO-001', 'demo-token-0000000000000001', false),
  ('2026-12-08', '07:30', 'DEMO Bukit Refinery', 'Tank Farm', 'Daily Attendance Form / TBM', '["Confined space entry", "Gas testing"]', 'Demo Supervisor B', 'Demo Work Leader', '[]', 'TBM-DEMO-002', 'demo-token-0000000000000002', false),
  ('2026-12-10', '07:30', 'DEMO Teluk Plant', 'Utilities', 'Daily Attendance Form / TBM', '["Hot work and fire watch"]', 'Demo Supervisor A', 'Demo Work Leader', '[]', 'TBM-DEMO-003', 'demo-token-0000000000000003', true);

INSERT INTO hse_toolbox_attendees (meeting_id, name, nric, position, company, manpower_type)
SELECT m.id, a.name, a.nric, a.pos, 'Lenog', a.t FROM hse_toolbox_meetings m
CROSS JOIN (VALUES ('DEMO Worker Ali', '900101-01-0001', 'Rigger', 'contract'),
                   ('DEMO Worker Bala', '900101-01-0002', 'Scaffolder', 'contract'),
                   ('DEMO Worker Chong', '900101-01-0003', 'Welder', 'freelance'),
                   ('DEMO Supervisor A', '900101-01-0010', 'Supervisor', 'lenog_staff')) a(name, nric, pos, t)
WHERE m.ref_no <> 'TBM-DEMO-003' OR a.t = 'lenog_staff';

INSERT INTO hse_weekly_activities (activity_date, activity_type, activity, activity_time, person_in_charge, location, manual_status) VALUES
  ('2026-12-07', 'meeting', 'Monthly HSE committee meeting', '14:00', 'Demo HSE Lead', 'DEMO Teluk Plant', 'done'),
  ('2026-12-14', 'inspection', 'Scaffolding inspection, Unit 100', '10:00', 'Demo Safety Officer', 'DEMO Teluk Plant', null),
  ('2026-12-16', 'awareness', 'Hand safety campaign', '08:00', 'Demo HSE Lead', 'DEMO Bukit Refinery', null),
  ('2026-12-21', 'other', 'Emergency drill', '15:00', 'Demo HSE Lead', 'DEMO Muara Terminal', null);

INSERT INTO hse_awareness_programs (program_date, program_time, location, sub_location, program_title, budget_value, target_participants, pic, proposal_status, closure_report_status, program_status, remark) VALUES
  ('2026-09-15', '08:00', 'DEMO Teluk Plant', 'Canteen', 'DEMO Stop Work Authority week', 1500, 120, 'Demo HSE Lead', 'Approved', 'Approved', 'Completed', null),
  ('2026-12-16', '08:00', 'DEMO Bukit Refinery', 'Training room', 'DEMO Hand safety campaign', 2200, 80, 'Demo HSE Lead', 'Approved', 'Pending', 'Preparation', 'Gloves samples from supplier'),
  ('2027-01-20', '09:00', 'DEMO Muara Terminal', 'Jetty office', 'DEMO Heat stress awareness', 900, 40, 'Demo Safety Officer', 'Submitted', 'Pending', 'Pending Proposal', null);

INSERT INTO hse_manpower (name, nric, phone, contract_attached_to, position, specification, ogsp_validity, cidb_validity, medical_validity, e_vetting_validity, safety_briefing_validity, work_leader_validity, confined_space_validity, wah_validity, pims_expiry_date)
VALUES
  ('DEMO Worker Ali', '900101-01-0001', '010-0000001', 'CTR-DEMO-0001', 'Rigger', 'plant_entry', '2027-05-01', '2027-03-15', '2027-01-30', '2027-08-01', '2027-02-01', null, null, '2027-04-01', '2027-04-01'),
  ('DEMO Worker Bala', '900101-01-0002', '010-0000002', 'CTR-DEMO-0001', 'Scaffolder', 'wah', '2026-12-20', '2027-06-30', '2027-02-14', '2027-07-01', '2027-01-10', null, null, '2026-12-28', '2026-12-20'),
  ('DEMO Worker Chong', '900101-01-0003', '010-0000003', 'CTR-DEMO-0003', 'Welder', 'confined_space', '2027-09-09', '2026-11-30', '2027-03-03', '2027-05-05', '2027-03-01', null, '2027-02-20', null, '2027-09-09'),
  ('DEMO Worker Dina', '900101-01-0004', '010-0000004', 'CTR-DEMO-0003', 'Hole Watch', 'confined_space', '2027-10-10', '2027-10-10', '2027-10-10', '2027-10-10', '2027-04-01', null, '2027-06-01', null, '2027-10-10');

INSERT INTO hse_manpower_database (name, nric, phone, contract_attached_to, position, specification, ogsp_validity, cidb_validity, medical_validity)
SELECT name, nric, phone, contract_attached_to, position, specification, ogsp_validity, cidb_validity, medical_validity FROM hse_manpower;

INSERT INTO hse_ppe_items (name, category, variant, size, item_class, unit, min_stock, reorder_level, unit_cost, sort_order, active) VALUES
  ('Safety Helmet White', 'Safety Helmet', 'White', null, 'returnable', 'pcs', 10, 20, 18.50, 1, 1),
  ('Coverall Dark Green L', 'Coverall', 'Dark Green', 'L', 'returnable', 'pcs', 10, 15, 65.00, 2, 1),
  ('Safety Spec', 'Safety Spec', null, null, 'consumable', 'pcs', 30, 50, 7.20, 3, 1),
  ('Ear Plug', 'Ear Plug', null, null, 'consumable', 'box', 5, 8, 45.00, 4, 1),
  ('Hand Glove Anti Cut Resistance L', 'Hand Glove', 'Anti Cut Resistance', 'L', 'consumable', 'pair', 20, 40, 12.00, 5, 1);

INSERT INTO hse_ppe_receipts (item_id, location_id, received_date, quantity, total_cost, supplier, remark)
SELECT i.id, l.id, '2026-11-02', q.qty, q.qty * i.unit_cost, 'DEMO Safety Supplies Sdn Bhd', null
FROM hse_ppe_items i JOIN hse_locations l ON l.code = 'DTP'
JOIN (VALUES ('Safety Helmet', 40), ('Coverall', 30), ('Safety Spec', 100), ('Ear Plug', 10), ('Hand Glove', 60)) q(cat, qty) ON q.cat = i.category;

INSERT INTO hse_ppe_issuance (item_id, location_id, holder_name, nric, phone, contract_attached_to, issued_by, role, issued_date, quantity, condition, issuance_method, returned)
SELECT i.id, l.id, m.name, m.nric, m.phone, m.contract_attached_to, 'Demo Storekeeper', m.position, '2026-11-10', 1, 'new', 'manual', false
FROM hse_ppe_items i JOIN hse_locations l ON l.code = 'DTP'
JOIN hse_manpower m ON m.name IN ('DEMO Worker Ali', 'DEMO Worker Bala')
WHERE i.category IN ('Safety Helmet', 'Coverall', 'Hand Glove');

INSERT INTO hse_risk_register (ref, assessment_type, location_id, activity, hazard, affects, likelihood, severity, existing_controls, additional_controls, residual_likelihood, residual_severity, owner, review_date, status)
SELECT r.ref, r.t, l.id, r.act, r.haz, r.aff, r.l, r.s, r.ec, r.ac, r.rl, r.rs, 'Demo HSE Lead', '2027-03-31', 'active'
FROM (VALUES
  ('HIRARC-DEMO-001', 'hirarc', 'DTP', 'Scaffold erection', 'Fall from height', 'Scaffolders', 4, 5, 'Full body harness, scaffold tag system', 'Double lanyard, rescue plan', 2, 5),
  ('HIRARC-DEMO-002', 'hirarc', 'DBR', 'Tank entry', 'Toxic gas exposure', 'Entrants, hole watch', 3, 5, 'Gas test before entry', 'Continuous gas monitoring', 1, 5),
  ('HIRARC-DEMO-003', 'hirarc', 'DMT', 'Mobile crane lifting', 'Dropped load', 'Riggers, passers by', 3, 4, 'Lifting plan, certified rigger', 'Exclusion zone with banksman', 2, 4),
  ('JHSA-DEMO-001', 'jhsa', 'DTP', 'Grinding', 'Flying particles', 'Grinder operator', 4, 3, 'Face shield', 'Spark screen', 2, 2),
  ('JHSA-DEMO-002', 'jhsa', 'DBR', 'Manual handling of manway bolts', 'Hand cuts', 'Fitters', 3, 2, 'Gloves', 'Cut resistant gloves', 1, 2)
) r(ref, t, code, act, haz, aff, l, s, ec, ac, rl, rs)
JOIN hse_locations l ON l.code = r.code;

INSERT INTO hse_meetings (meeting_date, meeting_time, title, location, ref_no, status) VALUES
  ('2026-12-07', '14:00', 'DEMO Monthly HSE committee meeting', 'DEMO Teluk Plant', 'MTG-DEMO-001', 'open');

INSERT INTO open_action_items (source_type, source_inspection_id, title, description, item_action, pic, due_date, priority, current_status, corrective_action, corrective_action_due_date, status)
SELECT 'inspection', i.id, 'Fire watch absent during hot work', i.finding, 'Assign a dedicated fire watch for every hot work permit', 'Demo Supervisor A', '2026-12-18', 'high', 'in_progress', 'Assign a dedicated fire watch', '2026-12-18', 'open'
FROM inspection_schedule i WHERE i.finding LIKE 'Fire watch%';
INSERT INTO open_action_items (source_type, source_meeting_id, title, description, item_action, pic, due_date, priority, current_status, status)
SELECT 'manual', m.id, a.title, a.d, a.act, a.pic, a.due::date, a.p, a.cs, a.st FROM hse_meetings m
CROSS JOIN (VALUES
  ('Replace damaged grating at Tank Farm', 'Replace damaged grating at Tank Farm (UAUC 22 Jul)', 'Order and fit new grating panels', 'Demo Maintenance Lead', '2026-12-05', 'high', 'delayed', 'open'),
  ('Refresh first aid boxes', 'Restock the two first aid boxes found short', 'Restock and log', 'Demo Storekeeper', '2026-12-20', 'low', 'yet_to_start', 'open'),
  ('Banksman briefing for forklift drivers', 'Banksman briefing for all forklift drivers (INC-DEMO-005)', 'Brief all drivers', 'Demo Safety Officer', '2026-10-30', 'medium', 'complete', 'closed')
) a(title, d, act, pic, due, p, cs, st);

INSERT INTO hse_scheduled_waste (disposal_date, applicant_name, description, amount, amount_unit, receiving_pic, status, remark, ref_no) VALUES
  ('2026-11-18', 'Demo Supervisor B', 'Oily rags and absorbents from spill clean up', 45, 'kg', 'Demo Storekeeper', 'disposed', null, 'SW-DEMO-001'),
  ('2026-12-15', 'Demo Supervisor A', 'Used hydraulic oil drums', 4, 'drum', 'Demo Storekeeper', 'scheduled', null, 'SW-DEMO-002');

INSERT INTO hse_sw_contractors (name, role, licence_no, licence_expiry, sw_codes_covered, contact_person, phone) VALUES
  ('DEMO Waste Haulage Sdn Bhd', 'transporter', 'DEMO-T-001', '2027-08-31', 'SW305, SW409, SW410', 'Demo Contact One', '03-0000001'),
  ('DEMO Recovery Facility Sdn Bhd', 'receiver', 'DEMO-R-001', '2027-01-15', 'SW305, SW409, SW410', 'Demo Contact Two', '03-0000002');

INSERT INTO hse_sw_inventory (sw_code, waste_name, source_process, container_ref, container_type, container_count, quantity_kg, generation_date, storage_location, status, eswis_notified_date, collection_date, transporter_id, receiver_id, consignment_note_no, cn_closed_date, disposal_cost_rm)
VALUES
  ('SW305', 'Spent lubricating oil', 'Equipment maintenance', 'DRM-DEMO-01', 'Drum', 4, 800, '2026-09-01', 'DEMO SW Store', 'completed', '2026-09-10', '2026-10-20', (SELECT id FROM hse_sw_contractors WHERE role='transporter'), (SELECT id FROM hse_sw_contractors WHERE role='receiver'), 'CN-DEMO-0001', '2026-11-02', 1200),
  ('SW409', 'Contaminated rags and absorbents', 'Spill clean up', 'BAG-DEMO-07', 'Jumbo bag', 2, 120, '2026-11-18', 'DEMO SW Store', 'in_storage', null, null, null, null, null, null, null),
  ('SW410', 'Oily filters', 'Equipment maintenance', 'DRM-DEMO-02', 'Drum', 1, 60, '2026-06-05', 'DEMO SW Store', 'awaiting_collection', '2026-06-20', null, null, null, null, null, null);

INSERT INTO hse_sw_inspections (inspection_date, storage_location, inspector_name, items, findings) VALUES
  ('2026-11-28', 'DEMO SW Store', 'Demo Safety Officer', '[]', 'Label on DRM-DEMO-02 faded');

INSERT INTO hse_sw_personnel (name, position, role, training_date, refresher_due, certificate_no, certificate_expiry) VALUES
  ('DEMO Competent Person', 'HSE Executive', 'competent_person', '2025-03-10', '2027-03-10', 'CePSWaM-DEMO-01', '2027-03-10'),
  ('DEMO Worker Bala', 'Scaffolder', 'handler', '2025-12-01', '2026-12-01', null, null);

INSERT INTO hse_sw_incidents (incident_date, type, location, sw_code, quantity_kg, description, action_taken, reported_by, status) VALUES
  ('2026-11-18', 'spill', 'DEMO Muara Terminal', 'SW409', 5, 'Hydraulic oil from crane hose on jetty deck', 'Spill kit used, waste stored as SW409', 'Demo Supervisor C', 'closed');

INSERT INTO hse_sw_actions (source, reference, raised_date, finding, action, pic, due_date, closed_date) VALUES
  ('inspection', 'SW store check 28 Nov', '2026-11-28', 'Faded label on DRM-DEMO-02', 'Relabel drum', 'Demo Storekeeper', '2026-12-12', null),
  ('doe_visit', 'DOE visit DEMO', '2026-10-15', 'Storage area signage incomplete', 'Install full signage', 'Demo HSE Lead', '2026-11-15', '2026-11-10');

-- HSE Training. Sessions need a recorded author, so a DEMO account that can
-- never sign in (rejected, no usable password) is created to own them.
INSERT INTO users (first_name, last_name, company_type, email, phone, password_hash, role, status)
VALUES ('DEMO', 'Training Officer', 'lenog', 'demo.training.officer@example.invalid', '000', 'disabled', 'user', 'rejected');

INSERT INTO hse_training_sessions (title, category, training_type, training_date, start_time, end_time, venue, project_department, trainer, organizer, description, status, planned_participants, created_by, updated_by)
SELECT r.title, r.cat, r.ttype, r.d::date, r.st, r.et, r.venue, r.proj, r.trainer, 'Demo HSE Lead', r.descr, r.status, r.pax, u.id, u.id
FROM (VALUES
  ('DEMO Safety induction for new crew', 'Safety Induction', 'Internal', '2026-10-08', '08:30', '12:30', 'DEMO Teluk Plant training room', 'DEMO Turnaround Maintenance', 'Demo Safety Officer', 'Site rules, PTW and emergency response for new joiners', 'Completed', 25),
  ('DEMO Confined space entry', 'Competency Training', 'External', '2026-11-20', '08:00', '17:00', 'DEMO Bukit Refinery training centre', 'DEMO Tank Cleaning Services', 'Demo Training Provider', 'Entry permits, gas testing and rescue drill', 'Completed', 12),
  ('DEMO Fire extinguisher hands on', 'Emergency Response Training', 'Internal', '2026-12-17', '14:00', '16:00', 'DEMO Muara Terminal jetty office', 'DEMO Jetty Upgrade Works', 'Demo Safety Officer', 'Practical use of DCP and CO2 extinguishers', 'Scheduled', 30)
) r(title, cat, ttype, d, st, et, venue, proj, trainer, descr, status, pax)
CROSS JOIN (SELECT id FROM users WHERE email = 'demo.training.officer@example.invalid') u;

-- HSE Matrix: two job categories, three positions and four training types,
-- with fixed ids so the lesson can name the cell the learner ticks.

INSERT INTO hse_matrix_job_categories (id, name, created_by, updated_by)
SELECT c.id::uuid, c.name, u.id, u.id FROM (VALUES
  ('00000000-0000-4000-8000-900000000101', 'DEMO Site Operations'),
  ('00000000-0000-4000-8000-900000000102', 'DEMO Supervision')
) c(id, name) CROSS JOIN (SELECT id FROM users WHERE email = 'demo.training.officer@example.invalid') u;

INSERT INTO hse_matrix_positions (id, category_id, name, created_by, updated_by)
SELECT p.id::uuid, p.cat::uuid, p.name, u.id, u.id FROM (VALUES
  ('00000000-0000-4000-8000-900000000201', '00000000-0000-4000-8000-900000000101', 'Rigger'),
  ('00000000-0000-4000-8000-900000000202', '00000000-0000-4000-8000-900000000101', 'Scaffolder'),
  ('00000000-0000-4000-8000-900000000203', '00000000-0000-4000-8000-900000000102', 'Site Supervisor')
) p(id, cat, name) CROSS JOIN (SELECT id FROM users WHERE email = 'demo.training.officer@example.invalid') u;

INSERT INTO hse_matrix_training_types (id, name, category, frequency_value, frequency_unit, remarks, created_by, updated_by)
SELECT t.id::uuid, t.name, t.cat, t.fv::numeric, t.fu, '', u.id, u.id FROM (VALUES
  ('00000000-0000-4000-8000-900000000301', 'DEMO Site Safety Induction', 'Induction', NULL, 'no_expiry'),
  ('00000000-0000-4000-8000-900000000302', 'DEMO Working at Height', 'External Competencies and/or Accreditation by Malaysian Authority', '2', 'years'),
  ('00000000-0000-4000-8000-900000000303', 'DEMO Confined Space Entry', 'External Competencies and/or Accreditation by Malaysian Authority', '3', 'years'),
  ('00000000-0000-4000-8000-900000000304', 'DEMO Fire Extinguisher Use', 'Industrial Hygiene', '12', 'months')
) t(id, name, cat, fv, fu) CROSS JOIN (SELECT id FROM users WHERE email = 'demo.training.officer@example.invalid') u;

-- Rigger has no Working at Height yet: the lesson has the learner tick it.
INSERT INTO hse_matrix_requirements (position_id, training_type_id, updated_by)
SELECT r.p::uuid, r.t::uuid, u.id FROM (VALUES
  ('00000000-0000-4000-8000-900000000201', '00000000-0000-4000-8000-900000000301'),
  ('00000000-0000-4000-8000-900000000201', '00000000-0000-4000-8000-900000000304'),
  ('00000000-0000-4000-8000-900000000202', '00000000-0000-4000-8000-900000000301'),
  ('00000000-0000-4000-8000-900000000202', '00000000-0000-4000-8000-900000000302'),
  ('00000000-0000-4000-8000-900000000203', '00000000-0000-4000-8000-900000000301'),
  ('00000000-0000-4000-8000-900000000203', '00000000-0000-4000-8000-900000000302'),
  ('00000000-0000-4000-8000-900000000203', '00000000-0000-4000-8000-900000000303'),
  ('00000000-0000-4000-8000-900000000203', '00000000-0000-4000-8000-900000000304')
) r(p, t) CROSS JOIN (SELECT id FROM users WHERE email = 'demo.training.officer@example.invalid') u;
