import { createContext, useContext, useEffect } from "react";

export const DraftGuard = createContext(() => {});

export function useDraftGuard(dirty) {
  const setDirty = useContext(DraftGuard);
  useEffect(() => {
    setDirty(dirty);
    return () => setDirty(false);
  }, [setDirty, dirty]);
}

export const chartHash = (patientId, section = "summary") =>
  "#patients/" + patientId + (section === "summary" ? "" : "/" + section);

export const visitHash = (patientId, visitId, section = "charting", formId) =>
  chartHash(patientId, "visits") + "/" + visitId +
  (section === "charting" ? "" : "/" + section) + (formId ? "/" + formId : "");
