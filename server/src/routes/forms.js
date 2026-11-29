import { Router } from "express";
import { z } from "zod";
import { pool, transaction } from "../db.js";
import { doctor, encounter, fail, id, reorderSections, validateValue } from "../form-values.js";

const router = Router();
const visitRoute = "/patients/:patientId/visits/:visitId";
const formRoute = visitRoute + "/:formId";

async function questionnaire(db, formId) {
  const [[form]] = await db.execute(
    "SELECT form_id, form_name, description, version, status FROM custom_forms WHERE form_id=? AND status <> 'draft'",
    [formId],
  );
  if (!form) fail(404, "Questionnaire not found.");
  const [[sections], [fields]] = await Promise.all([
    db.execute("SELECT section_id, section_title AS section_name, description, is_collapsible FROM custom_form_sections WHERE form_id=? ORDER BY display_order,section_id", [formId]),
    db.execute("SELECT form_field_id, section_id, field_key, label, field_type, help_text, options, validation_rules, is_required, default_value FROM custom_form_fields WHERE form_id=? ORDER BY display_order,form_field_id", [formId]),
  ]);
  const bySection = new Map(sections.map((section) => [section.section_id, { ...section, fields: [] }]));
  for (const field of fields) bySection.get(field.section_id).fields.push(field);
  return { form, sections: [...bySection.values()], fields };
}

router.get("/catalog", async (_req, res) => {
  const [forms] = await pool.execute(
    "SELECT form_id, form_name, version FROM custom_forms WHERE status='active' ORDER BY form_name,version DESC",
  );
  res.json(forms);
});

router.get("/catalog/:formId", async (req, res) => {
  const formId = id.parse(req.params.formId);
  const data = await transaction(async (db) => {
    const { form, sections } = await questionnaire(db, formId);
    if (form.status !== "active") fail(404, "Active questionnaire not found.");
    return { form, sections: sections.map(({ fields, ...section }) => section) };
  });
  res.json(data);
});

router.get(visitRoute, async (req, res) => {
  const patientId = id.parse(req.params.patientId);
  const visitId = id.parse(req.params.visitId);
  await encounter(pool, patientId, visitId);
  const [forms] = await pool.execute(
    "SELECT f.form_id, f.form_name, f.description, f.version, f.status, r.response_id " +
    "FROM custom_forms f LEFT JOIN custom_form_responses r ON r.form_id=f.form_id AND r.visit_id=? " +
    "WHERE (r.response_id IS NOT NULL AND r.deleted_at IS NULL AND f.status<>'draft') " +
    "OR (r.response_id IS NULL AND f.status='active' AND NOT EXISTS " +
    "(SELECT 1 FROM custom_forms newer WHERE newer.form_key=f.form_key AND newer.version>f.version AND newer.status='active')) " +
    "ORDER BY f.form_name,f.version DESC",
    [visitId],
  );
  res.json(forms);
});

router.get(formRoute, async (req, res) => {
  const patientId = id.parse(req.params.patientId);
  const visitId = id.parse(req.params.visitId);
  const formId = id.parse(req.params.formId);
  const data = await transaction(async (db) => {
    await encounter(db, patientId, visitId);
    const { form, sections } = await questionnaire(db, formId);
    const [[response]] = await db.execute(
      "SELECT answers, version FROM custom_form_responses WHERE visit_id=? AND form_id=? AND deleted_at IS NULL",
      [visitId, formId],
    );
    if (form.status === "retired" && !response) fail(404, "Questionnaire not found for this visit.");
    for (const section of sections) {
      for (const field of section.fields) {
        field.value = response ? response.answers[field.field_key] ?? null : field.default_value ?? null;
      }
    }
    return { form, sections, responseVersion: response?.version ?? 0 };
  });
  res.json(data);
});

router.put(formRoute, async (req, res) => {
  const patientId = id.parse(req.params.patientId);
  const visitId = id.parse(req.params.visitId);
  const formId = id.parse(req.params.formId);
  const submission = z.object({
    responseVersion: z.number().int().nonnegative(),
    answers: z.record(z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]).nullable()),
  }).parse(req.body);
  const version = await transaction(async (db) => {
    const actorId = await doctor(db);
    await encounter(db, patientId, visitId, true);
    const { form, fields } = await questionnaire(db, formId);
    if (form.status !== "active") fail(409, "This questionnaire version is read-only.");
    const [[saved]] = await db.execute(
      "SELECT response_id, version, answers, extra_fields, deleted_at FROM custom_form_responses WHERE visit_id=? AND form_id=? FOR UPDATE",
      [visitId, formId],
    );
    if (saved?.deleted_at) fail(409, "This questionnaire response was retired.");
    const definitions = new Map(fields.map((field) => [field.field_key, field]));
    for (const key of Object.keys(submission.answers)) {
      if (!definitions.has(key)) fail(400, "An answer does not belong to this questionnaire version.");
    }
    const answers = Object.assign(Object.create(null), saved?.answers);
    for (const field of fields) {
      const value = submission.answers[field.field_key];
      if (value == null) {
        if (field.is_required) fail(400, "Enter a value for " + field.label + ".");
        delete answers[field.field_key];
      } else {
        answers[field.field_key] = validateValue(field, value);
      }
    }
    const identical = saved && Object.keys(answers).length === Object.keys(saved.answers).length &&
      Object.keys(answers).every((key) => JSON.stringify(answers[key]) === JSON.stringify(saved.answers[key]));
    if (identical) return saved.version;
    if (submission.responseVersion !== (saved?.version ?? 0)) {
      fail(409, "These answers changed. Reload the questionnaire before saving.");
    }
    const nextVersion = (saved?.version ?? 0) + 1;
    const encoded = JSON.stringify(answers);
    let responseId = saved?.response_id;
    if (saved) {
      await db.execute("UPDATE custom_form_responses SET answers=?, version=?, recorded_by=? WHERE response_id=?",
        [encoded, nextVersion, actorId, responseId]);
    } else {
      const [result] = await db.execute(
        "INSERT INTO custom_form_responses(form_id,visit_id,answers,recorded_by) VALUES(?,?,?,?)",
        [formId, visitId, encoded, actorId],
      );
      responseId = result.insertId;
    }
    await db.execute(
      "INSERT INTO custom_form_response_history(response_id,version,answers,extra_fields,changed_by) VALUES(?,?,?,?,?)",
      [responseId, nextVersion, encoded, saved?.extra_fields == null ? null : JSON.stringify(saved.extra_fields), actorId],
    );
    await db.execute(
      "INSERT INTO audit_logs(actor_user_id,action,entity_type,entity_id,before_data,after_data) VALUES(?,?,'custom_form_response',?,?,?)",
      [actorId, saved ? "UPDATE" : "CREATE", responseId, saved ? JSON.stringify({ version: saved.version }) : null,
        JSON.stringify({ version: nextVersion })],
    );
    return nextVersion;
  });
  res.json({ responseVersion: version });
});

router.put("/:formId/sections/order", async (req, res) => {
  const formId = id.parse(req.params.formId);
  const { sectionIds, previousSectionIds } = z.object({
    sectionIds: z.array(id).max(100), previousSectionIds: z.array(id).max(100),
  }).parse(req.body);
  await transaction(async (db) => {
    await doctor(db);
    await reorderSections(db, "forms", formId, sectionIds, previousSectionIds);
  });
  res.sendStatus(204);
});

export default router;
