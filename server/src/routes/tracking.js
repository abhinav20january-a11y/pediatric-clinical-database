import { Router } from "express";
import { z } from "zod";
import { pool, transaction } from "../db.js";
import { day, doctor, encounter, fail, fieldTypes, id, patient, reorderSections, rules, validateValue } from "../form-values.js";

const router = Router();
const name = z.string().trim().min(1).max(150);
const orderedSections = z.array(id).max(100);
const selection = z.object({ sectionIds: orderedSections, previousSectionIds: orderedSections });
const fieldInput = z.object({
  label: name,
  key: z.string().trim().regex(/^[a-z][a-z0-9_]{0,79}$/),
  type: z.enum(fieldTypes),
  unit: z.string().trim().max(40).optional(),
  options: z.array(z.string().trim().min(1).max(150)).max(100).default([]),
  validation: rules.default({}),
});
const templateInput = z.object({
  name,
  description: z.string().trim().max(500).optional(),
  sections: z.array(z.object({
    name: name.max(120),
    fields: z.array(z.object({ id, required: z.boolean().default(false) })).min(1).max(100),
  })).min(1).max(100),
});
const assignmentInput = z.object({
  fieldId: id.optional(),
  templateId: id.optional(),
  sectionId: id.optional(),
  effectiveFrom: day,
  effectiveTo: day.nullable().optional(),
}).refine((value) => (value.fieldId != null) !== (value.templateId != null), "Choose one field or template.")
  .refine((value) => !value.sectionId || value.fieldId, "Only individual fields can be placed in a section.")
  .refine((value) => !value.effectiveTo || value.effectiveTo >= value.effectiveFrom, "The end date must follow the start date.");
const entryInput = z.object({
  entries: z.array(z.object({
    fieldId: id,
    previousObservationId: id.nullable(),
    value: z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]),
  })).max(1000),
});

const activeTemplate = "t.is_active AND t.deleted_at IS NULL";

async function catalog(db) {
  const [[fields], [templates], [sections]] = await Promise.all([
    db.query("SELECT field_id, field_key, label, field_type, unit, options, validation_rules FROM tracking_fields WHERE deleted_at IS NULL ORDER BY label, field_id"),
    db.query("SELECT t.template_id, t.template_name, t.description FROM tracking_templates t WHERE " + activeTemplate + " ORDER BY t.template_name, t.template_id"),
    db.query("SELECT s.* FROM tracking_template_sections s JOIN tracking_templates t USING(template_id) WHERE " + activeTemplate + " ORDER BY s.display_order, s.section_id"),
  ]);
  const byTemplate = new Map(templates.map((template) => [template.template_id, []]));
  for (const section of sections) byTemplate.get(section.template_id)?.push(section);
  return { fields, templates: templates.map((template) => ({
    ...template, sections: byTemplate.get(template.template_id) || [],
  })) };
}

router.get("/catalog", async (_req, res) => res.json(await catalog(pool)));

router.post("/fields", async (req, res) => {
  const data = fieldInput.parse(req.body);
  const needsOptions = ["dropdown", "checkbox"].includes(data.type);
  if (new Set(data.options).size !== data.options.length || needsOptions !== (data.options.length > 0)) {
    fail(400, needsOptions ? "Enter distinct options for this field." : "Only choice fields accept options.");
  }
  if ((data.validation.min != null || data.validation.max != null) && data.type !== "number") {
    fail(400, "Only number fields accept a minimum or maximum.");
  }
  if (data.validation.maxLength != null && !["text", "textarea"].includes(data.type)) {
    fail(400, "Only text fields accept a maximum length.");
  }
  const actorId = await doctor(pool);
  const [result] = await pool.execute(
    "INSERT INTO tracking_fields(field_key,label,field_type,unit,options,validation_rules,created_by) VALUES(?,?,?,?,?,?,?)",
    [data.key, data.label, data.type, data.unit || null, needsOptions ? JSON.stringify(data.options) : null,
      JSON.stringify(data.validation), actorId],
  ).catch((error) => {
    if (error.code === "ER_DUP_ENTRY") fail(409, "A field with that key already exists.");
    throw error;
  });
  res.status(201).json({ fieldId: result.insertId });
});

router.post("/templates", async (req, res) => {
  const data = templateInput.parse(req.body);
  const fieldIds = data.sections.flatMap((section) => section.fields.map((field) => field.id));
  const sectionNames = data.sections.map((section) => section.name.toLowerCase());
  if (new Set(fieldIds).size !== fieldIds.length || new Set(sectionNames).size !== sectionNames.length) {
    fail(400, "Use distinct section names and add each field to one section.");
  }
  const templateId = await transaction(async (db) => {
    const actorId = await doctor(db);
    const [known] = await db.query("SELECT field_id FROM tracking_fields WHERE field_id IN (?) AND deleted_at IS NULL", [fieldIds]);
    if (known.length !== fieldIds.length) fail(400, "Choose existing tracking fields.");
    const [template] = await db.execute("INSERT INTO tracking_templates(template_name,description,created_by) VALUES(?,?,?)",
      [data.name, data.description || null, actorId]);
    for (const [sectionIndex, section] of data.sections.entries()) {
      const [created] = await db.execute("INSERT INTO tracking_template_sections(template_id,section_name,display_order) VALUES(?,?,?)",
        [template.insertId, section.name, sectionIndex + 1]);
      const rows = section.fields.map((field, index) =>
        [template.insertId, field.id, created.insertId, index + 1, field.required]);
      await db.query("INSERT INTO tracking_template_fields(template_id,field_id,section_id,display_order,is_required) VALUES ?", [rows]);
    }
    return template.insertId;
  }).catch((error) => {
    if (error.code === "ER_DUP_ENTRY") fail(409, "The template or a section name already exists.");
    throw error;
  });
  res.status(201).json({ templateId });
});

router.put("/templates/:templateId/sections/order", async (req, res) => {
  const templateId = id.parse(req.params.templateId);
  const { sectionIds, previousSectionIds } = selection.parse(req.body);
  await transaction(async (db) => {
    await doctor(db);
    await reorderSections(db, "templates", templateId, sectionIds, previousSectionIds);
  });
  res.sendStatus(204);
});

const assignmentColumns = "a.assignment_id, a.field_id, a.template_id, a.target_section_id, a.field_order, a.is_active, DATE_FORMAT(a.effective_from,'%Y-%m-%d') AS effective_from, DATE_FORMAT(a.effective_to,'%Y-%m-%d') AS effective_to";

router.get("/patients/:patientId/assignments", async (req, res) => {
  const patientId = id.parse(req.params.patientId);
  await patient(pool, patientId);
  const [assignments] = await pool.execute(
    "SELECT " + assignmentColumns + ", f.label, t.template_name FROM patient_tracking_assignments a " +
    "LEFT JOIN tracking_templates t USING(template_id) LEFT JOIN tracking_fields f USING(field_id) " +
    "WHERE a.patient_id=? ORDER BY a.effective_from DESC, a.assignment_id DESC", [patientId]);
  res.json(assignments);
});

router.post("/patients/:patientId/assignments", async (req, res) => {
  const patientId = id.parse(req.params.patientId);
  const data = assignmentInput.parse(req.body);
  const assignmentId = await transaction(async (db) => {
    const actorId = await doctor(db);
    await patient(db, patientId, true);
    const source = data.fieldId
      ? { column: "field_id", table: "tracking_fields", active: "deleted_at IS NULL", value: data.fieldId }
      : { column: "template_id", table: "tracking_templates", active: "is_active AND deleted_at IS NULL", value: data.templateId };
    const [[target]] = await db.execute(
      "SELECT " + source.column + " FROM " + source.table + " WHERE " + source.column + "=? AND " + source.active, [source.value]);
    if (!target) fail(404, "Tracking field or template not found.");
    const [[overlap]] = await db.execute(
      "SELECT assignment_id FROM patient_tracking_assignments WHERE patient_id=? AND " + source.column +
      "=? AND is_active AND effective_from<=COALESCE(?, '9999-12-31') AND (effective_to IS NULL OR effective_to>=?) LIMIT 1",
      [patientId, source.value, data.effectiveTo ?? null, data.effectiveFrom],
    );
    if (overlap) fail(409, "This patient already has an overlapping assignment.");
    if (data.sectionId) {
      const [[placement]] = await db.execute(
        "SELECT s.section_id FROM tracking_template_sections s JOIN tracking_templates t USING(template_id) " +
        "JOIN patient_tracking_assignments a ON a.template_id=s.template_id " +
        "WHERE s.section_id=? AND a.patient_id=? AND a.is_active AND " + activeTemplate +
        " AND a.effective_from<=? AND (a.effective_to IS NULL OR a.effective_to>=?) LIMIT 1",
        [data.sectionId, patientId, data.effectiveFrom, data.effectiveFrom],
      );
      if (!placement) fail(400, "Choose a section from a template assigned at the start date.");
    }
    const [[order]] = await db.execute(
      "SELECT COALESCE(MAX(field_order),0)+1 AS next_order FROM patient_tracking_assignments WHERE patient_id=? AND field_id IS NOT NULL",
      [patientId]);
    const [saved] = await db.execute(
      "INSERT INTO patient_tracking_assignments(patient_id,field_id,template_id,target_section_id,field_order,assigned_by,effective_from,effective_to) VALUES(?,?,?,?,?,?,?,?)",
      [patientId, data.fieldId ?? null, data.templateId ?? null, data.sectionId ?? null, data.fieldId ? order.next_order : 1,
        actorId, data.effectiveFrom, data.effectiveTo ?? null]);
    return saved.insertId;
  });
  res.status(201).json({ assignmentId });
});

router.patch("/patients/:patientId/assignments/:assignmentId", async (req, res) => {
  const patientId = id.parse(req.params.patientId);
  const assignmentId = id.parse(req.params.assignmentId);
  const { effectiveTo } = z.object({ effectiveTo: day }).parse(req.body);
  await transaction(async (db) => {
    const actorId = await doctor(db);
    await patient(db, patientId, true);
    const [[assignment]] = await db.execute(
      "SELECT " + assignmentColumns + " FROM patient_tracking_assignments a WHERE a.patient_id=? AND a.assignment_id=? AND a.is_active FOR UPDATE",
      [patientId, assignmentId],
    );
    if (!assignment) fail(404, "Assignment not found.");
    if (assignment.effective_to && effectiveTo > assignment.effective_to) fail(400, "Choose an earlier end date.");
    if (effectiveTo < assignment.effective_from) {
      await db.execute("UPDATE patient_tracking_assignments SET is_active=FALSE,deactivated_by=?,deactivated_at=CURRENT_TIMESTAMP WHERE assignment_id=?",
        [actorId, assignmentId]);
    } else {
      await db.execute("UPDATE patient_tracking_assignments SET effective_to=? WHERE assignment_id=?", [effectiveTo, assignmentId]);
    }
  });
  res.sendStatus(204);
});

function observationValue(row) {
  if (row.value_numeric != null) return Number(row.value_numeric);
  if (row.value_boolean != null) return Boolean(row.value_boolean);
  return row.value_text ?? row.value_date ?? row.value_json;
}

const observationColumns = "o.observation_id, o.field_id, o.visit_id, o.observed_at, o.created_at, o.value_numeric, o.value_text, o.value_boolean, DATE_FORMAT(o.value_date,'%Y-%m-%d') AS value_date, o.value_json";

async function trackingLayout(db, patientId, visit) {
  const active = "a.patient_id=? AND a.is_active AND a.effective_from<=? AND (a.effective_to IS NULL OR a.effective_to>=?)";
  const parameters = [patientId, visit.visit_date, visit.visit_date];
  const details = "f.field_id, f.field_key, f.label, f.field_type, f.unit, f.options, f.validation_rules";
  const [[sections], [templateFields], [individualFields]] = await Promise.all([
    db.execute("SELECT DISTINCT s.section_id, s.section_name, s.display_order, t.template_id, t.template_name " +
      "FROM patient_tracking_assignments a JOIN tracking_templates t USING(template_id) " +
      "JOIN tracking_template_sections s USING(template_id) WHERE " + active + " AND " + activeTemplate +
      " ORDER BY t.template_id, s.display_order, s.section_id", parameters),
    db.execute("SELECT DISTINCT tf.section_id, tf.is_required, tf.default_value, tf.display_order, " + details +
      " FROM patient_tracking_assignments a JOIN tracking_templates t USING(template_id) " +
      "JOIN tracking_template_fields tf ON tf.template_id=t.template_id JOIN tracking_fields f ON f.field_id=tf.field_id " +
      "WHERE " + active + " AND " + activeTemplate + " AND f.deleted_at IS NULL ORDER BY tf.display_order, f.field_id", parameters),
    db.execute("SELECT a.target_section_id, " + details +
      " FROM patient_tracking_assignments a JOIN tracking_fields f USING(field_id) WHERE " + active +
      " AND f.deleted_at IS NULL ORDER BY a.field_order, a.assignment_id", parameters),
  ]);
  const bySection = new Map(sections.map((section) => [section.section_id, { ...section, fields: [] }]));
  const fallback = { section_id: "additional", section_name: "Additional Monitoring", fields: [] };
  const seen = new Map();
  for (const field of templateFields) bySection.get(field.section_id).fields.push(field);
  for (const section of bySection.values()) {
    section.fields = section.fields.filter((field) => {
      if (!seen.has(field.field_id)) {
        seen.set(field.field_id, field);
        return true;
      }
      if (field.is_required) seen.get(field.field_id).is_required = true;
      return false;
    });
  }
  for (const field of individualFields) {
    if (seen.has(field.field_id)) continue;
    seen.set(field.field_id, field);
    (bySection.get(field.target_section_id) || fallback).fields.push(field);
  }
  return [...bySection.values(), fallback].filter((section) => section.fields.length);
}

async function visitObservations(db, patientId, visitId, visit) {
  const [rows] = await db.execute(
    "SELECT * FROM (SELECT " + observationColumns + ", " +
    "ROW_NUMBER() OVER(PARTITION BY o.field_id, (o.visit_id=?) " +
    "ORDER BY o.observed_at DESC,o.observation_id DESC) AS position_in_history " +
    "FROM tracking_observations o JOIN visits v ON v.visit_id=o.visit_id " +
    "WHERE o.patient_id=? AND v.deleted_at IS NULL AND (o.visit_id=? OR o.observed_at<?)) ranked WHERE position_in_history=1",
    [visitId, patientId, visitId, visit.visit_started_at]);
  const current = new Map();
  const previous = new Map();
  for (const row of rows) {
    const target = Number(row.visit_id) === visitId ? current : previous;
    target.set(row.field_id, { ...row, value: observationValue(row) });
  }
  return { current, previous };
}

const visitRoute = "/patients/:patientId/visits/:visitId";
router.get(visitRoute, async (req, res) => {
  const patientId = id.parse(req.params.patientId);
  const visitId = id.parse(req.params.visitId);
  const data = await transaction(async (db) => {
    const visit = await encounter(db, patientId, visitId);
    const [sections, { current, previous }] = await Promise.all([
      trackingLayout(db, patientId, visit), visitObservations(db, patientId, visitId, visit),
    ]);
    for (const section of sections) {
      for (const field of section.fields) {
        const saved = current.get(field.field_id);
        const earlier = previous.get(field.field_id);
        field.value = saved?.value ?? field.default_value ?? null;
        field.observation_id = saved?.observation_id ?? null;
        field.previous = earlier ? { value: earlier.value, date: earlier.observed_at } : null;
      }
    }
    return { sections, visitDate: visit.visit_date };
  });
  res.json(data);
});

router.put(visitRoute, async (req, res) => {
  const patientId = id.parse(req.params.patientId);
  const visitId = id.parse(req.params.visitId);
  const { entries } = entryInput.parse(req.body);
  const count = await transaction(async (db) => {
    const actorId = await doctor(db);
    await patient(db, patientId, true);
    const visit = await encounter(db, patientId, visitId, true);
    const sections = await trackingLayout(db, patientId, visit);
    const { current } = await visitObservations(db, patientId, visitId, visit);
    const fields = sections.flatMap((section) => section.fields);
    const activeFields = new Map(fields.map((field) => [Number(field.field_id), field]));
    const supplied = new Map(entries.map((entry) => [entry.fieldId, entry]));
    if (supplied.size !== entries.length) fail(400, "Send each tracking field once.");
    for (const field of fields) {
      if (field.is_required && !current.has(field.field_id) && !supplied.has(Number(field.field_id))) {
        fail(400, "Enter a value for " + field.label + ".");
      }
    }
    const rows = [];
    for (const entry of entries) {
      const field = activeFields.get(entry.fieldId);
      if (!field) fail(409, "A field is no longer assigned for this visit. Reload the form.");
      const old = current.get(field.field_id);
      const value = validateValue(field, entry.value);
      if (JSON.stringify(old?.value) === JSON.stringify(value)) continue;
      if ((old ? Number(old.observation_id) : null) !== entry.previousObservationId) {
        fail(409, "An observation changed. Reload the form before saving.");
      }
      const type = field.field_type;
      rows.push([
        patientId, visitId, field.field_id,
        type === "number" ? value : null,
        ["text", "textarea", "dropdown"].includes(type) ? value : null,
        type === "boolean" ? Number(value) : null,
        type === "date" ? value : null,
        type === "checkbox" ? JSON.stringify(value) : null,
        actorId, visit.visit_started_at,
      ]);
    }
    if (rows.length) {
      await db.query("INSERT INTO tracking_observations(patient_id,visit_id,field_id,value_numeric,value_text,value_boolean,value_date,value_json,recorded_by,observed_at) VALUES ?", [rows]);
    }
    return rows.length;
  });
  res.json({ saved: count });
});

router.get("/patients/:patientId/history", async (req, res) => {
  const patientId = id.parse(req.params.patientId);
  const [date, before] = z.tuple([z.string().datetime(), id]).optional().parse(
    req.query.beforeDate || req.query.beforeId ? [req.query.beforeDate, req.query.beforeId] : undefined,
  ) || [];
  await patient(pool, patientId);
  const cursor = date ? " AND (o.observed_at < ? OR (o.observed_at = ? AND o.observation_id < ?)) " : "";
  const [rows] = await pool.execute(
    "SELECT " + observationColumns + ", f.label, f.unit FROM tracking_observations o " +
    "JOIN tracking_fields f USING(field_id) JOIN visits v ON v.visit_id=o.visit_id " +
    "WHERE o.patient_id=? AND v.deleted_at IS NULL" + cursor +
    " ORDER BY o.observed_at DESC, o.observation_id DESC LIMIT 51",
    date ? [patientId, new Date(date), new Date(date), before] : [patientId],
  );
  res.json({ hasMore: rows.length > 50, items: rows.slice(0, 50).map((row) => ({
    observation_id: row.observation_id, visit_id: row.visit_id, label: row.label, unit: row.unit,
    observed_at: row.observed_at, created_at: row.created_at, value: observationValue(row),
  })) });
});

export default router;
