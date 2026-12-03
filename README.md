# Pediatric Patient Management & Dynamic Clinical Database System

A database-first, full-stack pediatric clinical database prototype. It uses MySQL 8 for the relational hospital foundation, with an Express API and React demonstration interface.

## What is included

- Relational tables covering registration, clinical encounters, and follow-up workflows
- Foreign keys, checks, uniqueness rules, audit history, and indexes
- Repeatable synthetic seed data (no real patient information)
- Demonstration dataset with 30 synthetic patients, 30 guardians, 7 doctors, 31 appointments and 17 completed visits
- Dashboard, patient search and longitudinal patient history
- Expanded registration, editable demographics, identifiers, guardian contacts, consent capture and patient safety summary
- Clinical record workspace for encounters, diagnosis, history, examination, care plan, vital signs and growth measurements
- Create and edit prescriptions with multiple medication items, dose, frequency, route, duration and instructions
- Create and edit allergy and immunization records
- Laboratory order and result management, including abnormal-result flags and reference ranges
- Follow-up worklist with assignment, priority, due dates, contact tracking, outcomes and an activity timeline
- Database-backed doctor-defined fields on patients, visits, prescriptions, laboratory orders, allergies, immunizations and follow-ups; definitions and typed JSON values can be added, edited and safely retired from the relevant screen
- Recoverable soft deletion for clinical records (`deleted_at`, `deleted_by`, `deletion_reason`) with restrictive audit/history foreign keys
- Reason-required soft-delete API operations for patients, visits, allergies, immunizations, prescriptions, lab orders and follow-ups
- Visit-linked form response revisions in the database, plus previous patient follow-up history during follow-up creation and review
- `EXPLAIN ANALYZE` examples for core query patterns
- Local MySQL, Express API, and Vite development setup

## Quick start

Requirements: MySQL 8.4 or newer and Node.js.

## Reproduce the report submission

Use the tagged source snapshot for the submitted results:

```bash
git clone https://github.com/abhinav20january-a11y/pediatric-clinical-database.git
cd pediatric-clinical-database
git checkout v1.0-report
```

The release PDF records this source commit below its title. Download the PDF from
the `v1.0-report` GitHub release. The benchmark results are supplied measurements,
not an assertion that every laptop will reproduce the same timing.

Start MySQL locally, initialize the database, configure the server environment, and start the app:

```bash
mysql -h 127.0.0.1 -P 3306 -u root -p < database/schema.sql
mysql -h 127.0.0.1 -P 3306 -u root -p < database/seed.sql
Copy-Item .env.example server\.env
npm install
npm run dev
```

`Copy-Item` is the Windows PowerShell command. On macOS or Linux use
`cp .env.example server/.env`. Edit `server/.env` to match your local MySQL port
and credentials. The default example uses port 3306; use 3307 if that is where
your local instance runs. The files belong in `server/.env` because the API runs
from the server workspace. Vite defaults to `http://localhost:3000/api`; if changing
the API port, set `VITE_API_URL` in `client/.env` as well.

The schema and seed files are for a fresh development instance. They create and
populate `pediatric_clinic`; do not run them against an existing hospital schema.
Before `npm run dev`, create an application account from a MySQL administrator
session (replace this demonstration password for your environment):

```sql
CREATE USER IF NOT EXISTS 'pediatric_app'@'localhost'
  IDENTIFIED BY 'pediatric_app_password';
GRANT SELECT, INSERT, UPDATE, DELETE ON pediatric_clinic.*
  TO 'pediatric_app'@'localhost';
```

The grant covers application reads and writes. An administrator imports the SQL
files because schema creation, views and triggers require additional privileges.

Open the app at <http://localhost:5173>. The API health check is <http://localhost:3000/api/health>.
The current schema contains 32 clinical tables and 3 views. Inline dynamic fields use EAV with JSON values and revision history.

This academic prototype uses seeded audit actors.

## Local database setup

The setup scripts create `pediatric_clinic`. Create or grant your MySQL application user access to that database, then copy `.env.example` to `server/.env` and set its connection details.

## Evaluation map

- `database/schema.sql`: current 32-table clinical schema, including inline dynamic fields.
- `database/seed.sql`: synthetic patients, doctors, clinical records, field definitions and follow-up history.
- `benchmarks/`: benchmark source code, CSV results, and execution plans.
- Evaluation 1 walkthrough: `docs/EVALUATION_1.md`.
- Architecture, normalization and ER model: `docs/DESIGN.md`.

Evaluation 2 database evidence includes the JSON form tables, revision history and reporting queries. The hospital workflow expansion is documented in `docs/HOSPITAL_HANDOVER_CHECKLIST.md`.

## Useful commands

```bash
npm run dev          # API + Vite UI
npm run build        # production client build
npm run check        # server syntax + production client build
npm run seed:large   # generate configurable high-volume synthetic data
```

Set `SCALE_PATIENTS` before `seed:large` (default 10,000; maximum 100,000). The generator batches inserts and only creates synthetic records.

## Safety boundary

This is not production medical software. It contains synthetic data only. Real deployment would require identity integration, authorization enforcement, encryption/key management, consent and retention policies, jurisdiction-specific privacy review, operational monitoring and clinical validation.

## Dynamic clinical fields

Use the additional fields controls in clinical screens to define and record custom fields. The form library, standalone questionnaires, and ongoing tracking modules have been removed.

### Verification and benchmark files

`npm run check` checks the API source and builds the frontend.

The original experiments, results, and execution plans are documented in [benchmarks](benchmarks/README.md).

### Reproduce the storage comparison

Install Python 3 and the benchmark dependencies, then use an isolated MySQL test
instance. The scripts recreate tables inside `clinic_bench`.

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r benchmarks/requirements.txt
export BENCH_DB_HOST=127.0.0.1
export BENCH_DB_PORT=3306
export BENCH_DB_USER=root
read -s BENCH_DB_PASSWORD
export BENCH_DB_PASSWORD
python benchmarks/benchmark_all.py
python benchmarks/benchmark_rerun.py
```

On PowerShell activate with `.venv\\Scripts\\Activate.ps1`, set variables using
`$env:BENCH_DB_PORT = "3306"` (and similarly for the other variables), and obtain
the password through your local credential entry mechanism.

The original run covers 2,000, 20,000, 100,000, 200,000 and 500,000 visits and
dynamic catalogs of 5, 25, 100, 500 and 1,000 fields. It uses fixed random seed 42,
30 timed trials, equality checks across designs and saved execution plans.
Both benchmark commands now use a dynamic range threshold of 98; the saved original evidence used 90. `benchmark_rerun.py` reuses the main implementation and also saves individual timings. Each run
writes a newly timestamped output directory below `benchmarks/`; it does not
replace the supplied evidence under `benchmarks/results/`.

For Tables XI to XV, inspect `benchmarks/results/original/core_*/results.csv`,
`raw.csv`, `storage.csv` and `plans.txt`. In `core_10000_10/results.csv`, W3 means
are 353.917 ms for A, 105.443 ms for A+, 537.284 ms for B and 162.646 ms for C.
The report's NFR4 threshold is below 500 ms, so A, A+ and C satisfy it at this
scale and B does not. These are database benchmark timings, not API response times.

## Numeric indexing for dynamic answers

Fresh installations get `value_numeric` and `idx_field_numeric` from `database/schema.sql`.
For an existing database, back it up and run `database/migrations/20261204_index_dynamic_numeric_values.sql` once with that database selected. Do not reimport the fresh schema. The live database may still be named `pediatric_clinic_43` even though its current inventory is 32 tables.

`value_numeric` is a STORED generated DOUBLE. Numeric JSON scalars populate it; strings (including `"4"`), booleans, arrays, objects, JSON null and SQL NULL produce SQL NULL. DOUBLE matches the API's finite JavaScript Number values and optional min/max rules, which specify neither a universal decimal scale nor a fixed upper bound. It is approximate floating point, not an exact decimal type; externally inserted integers above JavaScript's safe-integer range may lose precision in this projection. The original JSON remains unchanged.

The shared B-tree index starts with the field ID, followed by the numeric value. Numeric range queries should use the generated column directly, for example:

```sql
SELECT custom_value_id, visit_id, value_json
FROM clinical_custom_field_values
WHERE custom_field_id = 12
  AND value_numeric BETWEEN 0 AND 10
  AND deleted_at IS NULL;
```

There were no numeric range predicates on clinical custom values in the existing API to replace. This change adds no new endpoint or filter. Continue writing only `value_json`; MySQL maintains the generated value and index. Existing explicit-column inserts, JSON validation, version updates and history writes remain unchanged. Direct SQL clients using positional `INSERT ... VALUES` without a column list must be updated. Adding the STORED column may rebuild and lock the table and adds storage/write maintenance. The migration uses MySQL 8.4-compatible syntax and is tested locally on MySQL 9.5; it is not a MariaDB migration. No speed improvement is claimed without a measured workload.

To run the numeric-index integration check, provide credentials with permission to create and drop disposable test databases:

```bash
MYSQL_TEST_PASSWORD='your_test_password' node --test server/test/numeric-index.integration.test.js
```

Optional `MYSQL_TEST_HOST`, `MYSQL_TEST_PORT` and `MYSQL_TEST_USER` default to `127.0.0.1`, `3307` and `root`. The test creates temporary databases, checks fresh setup and migration, exercises validation and answer history through the API, and removes its test databases afterwards. It does not measure query speed.
