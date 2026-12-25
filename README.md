# Before the Chair

A patient-facing SMART on FHIR app that helps someone get ready for a dental visit.

The patient signs in, sees what in their health record matters for dental care, marks anything that is wrong, answers a few questions, and shares the summary with the dental office by QR code instead of filling in a paper form.

**Synthetic data only. This is a student project. It is not medical advice and not for clinical use.**

| | |
| --- | --- |
| App | `https://chernetasmamaw.github.io/Smart-Apple/` |
| Repository | `https://github.com/ChernetAsmamaw/Smart-Apple` |
| Video | _add your YouTube link here_ |

## The problem

Dentists need an up-to-date medical history: allergies (including latex), medicines such as blood thinners and bone drugs, heart valve problems, artificial joints and more. Patients usually rebuild that list from memory on a clipboard. Ontario's dental regulator sets out what to collect in its [Medical History Recordkeeping Guide](https://cdn.agilitycms.com/rcdso/pdf/standards-of-practice/RCDSO_Medical_History_Recordkeeping_Guide.pdf).

**User:** an adult patient with a dental appointment coming up.

## What it does beyond the starter

- Points out items to tell the dentist, with the record entries behind each one
- Separates current, past and unknown-status entries, and shows dental history
- Lets the patient mark each entry "Still true", "No longer true" or "Not sure"
- Asks questions the record often cannot answer
- Says "could not load", "not recorded" and "no entries returned" as different things
- Shares only selected fields, encrypted, by QR code that expires in one hour, with a viewer page for the dental office
- Prints, saves as PDF, or downloads the FHIR file

## Launch instructions

**First URL:** `https://chernetasmamaw.github.io/Smart-Apple/`

**Sandbox:** [SMART Health IT launcher](https://launch.smarthealthit.org/), FHIR R4

**Launch mode:** standalone patient launch (the app starts the sign-in, not an EHR)

### Public configuration values

| Setting | Value |
| --- | --- |
| Client ID | `my_web_app` (public client, no secret, the sandbox needs no registration) |
| Scopes | `launch/patient patient/Patient.read patient/AllergyIntolerance.read patient/MedicationRequest.read patient/Condition.read patient/Procedure.read patient/Observation.read` |
| Redirect URI | `https://chernetasmamaw.github.io/Smart-Apple/index.html` |
| `iss`, sandbox asks which patient | `https://launch.smarthealthit.org/v/r4/sim/WzMsIiIsIiIsIkFVVE8iLDAsMCwwLCIiLCIiLCIiLCIiLCIiLCIiLCIiLDAsMSwiIl0/fhir` |
| `iss`, test patient A pre-selected | `https://launch.smarthealthit.org/v/r4/sim/WzMsImJ0Yy1vbnRhcmlvLTAwMSIsIiIsIkFVVE8iLDEsMCwwLCIiLCIiLCIiLCIiLCIiLCIiLCIiLDAsMSwiIl0/fhir` |

### Step 0: load the test patients (once)

The public sandbox is shared and may be reset, so check this before each demo.

```bash
curl -X POST -H "Content-Type: application/fhir+json" \
  --data-binary @test-data/patient-a-complex.json https://r4.smarthealthit.org

curl -X POST -H "Content-Type: application/fhir+json" \
  --data-binary @test-data/patient-b-sparse.json https://r4.smarthealthit.org
```

On Windows PowerShell, type `curl.exe` instead of `curl` and put each command on one line.

A response containing `"transaction-response"` means it worked. If the sandbox refuses uploads, skip this step and pick any existing patient in step 2. That patient may have no dental history.

### Steps

1. Open the app and choose **Choose a test patient**.
2. Keep `btc-ontario-001` and select **Sign in as this patient**. (Or choose **Browse patients**.)
3. Approve access if the sandbox asks.
4. The browser returns to `index.html`.

### What success looks like

- "Is this you?" shows the patient's name, birth date and age.
- For patient A, "Tell your dentist about these" includes blood thinner, bone medicine, heart valve, artificial joint and latex allergy.
- **About this sign-in** (bottom of the page) shows the FHIR server, client ID, patient ID and granted scopes. The access token is never displayed.

You can also start with **Sign in** on the home page (`launch.html`), where the sandbox asks you to pick a patient.

### Publishing

In the repository: **Settings → Pages → Deploy from a branch → `main`, `/(root)`**. No build step.

## Requirement 1: a working app with a clear purpose

See "The problem" and "What it does beyond the starter" above. Workflow: sign in, confirm identity, read the flags, check the record, answer questions, share.

## Requirement 2: FHIR data retrieval and use

**Sandbox:** SMART Health IT R4. **Code:** `loadRecord()` and `search()` in [`app.js`](app.js), using the [fhirclient](https://github.com/smart-on-fhir/client-js) library.

| Request | Used for |
| --- | --- |
| `Patient/{id}` | identity check |
| `AllergyIntolerance?patient={id}` | latex and medicine allergies |
| `MedicationRequest?patient={id}` | blood thinners, bone medicines and more |
| `Condition?patient={id}` | heart, diabetes, seizure and other history |
| `Procedure?patient={id}` | dental history, joint and valve surgery |
| `Observation?patient={id}&code=…` | blood pressure (LOINC 85354-9), smoking (72166-2), HbA1c (4548-4), INR (6301-6) |

**Relationships:** every resource points to the patient (`subject` or `patient`), and the `patient` search parameter follows that link. The app asks for 100 results per page and follows every `next` link.

## Requirement 3: SMART on FHIR workflow and settings

**Launch type:** standalone patient launch, authorization code flow with PKCE, public client.

| Step | What happens | Where in the code |
| --- | --- | --- |
| 1. Settings | client ID, scopes and `iss` are defined once | [`config.js`](config.js) |
| 2. `FHIR.oauth2.authorize()` | the library reads `iss/.well-known/smart-configuration`, creates `state` and a PKCE verifier, and redirects to the authorization endpoint | `startSignIn()` in `config.js`, called by `launch.html` |
| 3. Sandbox | the patient signs in and approves; the sandbox redirects back with `code` and `state` | (sandbox) |
| 4. `FHIR.oauth2.ready()` | checks `state`, then sends `code` and `code_verifier` to the token endpoint and receives the access token | top of [`app.js`](app.js) |
| 5. FHIR requests | the token is sent as `Authorization: Bearer …` | `loadRecord()` |

- **`iss`** is the FHIR server to connect to. It also goes to the server as `aud`, so a token cannot be requested for a different server by mistake.
- **Redirect URI** is `index.html`, written relative to the page that starts sign-in (`../index.html` from `launch/`).
- **`launch/patient`** asks the server to establish which patient this is. The token response returns it as `patient`, read in code as `client.patient.id`.
- **`patient/X.read`** allows reading one resource type for that patient only. These are SMART v1-style scopes (v2 writes them `.rs`).
- **Requested versus granted:** the app asks for the list above; the server decides. The granted list is shown under **About this sign-in**. If a resource is refused, that section says it could not load.
- `openid` and `fhirUser` are not requested because the app does not use the signed-in user's identity.

## Requirement 4: accurate and understandable information

| Situation | What the patient sees |
| --- | --- |
| A search failed | "Could not load this section. This does not mean there is nothing." |
| A search returned nothing | "No entries returned by the server. This does not mean you have none." |
| No matching measurement | "Not recorded" |
| Status missing | "(status not recorded)", never treated as past |
| Entry marked entered-in-error, not-done or refuted | not shown |
| Patient has not reviewed or answered | "Not reviewed" / "Not answered" |

**Limitations**

- Flags come from matching words in entry names. They can miss a drug listed under a brand name or a condition worded differently, and they can over-match. No flag does not mean no risk.
- No dose, interaction or antibiotic advice. The dentist decides.
- Only the four measurements above are read. Immunizations, family history, devices and clinical notes are not.
- Some Synthea conditions stay "active" for decades and may not be current.
- Social and administrative conditions (employment, stress and similar) are deliberately left out.

## Requirement 5: responsible development

- **Synthetic data only.** Test patients are generated with [Synthea](https://github.com/synthetichealth/synthea) using the [Canadian configuration](https://github.com/synthetichealth/synthea-international) (Ontario). Because Synthea has few of the items a dentist asks about, four were added by hand and are tagged `hand-added`: a penicillin allergy, a latex allergy, alendronate and a knee replacement. Generated national ID numbers were removed. See [`test-data/make_test_data.py`](test-data/make_test_data.py).
- **No secrets.** A public client has no client secret. Tokens are held in the browser's `sessionStorage` by fhirclient and cleared by **Sign out**. Nothing sensitive is committed.
- **Least privilege:** read-only scopes for only the six resource types the app uses.
- **Data minimisation:** the shared file copies listed fields only. No health card number, other identifiers, address or phone.
- **Safe rendering:** record text is inserted as text, never as HTML.
- **Sharing:** explicit consent box, AES-256 encryption in the browser, key kept after `#` in the link, one-hour expiry, **Stop sharing**.

**Limitations**

- The link is uploaded to a public demo server (`api.vaxx.link`). Real patient data must never go there.
- Anyone who has the QR code can open it until it expires or is stopped.
- Reloading or signing out loses the ability to stop an existing link; it still expires after one hour.
- **Sign out** forgets the token in the browser but does not revoke it on the server.
- The client ID is unregistered and the fhirclient library lets an `iss` URL parameter override the configured server. A production app would register with each EHR and allow only known servers.
- A real Ontario deployment would need a privacy and security review under PHIPA, agreements with the data holders and decisions about where data is hosted.

## Requirement 6: Kill the Clipboard (patient-facing option)

- **What is shared:** name, birth date, gender, allergies, medications, conditions, procedures, four recent measurements, the patient's review marks and their answers.
- **Format:** a FHIR `document` Bundle whose `Composition` uses the International Patient Summary's type code and section codes. It is modelled on the IPS and is **not** claimed to conform to the IPS or to the draft pan-Canadian Patient Summary ([PS-CA](https://infoscribe.infoway-inforoute.ca/x/NgCqE)).
- **How:** the Bundle is encrypted (JWE), uploaded, and referenced by a [SMART Health Link](https://hl7.org/fhir/uv/smart-health-cards-and-links/links-specification.html) shown as a QR code. Code: [`share.js`](share.js).
- **What the recipient opens:** [`view.html`](view.html) ([`view.js`](view.js)), which fetches the file, decrypts it in the browser and shows it. No account needed.
- **How it reduces re-entry:** the history arrives already filled in from the record; the patient only corrects it.
- **Works now:** create, scan, view, print, stop, download.
- **Planned, not built:** importing into dental practice software, passcode protection, French, saving review marks, a hosted service suitable for real data.

## Tests

```bash
node --test tests/*.test.js
```

These cover the flag rules and formatting. The sign-in, sharing and viewer flows were also run in a headless browser against a simulated sandbox and link server.

## Files

| File | Purpose |
| --- | --- |
| `index.html`, `app.js` | home page, redirect target, record review and sharing |
| `config.js` | SMART settings and the `authorize()` call |
| `launch.html` | standalone launch, sandbox asks for the patient |
| `launch/launch.html` | standalone launch with a chosen test patient |
| `rules.js` | reading FHIR fields, flags, formatting |
| `share.js`, `view.html`, `view.js` | SMART Health Link and the recipient view |
| `styles.css` | styles, including print |
| `test-data/`, `tests/` | synthetic patients and tests |
| `health.html`, `.nojekyll` | hosting check, GitHub Pages setting |

## Credits

Started from the course starter app. Uses [fhirclient](https://github.com/smart-on-fhir/client-js) 3.0.1, [jose](https://github.com/panva/jose) 4.15.5 and [qrcodejs](https://github.com/davidshimjs/qrcodejs) 1.0.0, and the demo link server from [vaxx.link](https://github.com/jmandel/vaxx.link).
