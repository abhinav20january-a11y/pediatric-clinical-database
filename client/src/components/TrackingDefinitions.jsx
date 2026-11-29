import { useState } from "react";
import { Plus } from "lucide-react";
import { SectionOrder, write } from "./ClinicalSections.jsx";

const types = ["text", "textarea", "number", "date", "boolean", "dropdown", "checkbox"];
const emptySection = () => ({ name: "", fields: [] });
const emptyField = { label: "", key: "", type: "number", unit: "", options: "", min: "", max: "", maxLength: "" };

function TrackingDefinitions({ catalog, onChanged }) {
  const [view, setView] = useState("library");
  const [field, setField] = useState(emptyField);
  const [templateName, setTemplateName] = useState("");
  const [sections, setSections] = useState([emptySection()]);
  const [templateId, setTemplateId] = useState("");
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const template = catalog.templates.find((item) => String(item.template_id) === templateId);
  function open(next) {
    setMessage("");
    setView(next);
  }
  const choice = ["dropdown", "checkbox"].includes(field.type);
  const set = (key, value) => setField((current) => ({ ...current, [key]: value }));

  async function save(event, action) {
    event.preventDefault();
    setSaving(true);
    setMessage("");
    try {
      setMessage(await action());
      await onChanged();
    } catch (error) {
      setMessage(error.message);
    } finally {
      setSaving(false);
    }
  }

  function updateSection(index, update) {
    setSections((current) => current.map((section, position) => position === index ? update(section) : section));
  }

  function toggleField(index, fieldId, checked) {
    updateSection(index, (section) => ({
      ...section, fields: checked ? [...section.fields, { id: fieldId, required: false }]
        : section.fields.filter((item) => item.id !== fieldId),
    }));
  }

  return (
    <section className="panel workspace-panel clinical-layout">
      <div className="workspace-heading">
        <div><h3>Tracking templates and fields</h3><p>Build reusable measurements and arrange their sections.</p></div>
        <div className="chart-header-actions">
          <button type="button" className="secondary-button" onClick={() => open("field")}><Plus size={16} /> New field</button>
          <button type="button" className="button" onClick={() => open("template")}><Plus size={16} /> New template</button>
        </div>
      </div>
      {message && <p role="status">{message}</p>}
      {view === "field" && <form className="chart-inline-form" onSubmit={(event) => save(event, async () => {
        const validation = {};
        if (field.type === "number") {
          if (field.min !== "") validation.min = Number(field.min);
          if (field.max !== "") validation.max = Number(field.max);
        }
        if (["text", "textarea"].includes(field.type) && field.maxLength !== "") {
          validation.maxLength = Number(field.maxLength);
        }
        await write("/tracking/fields", "POST", {
          label: field.label, key: field.key, type: field.type, unit: field.unit,
          options: choice ? field.options.split("\n").map((option) => option.trim()).filter(Boolean) : [],
          validation,
        });
        setField(emptyField);
        setView("library");
        return "Tracking field created.";
      })}>
        <h4>New tracking field</h4>
        <div className="form-grid">
          <label>Label<input required maxLength={150} value={field.label} onChange={(event) => {
            const label = event.target.value;
            setField((current) => ({ ...current, label, key: label.toLowerCase().replace(/[^a-z0-9]+/g, "_")
              .replace(/^[^a-z]+|_+$/g, "").slice(0, 80) }));
          }} /></label>
          <label>Field identifier<input required pattern="[a-z][a-z0-9_]*" maxLength={80}
            value={field.key} onChange={(event) => set("key", event.target.value)} />
            <small>Generated from the label. Use a unique identifier.</small></label>
          <label>Type<select value={field.type} onChange={(event) => set("type", event.target.value)}>
            {types.map((type) => <option key={type}>{type}</option>)}
          </select></label>
          <label>Unit<input maxLength={40} value={field.unit} onChange={(event) => set("unit", event.target.value)} /></label>
          {field.type === "number" && ["min", "max"].map((key) => (
            <label key={key}>{key === "min" ? "Minimum" : "Maximum"}<input type="number" step="any"
              value={field[key]} onChange={(event) => set(key, event.target.value)} /></label>
          ))}
          {["text", "textarea"].includes(field.type) && (
            <label>Maximum length<input type="number" min={1} max={10000}
              value={field.maxLength} onChange={(event) => set("maxLength", event.target.value)} /></label>
          )}
          {choice && <label>Options, one per line<textarea required value={field.options}
            onChange={(event) => set("options", event.target.value)} /></label>}
        </div>
        <div className="chart-header-actions">
          <button type="submit" className="button" disabled={saving}>Create field</button>
          <button type="button" className="secondary-button" disabled={saving} onClick={() => open("library")}>Cancel</button>
        </div>
      </form>}

      {view === "template" && <form className="chart-inline-form" onSubmit={(event) => save(event, async () => {
        await write("/tracking/templates", "POST", { name: templateName, sections });
        setTemplateName("");
        setSections([emptySection()]);
        setView("library");
        return "Tracking template created.";
      })}>
        <h4>New tracking template</h4>
        {catalog.fields.length === 0 && <p>Create a field before building a template.</p>}
        <label>Template name<input required maxLength={150} value={templateName}
          onChange={(event) => setTemplateName(event.target.value)} /></label>
        {sections.map((section, index) => (
          <fieldset className="clinical-layout-section" key={index}>
            <legend>Section {index + 1}</legend>
            <label>Section name<input required maxLength={120} value={section.name}
              onChange={(event) => updateSection(index, (item) => ({ ...item, name: event.target.value }))} /></label>
            <div className="template-field-options">
              {catalog.fields.map((item) => {
                const fieldId = Number(item.field_id);
                const selected = section.fields.find((field) => field.id === fieldId);
                const usedElsewhere = sections.some((other, position) => position !== index &&
                  other.fields.some((field) => field.id === fieldId));
                return (
                  <div key={fieldId}>
                    <label className="check"><input type="checkbox" checked={Boolean(selected)}
                      disabled={usedElsewhere} onChange={(event) => toggleField(index, fieldId, event.target.checked)} />
                      {item.label}
                    </label>
                    {selected && <label className="check"><input type="checkbox" checked={selected.required}
                      onChange={(event) => updateSection(index, (item) => ({
                        ...item, fields: item.fields.map((field) =>
                          field.id === fieldId ? { ...field, required: event.target.checked } : field),
                      }))} />Required</label>}
                  </div>
                );
              })}
            </div>
            {sections.length > 1 && <button type="button"
              onClick={() => setSections((current) => current.filter((_, position) => position !== index))}>Remove section</button>}
          </fieldset>
        ))}
        <div className="clinical-layout-actions">
          <button type="button" className="secondary-button"
            onClick={() => setSections((current) => [...current, emptySection()])}>Add section</button>
          <button type="submit" className="secondary-button" disabled={saving || sections.some((section) => !section.fields.length)}>
            Create template
          </button>
          <button type="button" className="secondary-button" disabled={saving} onClick={() => open("library")}>Cancel</button>
        </div>
      </form>}

      {view === "library" && (
        <div className="library-grid">
          <div>
            <h4>Template layout</h4>
            <label>Template<select value={templateId} onChange={(event) => setTemplateId(event.target.value)}>
              <option value="">Choose a template…</option>
              {catalog.templates.map((item) => <option value={item.template_id} key={item.template_id}>{item.template_name}</option>)}
            </select></label>
            {template && <>
              {template.description && <p>{template.description}</p>}
              {template.sections.length < 2 && <p>This template needs at least two sections to reorder them.</p>}
              <SectionOrder key={templateId} sections={template.sections}
                endpoint={"/tracking/templates/" + templateId + "/sections/order"} onSaved={onChanged} />
            </>}
          </div>
          <div>
            <h4>Available fields</h4>
            <ul className="library-field-list">
              {catalog.fields.map((item) => <li key={item.field_id}>
                <strong>{item.label}</strong><small>{item.field_type}{item.unit ? " · " + item.unit : ""}</small>
              </li>)}
            </ul>
            {!catalog.fields.length && <p>No tracking fields have been created.</p>}
          </div>
        </div>
      )}
    </section>
  );
}

export default TrackingDefinitions;
