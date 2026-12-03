> Historical verification for the v1.0-report submission. The current application has 32 tables, removes questionnaires/tracking, and adds numeric custom-value indexing. See README.md and the numeric-index integration test for current setup and verification.

# Report submission verification

Date: 29 November 2026.

- The submitted source was imported from the supplied archive, excluding `.env`,
  node_modules and frontend build output.
- `npm ci --ignore-scripts` and `npm run check` completed. The Vite build
  transformed 1,640 modules.
- A new isolated MySQL 9.5 instance was initialized on a separate temporary data
  directory. schema.sql, seed.sql and seed_tracking.sql imported successfully.
- Fresh seed counts: 43 base tables, 30 patients and 7 doctors.
- Both tests in server/test/tracking.integration.test.js passed against a separate
  Express instance using the fresh database and an application account limited
  to SELECT, INSERT, UPDATE and DELETE on pediatric_clinic.
- Historical benchmark CSV files and execution plans are supplied evidence from
  the archive; the full benchmark was not rerun during report preparation.
- npm reported seven dependency audit findings (one moderate, four high and two
  critical). Dependency remediation was outside this report-formatting change;
  the release preserves the supplied dependency versions.

The source commit is tagged v1.0-report. The final PDF is attached to the GitHub
release and cites that source commit below its title. This avoids embedding a
Git commit's own hash in a file that would change that same hash.
