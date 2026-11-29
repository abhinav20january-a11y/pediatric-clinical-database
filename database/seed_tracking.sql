-- Synthetic tracking examples for a database loaded with seed.sql.
USE pediatric_clinic;
START TRANSACTION;

SET @demo_doctor = (SELECT user_id FROM users WHERE email='meera@demo.local');
SET @demo_visit = (SELECT visit_id FROM custom_form_responses ORDER BY response_id LIMIT 1);
SET @demo_patient = (SELECT patient_id FROM visits WHERE visit_id=@demo_visit);
SET @demo_visit_time = (SELECT visit_started_at FROM visits WHERE visit_id=@demo_visit);

INSERT INTO tracking_fields (field_key,label,field_type,unit,validation_rules,created_by) VALUES
  ('peak_flow','Peak flow','number','L/min',JSON_OBJECT('min',0,'max',900),@demo_doctor),
  ('inhaler_used','Inhaler used as directed','boolean',NULL,NULL,@demo_doctor),
  ('activity_minutes','Comfortable activity','number','minutes',JSON_OBJECT('min',0,'max',1440),@demo_doctor);

INSERT INTO tracking_templates (template_name,description,created_by)
VALUES ('Respiratory monitoring','Synthetic respiratory tracking example',@demo_doctor);
SET @demo_template = LAST_INSERT_ID();

INSERT INTO tracking_template_sections (template_id,section_name,display_order) VALUES
  (@demo_template,'Respiratory measurements',1),
  (@demo_template,'Medication review',2);
SET @measurement_section = (SELECT section_id FROM tracking_template_sections
  WHERE template_id=@demo_template AND section_name='Respiratory measurements');
SET @medication_section = (SELECT section_id FROM tracking_template_sections
  WHERE template_id=@demo_template AND section_name='Medication review');

INSERT INTO tracking_template_fields (template_id,field_id,section_id,display_order,is_required)
SELECT @demo_template, field_id, @measurement_section, 1, TRUE FROM tracking_fields WHERE field_key='peak_flow'
UNION ALL
SELECT @demo_template, field_id, @medication_section, 1, FALSE FROM tracking_fields WHERE field_key='inhaler_used';

INSERT INTO patient_tracking_assignments (patient_id,template_id,assigned_by,effective_from)
VALUES (@demo_patient,@demo_template,@demo_doctor,DATE(@demo_visit_time));

INSERT INTO patient_tracking_assignments
  (patient_id,field_id,target_section_id,assigned_by,effective_from)
SELECT @demo_patient,field_id,@measurement_section,@demo_doctor,DATE(@demo_visit_time)
FROM tracking_fields WHERE field_key='activity_minutes';

INSERT INTO tracking_observations (patient_id,visit_id,field_id,value_numeric,recorded_by,observed_at)
SELECT @demo_patient,@demo_visit,field_id,210,@demo_doctor,@demo_visit_time
FROM tracking_fields WHERE field_key='peak_flow';

COMMIT;
