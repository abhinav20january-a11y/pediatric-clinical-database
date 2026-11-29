/**
 * Top-level application shell and hash-based navigation.
 * Clinical pages remain separate modules so each workflow can evolve without
 * coupling it to sidebar or header presentation code.
 */
import { useEffect, useRef, useState } from "react";
import {
  Activity,
  CalendarCheck2,
  ClipboardList,
  LayoutDashboard,
  Menu,
  UsersRound,
  X,
} from "lucide-react";
import Dashboard from "./pages/Dashboard.jsx";
import Patients from "./pages/Patients.jsx";
import FollowUps from "./pages/FollowUps.jsx";
import FormLibrary from "./pages/FormLibrary.jsx";
import { DraftGuard } from "./navigation.js";

const pages = {
  dashboard: { label: "Overview", icon: LayoutDashboard },
  patients: { label: "Patients", icon: UsersRound },
  followups: { label: "Follow-ups", icon: CalendarCheck2 },
  "form-library": { label: "Form library", icon: ClipboardList },
};

const currentRoute = () => location.hash || "#dashboard";

/** Renders the persistent application layout and preserves deep links to visits. */
export default function App() {
  const [route, setRoute] = useState(currentRoute);
  const [open, setOpen] = useState(false);
  const acceptedRoute = useRef(route);
  const dirty = useRef(false);
  const [requested, ...segments] = route.slice(1).split("/");
  const page = Object.hasOwn(pages, requested) ? requested : "dashboard";

  useEffect(() => {
    const onHash = () => {
      const next = currentRoute();
      if (next === acceptedRoute.current) return;
      if (dirty.current && !window.confirm("Leave this form and discard your unsaved changes?")) {
        history.replaceState(null, "", acceptedRoute.current);
        return;
      }
      dirty.current = false;
      acceptedRoute.current = next;
      setRoute(next);
      setOpen(false);
    };
    const onUnload = (event) => {
      if (!dirty.current) return;
      event.preventDefault();
      event.returnValue = "";
    };
    addEventListener("hashchange", onHash);
    addEventListener("beforeunload", onUnload);
    return () => {
      removeEventListener("hashchange", onHash);
      removeEventListener("beforeunload", onUnload);
    };
  }, []);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "instant" });
  }, [route]);

  const setDirty = useRef((value) => { dirty.current = value; }).current;

  return (
    <div className="app-root">
      <div className="shell">
        {/* ── Sidebar ── */}
        <aside className={open ? "sidebar open" : "sidebar"}>
          {open && (
            <button
              style={{
                position: "absolute",
                top: 12,
                right: 12,
                border: 0,
                background: "rgba(255,255,255,.1)",
                borderRadius: 6,
                padding: 6,
                cursor: "pointer",
                color: "#fff",
                display: "flex",
                zIndex: 5,
              }}
              onClick={() => setOpen(false)}
              aria-label="Close menu"
            >
              <X size={18} />
            </button>
          )}
          <div className="sidebar-inner">
            <div className="brand">
              <div className="brand-icon">
                <Activity size={20} color="#fff" />
              </div>
              <div className="brand-text">
                <strong>LittleCare</strong>
                <small>Clinical workspace</small>
              </div>
            </div>

            <p className="sidebar-section-label">Workspace</p>
            <nav aria-label="Main navigation">
              {Object.entries(pages).map(([key, item]) => {
                const Icon = item.icon;
                return (
                  <a
                    key={key}
                    className={page === key ? "active" : ""}
                    aria-current={page === key ? "page" : undefined}
                    href={`#${key}`}
                    onClick={() => setOpen(false)}
                  >
                    <Icon size={18} className="nav-icon" />
                    {item.label}
                  </a>
                );
              })}
            </nav>

            <div className="workspace-footnote">
              <span className="workspace-footnote-dot" />
              Training data
            </div>
          </div>
        </aside>

        {/* ── Main ── */}
        <main>
          <header>
            <button
              className="menu"
              onClick={() => setOpen(!open)}
              aria-label="Menu"
            >
              <Menu size={22} />
            </button>
            <div className="header-breadcrumb">
              <span className="eyebrow">Pediatric care</span>
              <h1>{pages[page]?.label || "Overview"}</h1>
            </div>
            <div className="header-right">
              <span className="header-date">
                {new Date().toLocaleDateString("en-IN", {
                  day: "numeric",
                  month: "short",
                  year: "numeric",
                })}
              </span>
            </div>
          </header>

          <div className="content">
            <DraftGuard.Provider value={setDirty}>
              {page === "patients" ? (
                <Patients segments={segments} />
              ) : page === "followups" ? (
                <FollowUps />
              ) : page === "form-library" ? (
                <FormLibrary section={segments[0]} />
              ) : (
                <Dashboard />
              )}
            </DraftGuard.Provider>
          </div>
        </main>
      </div>
    </div>
  );
}
