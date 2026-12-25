// Plain functions with no network and no page access:
// reading FHIR fields safely, and deciding what to point out for a dentist.
// tests/rules.test.js runs these with Node.

(function (root) {
  "use strict";

  var LOINC = {
    bloodPressure: "85354-9",
    systolic: "8480-6",
    diastolic: "8462-4",
    smoking: "72166-2",
    hba1c: "4548-4",
    inr: "6301-6"
  };

  // ---------- reading FHIR fields ----------

  // A CodeableConcept may carry text, a coded display, only a code, or nothing.
  function conceptText(concept) {
    if (!concept) return "";
    if (concept.text) return concept.text;
    var codings = concept.coding || [];
    for (var i = 0; i < codings.length; i++) {
      if (codings[i].display) return codings[i].display;
    }
    return (codings[0] && codings[0].code) || "";
  }

  function firstCode(concept) {
    var coding = concept && concept.coding && concept.coding[0];
    return (coding && coding.code) || "";
  }

  // Which field holds the name depends on the resource type.
  function itemName(resource) {
    if (resource.resourceType === "MedicationRequest") {
      return conceptText(resource.medicationCodeableConcept)
        || (resource.medicationReference && resource.medicationReference.display)
        || "Medication (name not recorded)";
    }
    return conceptText(resource.code) || "Unnamed entry";
  }

  // Entries the server marks as mistakes or ruled out are never shown.
  function isRetracted(resource) {
    if (resource.status === "entered-in-error" || resource.status === "not-done") return true;
    var verification = firstCode(resource.verificationStatus);
    return verification === "entered-in-error" || verification === "refuted";
  }

  // "current", "past" or "unknown". Unknown is never treated as past.
  function timeStatus(resource) {
    if (resource.resourceType === "MedicationRequest") {
      if (resource.status === "active" || resource.status === "on-hold") return "current";
      if (resource.status === "completed" || resource.status === "stopped" || resource.status === "cancelled") return "past";
      return "unknown";
    }
    if (resource.resourceType === "Procedure") return "past";
    var clinical = firstCode(resource.clinicalStatus);
    if (clinical === "active" || clinical === "recurrence" || clinical === "relapse") return "current";
    if (clinical === "inactive" || clinical === "resolved" || clinical === "remission") return "past";
    return "unknown";
  }

  // Social and administrative entries a dentist does not need. We neither show
  // nor share them (data minimisation).
  var SOCIAL = /employment|education|educated|stress|social|transport|housing|military|refugee|criminal|violence|labor force|risk activity|medication review/i;
  function isSocial(resource) {
    return resource.resourceType === "Condition" && SOCIAL.test(itemName(resource));
  }

  var DENTAL = /dental|tooth|teeth|gingiv|caries|periodont|molar|denture|endodont|oral health|oral cavity/i;
  function isDental(resource) {
    return DENTAL.test(itemName(resource));
  }

  // ---------- what to tell the dentist ----------

  // kinds: which resource types the rule reads.
  // includePast: does an old or stopped entry still matter?
  var RULES = [
    { id: "blood-thinner", title: "Blood thinner", advice: "Can affect bleeding during extractions, deep cleaning or surgery.",
      kinds: ["MedicationRequest"], includePast: false,
      pattern: /warfarin|apixaban|rivaroxaban|dabigatran|edoxaban|heparin|enoxaparin|dalteparin|clopidogrel|ticagrelor|prasugrel|aspirin|acetylsalicylic/i },
    { id: "bone-medicine", title: "Bone medicine", advice: "Some bone medicines affect how the jaw heals. Past use can still matter.",
      kinds: ["MedicationRequest"], includePast: true,
      pattern: /alendron|risedron|zoledron|ibandron|pamidron|etidron|denosumab/i },
    { id: "heart-valve", title: "Heart valve or heart infection history", advice: "Your dentist decides whether you need antibiotics before treatment.",
      kinds: ["Condition", "Procedure"], includePast: true,
      pattern: /valve|endocarditis|congenital heart|heart transplant/i },
    { id: "joint", title: "Artificial joint", advice: "Tell your dentist which joint and when it was replaced.",
      kinds: ["Condition", "Procedure"], includePast: true,
      pattern: /(knee|hip|shoulder|elbow|ankle)[^,;]{0,20}(replacement|arthroplasty)|(replacement|arthroplasty)[^,;]{0,20}(knee|hip|shoulder|elbow|ankle)|prosthetic joint/i },
    { id: "heart", title: "Heart, blood pressure or stroke", advice: "May change how your visit is planned.",
      kinds: ["Condition", "Procedure", "MedicationRequest"], includePast: true,
      pattern: /hypertension|isch(a)?emic heart|myocardial infarction|heart failure|atrial fibrillation|angina|\bstroke\b|cerebrovascular|coronary|pacemaker|nitroglycerin/i },
    { id: "diabetes", title: "Diabetes", advice: "Can affect healing and gum health.",
      kinds: ["Condition", "MedicationRequest"], includePast: false,
      pattern: /\bdiabetes\b|\bdiabetic\b|\binsulin\b|metformin/i },
    { id: "bleeding", title: "Bleeding disorder", advice: "Tell your dentist before any treatment.",
      kinds: ["Condition"], includePast: true,
      pattern: /h(a)?emophilia|von willebrand|thrombocytop|coagulation disorder|bleeding disorder/i },
    { id: "immune", title: "Immune system, cancer or steroid treatment", advice: "Can raise infection risk or slow healing.",
      kinds: ["Condition", "MedicationRequest"], includePast: true,
      pattern: /malignant|carcinoma|leuk(a)?emia|lymphoma|\bhiv\b|methotrexate|tacrolimus|cyclosporine|mycophenolate|azathioprine|prednis|dexamethasone/i },
    { id: "seizure", title: "Seizures", advice: "Your dentist should know your triggers and medicines.",
      kinds: ["Condition", "MedicationRequest"], includePast: true,
      pattern: /epilep|seizure|phenytoin/i },
    { id: "lungs", title: "Asthma or lung condition", advice: "Bring your inhaler.",
      kinds: ["Condition"], includePast: false,
      pattern: /asthma|chronic obstructive|emphysema|chronic bronchitis/i },
    { id: "kidney-liver", title: "Kidney or liver disease", advice: "Can change which medicines are safe.",
      kinds: ["Condition"], includePast: false,
      pattern: /kidney disease|renal (failure|disease)|hepatitis|cirrhosis|liver disease/i },
    { id: "allergy-latex", title: "Latex allergy", advice: "The clinic needs latex-free gloves and materials.",
      kinds: ["AllergyIntolerance"], includePast: true,
      pattern: /latex|rubber/i },
    { id: "allergy-medicine", title: "Allergy to a medicine used in dentistry", advice: "Make sure your dentist sees this before prescribing or freezing.",
      kinds: ["AllergyIntolerance"], includePast: true,
      pattern: /penicillin|amoxicillin|clindamycin|cephalosporin|erythromycin|lidocaine|articaine|an(a)?esthetic|ibuprofen|aspirin|naproxen|codeine/i }
  ];

  // Returns one flag per rule that matched, each with the entries that matched.
  function findFlags(resources) {
    var flags = [];
    RULES.forEach(function (rule) {
      var matches = resources.filter(function (resource) {
        if (rule.kinds.indexOf(resource.resourceType) === -1) return false;
        if (isRetracted(resource)) return false;
        if (!rule.includePast && timeStatus(resource) === "past") return false;
        var name = itemName(resource);
        if (/family history|no history of/i.test(name)) return false;
        return rule.pattern.test(name);
      });
      if (matches.length) {
        flags.push({ id: rule.id, title: rule.title, advice: rule.advice, items: matches });
      }
    });
    return flags;
  }

  // ---------- formatting ----------

  var MONTHS = ["January", "February", "March", "April", "May", "June", "July",
    "August", "September", "October", "November", "December"];

  // Reads the text of the date itself, so a time zone can never shift the day.
  function formatDate(value) {
    var match = /^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?/.exec(value || "");
    if (!match) return "Date not recorded";
    if (!match[2]) return match[1];
    var month = MONTHS[Number(match[2]) - 1];
    if (!match[3]) return month + " " + match[1];
    return Number(match[3]) + " " + month + " " + match[1];
  }

  function formatName(patient) {
    var names = Array.isArray(patient.name) ? patient.name : [];
    var name = names.filter(function (n) { return n.use === "official"; })[0] || names[0];
    if (!name) return "Name not recorded";
    if (name.text) return name.text;
    var given = Array.isArray(name.given) ? name.given.join(" ") : "";
    return (given + " " + (name.family || "")).trim() || "Name not recorded";
  }

  function formatAge(birthDate, today) {
    if (!/^\d{4}/.test(birthDate || "")) return "Age not recorded";
    var parts = birthDate.split("-").map(Number);
    var now = today || new Date();
    var age = now.getFullYear() - parts[0];
    var month = (parts[1] || 1) - 1;
    var day = parts[2] || 1;
    if (now.getMonth() < month || (now.getMonth() === month && now.getDate() < day)) age -= 1;
    return age + " years";
  }

  function itemDate(resource) {
    return resource.effectiveDateTime
      || (resource.effectivePeriod && resource.effectivePeriod.start)
      || resource.performedDateTime
      || (resource.performedPeriod && resource.performedPeriod.start)
      || resource.onsetDateTime
      || resource.authoredOn
      || resource.issued
      || "";
  }

  function observationValue(observation) {
    function part(code) {
      var found = (observation.component || []).filter(function (c) {
        return (c.code && c.code.coding || []).some(function (x) { return x.code === code; });
      })[0];
      return found && found.valueQuantity && found.valueQuantity.value;
    }
    var systolic = part(LOINC.systolic);
    var diastolic = part(LOINC.diastolic);
    if (systolic != null || diastolic != null) {
      return (systolic != null ? Math.round(systolic) : "?") + "/"
        + (diastolic != null ? Math.round(diastolic) : "?") + " mmHg";
    }
    var quantity = observation.valueQuantity;
    if (quantity && quantity.value != null) {
      var rounded = Math.round(quantity.value * 10) / 10;
      var unit = quantity.unit || "";
      if (unit === "%") return rounded + "%";
      if (unit === "{INR}" || unit === "{ratio}") return String(rounded);
      return (rounded + " " + unit).trim();
    }
    return conceptText(observation.valueCodeableConcept) || observation.valueString || "Value not recorded";
  }

  // The newest observation for each LOINC code, or nothing for that code.
  function latestByCode(observations) {
    var latest = {};
    observations.forEach(function (observation) {
      if (isRetracted(observation)) return;
      (observation.code && observation.code.coding || []).forEach(function (coding) {
        var current = latest[coding.code];
        if (!current || Date.parse(itemDate(observation) || 0) > Date.parse(itemDate(current) || 0)) {
          latest[coding.code] = observation;
        }
      });
    });
    return latest;
  }

  var Rules = {
    LOINC: LOINC, RULES: RULES,
    conceptText: conceptText, itemName: itemName, itemDate: itemDate,
    isRetracted: isRetracted, timeStatus: timeStatus, isSocial: isSocial, isDental: isDental,
    findFlags: findFlags, formatDate: formatDate, formatName: formatName, formatAge: formatAge,
    observationValue: observationValue, latestByCode: latestByCode
  };

  if (typeof module !== "undefined" && module.exports) module.exports = Rules;
  else root.Rules = Rules;
})(this);
