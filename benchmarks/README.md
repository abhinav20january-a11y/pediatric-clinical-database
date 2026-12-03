# Storage benchmarks

`benchmark_all.py` contains the shared implementation for the core and dynamic-field experiments. `benchmark_rerun.py` is a small entry point that reuses it, runs only the dynamic experiment by default, and also saves individual timings in `raw.csv`.

Both commands now use `THRESHOLD = 98` for dynamic-field range queries. The core W3 query keeps its separate `> 18` condition. The random seed, data scales, 30 timed reads, warm-up, equality checks, commit boundaries and CSV columns are unchanged.

## Saved evidence

- `results/original` contains historical runs, including dynamic queries with threshold **90**.
- `results/dynamic_t98` contains the saved dynamic rerun with threshold **98**.
- These existing CSV files and plans have not been rewritten or regenerated.

Changing the current default does not change old measurements. To reproduce the old dynamic threshold from Python, call `dynamic(field_count, output_folder, threshold=90)` from `benchmark_all` with the same database settings.

## Running

Install the packages in `requirements.txt`. Set `BENCH_DB_PASSWORD`; optional `BENCH_DB_HOST`, `BENCH_DB_PORT`, and `BENCH_DB_USER` default to `127.0.0.1`, `3306`, and `root`.

```bash
python benchmarks/benchmark_all.py
python benchmarks/benchmark_rerun.py
```

The scripts rebuild experiment tables in the separate `clinic_bench` database. Each invocation writes a new timestamped result folder. The application database is not the benchmark target.

## Reading the code

- `original(...)`: builds A, A+, B/history and C, loads identical visits, verifies equal answers, then measures reads, committed writes and storage.
- `dynamic(...)`: assigns five fields per patient, introduces one new field, then compares JSON scanning, EAV indexing and a JSON generated-column index.
- `execute(...)` / `run(...)`: execute SQL and fetch complete results.
- `rows(...)`: converts one visit into the three equivalent storage representations.
- `record(...)` / `measure(...)`: collect timings and write summaries and plans.

A means whole-visit JSON; A+ adds an indexed generated column. B keeps latest JSON answer rows and archives earlier values. C stores answer rows in typed columns. These are independent experiment designs, not the current website's tables.
