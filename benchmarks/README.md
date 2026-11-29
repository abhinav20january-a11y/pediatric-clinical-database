# Storage benchmarks

The original run covers five data scales and the W1–W5 visit, history, range-query, write, and storage workloads. It also includes the original dynamic-field range-query run (threshold 90). The rerun changes the dynamic-field threshold to 98.

- The original CSVs and MySQL execution plans are in [results/original](results/original).
- The rerun CSVs and plans are in [results/dynamic_t98](results/dynamic_t98).

To reproduce the experiments, install the Python dependencies from requirements.txt and set BENCH_DB_PASSWORD for your local MySQL test account. BENCH_DB_HOST, BENCH_DB_PORT, and BENCH_DB_USER default to 127.0.0.1, 3306, and root. Run python benchmark_all.py for the original experiment or python benchmark_rerun.py for the threshold-98 run.

Use an isolated MySQL instance. The scripts create the clinic_bench database if needed and recreate its benchmark tables. They generate synthetic data and do not measure the full application or form assembly.
