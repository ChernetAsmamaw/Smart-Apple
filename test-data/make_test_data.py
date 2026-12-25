"""Trim Synthea Ontario patients into two small FHIR R4 transaction bundles.

Usage: python3 make_test_data.py <synthea output/fhir folder>

Patient A: one Synthea patient with heart and dental history, plus a few
           resources added by hand (tagged "hand-added").
Patient B: a deliberately sparse record, to show how missing data looks.
"""
import json, re, sys, glob, os

SRC = sys.argv[1]
OUT = os.path.dirname(os.path.abspath(__file__))
TAG = "urn:before-the-chair:source"
SOCIAL = re.compile(r"employment|education|stress|social|transport|housing|military|refugee|criminal|violence|labor force|risk activity|medication review", re.I)
DENTAL = re.compile(r"dental|tooth|teeth|gingiv|caries|periodont|molar|denture|oral health", re.I)

def load(prefix):
    path = glob.glob(os.path.join(SRC, prefix + "*.json"))[0]
    return [e["resource"] for e in json.load(open(path))["entry"]]

def display(concept):
    concept = concept or {}
    coding = (concept.get("coding") or [{}])[0]
    return concept.get("text") or coding.get("display", "")

def keep(resource, fields):
    return {k: resource[k] for k in fields if k in resource}

def build(prefix, pid, outfile, rich):
    rs = load(prefix)
    src_patient = next(r for r in rs if r["resourceType"] == "Patient")
    address = src_patient["address"][0]
    patient = {
        "resourceType": "Patient", "id": pid,
        "meta": {"tag": [{"system": TAG, "code": "synthea"}]},
        "identifier": [{"system": "urn:before-the-chair:test-patient", "value": pid}],
        "name": [src_patient["name"][0]],
        "gender": src_patient["gender"], "birthDate": src_patient["birthDate"],
        "address": [{"city": address["city"], "state": "ON",
                     "postalCode": address.get("postalCode", ""), "country": "CA"}],
    }
    out = [patient]
    ref = {"reference": "Patient/" + pid}

    def add(resource, short, source="synthea"):
        resource["id"] = "%s-%s" % (pid, short)
        resource["meta"] = {"tag": [{"system": TAG, "code": source}]}
        out.append(resource)

    procs = [r for r in rs if r["resourceType"] == "Procedure"]
    dental = sorted((p for p in procs if DENTAL.search(display(p["code"]))),
                    key=lambda p: p.get("performedPeriod", {}).get("start", ""), reverse=True)
    major = [p for p in procs if re.search(r"valve|bypass|arthroplast", display(p["code"]), re.I)]
    for i, p in enumerate(dental[: 12 if rich else 2] + (major if rich else [])):
        item = keep(p, ["resourceType", "status", "code", "performedPeriod", "performedDateTime"])
        item["subject"] = ref
        add(item, "proc-%d" % i)

    if rich:
        conditions = [r for r in rs if r["resourceType"] == "Condition"
                      and r["clinicalStatus"]["coding"][0]["code"] == "active"
                      and not SOCIAL.search(display(r["code"]))]
        for i, c in enumerate(conditions):
            item = keep(c, ["resourceType", "clinicalStatus", "verificationStatus", "code", "onsetDateTime"])
            item["subject"] = ref
            add(item, "cond-%d" % i)

        meds = [r for r in rs if r["resourceType"] == "MedicationRequest"]
        active = [m for m in meds if m["status"] == "active"]
        stopped = [m for m in meds if m["status"] != "active"][-3:]
        for i, m in enumerate(active + stopped):
            if "medicationCodeableConcept" not in m:
                continue
            item = keep(m, ["resourceType", "status", "intent", "medicationCodeableConcept", "authoredOn"])
            item["subject"] = ref
            add(item, "med-%d" % i)

        for code in ["85354-9", "72166-2", "4548-4", "6301-6"]:
            matches = sorted((r for r in rs if r["resourceType"] == "Observation"
                              and r["code"]["coding"][0]["code"] == code),
                             key=lambda r: r.get("effectiveDateTime", ""))
            if matches:
                item = keep(matches[-1], ["resourceType", "status", "category", "code", "effectiveDateTime",
                                          "valueQuantity", "valueCodeableConcept", "component"])
                item["subject"] = ref
                add(item, "obs-" + code, "synthea")

        def allergy(short, code, system, name, category, reaction):
            add({"resourceType": "AllergyIntolerance",
                 "clinicalStatus": {"coding": [{"system": "http://terminology.hl7.org/CodeSystem/allergyintolerance-clinical", "code": "active"}]},
                 "category": [category], "patient": ref,
                 "code": {"coding": [{"system": system, "code": code, "display": name}], "text": name},
                 "reaction": [{"manifestation": [{"text": reaction}]}]}, short, "hand-added")

        SCT = "http://snomed.info/sct"
        allergy("allergy-penicillin", "91936005", SCT, "Allergy to penicillin", "medication", "Hives")
        allergy("allergy-latex", "300916003", SCT, "Latex allergy", "environment", "Skin rash")
        add({"resourceType": "MedicationRequest", "status": "active", "intent": "order", "subject": ref,
             "medicationCodeableConcept": {"text": "Alendronic acid 70 MG Oral Tablet (weekly)"},
             "authoredOn": "2025-03-10"}, "med-alendronate", "hand-added")
        add({"resourceType": "Procedure", "status": "completed", "subject": ref,
             "code": {"text": "Total knee replacement"}, "performedDateTime": "2021-06-15"},
            "proc-knee", "hand-added")

    bundle = {"resourceType": "Bundle", "type": "transaction", "entry": [
        {"resource": r, "request": {"method": "PUT", "url": "%s/%s" % (r["resourceType"], r["id"])}}
        for r in out]}
    json.dump(bundle, open(os.path.join(OUT, outfile), "w"), indent=1)
    print(outfile, len(out), "resources", patient["name"][0]["given"], patient["name"][0]["family"], patient["gender"], patient["birthDate"])

build("Bret7_DuBuque", "btc-ontario-001", "patient-a-complex.json", True)
build("Jona712" if glob.glob(os.path.join(SRC, "Jona712*")) else "Sebrina910", "btc-ontario-002", "patient-b-sparse.json", False)
