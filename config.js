// SMART on FHIR settings and the one function that starts sign-in.
// Both launch.html and launch/launch.html use this file, so the settings
// cannot drift apart.

var SMART_SETTINGS = {
  // Public client: a browser app cannot keep a secret, so there is none.
  // The sandbox does not require registration. A real EHR would give you an id.
  clientId: "my_web_app",

  // launch/patient  : ask the server to choose a patient during a standalone launch
  // patient/X.read  : read resource type X, for that one patient only
  scope: [
    "launch/patient",
    "patient/Patient.read",
    "patient/AllergyIntolerance.read",
    "patient/MedicationRequest.read",
    "patient/Condition.read",
    "patient/Procedure.read",
    "patient/Observation.read"
  ].join(" ")
};

// The SMART Health IT launcher reads its simulation options from the URL.
// Position 0: launch type (3 = patient standalone)
// Position 1: patient id to pre-select ("" = the sandbox asks)
// Position 4: skip the login screen (1) or show it (0)
function sandboxIss(patientId) {
  var options = [
    3, patientId || "", "", "AUTO",
    patientId ? 1 : 0, 0, 0,
    "", "", "", "", "", "", "",
    0, 1, ""
  ];
  var encoded = btoa(JSON.stringify(options))
    .replace(/=+$/g, "").replace(/\+/g, "-").replace(/\//g, "_");
  return "https://launch.smarthealthit.org/v/r4/sim/" + encoded + "/fhir";
}

// Starts the authorization-code flow with PKCE. The browser leaves this page.
// appPath is where the server sends the browser back, relative to the page
// that calls this function.
function startSignIn(patientId, appPath) {
  return FHIR.oauth2.authorize({
    clientId: SMART_SETTINGS.clientId,
    scope: SMART_SETTINGS.scope,
    redirectUri: appPath,
    iss: sandboxIss(patientId),
    pkceMode: "ifSupported"
  });
}
