import assert from "node:assert/strict";
import { test } from "node:test";

const base = process.env.TRACKING_TEST_API;
if (!base) throw new Error("Set TRACKING_TEST_API to the API URL for an isolated, freshly seeded database.");

async function request(path, { method = "GET", body, status = 200 } = {}) {
  const response = await fetch(base + path, {
    method, headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = response.status === 204 ? null : await response.json();
  assert.equal(response.status, status, JSON.stringify(data));
  return data;
}

const tracking = "/tracking/patients/3";
const forms = "/forms/patients/3/visits/3";
const listFields = (layout) => layout.sections.flatMap((section) => section.fields);
const sectionIds = (layout) => layout.sections.map((section) => Number(section.section_id));

test("legacy clinical reads and versioned questionnaire responses survive section reordering", async () => {
  await request("/health");
  await request("/patients/3");
  await request("/followups/meta");
  assert.equal((await request("/clinical/visits/3")).visit.patient_id, 3);

  const [form] = await request(forms);
  const path = forms + "/" + form.form_id;
  const initial = await request(path);
  const before = sectionIds(initial);
  const after = [...before].reverse();
  assert.equal(before.length, 2);
  const answers = Object.fromEntries(listFields(initial).map((field) => [field.field_key, field.value]));
  assert.equal(answers.night_symptoms, "weekly");
  assert.equal(answers.reliever_days, 4);
  assert.equal(answers.activity_limited, true);

  const order = "/forms/" + form.form_id + "/sections/order";
  await request(order, { method: "PUT", status: 400, body: { previousSectionIds: before, sectionIds: [before[0], before[0]] } });
  await request(order, { method: "PUT", status: 204, body: { previousSectionIds: before, sectionIds: after } });
  await request(order, { method: "PUT", status: 409, body: { previousSectionIds: before, sectionIds: before } });
  const reordered = await request(path);
  assert.deepEqual(sectionIds(reordered), after);
  assert.deepEqual(Object.fromEntries(listFields(reordered).map((field) => [field.field_key, field.value])), answers);
  await request(path, { method: "PUT", status: 400, body: { responseVersion: 1, answers: { ...answers, reliever_days: 8 } } });
  const corrected = await request(path, { method: "PUT", body: { responseVersion: 1, answers: { ...answers, reliever_days: 0, activity_limited: false } } });
  assert.deepEqual(corrected, { responseVersion: 2 });
  await request(path, { method: "PUT", status: 409, body: { responseVersion: 1, answers } });
  const updated = listFields(await request(path));
  assert.equal(updated.find((field) => field.field_key === "reliever_days").value, 0);
  assert.equal(updated.find((field) => field.field_key === "activity_limited").value, false);
  await request("/forms/patients/1/visits/3", { status: 404 });
});

test("doctor can build and reorder templates and record typed longitudinal observations", async () => {
  const catalog = await request("/tracking/catalog");
  const template = catalog.templates.find((item) => item.template_name === "Respiratory monitoring");
  const original = sectionIds(template);
  const path = tracking + "/visits/3";
  const layout = await request(path);
  assert.deepEqual(sectionIds(layout), original);
  assert.equal(layout.sections[0].fields.at(-1).field_key, "activity_minutes");
  const [first, second] = original;
  await request("/tracking/templates/" + template.template_id + "/sections/order", {
    method: "PUT", status: 204, body: { previousSectionIds: original, sectionIds: [second, first] },
  });
  assert.deepEqual(sectionIds(await request(path)), [second, first]);
  const peak = listFields(layout).find((field) => field.field_key === "peak_flow");
  const inhaler = listFields(layout).find((field) => field.field_key === "inhaler_used");
  const entries = [
    { fieldId: peak.field_id, previousObservationId: peak.observation_id, value: 0 },
    { fieldId: inhaler.field_id, previousObservationId: null, value: false },
  ];
  await request(path, { method: "PUT", status: 400, body: { entries: [{ ...entries[0], value: 901 }] } });
  assert.deepEqual(await request(path, { method: "PUT", body: { entries } }), { saved: 2 });
  assert.deepEqual(await request(path, { method: "PUT", body: { entries } }), { saved: 0 });
  await request(path, { method: "PUT", status: 409, body: { entries: [{ ...entries[0], value: 1 }] } });
  const history = await request(tracking + "/history");
  assert.ok(history.items.some((item) => item.value === false));
  assert.ok(history.items.some((item) => item.value === 0));
  assert.ok(history.items.some((item) => item.value === 210));

  const field = await request("/tracking/fields", { method: "POST", status: 201, body: {
    label: "Synthetic choices", key: "synthetic_choices", type: "checkbox", options: ["One", "Two"],
  } });
  const created = await request("/tracking/templates", { method: "POST", status: 201, body: {
    name: "Synthetic second template", sections: [{ name: "Other", fields: [{ id: field.fieldId }] }],
  } });
  const another = (await request("/tracking/catalog")).templates.find((item) => item.template_id === created.templateId);
  await request(tracking + "/assignments", { method: "POST", status: 400, body: {
    fieldId: field.fieldId, sectionId: another.sections[0].section_id, effectiveFrom: "2026-09-22",
  } });
  await request(tracking + "/assignments", { method: "POST", status: 409, body: {
    templateId: template.template_id, effectiveFrom: "2026-09-22",
  } });
  await request(tracking + "/assignments", { method: "POST", status: 201, body: {
    fieldId: field.fieldId, sectionId: first, effectiveFrom: "2026-09-22",
  } });
  const assigned = (await request(tracking + "/assignments")).find((item) => item.template_id === template.template_id);
  await request(tracking + "/assignments/" + assigned.assignment_id, {
    method: "PATCH", status: 204, body: { effectiveTo: "2026-09-22" },
  });
  const { visitId } = await request("/clinical/patients/3/encounters", {
    method: "POST", status: 201,
    body: { doctorId: 2, visitStartedAt: "2026-09-30T10:00", chiefComplaint: "Synthetic follow-up" },
  });
  const laterPath = tracking + "/visits/" + visitId;
  const later = await request(laterPath);
  assert.equal(later.sections[0].section_name, "Additional Monitoring");
  const fields = listFields(later);
  assert.equal(fields.find((item) => item.field_id === field.fieldId).label, "Synthetic choices");
  await request(laterPath, { method: "PUT", status: 400, body: {
    entries: [{ fieldId: field.fieldId, previousObservationId: null, value: ["missing"] }],
  } });
  assert.deepEqual(await request(laterPath, { method: "PUT", body: {
    entries: [{ fieldId: field.fieldId, previousObservationId: null, value: ["Two"] }],
  } }), { saved: 1 });
  assert.deepEqual(listFields(await request(laterPath)).find((item) => item.field_id === field.fieldId).value, ["Two"]);
});
