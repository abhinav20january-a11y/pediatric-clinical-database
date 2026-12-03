"""Repeat the dynamic-field experiment with the shared threshold of 98.

The implementation lives in benchmark_all.py so fixes apply to both commands.
This entry point preserves the rerun's raw timings and N/A EAV index-build cost.
"""

from datetime import datetime
from pathlib import Path

import mysql.connector

from benchmark_all import CONFIG, FIELD_COUNTS, SCALES, THRESHOLD, original
from benchmark_all import dynamic as run_dynamic_benchmark

# Enable this only when you also want to repeat the longer core experiments.
RUN_CORE = False
OUT = Path(__file__).resolve().parent / (
    "benchmark_results_dynamic_t98_" + datetime.now().strftime("%Y%m%d_%H%M%S")
)


def dynamic(field_count, folder):
    """Run the shared experiment and retain individual timing samples."""
    run_dynamic_benchmark(
        field_count,
        folder,
        threshold=THRESHOLD,
        record_raw=True,
        eav_index_cost="N/A",
    )


if __name__ == "__main__":
    # All experiment tables are created in this separate benchmark database.
    connection = mysql.connector.connect(**CONFIG)
    cursor = connection.cursor()
    cursor.execute("CREATE DATABASE IF NOT EXISTS clinic_bench")
    connection.close()

    OUT.mkdir(parents=True, exist_ok=True)

    if RUN_CORE:
        for patient_count, visits_per_patient in SCALES:
            print(
                f"\n=== {patient_count} patients x {visits_per_patient} visits ===",
                flush=True,
            )
            original(
                patient_count,
                visits_per_patient,
                OUT / f"core_{patient_count}_{visits_per_patient}",
            )

    for field_count in FIELD_COUNTS:
        print(f"\n=== Dynamic catalog: {field_count} fields ===", flush=True)
        dynamic(field_count, OUT / f"dynamic_{field_count}")

    print("Finished. Results:", OUT)
