#!/usr/bin/env python3
"""
E-Tongue sample classifier: genuine vs adulterated soft drink.

Usage:
    python classify_sample.py                 # then type a sample name at the prompt
    python classify_sample.py ET00012_r1      # classify one sample directly

A "sample name" is either
    a sample_id  (one reading,           e.g. ET00012_r1)  or
    a prep_id    (all 3 replicates,      e.g. P00012) -> probabilities are averaged.

Model: Random Forest (see README / chat for why).
"""
import sys
from pathlib import Path

import pandas as pd
from sklearn.ensemble import RandomForestClassifier
from sklearn.metrics import accuracy_score, f1_score

DATA_FILE = Path(__file__).with_name("etongue_dataset.csv")

# Everything the dataset contains
ALL_COLUMNS = [
    "Temp_C",                                              # degC
    "SS_mV", "Cu_mV", "Zn_mV", "Pt_mV", "C_mV",            # electrodes, mV vs reference
    "pH", "TDS_ppm", "UV_mV",                              # pH units, ppm, mV
    "R", "G", "B",                                         # colour sensor, 0-255 counts
    "Taste_Sweet", "Taste_Bitter", "Taste_Sour",           # taste scores 0-10
    "Taste_Salty", "Taste_Pungent", "Taste_Astringent",
]
# Only what the current ESP32 firmware actually measures (no colour sensor, no taste scores)
FIRMWARE_COLUMNS = ["Temp_C", "SS_mV", "Cu_mV", "Zn_mV", "Pt_mV", "C_mV", "pH", "TDS_ppm", "UV_mV"]

CURRENT_HARDWARE_ONLY = True      # False = use all 18 columns (needs colour sensor + taste scores)
SENSOR_COLUMNS = FIRMWARE_COLUMNS if CURRENT_HARDWARE_ONLY else ALL_COLUMNS
THRESHOLD = 0.5   # probability of "adulterated" above which we flag the sample


def load_data():
    return pd.read_csv(DATA_FILE)


def make_features(df, beverage_types):
    """Sensor readings + one-hot beverage type (the tester knows which drink it is)."""
    X = df[SENSOR_COLUMNS].copy()
    for b in beverage_types:
        X[f"is_{b}"] = (df["beverage_type"] == b).astype(float)
    return X


def train_model(df):
    """Train on the 'train' sessions only; report accuracy on unseen val/test sessions."""
    beverage_types = sorted(df["beverage_type"].unique())
    train = df[df["split"] == "train"]

    model = RandomForestClassifier(n_estimators=300, random_state=0, n_jobs=-1)
    model.fit(make_features(train, beverage_types), train["label"])

    print("Model: Random Forest, trained on", len(train), "readings (sessions 1-4)")
    for split in ("val", "test"):
        part = df[df["split"] == split]
        pred = model.predict(make_features(part, beverage_types))
        print(f"  {split:4s} (unseen sessions): accuracy {accuracy_score(part['label'], pred):.3f}, "
              f"F1 {f1_score(part['label'], pred):.3f}")
    return model, beverage_types


def classify_reading(reading, beverage_type, model, beverage_types):
    """Classify one live reading (dict in dataset columns, e.g. from hardware_adapter.to_dataset_row)."""
    row = pd.DataFrame([{**reading, "beverage_type": beverage_type}])
    p = model.predict_proba(make_features(row, beverage_types))[0, 1]
    return ("ADULTERATED" if p >= THRESHOLD else "GENUINE"), p


def deviations(sample_row, df):
    """Top 3 readings that differ most from genuine drinks of the same type (in std devs)."""
    genuine = df[(df["beverage_type"] == sample_row["beverage_type"]) & (df["label"] == 0)]
    z = (sample_row[SENSOR_COLUMNS] - genuine[SENSOR_COLUMNS].mean()) / genuine[SENSOR_COLUMNS].std()
    return z.abs().sort_values(ascending=False).head(3).index.map(lambda c: (c, z[c]))


def classify(name, df, model, beverage_types):
    name = name.strip()
    rows = df[(df["sample_id"].str.upper() == name.upper()) | (df["prep_id"].str.upper() == name.upper())]
    if rows.empty:
        print(f"  Sample '{name}' not found. Try e.g. {df['sample_id'].iloc[0]} or {df['prep_id'].iloc[0]}")
        return

    p_adulterated = model.predict_proba(make_features(rows, beverage_types))[:, 1].mean()
    verdict = "ADULTERATED" if p_adulterated >= THRESHOLD else "GENUINE"
    first = rows.iloc[0]

    shown = first["sample_id"] if len(rows) == 1 else first["prep_id"]
    print(f"\n  Sample     : {shown}  ({len(rows)} reading{'s' if len(rows) > 1 else ''})")
    print(f"  Beverage   : {first['beverage_type']}")
    print(f"  Verdict    : {verdict}   (P(adulterated) = {p_adulterated:.2f})")

    if p_adulterated >= THRESHOLD:
        mean_row = rows[SENSOR_COLUMNS].mean()
        mean_row["beverage_type"] = first["beverage_type"]
        print("  Most unusual readings vs genuine", first["beverage_type"] + ":")
        for column, z in deviations(mean_row, df):
            print(f"      {column:<17s} {mean_row[column]:9.2f}   ({z:+.1f} std devs)")

    # Only for dataset samples: show truth, and warn if the model has seen this sample
    print(f"  Dataset    : true label = {first['label_name']}"
          f" ({first['adulteration_class']}), split = {first['split']}")
    if first["split"] == "train":
        print("  NOTE       : this sample was used for training, so the result is not an honest test. "
              "Pick a sample from the 'val' or 'test' split.")


def main():
    df = load_data()
    model, beverage_types = train_model(df)

    if len(sys.argv) > 1:
        classify(sys.argv[1], df, model, beverage_types)
        return

    print("\nEnter a sample name (sample_id like ET00012_r1, or prep_id like P00012). 'q' to quit.")
    while True:
        name = input("\nSample name > ")
        if name.strip().lower() in ("q", "quit", "exit"):
            break
        if name.strip():
            classify(name, df, model, beverage_types)


if __name__ == "__main__":
    main()
