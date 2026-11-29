import { z } from "zod";

export const id = z.union([z.number(), z.string().regex(/^[1-9]\d*$/).transform(Number)])
  .pipe(z.number().int().positive().safe());
export const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const parsed = new Date(value);
  return value >= "1000-01-01" && Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}, "Enter a valid calendar date.");
export const fieldTypes = ["text", "textarea", "number", "date", "boolean", "dropdown", "checkbox"];
export const rules = z.object({
  min: z.number().optional(),
  max: z.number().optional(),
  maxLength: z.number().int().positive().max(10000).optional(),
}).refine((value) => value.min == null || value.max == null || value.min <= value.max,
  "The minimum must be at or below the maximum.");

export function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

export async function doctor(db) {
  // The existing local prototype has no sign-in. Use a server-configured demo
  // account, and never accept the acting user ID from an HTTP request.
  const email = process.env.CLINICIAN_EMAIL || "meera@demo.local";
  const [[user]] = await db.execute(
    "SELECT u.user_id FROM users u JOIN roles r USING(role_id) JOIN doctors d USING(user_id) WHERE u.email=? AND u.is_active AND r.role_name='doctor'",
    [email],
  );
  if (!user) fail(403, "An active doctor account is required.");
  return user.user_id;
}

export async function patient(db, patientId, lock = false) {
  const sql = "SELECT patient_id FROM patients WHERE patient_id=? AND deleted_at IS NULL";
  const [[row]] = await db.execute(lock ? sql + " FOR UPDATE" : sql, [patientId]);
  if (!row) fail(404, "Patient not found.");
}

export async function encounter(db, patientId, visitId, lock = false) {
  const sql = "SELECT visit_started_at, DATE_FORMAT(visit_started_at, '%Y-%m-%d') AS visit_date FROM visits WHERE patient_id=? AND visit_id=? AND deleted_at IS NULL";
  const [[row]] = await db.execute(lock ? sql + " FOR UPDATE" : sql, [patientId, visitId]);
  if (!row) fail(404, "Visit not found for this patient.");
  return row;
}

export function validateValue(field, value) {
  const { field_type: type, label, options, validation_rules: limits } = field;
  function invalid() {
    fail(400, "Enter a valid value for " + label + ".");
  }
  if (type === "number") {
    if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) >= 1e14 ||
        Number(value.toFixed(6)) !== value || value < (limits?.min ?? -Infinity) ||
        value > (limits?.max ?? Infinity)) invalid();
  } else if (type === "date") {
    if (!day.safeParse(value).success) invalid();
  } else if (type === "boolean") {
    if (typeof value !== "boolean") invalid();
  } else if (type === "checkbox" || type === "dropdown") {
    const choices = (options || []).map((item) => typeof item === "string" ? item : item.value);
    if (type === "dropdown" && !choices.includes(value)) invalid();
    if (type === "checkbox" && (!Array.isArray(value) || new Set(value).size !== value.length ||
        value.some((item) => !choices.includes(item)))) invalid();
  } else if (typeof value !== "string" || !value.trim() || value.length > (limits?.maxLength ?? 10000)) {
    invalid();
  }
  if (field.is_required && Array.isArray(value) && value.length === 0) invalid();
  return value;
}

export async function reorderSections(db, kind, ownerId, orderedIds, baselineIds) {
  const layout = kind === "forms"
    ? { parent: "custom_forms", key: "form_id", child: "custom_form_sections", active: "status <> 'retired'" }
    : { parent: "tracking_templates", key: "template_id", child: "tracking_template_sections", active: "is_active AND deleted_at IS NULL" };
  const { parent, key, child, active } = layout;
  const [[owner]] = await db.execute(
    "SELECT " + key + " FROM " + parent + " WHERE " + key + "=? AND " + active + " FOR UPDATE", [ownerId],
  );
  if (!owner) fail(404, "Form or template not found.");
  const [sections] = await db.execute(
    "SELECT section_id FROM " + child + " WHERE " + key + "=? ORDER BY display_order, section_id", [ownerId],
  );
  const current = sections.map((section) => Number(section.section_id));
  if (baselineIds.length !== current.length || baselineIds.some((value, index) => value !== current[index])) {
    fail(409, "The section order changed. Reload the layout and try again.");
  }
  if (orderedIds.length !== current.length || new Set(orderedIds).size !== current.length ||
      orderedIds.some((value) => !current.includes(value))) {
    fail(400, "Send every section in this form or template exactly once.");
  }
  for (const [index, sectionId] of orderedIds.entries()) {
    await db.execute("UPDATE " + child + " SET display_order=? WHERE section_id=? AND " + key + "=?",
      [index + 1, sectionId, ownerId]);
  }
}
