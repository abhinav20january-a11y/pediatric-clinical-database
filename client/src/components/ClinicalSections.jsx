import { useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { api } from "../api.js";
import { useDraftGuard } from "../navigation.js";
import { DynamicInput } from "./DynamicFieldsManager.jsx";

export function write(path, method, body) {
  return api(path, { method, body: JSON.stringify(body) });
}

export function displayValue(value) {
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (Array.isArray(value)) return value.length ? value.join(", ") : "None";
  return value ?? "—";
}

export function SectionOrder({ sections, endpoint, onSaved }) {
  const [baseline, setBaseline] = useState(() => sections.map((section) => Number(section.section_id)));
  const [order, setOrder] = useState(baseline);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const changed = order.some((id, index) => id !== baseline[index]);
  useDraftGuard(changed);
  const names = new Map(sections.map((section) => [Number(section.section_id), section.section_name || section.section_title]));

  function move(index, offset) {
    const next = [...order];
    [next[index], next[index + offset]] = [next[index + offset], next[index]];
    setOrder(next);
    setMessage("");
  }

  async function save() {
    setSaving(true);
    try {
      await write(endpoint, "PUT", { sectionIds: order, previousSectionIds: baseline });
      setBaseline(order);
      setMessage("Section order saved.");
      onSaved();
    } catch (error) {
      setMessage(error.message);
    } finally {
      setSaving(false);
    }
  }

  if (sections.length < 2) return null;
  return (
    <section className="layout-reorder" aria-label="Reorder shared sections">
      <h4>Section order</h4>
      <ol className="layout-order">
        {order.map((id, index) => (
          <li key={id}>
            <span>{names.get(id)}</span>
            <button type="button" aria-label={"Move " + names.get(id) + " up"} disabled={saving || index === 0}
              onClick={() => move(index, -1)}><ChevronUp size={17} /></button>
            <button type="button" aria-label={"Move " + names.get(id) + " down"} disabled={saving || index === order.length - 1}
              onClick={() => move(index, 1)}><ChevronDown size={17} /></button>
          </li>
        ))}
      </ol>
      <button type="button" className="secondary-button" disabled={saving || !changed}
        onClick={save}>Save section order</button>
      {message && <p role="status">{message}</p>}
    </section>
  );
}

function ClinicalInput({ field, value, onChange }) {
  if (field.field_type === "boolean") {
    return (
      <label className="dynamic-field">
        <span>{field.label}{field.is_required ? " *" : ""}</span>
        {field.help_text && <small>{field.help_text}</small>}
        <select required={Boolean(field.is_required)} value={value == null ? "" : String(value)}
          onChange={(event) => onChange(event.target.value === "" ? null : event.target.value === "true")}>
          <option value="">Choose…</option>
          <option value="true">Yes</option>
          <option value="false">No</option>
        </select>
      </label>
    );
  }
  const options = field.options?.map((choice) => typeof choice === "string" ? choice : choice.value);
  const adapted = { ...field, options, step: 0.000001, optionLabels: field.options?.map((choice) => choice.label) };
  if (field.unit) adapted.label = field.label + " (" + field.unit + ")";
  return <DynamicInput field={adapted} value={value} onChange={(next) => onChange(next === "" ? null : next)} />;
}

export function SectionFields({ sections, values, onChange, disabled }) {
  return sections.map((section) => (
    <fieldset className="clinical-layout-section" id={"visit-section-" + section.section_id} tabIndex={-1} key={section.section_id} disabled={disabled}>
      <legend>{section.section_name}</legend>
      {section.template_name && <small>{section.template_name}</small>}
      {section.description && <p>{section.description}</p>}
      <div className="form-grid">
        {section.fields.map((field) => (
          <div key={field.field_key}>
            <ClinicalInput field={field} value={values[field.field_key]}
              onChange={(value) => onChange(field.field_key, value)} />
            {field.previous && (
              <small>Previous · {displayValue(field.previous.value)} · {field.previous.date.slice(0, 10)}</small>
            )}
          </div>
        ))}
      </div>
    </fieldset>
  ));
}
