import { useState } from "react";
import { ArrowLeft, ArrowRight, Check, ClipboardList, Plus } from "lucide-react";
import { api, useResource } from "../api.js";
import { chartHash, useDraftGuard, visitHash } from "../navigation.js";
import { displayValue, SectionFields, write } from "./ClinicalSections.jsx";

const localDate = () => new Date().toLocaleDateString("en-CA");
const fieldValues = (sections) => Object.fromEntries(
  sections.flatMap((section) => section.fields.map((field) => [field.field_key, field.value])),
);

function VisitEditor({ initial, path, tracking = false }) {
  const [layout, setLayout] = useState(initial);
  const [values, setValues] = useState(() => fieldValues(initial.sections));
  const [feedback, setFeedback] = useState(null);
  const [saving, setSaving] = useState(false);
  const [reloadNeeded, setReloadNeeded] = useState(false);
  const fields = layout.sections.flatMap((section) => section.fields);
  const baseline = fieldValues(layout.sections);
  const dirty = fields.some((field) =>
    JSON.stringify(values[field.field_key]) !== JSON.stringify(baseline[field.field_key]));
  const readOnly = layout.form?.status === "retired";
  useDraftGuard(dirty);

  async function submit(event) {
    event.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      let body = { responseVersion: layout.responseVersion, answers: values };
      if (tracking) {
        if (fields.some((field) => field.observation_id && values[field.field_key] == null)) {
          throw new Error("Enter a replacement value to correct a recorded observation.");
        }
        body = { entries: fields.filter((field) => values[field.field_key] != null).map((field) => ({
          fieldId: Number(field.field_id), previousObservationId: field.observation_id == null ? null : Number(field.observation_id),
          value: values[field.field_key],
        })) };
      }
      await write(path, "PUT", body);
      try {
        const saved = await api(path);
        setLayout(saved);
        setValues(fieldValues(saved.sections));
        setFeedback({ text: tracking ? "Measurements saved." : "Form saved." });
      } catch {
        setLayout({ ...layout, sections: layout.sections.map((section) => ({
          ...section, fields: section.fields.map((field) => ({ ...field, value: values[field.field_key] })),
        })) });
        setReloadNeeded(true);
        setFeedback({ text: "Changes saved. Reopen this page to load the latest values." });
      }
    } catch (error) {
      setFeedback({ error: true, text: error.message });
    } finally {
      setSaving(false);
    }
  }

  if (!layout.sections.length) return <p className="empty compact">This form has no sections.</p>;
  return (
    <form className="visit-editor clinical-layout" onSubmit={submit}>
      <div className="visit-editor-body">
        {layout.sections.length > 1 && (
          <nav className="section-nav" aria-label="Form sections">
            <strong>Sections</strong>
            {layout.sections.map((section) => (
              <button key={section.section_id} type="button" onClick={() => {
                const target = document.getElementById("visit-section-" + section.section_id);
                target?.scrollIntoView({ block: "start" });
                target?.focus({ preventScroll: true });
              }}>
                {section.section_name}
              </button>
            ))}
          </nav>
        )}
        <div className="visit-editor-fields">
          <SectionFields sections={layout.sections} values={values}
            onChange={(key, value) => {
              setFeedback(null);
              setValues((current) => ({ ...current, [key]: value }));
            }}
            disabled={saving || readOnly || reloadNeeded} />
        </div>
      </div>
      <div className="visit-savebar">
        <div>
          {feedback ? (
            <p className={feedback.error ? "chart-save-error" : "chart-save-success"} role={feedback.error ? "alert" : "status"}>
              {!feedback.error && <Check size={16} />} {feedback.text}
            </p>
          ) : <p>{readOnly ? "Read-only questionnaire" : dirty ? "Unsaved changes" : "Fields marked * are required."}</p>}
        </div>
        {!readOnly && <button type="submit" className="button" disabled={saving || reloadNeeded}>
          {saving ? "Saving…" : tracking ? "Save measurements" : "Save form"}
        </button>}
      </div>
    </form>
  );
}

export function VisitForms({ patientId, visitId, formId }) {
  const path = "/forms/patients/" + patientId + "/visits/" + visitId;
  const formList = useResource(formId ? null : path);
  const formPath = formId ? path + "/" + formId : null;
  const layout = useResource(formPath);

  if (formId) {
    const detail = layout.data;
    return (
      <section className="panel workspace-panel">
        <a className="chart-back" href={visitHash(patientId, visitId)}><ArrowLeft size={16} /> Back to charting</a>
        {layout.error && <p className="notice error" role="alert">{layout.error}</p>}
        {!detail && !layout.error && <p role="status">Loading form…</p>}
        {detail && (
          <>
            <div className="workspace-heading">
              <div><h3>{detail.form.form_name}</h3>
                {detail.form.description && <p>{detail.form.description}</p>}
              </div>
              <span className="chart-status">Version {detail.form.version}</span>
            </div>
            <VisitEditor key={formPath} initial={detail} path={formPath} />
          </>
        )}
      </section>
    );
  }

  return (
    <section className="panel workspace-panel">
      <div className="workspace-heading">
        <div><h3>Questionnaires</h3><p>Complete a set of questions for this visit.</p></div>
      </div>
      {formList.error && <p className="notice error" role="alert">{formList.error}</p>}
      {!formList.data && !formList.error && <p role="status">Loading visit forms…</p>}
      {formList.data?.length === 0 && <div className="chart-empty">No questionnaires are available for this visit.</div>}
      {formList.data?.length > 0 && <ul className="form-worklist">
        {formList.data.map((form) => (
          <li key={form.form_id}>
            <ClipboardList size={21} aria-hidden="true" />
            <div><strong>{form.form_name}</strong>{form.description && <small>{form.description}</small>}</div>
            <span className={"chart-status" + (form.response_id ? " recorded" : "")}>
              {form.status === "retired" ? "Read-only" : form.response_id ? "Saved" : "Available"}
            </span>
            <a className="secondary-button" href={visitHash(patientId, visitId, "forms", form.form_id)}
              aria-label={(form.response_id ? "View " : "Open ") + form.form_name}>
              {form.response_id ? "View form" : "Open form"}<ArrowRight size={14} />
            </a>
          </li>
        ))}
      </ul>}
    </section>
  );
}

function AddVisitMeasurements({ patientId, layout, onAdded, onCancel }) {
  const catalog = useResource("/tracking/catalog");
  const endpoint = "/tracking/patients/" + patientId + "/assignments";
  const assignments = useResource(endpoint);
  const [selection, setSelection] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const shown = new Set(layout.sections.flatMap((section) => section.fields.map((field) => field.field_id)));
  const templates = new Set(assignments.data?.filter((assignment) =>
    assignment.template_id && assignment.is_active &&
    assignment.effective_from <= layout.visitDate &&
    (!assignment.effective_to || assignment.effective_to >= layout.visitDate),
  ).map((assignment) => assignment.template_id));
  const fields = catalog.data?.fields.filter((field) => !shown.has(field.field_id)) || [];
  const available = catalog.data?.templates.filter((template) => !templates.has(template.template_id)) || [];
  const loadError = catalog.error || assignments.error;
  const ready = catalog.data && assignments.data;
  const hasChoices = fields.length || available.length;
  useDraftGuard(Boolean(selection) && !saving);

  async function submit(event) {
    event.preventDefault();
    const [kind, id] = selection.split(":");
    setSaving(true);
    setError("");
    try {
      await write(endpoint, "POST", { [kind + "Id"]: Number(id), effectiveFrom: layout.visitDate });
      setSelection("");
      onAdded();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="chart-inline-form clinical-layout" onSubmit={submit}>
      <div>
        <h4>Choose what to measure</h4>
        <p>Start with this visit. The same measurements will also appear at future visits.</p>
      </div>
      {!ready && !loadError && <p role="status">Loading measurement choices…</p>}
      {(loadError || error) && <p role="alert" className="chart-save-error">{loadError || error}</p>}
      {ready && !hasChoices && <p>All available measurements are already included. Add more in the <a href="#form-library">Form library</a>.</p>}
      {ready && Boolean(hasChoices) && (
        <label>Measurement or group
          <select required value={selection} onChange={(event) => setSelection(event.target.value)} disabled={saving}>
            <option value="">Choose a measurement or group</option>
            {fields.length > 0 && <optgroup label="Individual measurements">
              {fields.map((field) => <option key={field.field_id} value={"field:" + field.field_id}>{field.label}</option>)}
            </optgroup>}
            {available.length > 0 && <optgroup label="Groups of measurements">
              {available.map((template) => <option key={template.template_id} value={"template:" + template.template_id}>{template.template_name}</option>)}
            </optgroup>}
          </select>
        </label>
      )}
      <div className="chart-header-actions">
        {ready && Boolean(hasChoices) && <button className="button" type="submit" disabled={!selection || saving}>
          {saving ? "Adding…" : "Add and record"}
        </button>}
        <button className="secondary-button" type="button" disabled={saving} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

export function VisitTracking({ patientId, visitId, overview = false }) {
  const path = "/tracking/patients/" + patientId + "/visits/" + visitId;
  const layout = useResource(path);
  const [adding, setAdding] = useState(false);
  const fields = layout.data?.sections.flatMap((section) => section.fields) || [];
  const recorded = fields.filter((field) => field.observation_id != null).length;
  const showOverview = overview || (layout.data && !fields.length);
  return (
    <section className="panel workspace-panel">
      {!overview && <a className="chart-back" href={visitHash(patientId, visitId)}><ArrowLeft size={16} /> Back to charting</a>}
      <div className="workspace-heading">
        <div><h3>Measurements</h3><p>Record values you want to compare across visits.</p></div>
        {!overview && <a className="secondary-button" href={chartHash(patientId, "tracking") + "/" + visitId}>View monitoring history</a>}
      </div>
      {layout.error && <p className="notice error" role="alert">{layout.error}</p>}
      {!layout.data && !layout.error && <p role="status">Loading measurements…</p>}
      {showOverview && layout.data && (
        <>
          {fields.length > 0 ? (
            <div className="measurement-preview">
              <span className="chart-status">{recorded} of {fields.length} recorded</span>
              <p>{fields.slice(0, 4).map((field) => field.label).join(" · ")}
                {fields.length > 4 ? " · +" + (fields.length - 4) + " more" : ""}</p>
            </div>
          ) : <p className="chart-empty">There are no measurements to record for this visit yet.</p>}
          <div className="chart-header-actions">
            {fields.length > 0 && <a className="button" href={visitHash(patientId, visitId, "tracking")}>
              {recorded === fields.length ? "Review measurements" : "Record measurements"} <ArrowRight size={15} />
            </a>}
            {!adding && <button className={fields.length ? "secondary-button" : "button"} type="button"
              onClick={() => setAdding(true)}><Plus size={16} /> Add measurements</button>}
          </div>
          {adding && <AddVisitMeasurements patientId={patientId} layout={layout.data}
            onCancel={() => setAdding(false)}
            onAdded={() => {
              setAdding(false);
              if (overview) location.hash = visitHash(patientId, visitId, "tracking");
              else layout.refresh();
            }} />}
        </>
      )}
      {!overview && fields.length > 0 && <VisitEditor key={path} initial={layout.data} path={path} tracking />}
    </section>
  );
}

function Assignments({ path, catalog, resource, onChanged }) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState("template");
  const [target, setTarget] = useState("");
  const [section, setSection] = useState("");
  const [start, setStart] = useState(localDate);
  const [end, setEnd] = useState("");
  const [ending, setEnding] = useState(null);
  const [endDate, setEndDate] = useState("");
  const [message, setMessage] = useState(null);
  const [saving, setSaving] = useState(false);
  const assignments = resource.data || [];
  const choices = kind === "template" ? catalog.templates : catalog.fields;
  const eligibleTemplates = new Set(assignments.filter((item) => item.template_id && item.is_active &&
    item.effective_from <= start && (!item.effective_to || item.effective_to >= start)).map((item) => item.template_id));

  async function change(action, success, close) {
    setSaving(true);
    setMessage(null);
    try {
      await action();
      onChanged();
      close();
      setMessage({ text: success });
    } catch (error) {
      setMessage({ error: true, text: error.message });
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="panel workspace-panel clinical-layout">
      <div className="workspace-heading">
        <div><h3>Monitoring plan</h3><p>Choose which measurements to record at future visits.</p></div>
        {!open && <button className="button" type="button" onClick={() => { setMessage(null); setOpen(true); }}>
          <Plus size={16} /> Add to plan
        </button>}
      </div>
      {resource.error && <p className="notice error" role="alert">{resource.error}</p>}
      {!resource.data && !resource.error && <p role="status">Loading assignments…</p>}
      {open && <form className="chart-inline-form" onSubmit={(event) => {
        event.preventDefault();
        change(() => write(path, "POST", {
          [kind + "Id"]: Number(target), sectionId: kind === "field" && section ? Number(section) : undefined,
          effectiveFrom: start, effectiveTo: end || null,
        }), "Added to the monitoring plan.", () => { setOpen(false); setTarget(""); setSection(""); setEnd(""); });
      }}>
        <h4>Add measurements to the plan</h4>
        <div className="form-grid">
          <label>Assign<select value={kind} onChange={(event) => { setKind(event.target.value); setTarget(""); setSection(""); }}>
            <option value="template">Group of measurements</option><option value="field">Individual measurement</option>
          </select></label>
          <label>{kind === "template" ? "Measurement group" : "Measurement"}<select required value={target} onChange={(event) => setTarget(event.target.value)}>
            <option value="">Choose…</option>
            {choices.map((item) => (
              <option key={item.template_id || item.field_id} value={item.template_id || item.field_id}>
                {item.template_name || item.label}
              </option>
            ))}
          </select></label>
          <label>Start date<input type="date" required value={start}
            onChange={(event) => { setStart(event.target.value); setSection(""); }} /></label>
          <label>End date (optional)<input type="date" min={start} value={end} onChange={(event) => setEnd(event.target.value)} /></label>
          {kind === "field" && <label>Section<select value={section} onChange={(event) => setSection(event.target.value)}>
            <option value="">Additional Monitoring</option>
            {catalog.templates.filter((item) => eligibleTemplates.has(item.template_id)).flatMap((item) =>
              item.sections.map((entry) => <option key={entry.section_id} value={entry.section_id}>
                {item.template_name} · {entry.section_name}
              </option>))}
          </select></label>}
        </div>
        {!choices.length && <p>Create a {kind} in the <a href="#form-library">form library</a> first.</p>}
        <div className="clinical-layout-actions">
          <button type="submit" className="button" disabled={saving || !choices.length}>Add to plan</button>
          <button type="button" className="secondary-button" disabled={saving} onClick={() => setOpen(false)}>Cancel</button>
        </div>
      </form>}
      {message && <p className={message.error ? "chart-save-error" : "chart-save-success"} role={message.error ? "alert" : "status"}>{message.text}</p>}
      {!assignments.length && resource.data && !open && <div className="chart-empty">No ongoing measurements yet.</div>}
      {assignments.length > 0 && <ul className="assignment-list">
        {assignments.map((item) => {
          const ended = item.effective_to && item.effective_to < localDate();
          const status = !item.is_active ? "Cancelled" : ended ? "Ended" : item.effective_from > localDate() ? "Scheduled" : "Active";
          return (
            <li key={item.assignment_id}>
              <div><strong>{item.template_name || item.label}</strong>
                <small>{item.template_name ? "Measurement group" : "Individual measurement"} · {item.effective_from}
                  {item.effective_to ? " to " + item.effective_to : " onward"}</small></div>
              <span className={"chart-status" + (status === "Active" ? " recorded" : "")}>{status}</span>
              {Boolean(item.is_active) && !ended && (ending === item.assignment_id ? (
                <form className="assignment-end-form" onSubmit={(event) => {
                  event.preventDefault();
                  change(() => write(path + "/" + item.assignment_id, "PATCH", { effectiveTo: endDate }),
                    "End date saved.", () => setEnding(null));
                }}>
                  <label>Effective through<input required type="date" max={item.effective_to || undefined}
                    value={endDate} onChange={(event) => setEndDate(event.target.value)} /></label>
                  <button className="button" type="submit" disabled={saving}>Save date</button>
                  <button className="secondary-button" type="button" disabled={saving} onClick={() => setEnding(null)}>Cancel</button>
                </form>
              ) : (
                <button className="secondary-button" type="button" onClick={() => {
                  setEnding(item.assignment_id);
                  setEndDate(item.effective_to || localDate());
                }}>Set end date</button>
              ))}
            </li>
          );
        })}
      </ul>}
    </section>
  );
}

function History({ path }) {
  const history = useResource(path);
  const [older, setOlder] = useState(null);
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);
  const items = [...(history.data?.items || []), ...(older?.items || [])];
  async function more() {
    const last = items.at(-1);
    setLoading(true);
    try {
      const page = await api(path + "?beforeDate=" + encodeURIComponent(last.observed_at) + "&beforeId=" + last.observation_id);
      setOlder({ ...page, items: [...(older?.items || []), ...page.items] });
      setMessage("");
    } catch (error) {
      setMessage(error.message);
    } finally {
      setLoading(false);
    }
  }
  return (
    <section className="panel workspace-panel">
      <div className="workspace-heading"><h3>Measurement history</h3></div>
      {history.error && <p className="notice error" role="alert">{history.error}</p>}
      {!history.data && !history.error && <p role="status">Loading measurement history…</p>}
      {history.data && !items.length && <div className="chart-empty">No tracking measurements recorded.</div>}
      {items.length > 0 && <div className="table-wrap">
        <table>
          <thead><tr><th>Measurement</th><th>Value</th><th>Visit date</th></tr></thead>
          <tbody>{items.map((item) => (
            <tr key={item.observation_id}>
              <td>{item.label}</td><td>{displayValue(item.value)} {item.unit || ""}</td>
              <td>{item.observed_at.slice(0, 10)} · #{item.visit_id}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>}
      {(older ?? history.data)?.hasMore && <button type="button" className="secondary-button" onClick={more} disabled={loading}>
        {loading ? "Loading…" : "Load older measurements"}
      </button>}
      {message && <p className="notice error" role="alert">{message}</p>}
    </section>
  );
}

export function PatientTrackingPlan({ patientId, visit }) {
  const base = "/tracking/patients/" + patientId;
  const resource = useResource(base + "/assignments");
  const catalogue = useResource("/tracking/catalog");
  return (
    <div className="workspace-page">
      {visit && <a className="chart-back" href={visitHash(patientId, visit.visit_id, "tracking")}>
        <ArrowLeft size={16} /> Back to visit #{visit.visit_id} measurements
      </a>}
      {catalogue.error && <p className="notice error" role="alert">{catalogue.error}</p>}
      {!catalogue.data && !catalogue.error && <p role="status">Loading tracking plan…</p>}
      {catalogue.data && <Assignments key={visit?.visit_id || "plan"} path={base + "/assignments"} catalog={catalogue.data}
        resource={resource} onChanged={resource.refresh} />}
      <History path={base + "/history"} />
    </div>
  );
}
