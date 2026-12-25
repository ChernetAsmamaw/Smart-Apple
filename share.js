// Builds the patient-reviewed summary as a FHIR document Bundle, then
// encrypts it and publishes it as a SMART Health Link.
// Spec: https://hl7.org/fhir/uv/smart-health-cards-and-links/links-specification.html

(function (root) {
  "use strict";

  var SHL_SERVER = "https://api.vaxx.link/api/shl";  // public demo server: synthetic data only
  var JOSE_URL = "https://cdn.jsdelivr.net/npm/jose@4.15.5/+esm";
  var LINK_MINUTES = 60;

  // Only these fields are copied into the shared file. Identifiers, addresses,
  // phone numbers and links to other records are left behind.
  var SHARED_FIELDS = {
    Patient: ["name", "gender", "birthDate"],
    AllergyIntolerance: ["clinicalStatus", "verificationStatus", "category", "code", "reaction"],
    MedicationRequest: ["status", "intent", "medicationCodeableConcept", "authoredOn"],
    Condition: ["clinicalStatus", "verificationStatus", "code", "onsetDateTime"],
    Procedure: ["status", "code", "performedDateTime", "performedPeriod"],
    Observation: ["status", "category", "code", "effectiveDateTime", "valueQuantity", "valueCodeableConcept", "component"]
  };

  function copyForSharing(resource, patientUrn) {
    var copy = { resourceType: resource.resourceType, id: crypto.randomUUID() };
    SHARED_FIELDS[resource.resourceType].forEach(function (field) {
      if (resource[field] !== undefined) copy[field] = resource[field];
    });
    if (resource.resourceType === "AllergyIntolerance") copy.patient = { reference: patientUrn };
    else if (resource.resourceType !== "Patient") copy.subject = { reference: patientUrn };
    if (resource.resourceType === "MedicationRequest") {
      // FHIR requires a medication. Keep the name if the record only referenced it.
      copy.medicationCodeableConcept = copy.medicationCodeableConcept || { text: Rules.itemName(resource) };
      copy.intent = copy.intent || "order";
    }
    return copy;
  }

  function escapeHtml(text) {
    return String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function narrative(lines) {
    return {
      status: "generated",
      div: '<div xmlns="http://www.w3.org/1999/xhtml"><ul>'
        + lines.map(function (line) { return "<li>" + escapeHtml(line) + "</li>"; }).join("")
        + "</ul></div>"
    };
  }

  // input: { patient,
  //          sections: [{title, loinc, status, items: [{resource, line, note}]}],
  //          answers: [{id, question, answer}] }
  function buildBundle(input) {
    var now = new Date().toISOString();
    var patient = copyForSharing(input.patient, "");
    var patientUrn = "urn:uuid:" + patient.id;
    var entries = [{ fullUrl: patientUrn, resource: patient }];

    var sections = input.sections.map(function (part) {
      var section = {
        title: part.title,
        code: { coding: [{ system: "http://loinc.org", code: part.loinc }] }
      };
      if (!part.items.length) {
        var reason = part.status === "failed"
          ? "Could not be loaded from the record. This does not mean there is none."
          : "The server returned no entries. This does not mean there is none.";
        section.text = narrative([reason]);
        section.emptyReason = {
          coding: [{ system: "http://terminology.hl7.org/CodeSystem/list-empty-reason", code: "unavailable" }],
          text: reason
        };
        return section;
      }
      section.text = narrative(part.items.map(function (item) { return item.line; }));
      section.entry = part.items.map(function (item) {
        var copy = copyForSharing(item.resource, patientUrn);
        if (item.note && copy.resourceType !== "Observation") copy.note = [{ text: item.note }];
        var urn = "urn:uuid:" + copy.id;
        entries.push({ fullUrl: urn, resource: copy });
        return { reference: urn };
      });
      return section;
    });

    // The patient's own answers are kept apart from the clinical record.
    var response = {
      resourceType: "QuestionnaireResponse",
      id: crypto.randomUUID(),
      status: "completed",
      subject: { reference: patientUrn },
      authored: now,
      source: { reference: patientUrn },
      item: input.answers.map(function (a) {
        return { linkId: a.id, text: a.question, answer: [{ valueString: a.answer }] };
      })
    };
    var responseUrn = "urn:uuid:" + response.id;
    entries.push({ fullUrl: responseUrn, resource: response });
    sections.push({
      title: "Patient's own answers (not verified by a clinician)",
      code: { text: "Patient-reported answers" },
      text: narrative(input.answers.map(function (a) { return a.question + " " + a.answer; })),
      entry: [{ reference: responseUrn }]
    });

    var composition = {
      resourceType: "Composition",
      id: crypto.randomUUID(),
      status: "final",
      type: { coding: [{ system: "http://loinc.org", code: "60591-5", display: "Patient summary Document" }] },
      subject: { reference: patientUrn },
      date: now,
      author: [{ reference: patientUrn }],
      title: "Pre-dental visit health summary",
      section: sections
    };
    entries.unshift({ fullUrl: "urn:uuid:" + composition.id, resource: composition });

    return {
      resourceType: "Bundle",
      identifier: { system: "urn:ietf:rfc:3986", value: "urn:uuid:" + crypto.randomUUID() },
      type: "document",
      timestamp: now,
      entry: entries
    };
  }

  function base64url(value) {
    var bytes = typeof value === "string" ? new TextEncoder().encode(value) : value;
    var binary = "";
    bytes.forEach(function (byte) { binary += String.fromCharCode(byte); });
    return btoa(binary).replace(/=+$/g, "").replace(/\+/g, "-").replace(/\//g, "_");
  }

  // Encrypt in the browser, upload only the ciphertext, and put the key in the
  // part of the URL after "#", which browsers never send to a server.
  async function createLink(bundle) {
    var jose = await import(JOSE_URL);
    var keyBytes = crypto.getRandomValues(new Uint8Array(32));
    var encrypted = await new jose.CompactEncrypt(new TextEncoder().encode(JSON.stringify(bundle)))
      .setProtectedHeader({ alg: "dir", enc: "A256GCM", cty: "application/fhir+json" })
      .encrypt(keyBytes);

    var expires = Math.floor(Date.now() / 1000) + LINK_MINUTES * 60;
    var created = await fetch(SHL_SERVER, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ exp: expires })
    });
    if (!created.ok) throw new Error("Could not create a health link (" + created.status + ").");
    var link = await created.json();
    var linkUrl = SHL_SERVER + "/" + encodeURIComponent(link.id);

    var uploaded = await fetch(linkUrl + "/file", {
      method: "POST",
      headers: { "content-type": "application/fhir+json", authorization: "Bearer " + link.managementToken },
      body: encrypted
    });
    if (!uploaded.ok) throw new Error("Could not upload the encrypted summary (" + uploaded.status + ").");

    var payload = { url: linkUrl, key: base64url(keyBytes), exp: expires, label: "Pre-dental health summary" };
    var shlink = "shlink:/" + base64url(JSON.stringify(payload));

    return {
      viewerUrl: new URL("view.html", location.href).href + "#" + shlink,
      shlink: shlink,
      expires: new Date(expires * 1000),
      // Deactivates the link on the server. The token stays in memory only.
      revoke: async function () {
        var response = await fetch(linkUrl, {
          method: "DELETE",
          headers: { authorization: "Bearer " + link.managementToken }
        });
        if (!response.ok) throw new Error("Could not stop sharing (" + response.status + ").");
      }
    };
  }

  root.Share = { buildBundle: buildBundle, createLink: createLink };
})(this);
