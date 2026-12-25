// The page after sign-in: finish authorization, read the record, show it,
// collect the patient's review, and share it.

(function () {
  "use strict";

  // Each section of the record and the FHIR search that fills it.
  var SOURCES = [
    { key: "allergies", title: "Allergies", loinc: "48765-2",
      query: function (id) { return "AllergyIntolerance?patient=" + id; } },
    { key: "medications", title: "Medications", loinc: "10160-0",
      query: function (id) { return "MedicationRequest?patient=" + id; } },
    { key: "conditions", title: "Health conditions", loinc: "11450-4",
      query: function (id) { return "Condition?patient=" + id; } },
    { key: "procedures", title: "Procedures", loinc: "47519-4",
      query: function (id) { return "Procedure?patient=" + id; } },
    { key: "measures", title: "Recent measurements",
      query: function (id) {
        var codes = [Rules.LOINC.bloodPressure, Rules.LOINC.smoking, Rules.LOINC.hba1c, Rules.LOINC.inr]
          .map(function (code) { return "http://loinc.org|" + code; });
        return "Observation?patient=" + id + "&code=" + encodeURIComponent(codes.join(","));
      } }
  ];

  var MEASURES = [
    [Rules.LOINC.bloodPressure, "Blood pressure"],
    [Rules.LOINC.smoking, "Smoking"],
    [Rules.LOINC.hba1c, "HbA1c (average blood sugar)"],
    [Rules.LOINC.inr, "INR (blood clotting)"]
  ];

  // In the shared file each measurement goes under the matching IPS section.
  var MEASURE_SECTIONS = [
    { title: "Vital signs", loinc: "8716-3", codes: [Rules.LOINC.bloodPressure] },
    { title: "Test results", loinc: "30954-2", codes: [Rules.LOINC.hba1c, Rules.LOINC.inr] },
    { title: "Social history", loinc: "29762-2", codes: [Rules.LOINC.smoking] }
  ];

  var QUESTIONS = [
    ["thinner", "Do you take a blood thinner?"],
    ["bone", "Have you ever taken medicine for weak bones (by mouth or injection)?"],
    ["latex", "Are you allergic to latex or rubber?"],
    ["reaction", "Have you had a bad reaction to dental freezing or a medicine?"],
    ["joint", "Do you have an artificial joint?"],
    ["valve", "Has anyone told you to take antibiotics before dental work?"],
    ["pregnant", "Are you pregnant or breastfeeding?"],
    ["tobacco", "Do you use tobacco, vape or cannabis?"],
    ["anxiety", "Do dental visits make you anxious?"]
  ];
  var TEXT_QUESTIONS = [
    ["otc", "Over-the-counter, herbal or other medicines not listed above:"],
    ["other", "Anything else your dentist should know:"]
  ];

  var state = { patient: null, results: {}, review: {}, link: null, sharing: false };

  var $ = function (id) { return document.getElementById(id); };

  // Creates an element. textContent is used for all record data, so nothing
  // from the server is ever interpreted as HTML.
  function el(tag, text, className) {
    var node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function show(id, visible) { $(id).hidden = !visible; }

  function showError(message) {
    $("error").textContent = message;
    show("error", true);
  }

  // ---------- 1. finish sign-in ----------

  var params = new URLSearchParams(location.search);
  var returning = params.has("code") || params.has("error") || params.has("state");
  var hadSession = sessionStorage.getItem("SMART_KEY") !== null;

  if (returning || hadSession) {
    show("signed-out", false);
    show("loading", true);
  }

  // ready() checks "state", then swaps the authorization code (plus the PKCE
  // code verifier) for an access token. On a reload it reuses the stored token.
  FHIR.oauth2.ready()
    .then(loadRecord)
    .then(render)
    .catch(function (error) {
      show("loading", false);
      show("signed-out", true);
      if (returning || hadSession) {
        var expired = error && error.status === 401;
        showError((expired ? "Your session has expired. " : "Sign-in did not complete. ")
          + "Please sign in again. (" + (error.message || error) + ")");
      }
    });

  // ---------- 2. read the record ----------

  // Never throws: a failed search is recorded as failed, so the page can say
  // "could not load" instead of pretending the list is empty.
  function search(client, source) {
    var url = source.query(encodeURIComponent(client.patient.id)) + "&_count=100";
    return client.request(url, { pageLimit: 0, flat: true })  // follow every "next" page
      .then(function (resources) {
        var expected = url.split("?")[0];
        return {
          status: "ok",
          items: [].concat(resources || []).filter(function (r) { return r && r.resourceType === expected; })
        };
      })
      .catch(function (error) {
        console.warn("Search failed:", source.key, error.status || "", error.message);
        return { status: "failed", items: [] };
      });
  }

  function loadRecord(client) {
    if (!client.patient.id) throw new Error("The server did not say which patient signed in.");
    state.client = client;
    return Promise.all([client.patient.read()].concat(SOURCES.map(function (s) { return search(client, s); })))
      .then(function (rows) {
        state.patient = rows[0];
        SOURCES.forEach(function (source, i) { state.results[source.key] = rows[i + 1]; });
      });
  }

  // ---------- 3. show it ----------

  function relevant(key) {
    return state.results[key].items.filter(function (r) {
      return !Rules.isRetracted(r) && !Rules.isSocial(r);
    });
  }

  function newestFirst(a, b) {
    return (Date.parse(Rules.itemDate(b)) || 0) - (Date.parse(Rules.itemDate(a)) || 0);
  }

  // One line per entry, e.g. "warfarin 5 MG (current), 3 May 2024".
  function describe(resource) {
    var status = Rules.timeStatus(resource);
    var parts = [Rules.itemName(resource)];
    if (resource.resourceType === "MedicationRequest" || resource.resourceType === "Condition") {
      parts.push(status === "unknown" ? "(status not recorded)" : "(" + status + ")");
    }
    if (resource.resourceType === "AllergyIntolerance") {
      var reactions = (resource.reaction || []).map(function (r) {
        return (r.manifestation || []).map(Rules.conceptText).join(", ");
      }).filter(Boolean).join(", ");
      parts.push("— reaction: " + (reactions || "not recorded"));
    } else if (Rules.itemDate(resource)) {
      parts.push("— " + Rules.formatDate(Rules.itemDate(resource)));
    }
    return parts.join(" ");
  }

  function render() {
    show("loading", false);
    show("record", true);

    var p = state.patient;
    addFacts($("identity"), [
      ["Name", Rules.formatName(p)],
      ["Date of birth", p.birthDate ? Rules.formatDate(p.birthDate) : "Not recorded"],
      ["Age", Rules.formatAge(p.birthDate)],
      ["Gender", p.gender || "Not recorded"]
    ]);

    var failed = SOURCES.filter(function (s) { return state.results[s.key].status === "failed"; });
    if (failed.length) {
      $("load-warning").textContent = "Could not load: " + failed.map(function (s) { return s.title.toLowerCase(); }).join(", ")
        + ". These are missing from this page, not empty. Tell your dentist, or sign in again.";
      show("load-warning", true);
    }

    renderFlags();
    renderLists();
    renderMeasures();
    renderQuestions();

    var token = state.client.state.tokenResponse || {};
    addFacts($("connection"), [
      ["FHIR server (iss)", state.client.state.serverUrl],
      ["Client ID", state.client.state.clientId],
      ["Patient in context", state.client.patient.id],
      ["Scopes granted", token.scope || "Not reported"],
      ["Access token", token.access_token ? "Received (not displayed)" : "None"]
    ]);
  }

  function addFacts(list, rows) {
    list.textContent = "";
    rows.forEach(function (row) {
      list.appendChild(el("dt", row[0]));
      list.appendChild(el("dd", row[1]));
    });
  }

  function renderFlags() {
    var all = [];
    ["allergies", "medications", "conditions", "procedures"].forEach(function (key) {
      all = all.concat(state.results[key].items);
    });
    var box = $("flags");
    var flags = Rules.findFlags(all);
    state.flags = flags;
    if (!flags.length) {
      box.appendChild(el("p", "Nothing in the loaded record matched this app's list. That does not mean there is nothing to tell your dentist.", "notice"));
      return;
    }
    flags.forEach(function (flag) {
      var card = el("article", undefined, "flag");
      card.appendChild(el("h3", flag.title));
      card.appendChild(el("p", flag.advice));
      var list = el("ul");
      var seen = {};
      flag.items.forEach(function (item) {
        var line = describe(item);
        if (!seen[line]) { seen[line] = true; list.appendChild(el("li", line)); }
      });
      card.appendChild(list);
      box.appendChild(card);
    });
  }

  // Splits a section into what is shown up front and what is folded away.
  function split(key) {
    var items = relevant(key).sort(newestFirst);
    if (key === "medications" || key === "conditions") {
      return {
        main: items.filter(function (r) { return Rules.timeStatus(r) !== "past"; }),
        more: items.filter(function (r) { return Rules.timeStatus(r) === "past" && !Rules.isDental(r); }),
        moreTitle: "Past or stopped"
      };
    }
    if (key === "procedures") {
      var dental = items.filter(Rules.isDental);
      var other = items.filter(function (r) { return !Rules.isDental(r); });
      return { main: dental.slice(0, 10).concat(other.slice(0, 5)), more: dental.slice(10).concat(other.slice(5)), moreTitle: "Older procedures" };
    }
    return { main: items, more: [], moreTitle: "" };
  }

  function renderLists() {
    var box = $("lists");
    SOURCES.filter(function (s) { return s.key !== "measures"; }).forEach(function (source) {
      box.appendChild(el("h3", source.title));
      var result = state.results[source.key];
      if (result.status === "failed") {
        box.appendChild(el("p", "Could not load this section. This does not mean there is nothing.", "notice error"));
        return;
      }
      var parts = split(source.key);
      if (!parts.main.length) {
        box.appendChild(el("p", parts.more.length
          ? "No current entries returned. See past entries below."
          : "No entries returned by the server. This does not mean you have none.", "notice"));
      } else {
        box.appendChild(reviewList(parts.main));
      }
      if (parts.more.length) {
        var details = el("details");
        details.appendChild(el("summary", parts.moreTitle + " (" + parts.more.length + ")"));
        details.appendChild(reviewList(parts.more));
        box.appendChild(details);
      }
    });
  }

  function reviewList(resources) {
    var list = el("ul", undefined, "review");
    resources.forEach(function (resource) {
      var row = el("li");
      var label = el("label", describe(resource));
      var select = el("select");
      // The default is "Not reviewed": the app never assumes agreement.
      ["Not reviewed", "Still true", "No longer true", "Not sure"].forEach(function (choice) {
        select.appendChild(el("option", choice));
      });
      select.addEventListener("change", function () {
        state.review[resource.id] = select.value;
        answersChanged();
      });
      label.appendChild(select);
      row.appendChild(label);
      list.appendChild(row);
    });
    return list;
  }

  function measureRows() {
    var result = state.results.measures;
    var latest = Rules.latestByCode(result.items);
    return MEASURES.map(function (measure) {
      var observation = latest[measure[0]];
      var value;
      if (result.status === "failed") value = "Could not load";
      else if (!observation) value = "Not recorded";
      else value = Rules.observationValue(observation) + " — " + Rules.formatDate(Rules.itemDate(observation));
      return { code: measure[0], label: measure[1], value: value, resource: observation };
    });
  }

  function renderMeasures() {
    addFacts($("measures"), measureRows().map(function (row) { return [row.label, row.value]; }));
  }

  function renderQuestions() {
    var form = $("questions");
    QUESTIONS.forEach(function (question) {
      var group = el("fieldset");
      group.appendChild(el("legend", question[1]));
      ["Yes", "No", "Not sure"].forEach(function (answer) {
        var label = el("label", undefined, "check");
        var input = el("input");
        input.type = "radio";
        input.name = question[0];
        input.value = answer;
        label.appendChild(input);
        label.appendChild(document.createTextNode(" " + answer));
        group.appendChild(label);
      });
      form.appendChild(group);
    });
    TEXT_QUESTIONS.forEach(function (question) {
      var label = el("label", question[1]);
      var box = el("textarea");
      box.name = question[0];
      box.maxLength = 500;
      label.appendChild(box);
      form.appendChild(label);
    });
    form.addEventListener("input", answersChanged);
    form.addEventListener("submit", function (event) { event.preventDefault(); });
  }

  // ---------- 4. share it ----------

  function collectAnswers() {
    var data = new FormData($("questions"));
    return QUESTIONS.concat(TEXT_QUESTIONS).map(function (question) {
      var value = String(data.get(question[0]) || "").trim();
      return { id: question[0], question: question[1], answer: value || "Not answered" };
    });
  }

  // The entries of one section of the record, as they will be shared.
  function sharedItems(key) {
    var parts = split(key);
    // Past entries are shared only if flagged or reviewed by the patient.
    var flagged = [];
    state.flags.forEach(function (flag) { flagged = flagged.concat(flag.items); });
    var resources = parts.main.concat(parts.more.filter(function (r) {
      return flagged.indexOf(r) !== -1 || state.review[r.id];
    }));
    return resources.map(function (resource) {
      var mark = state.review[resource.id] || "Not reviewed";
      return { resource: resource, line: describe(resource) + " [Patient: " + mark + "]", note: "Patient review: " + mark };
    });
  }

  function summaryBundle() {
    var sections = [];
    SOURCES.forEach(function (source) {
      var status = state.results[source.key].status;
      if (source.key !== "measures") {
        sections.push({ title: source.title, loinc: source.loinc, status: status, items: sharedItems(source.key) });
        return;
      }
      var rows = measureRows();
      MEASURE_SECTIONS.forEach(function (group) {
        var found = rows.filter(function (row) { return group.codes.indexOf(row.code) !== -1 && row.resource; });
        sections.push({
          title: group.title,
          loinc: group.loinc,
          status: status,
          items: found.map(function (row) { return { resource: row.resource, line: row.label + ": " + row.value }; })
        });
      });
    });
    return Share.buildBundle({ patient: state.patient, sections: sections, answers: collectAnswers() });
  }

  function answersChanged() {
    if (state.link) $("share-status").textContent = "You changed an answer. The current QR code still shows the old version. Stop sharing, then create a new one.";
  }

  $("consent").addEventListener("change", function () {
    $("share").disabled = !this.checked || !!state.link || state.sharing;
  });

  $("share").addEventListener("click", function () {
    var status = $("share-status");
    $("share").disabled = true;
    state.sharing = true;  // ticking the box again must not start a second upload
    status.textContent = "Encrypting and uploading…";
    Promise.resolve()
      .then(function () { return Share.createLink(summaryBundle()); })
      .then(function (link) {
        state.sharing = false;
        state.link = link;
        $("qr").textContent = "";
        show("qr", true);
        new QRCode($("qr"), { text: link.viewerUrl, width: 256, height: 256, correctLevel: QRCode.CorrectLevel.L });
        $("share-link").href = link.viewerUrl;
        show("share-open", true);
        show("stop", true);
        status.textContent = "Ready. Show this code at the dental office. Expiry time: "
          + link.expires.toLocaleTimeString("en-CA", { hour: "numeric", minute: "2-digit" });
      })
      .catch(function (error) {
        state.sharing = false;
        status.textContent = (error.message || String(error)) + " You can still print or download the summary.";
        $("share").disabled = !$("consent").checked;
      });
  });

  $("stop").addEventListener("click", function () {
    state.link.revoke()
      .then(function () {
        state.link = null;
        show("qr", false);
        show("share-open", false);
        show("stop", false);
        $("share").disabled = !$("consent").checked;
        $("share-status").textContent = "Sharing stopped. The old code no longer works.";
      })
      .catch(function (error) { $("share-status").textContent = error.message; });
  });

  $("print").addEventListener("click", function () {
    var closed = Array.prototype.slice.call(document.querySelectorAll("#record details:not([open])"));
    closed.forEach(function (d) { d.open = true; });
    window.print();
    closed.forEach(function (d) { d.open = false; });
  });

  $("download").addEventListener("click", function () {
    var blob = new Blob([JSON.stringify(summaryBundle(), null, 2)], { type: "application/fhir+json" });
    var link = el("a");
    link.href = URL.createObjectURL(blob);
    link.download = "dental-health-summary.json";
    link.click();
    URL.revokeObjectURL(link.href);
  });

  // Forgets the token in this browser tab. The token itself expires on its own.
  $("sign-out").addEventListener("click", function () {
    sessionStorage.clear();
    location.href = "./";
  });
})();
