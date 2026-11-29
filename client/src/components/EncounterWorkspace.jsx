import { ArrowLeft, Edit3 } from "lucide-react";
import { useResource } from "../api.js";
import { chartHash, visitHash } from "../navigation.js";
import { VisitForms, VisitTracking } from "./ClinicalTracking.jsx";

function VisitSummary({ visit, onEdit }) {
  const resource = useResource("/clinical/visits/" + visit.visit_id);
  const details = resource.data;
  const vitals = details?.vitals;
  const measurements = vitals ? [
    ["Temperature", vitals.temperature_c, "°C"],
    ["Heart rate", vitals.heart_rate_bpm, "bpm"],
    ["Respiratory rate", vitals.respiratory_rate_bpm, "breaths/min"],
    ["SpO₂", vitals.oxygen_saturation, "%"],
    ["Blood pressure", vitals.systolic_bp && vitals.diastolic_bp ? vitals.systolic_bp + "/" + vitals.diastolic_bp : null, "mmHg"],
  ].filter((entry) => entry[1] != null) : [];
  const notes = [
    ["History", details?.record?.history],
    ["Examination", details?.record?.examination],
    ["Clinical notes", details?.record?.clinical_notes],
  ].filter((entry) => entry[1]);
  return (
      <section className="panel workspace-panel">
        <div className="workspace-heading">
          <h3>Clinical notes and vitals</h3>
          <button type="button" className="secondary-button" onClick={onEdit}><Edit3 size={15} /> Edit visit</button>
        </div>
        {resource.error && <p className="notice error" role="alert">{resource.error}</p>}
        {!details && !resource.error && <p role="status">Loading visit notes…</p>}
        {details && (
          <dl className="visit-notes">
            <dt>Reason for visit</dt><dd>{visit.chief_complaint || "Not recorded"}</dd>
            <dt>Diagnosis</dt><dd>{visit.diagnoses || "Not recorded"}</dd>
            {notes.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
            <dt>Vitals</dt>
            <dd className="visit-vitals">
              {measurements.length ? measurements.map(([label, value, unit]) =>
                <span key={label}><strong>{value} {unit}</strong><small>{label}</small></span>) : "No vitals recorded"}
            </dd>
          </dl>
        )}
      </section>
  );
}

export default function EncounterWorkspace({ patientId, visit, view, formId, onEdit }) {
  const sections = [["charting", "Charting"], ["summary", "Visit details"]];
  const active = view === "summary" ? "summary" : "charting";
  const openQuestionnaire = view === "forms" && Boolean(formId);
  const openMeasurements = view === "tracking";
  const date = new Date(visit.visit_started_at).toLocaleDateString("en-IN", { dateStyle: "long" });
  return (
    <section className="workspace-page visit-workspace" aria-label={"Visit " + visit.visit_id}>
      <a className="chart-back" href={chartHash(patientId, "visits")}><ArrowLeft size={16} /> All visits</a>
      <div className="visit-heading">
        <div>
          <p className="visit-context">Visit #{visit.visit_id} · {date}</p>
          <h3>{visit.chief_complaint || "Clinical visit"}</h3>
          <p>{visit.doctor_name}</p>
        </div>
      </div>
      <nav className="chart-tabs encounter-tabs" aria-label="Visit workflow">
        {sections.map(([key, label]) => (
          <a key={key} href={visitHash(patientId, visit.visit_id, key)}
            aria-current={active === key ? "page" : undefined}>{label}</a>
        ))}
      </nav>
      {active === "summary" && <VisitSummary visit={visit} onEdit={onEdit} />}
      {openQuestionnaire && <VisitForms key={formId} patientId={patientId} visitId={visit.visit_id} formId={formId} />}
      {openMeasurements && <VisitTracking key="entry" patientId={patientId} visitId={visit.visit_id} />}
      {active === "charting" && !openQuestionnaire && !openMeasurements && (
        <div className="workspace-page charting-home">
          <VisitTracking key="overview" patientId={patientId} visitId={visit.visit_id} overview />
          <VisitForms key="list" patientId={patientId} visitId={visit.visit_id} />
        </div>
      )}
    </section>
  );
}
