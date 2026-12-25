// What the dental office sees. This page needs no sign-in: whoever holds the
// link holds the key. It fetches the encrypted file and decrypts it locally.

const JOSE_URL = "https://cdn.jsdelivr.net/npm/jose@4.15.5/+esm";
const status = document.getElementById("status");
const summary = document.getElementById("summary");

function decodeBase64url(text) {
  const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

function el(tag, text) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

async function open() {
  // 1. The link is after "#", so the web server hosting this page never sees it.
  const match = /shlink:\/([A-Za-z0-9_-]+)/.exec(location.hash);
  if (!match) throw new Error("This page needs a SMART Health Link.");
  const payload = JSON.parse(new TextDecoder().decode(decodeBase64url(match[1])));
  if (payload.exp && payload.exp * 1000 < Date.now()) throw new Error("This link has expired.");

  // 2. Ask the server for the list of files (the "manifest").
  const response = await fetch(payload.url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ recipient: "Dental office (demo viewer)" })
  });
  if (!response.ok) throw new Error("This link is no longer available (" + response.status + ").");
  const file = (await response.json()).files[0];
  const encrypted = file.embedded || await (await fetch(file.location)).text();

  // 3. Decrypt with the key from the link.
  const jose = await import(JOSE_URL);
  const { plaintext } = await jose.compactDecrypt(encrypted, decodeBase64url(payload.key));
  render(JSON.parse(new TextDecoder().decode(plaintext)));
}

function render(bundle) {
  const resources = bundle.entry.map((e) => e.resource);
  const composition = resources.find((r) => r.resourceType === "Composition");
  const patient = resources.find((r) => r.resourceType === "Patient");
  const name = patient.name?.[0] || {};

  summary.append(el("h2", [(name.given || []).join(" "), name.family].filter(Boolean).join(" ") || "Name not recorded"));
  summary.append(el("p", "Date of birth: " + (patient.birthDate ? Rules.formatDate(patient.birthDate) : "not recorded")
    + " · Created: " + new Date(composition.date).toLocaleString("en-CA")));

  for (const section of composition.section) {
    summary.append(el("h3", section.title));
    // Read the narrative as data (text only). Its HTML is never inserted.
    const doc = new DOMParser().parseFromString(section.text.div, "application/xhtml+xml");
    const list = el("ul");
    for (const item of doc.getElementsByTagName("li")) list.append(el("li", item.textContent));
    summary.append(list);
  }
  status.textContent = "";
}

open().catch((error) => {
  status.textContent = error.message || String(error);
  status.className = "notice error";
});
