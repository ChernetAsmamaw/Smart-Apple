// Run with: node --test tests/*.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const R = require("../rules.js");

const med = (text, status = "active") => ({ resourceType: "MedicationRequest", status, medicationCodeableConcept: { text } });
const cond = (text, clinical = "active") => ({ resourceType: "Condition", code: { text }, clinicalStatus: { coding: [{ code: clinical }] } });
const proc = (text) => ({ resourceType: "Procedure", status: "completed", code: { text } });
const ids = (list) => R.findFlags(list).map((f) => f.id);

test("an active blood thinner is flagged, a stopped one is not", () => {
  assert.deepEqual(ids([med("warfarin 5 MG")]), ["blood-thinner"]);
  assert.deepEqual(ids([med("warfarin 5 MG", "stopped")]), []);
});

test("a stopped bone medicine still counts", () => {
  assert.deepEqual(ids([med("Alendronic acid 10 MG", "stopped")]), ["bone-medicine"]);
});

test("prediabetes is not diabetes", () => {
  assert.deepEqual(ids([cond("Prediabetes (finding)")]), []);
  assert.deepEqual(ids([cond("Diabetes mellitus type 2 (disorder)")]), ["diabetes"]);
});

test("replacing a contraceptive device is not a joint replacement", () => {
  assert.deepEqual(ids([proc("Replacement of contraceptive intrauterine device")]), []);
  assert.deepEqual(ids([proc("Total knee replacement")]), ["joint"]);
});

test("entries entered in error and family history are ignored", () => {
  assert.deepEqual(ids([med("warfarin", "entered-in-error")]), []);
  assert.deepEqual(ids([cond("Family history of diabetes")]), []);
});

test("an unknown status is never treated as past", () => {
  assert.equal(R.timeStatus({ resourceType: "Condition" }), "unknown");
});

test("dates do not shift with the time zone and partial dates work", () => {
  assert.equal(R.formatDate("1949-05-10"), "10 May 1949");
  assert.equal(R.formatDate("2021-06"), "June 2021");
  assert.equal(R.formatDate(undefined), "Date not recorded");
});

test("blood pressure is read from components", () => {
  const bp = { resourceType: "Observation", component: [
    { code: { coding: [{ code: "8462-4" }] }, valueQuantity: { value: 84.2 } },
    { code: { coding: [{ code: "8480-6" }] }, valueQuantity: { value: 131.7 } }] };
  assert.equal(R.observationValue(bp), "132/84 mmHg");
  assert.equal(R.observationValue({ resourceType: "Observation" }), "Value not recorded");
});

test("missing name parts do not crash", () => {
  assert.equal(R.formatName({}), "Name not recorded");
  assert.equal(R.formatName({ name: [{ family: "Lee" }] }), "Lee");
});

test("test patient A raises the expected flags", () => {
  const bundle = JSON.parse(fs.readFileSync(path.join(__dirname, "../test-data/patient-a-complex.json")));
  const found = ids(bundle.entry.map((e) => e.resource));
  for (const id of ["blood-thinner", "bone-medicine", "heart-valve", "joint", "heart", "seizure", "allergy-latex", "allergy-medicine"]) {
    assert.ok(found.includes(id), "missing " + id);
  }
  assert.ok(!found.includes("diabetes"));
});
