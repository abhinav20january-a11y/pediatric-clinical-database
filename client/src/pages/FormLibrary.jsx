import { useState } from "react";
import { ClipboardList, Layers3 } from "lucide-react";
import { useResource } from "../api.js";
import { SectionOrder } from "../components/ClinicalSections.jsx";
import TrackingDefinitions from "../components/TrackingDefinitions.jsx";

function QuestionnaireLayouts() {
  const catalogue = useResource("/forms/catalog");
  const [selected, setSelected] = useState("");
  const layout = useResource(selected ? "/forms/catalog/" + selected : null);
  const form = layout.data;
  return (
    <section className="panel workspace-panel clinical-layout">
      <div>
        <h2>Questionnaire layouts</h2>
        <p>Section order is shared by all visits using the selected version.</p>
      </div>
      <label>Questionnaire version
        <select value={selected} onChange={(event) => setSelected(event.target.value)}>
          <option value="">Select a questionnaire</option>
          {catalogue.data?.map((item) => <option key={item.form_id} value={item.form_id}>
            {item.form_name} · v{item.version}
          </option>)}
        </select>
      </label>
      {(catalogue.error || layout.error) && <p className="notice error" role="alert">{catalogue.error || layout.error}</p>}
      {!catalogue.data && !catalogue.error && <p role="status">Loading questionnaires…</p>}
      {catalogue.data?.length === 0 && <p>No active questionnaires.</p>}
      {selected && !form && !layout.error && <p role="status">Loading layout…</p>}
      {form && (
        <div>
          <h3>{form.form.form_name}</h3>
          {form.sections.length < 2 && <p>This questionnaire needs at least two sections to reorder them.</p>}
          <SectionOrder key={selected}
            sections={form.sections} endpoint={"/forms/" + selected + "/sections/order"}
            onSaved={layout.refresh} />
        </div>
      )}
    </section>
  );
}

export default function FormLibrary({ section }) {
  const tab = section === "questionnaires" ? "questionnaires" : "tracking";
  const tracking = useResource(tab === "tracking" ? "/tracking/catalog" : null);
  return (
    <div className="workspace-page">
      <div className="workspace-heading">
        <div><h2>Form library</h2><p>Manage layouts and definitions shared across patient charts.</p></div>
      </div>
      <nav className="chart-tabs" aria-label="Form library">
        <a href="#form-library" aria-current={tab === "tracking" ? "page" : undefined}><Layers3 size={16} />Tracking templates</a>
        <a href="#form-library/questionnaires" aria-current={tab === "questionnaires" ? "page" : undefined}>
          <ClipboardList size={16} />Questionnaire layouts
        </a>
      </nav>
      {tab === "tracking" && (
        <>
          {tracking.error && <p className="notice error" role="alert">{tracking.error}</p>}
          {!tracking.data && !tracking.error && <p role="status">Loading tracking definitions…</p>}
          {tracking.data && <TrackingDefinitions catalog={tracking.data} onChanged={tracking.refresh} />}
        </>
      )}
      {tab === "questionnaires" && <QuestionnaireLayouts />}
    </div>
  );
}
