"use strict";
const CFG = window.BELEGE_CONFIG;
const $ = (id) => document.getElementById(id);
const REDIRECT = location.origin + location.pathname.replace(/index\.html$/, "");

// ---------- kleine Helfer ----------
const store = {
  get(k, d = null) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} }
};
function toast(text, ms = 2600) {
  const t = $("toast"); t.textContent = text; t.classList.add("show");
  clearTimeout(toast._h); toast._h = setTimeout(() => t.classList.remove("show"), ms);
}
function zeige(view) {
  for (const v of ["vStart", "vBeleg", "vSettings"]) $(v).classList.toggle("hidden", v !== view);
  window.scrollTo(0, 0);
}
function ascii(s) {
  return (s || "").replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/Ä/g, "Ae").replace(/Ö/g, "Oe")
    .replace(/Ü/g, "Ue").replace(/ß/g, "ss").normalize("NFKD").replace(/[^\x20-\x7e]/g, "")
    .replace(/[^A-Za-z0-9._-]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
}
function heute() { const d = new Date(); return d.toISOString().slice(0, 10); }
function uhrzeit() { const d = new Date(); return String(d.getHours()).padStart(2, "0") + String(d.getMinutes()).padStart(2, "0"); }
function blobToBase64(blob) {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result.split(",")[1]); r.onerror = rej; r.readAsDataURL(blob); });
}

// ---------- Bilder ----------
async function bildLaden(file) {
  // Handykameras liefern 50 bis 200 Megapixel. Gleich verkleinert dekodieren, sonst geht dem Browser der Speicher aus.
  try {
    return await createImageBitmap(file, { imageOrientation: "from-image", resizeWidth: 1800, resizeQuality: "high" });
  } catch {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image(); img.src = url; await img.decode();
      return img;
    } finally { URL.revokeObjectURL(url); }
  }
}
async function skalieren(bmp, maxSeite, qualitaet) {
  const bw = bmp.naturalWidth || bmp.width, bh = bmp.naturalHeight || bmp.height;
  const f = Math.min(1, maxSeite / Math.max(bw, bh));
  const c = document.createElement("canvas");
  c.width = Math.round(bw * f); c.height = Math.round(bh * f);
  c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
  const blob = await new Promise((r) => c.toBlob(r, "image/jpeg", qualitaet));
  return { blob, w: c.width, h: c.height };
}

// ---------- Kamera direkt in der App ----------
// Die Kamera-App von Android zu öffnen ist unzuverlässig: Android beendet Chrome währenddessen oft
// ("Zu wenig Speicher für die vorherige Operation") und das Foto ist weg. Deshalb läuft die Kamera hier im Browser.
const kamera = {
  stream: null, neu: 0,
  async oeffnen() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { $("fileCam").click(); return; }
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: false,
        video: { facingMode: { ideal: "environment" }, width: { ideal: 3840 }, height: { ideal: 2160 } } });
    } catch (e) {
      toast("Kamera nicht freigegeben, ich öffne die Kamera-App.", 4000);
      $("fileCam").click(); return;
    }
    this.neu = 0;
    $("kameraBild").srcObject = this.stream;
    $("kameraZaehler").textContent = "Beleg ins Bild halten";
    $("kamera").classList.remove("hidden");
  },
  async ausloesen() {
    const v = $("kameraBild");
    if (!v.videoWidth) return;
    const c = document.createElement("canvas");
    c.width = v.videoWidth; c.height = v.videoHeight;
    c.getContext("2d").drawImage(v, 0, 0);
    const b = $("blitz"); b.style.opacity = ".8"; setTimeout(() => { b.style.opacity = "0"; }, 120);
    const s = await skalieren(c, 2200, 0.85);
    s.url = URL.createObjectURL(s.blob);
    beleg.pdf = null; beleg.seiten.push(s); this.neu++;
    $("kameraZaehler").textContent = beleg.seiten.length === 1 ? "1 Seite. Weitere Seite oder Fertig"
      : beleg.seiten.length + " Seiten. Weitere Seite oder Fertig";
  },
  schliessen() {
    if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
    this.stream = null; $("kameraBild").srcObject = null;
    $("kamera").classList.add("hidden");
  },
  fertig() {
    this.schliessen();
    if (!beleg.seiten.length) { zeige("vStart"); return; }
    if (beleg.seiten.length > 1) beleg.format = "pdf";
    zeichneBeleg(); zeige("vBeleg");
    if (!beleg.ki) kiStarten();
  },
  abbrechen() {
    // nur die in dieser Runde aufgenommenen Seiten verwerfen
    beleg.seiten.splice(beleg.seiten.length - this.neu).forEach((s) => URL.revokeObjectURL(s.url));
    this.schliessen();
    if (beleg.seiten.length) { zeichneBeleg(); zeige("vBeleg"); } else { neuerBeleg(); zeige("vStart"); }
  }
};

// ---------- aktueller Beleg ----------
let beleg = null; // { seiten: [{blob,w,h,url}], pdf: Blob|null, format: "pdf"|"foto", ki: {...}|null, kiLaeuft }

// zwecke: was mit dem Beleg passieren soll (bezahlen, antworten, steuer, reisekosten), mail: Vorschlag aus dem Postfach
function neuerBeleg() { beleg = { seiten: [], pdf: null, pdfName: "", format: "pdf", ki: null, zwecke: [], frist: "", mail: null }; }
function istXml(file) { return /xml/.test(file.type) || /\.xml$/i.test(file.name || ""); }

async function dateienHinzufuegen(files) {
  if (!files || !files.length) return;
  if (!beleg) neuerBeleg();
  $("kiText").textContent = "Foto wird verarbeitet …";
  zeichneBeleg(); zeige("vBeleg");
  try {
    for (const file of files) {
      if (file.type === "application/pdf" || /\.pdf$/i.test(file.name) || istXml(file)) {
        beleg.pdf = file; beleg.pdfName = file.name; beleg.seiten = []; beleg.format = "pdf";
      } else {
        // manche Kamera-Apps liefern keinen Dateityp mit, daher alles andere als Bild behandeln
        beleg.pdf = null;
        const bmp = await bildLaden(file);
        const s = await skalieren(bmp, 2200, 0.82);
        if (bmp.close) bmp.close();
        s.url = URL.createObjectURL(s.blob);
        beleg.seiten.push(s);
      }
    }
  } catch (e) {
    toast("Foto konnte nicht gelesen werden: " + (e.message || e), 6000);
  }
  if (!beleg.seiten.length && !beleg.pdf) { neuerBeleg(); zeige("vStart"); return; }
  if (beleg.seiten.length > 1) beleg.format = "pdf";
  $("kiText").textContent = "";
  zeichneBeleg();
  if (!beleg.ki) kiStarten();
}

function zeichneBeleg() {
  const th = $("thumbs"); th.innerHTML = "";
  if (beleg.pdf || beleg.mail) {
    const d = document.createElement("div"); d.className = "pdfbadge";
    d.textContent = beleg.mail ? "MAIL" : istXml(beleg.pdf) ? "XML" : "PDF"; th.appendChild(d);
  }
  beleg.seiten.forEach((s, i) => {
    const w = document.createElement("div"); w.className = "t";
    const img = document.createElement("img"); img.src = s.url; img.alt = "Seite " + (i + 1);
    const x = document.createElement("button"); x.textContent = "✕"; x.setAttribute("aria-label", "Seite entfernen");
    x.onclick = () => { URL.revokeObjectURL(s.url); beleg.seiten.splice(i, 1);
      if (!beleg.seiten.length && !beleg.pdf) { neuerBeleg(); zeige("vStart"); return; } zeichneBeleg(); };
    w.append(img, x); th.appendChild(w);
  });
  $("btnSeite").classList.toggle("hidden", !!(beleg.pdf || beleg.mail));
  const fotoBtn = $("formatSeg").querySelector('[data-f="foto"]');
  $("formatSeg").classList.toggle("hidden", !!(beleg.pdf || beleg.mail));
  $("btnVerwerfen").textContent = beleg.mail ? "Kein Beleg, verwerfen" : "Verwerfen";
  const mi = $("mailInfo");
  mi.classList.toggle("hidden", !beleg.mail);
  if (beleg.mail) {
    const m = (beleg.mail.meta && beleg.mail.meta.mail) || {};
    mi.innerHTML = "";
    mi.append(document.createTextNode([m.konto, m.von].filter(Boolean).join(" · ") + (m.betreff ? ": " + m.betreff : "") + "  "));
    const a = document.createElement("a"); a.textContent = "Ansehen"; a.target = "_blank"; a.rel = "noopener";
    a.href = "https://drive.google.com/file/d/" + encodeURIComponent(beleg.mail.id) + "/view"; mi.append(a);
  }
  zeichneZwecke(); zeichneFrage();
  fotoBtn.disabled = beleg.seiten.length > 1;
  fotoBtn.textContent = beleg.seiten.length > 1 ? "Foto (nur 1 Seite)" : "Foto";
  for (const b of $("formatSeg").children) b.classList.toggle("on", b.dataset.f === beleg.format);
  zeichneZiele();
}

function zeichneZiele() {
  const box = $("ziele"); box.innerHTML = "";
  const vorschlag = beleg && beleg.ki && beleg.ki.bereich;
  for (const z of CFG.ziele) {
    const b = document.createElement("button");
    b.className = "ziel z-" + z.id + (z.klein ? " klein" : "") + (vorschlag === z.id ? " vorschlag" : "");
    b.innerHTML = z.name + (z.info ? "<small>" + z.info + "</small>" : "");
    b.onclick = () => ablegen(z);
    box.appendChild(b);
  }
}

// ---------- Was soll damit passieren? ----------
function zeichneZwecke() {
  const box = $("zwecke"); box.innerHTML = "";
  for (const z of CFG.zwecke) {
    const b = document.createElement("button");
    b.className = "chip" + (beleg.zwecke.includes(z.id) ? " on" : ""); b.textContent = z.name;
    b.onclick = () => {
      beleg.zwecke = beleg.zwecke.includes(z.id) ? beleg.zwecke.filter((x) => x !== z.id) : beleg.zwecke.concat(z.id);
      beleg.zweckeAngefasst = true;
      zeichneZwecke();
    };
    box.appendChild(b);
  }
  const mitFrist = beleg.zwecke.includes("bezahlen") || beleg.zwecke.includes("antworten");
  $("fristRow").classList.toggle("hidden", !mitFrist);
  $("inFrist").value = beleg.frist || "";
}
function zeichneFrage() {
  const f = beleg.ki && beleg.ki.frage;
  $("frage").classList.toggle("hidden", !f);
  $("frage").textContent = f ? "Rückfrage: " + f : "";
}
function kiUebernehmen(ki) {
  beleg.ki = ki;
  if (!CFG.ziele.some((z) => z.id === ki.bereich)) ki.bereich = null;
  // hat Thorsten schon selbst gewählt, solange die KI noch las, bleibt seine Wahl stehen
  if (!beleg.zweckeAngefasst) beleg.zwecke = (ki.zwecke || []).filter((z) => CFG.zwecke.some((x) => x.id === z));
  if (!beleg.frist) beleg.frist = /^\d{4}-\d{2}-\d{2}$/.test(ki.frist || "") ? ki.frist : "";
  const z = CFG.ziele.find((x) => x.id === ki.bereich);
  $("kiText").textContent = [ki.titel || ki.haendler, ki.betrag && ki.betrag + " €", ki.datum].filter(Boolean).join(" · ") +
    (z ? `  →  ${z.name}${ki.sicherheit === "niedrig" ? " (unsicher)" : ""}` : "");
  zeichneBeleg();
}

// ---------- KI-Vorschlag (läuft im Google-Skript, Key liegt dort) ----------
async function kiStarten() {
  const txt = $("kiText");
  if (!backend.verbunden()) { txt.textContent = ""; return; }
  const meinBeleg = beleg;
  txt.textContent = "KI liest den Beleg …";
  try {
    let mime, data;
    if (meinBeleg.pdf) {
      if (meinBeleg.pdf.size > 8e6) { txt.textContent = "PDF zu groß für den KI-Vorschlag, bitte selbst wählen."; return; }
      mime = istXml(meinBeleg.pdf) ? "application/xml" : "application/pdf"; data = await blobToBase64(meinBeleg.pdf);
    } else {
      const klein = await skalieren(await createImageBitmap(meinBeleg.seiten[0].blob), 1400, 0.8);
      mime = "image/jpeg"; data = await blobToBase64(klein.blob);
    }
    const ki = await backend.rufen({ action: "vorschlag", mime, data });
    if (beleg !== meinBeleg) return;
    if (!ki.bereich && ki.hinweis) { txt.textContent = ki.hinweis; return; }
    kiUebernehmen(ki);
  } catch (e) {
    if (beleg === meinBeleg) txt.textContent = "Kein KI-Vorschlag (" + e.message + "). Bitte selbst wählen.";
  }
}

// ---------- Ablegen: Datei bauen, in Warteschlange, hochladen ----------
function dateiBasis(ki) {
  const datum = /^\d{4}-\d{2}-\d{2}$/.test(ki.datum || "") ? ki.datum : heute();
  const betrag = ascii(String(ki.betrag || "").replace(/\./g, "").replace(",", "."));
  return [datum, ascii(ki.haendler), betrag && betrag + "EUR", uhrzeit()].filter(Boolean).join("_");
}

async function dateiBauen() {
  const ki = beleg.ki || {};
  let basis = dateiBasis(ki);
  if (beleg.pdf) {
    const endung = istXml(beleg.pdf) ? ".xml" : ".pdf";
    if (!ki.haendler) basis = basis.slice(0, 10) + "_" + (ascii(beleg.pdfName.replace(/\.(pdf|xml)$/i, "")) || "beleg") + "_" + uhrzeit();
    return { name: basis + endung, blob: beleg.pdf };
  }
  if (beleg.format === "foto" && beleg.seiten.length === 1) return { name: basis + ".jpg", blob: beleg.seiten[0].blob };
  const { jsPDF } = window.jspdf;
  let doc = null;
  for (const s of beleg.seiten) {
    // Seite in Bildgröße (mm bei 200 dpi), damit nichts verzerrt oder beschnitten wird
    const wmm = s.w / 200 * 25.4, hmm = s.h / 200 * 25.4;
    const ori = wmm > hmm ? "l" : "p";
    if (!doc) doc = new jsPDF({ orientation: ori, unit: "mm", format: [wmm, hmm], compress: true });
    else doc.addPage([wmm, hmm], ori);
    const bytes = new Uint8Array(await s.blob.arrayBuffer());
    doc.addImage(bytes, "JPEG", 0, 0, wmm, hmm);
  }
  return { name: basis + ".pdf", blob: doc.output("blob") };
}

function metaBauen(ziel) {
  const ki = beleg.ki || {};
  beleg.frist = $("inFrist").value || "";
  const mitFrist = beleg.zwecke.includes("bezahlen") || beleg.zwecke.includes("antworten");
  return { bereich: ziel.id, zwecke: beleg.zwecke, frist: mitFrist ? beleg.frist : "",
    haendler: ki.haendler || "", titel: ki.titel || "", datum: ki.datum || "", datum_sicher: ki.datum_sicher !== false && !!ki.datum,
    betrag: ki.betrag || "", sicherheit: ki.sicherheit || "", ki_bereich: ki.bereich || "",
    quelle: beleg.mail ? "mail" : "handy", mail: beleg.mail ? (beleg.mail.meta || {}).mail || null : null };
}

async function ablegen(ziel) {
  for (const b of $("ziele").children) b.disabled = true;
  try {
    const meta = metaBauen(ziel);
    if (beleg.mail) {
      // Vorschlag aus dem Postfach: liegt schon in Google Drive, nur noch bestätigen und einsortieren
      const endung = (beleg.mail.name.match(/\.[A-Za-z0-9]+$/) || [".pdf"])[0];
      const name = (meta.haendler ? dateiBasis(beleg.ki || {}) : beleg.mail.name.replace(/\.[A-Za-z0-9]+$/, "")) + endung;
      await backend.rufen({ action: "bestaetigen", id: beleg.mail.id, ordner: ziel.ordner, name, meta });
      const log = store.get("log", []); log.unshift({ name, ziel: ziel.name, zeit: Date.now() }); store.set("log", log.slice(0, 8));
      neuerBeleg(); zeige("vStart"); toast("Abgelegt: " + ziel.name); zeichneStatus(); ladeVorschlaege();
      return;
    }
    const { name, blob } = await dateiBauen();
    await queue.add({ ordner: ziel.ordner, ziel: ziel.name, name, blob, meta, zeit: Date.now() });
    beleg.seiten.forEach((s) => URL.revokeObjectURL(s.url));
    neuerBeleg(); zeige("vStart");
    toast("Abgelegt: " + ziel.name);
    hochladen();
  } catch (e) {
    toast("Fehler: " + e.message, 5000);
    for (const b of $("ziele").children) b.disabled = false;
  }
}

// ---------- Warteschlange (IndexedDB) ----------
const queue = {
  db: null,
  async open() {
    if (this.db) return this.db;
    this.db = await new Promise((res, rej) => {
      const r = indexedDB.open("belege", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("q", { keyPath: "id", autoIncrement: true });
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
    return this.db;
  },
  async tx(mode, fn) {
    const db = await this.open();
    return new Promise((res, rej) => {
      const t = db.transaction("q", mode); const st = t.objectStore("q"); let out;
      Promise.resolve(fn(st)).then((v) => { out = v; });
      t.oncomplete = () => res(out); t.onerror = () => rej(t.error);
    });
  },
  add(item) { return this.tx("readwrite", (st) => { st.add(item); }); },
  all() { return this.tx("readonly", (st) => new Promise((r) => { const q = st.getAll(); q.onsuccess = () => r(q.result); })); },
  remove(id) { return this.tx("readwrite", (st) => { st.delete(id); }); }
};

let laeuft = false, versuch = "";
const uploadFehler = {};  // Beleg-ID -> letzte Fehlermeldung
function mitZeitlimit(p, ms, text) {
  let uhr;
  return Promise.race([p, new Promise((_, rej) => { uhr = setTimeout(() => rej(new Error(text)), ms); })]).finally(() => clearTimeout(uhr));
}
function fehlerText(e) { return e.name === "AbortError" ? "keine Antwort vom Server" : e.message || "Datei auf dem Handy nicht lesbar"; }

// Google nimmt höchstens 50 MB je Aufruf an (als Base64 rund 37 MB Datei). Große PDFs werden vor dem Upload Seite für Seite verkleinert.
const ZU_GROSS = 20e6, MAX_UPLOAD = 35e6;
const PDFJS = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/";
function pdfjsLaden() {
  if (window.pdfjsLib) return Promise.resolve();
  return new Promise((res, rej) => {
    const s = document.createElement("script"); s.src = PDFJS + "pdf.min.js";
    s.onload = () => { window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS + "pdf.worker.min.js"; res(); };
    s.onerror = () => { s.remove(); rej(new Error("Verkleinern nicht möglich, bitte Netz prüfen")); };
    document.head.appendChild(s);
  });
}
async function pdfVerkleinern(blob, melden) {
  await pdfjsLaden();
  const pdf = await window.pdfjsLib.getDocument({ data: await blob.arrayBuffer() }).promise;
  try {
    const { jsPDF } = window.jspdf; let doc = null;
    for (let n = 1; n <= pdf.numPages; n++) {
      melden("Verkleinert Seite " + n + " von " + pdf.numPages);
      const seite = await pdf.getPage(n), v = seite.getViewport({ scale: 1 });
      const sicht = seite.getViewport({ scale: 2000 / Math.max(v.width, v.height) });
      const c = document.createElement("canvas"); c.width = Math.round(sicht.width); c.height = Math.round(sicht.height);
      await seite.render({ canvasContext: c.getContext("2d"), viewport: sicht, intent: "print" }).promise;
      const bild = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.75));
      c.width = c.height = 0; seite.cleanup();
      const ori = v.width > v.height ? "l" : "p";
      if (!doc) doc = new jsPDF({ orientation: ori, unit: "pt", format: [v.width, v.height], compress: true });
      else doc.addPage([v.width, v.height], ori);
      doc.addImage(new Uint8Array(await bild.arrayBuffer()), "JPEG", 0, 0, v.width, v.height);
    }
    return doc.output("blob");
  } finally { pdf.destroy(); }
}

async function hochladen() {
  if (laeuft) return; laeuft = true;
  try {
    const items = (await queue.all()).sort((a, b) => a.blob.size - b.blob.size);  // Kleine zuerst, ein großer hält sie nicht auf
    if (!items.length || !navigator.onLine || !backend.verbunden()) return;
    versuch = "Verbindung wird geprüft …"; zeichneStatus();
    try { await backend.rufen({ action: "test" }, 20000); }
    catch (e) { versuch = "Keine Verbindung zum Server: " + fehlerText(e); return; }
    versuch = "";
    for (const [i, it] of items.entries()) {
      if (!navigator.onLine) break;
      const start = Date.now();
      const zeigen = () => { versuch = "Lädt " + (i + 1) + " von " + items.length + " (" + Math.round((Date.now() - start) / 1000) + " s)"; $("queueInfo").textContent = versuch; };
      zeigen(); const takt = setInterval(zeigen, 1000);
      try {
        let blob = it.blob;
        if (blob.size > ZU_GROSS && /pdf/i.test(blob.type || it.name)) {
          clearInterval(takt);
          blob = await mitZeitlimit(pdfVerkleinern(blob, (t) => { versuch = t; $("queueInfo").textContent = t; }), 300000, "Verkleinern dauert zu lange");
          versuch = "Lädt den verkleinerten Beleg hoch"; $("queueInfo").textContent = versuch;
        }
        if (blob.size > MAX_UPLOAD) throw new Error("Datei zu groß (" + Math.round(blob.size / 1e6) + " MB)");
        const data = await mitZeitlimit(blobToBase64(blob), 20000, "Datei auf dem Handy nicht lesbar");
        await backend.rufen({ action: "hochladen", ordner: it.ordner, name: it.name, meta: it.meta || null,
          mime: blob.type || "application/pdf", data }, 120000);
        await queue.remove(it.id); delete uploadFehler[it.id];
        const log = store.get("log", []); log.unshift({ name: it.name, ziel: it.ziel, zeit: Date.now() });
        store.set("log", log.slice(0, 8));
      } catch (e) {
        // Beleg bleibt in der Warteschlange, der nächste kommt trotzdem dran
        console.warn(e); uploadFehler[it.id] = fehlerText(e);
      } finally { clearInterval(takt); versuch = ""; }
      zeichneStatus();
    }
  } finally { laeuft = false; zeichneStatus(); }
}

// Rettungsweg: wartenden Beleg über das Teilen-Menü (WhatsApp, Mail, Drive) herausgeben, er bleibt in der Warteschlange
async function belegTeilen(it) {
  const datei = new File([it.blob], it.name, { type: it.blob.type || "application/pdf" });
  try {
    if (navigator.canShare && navigator.canShare({ files: [datei] })) { await navigator.share({ files: [datei] }); return; }
    const a = document.createElement("a"); a.href = URL.createObjectURL(datei); a.download = it.name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000); toast("Unter Downloads gespeichert");
  } catch (e) { if (e.name !== "AbortError") toast("Fehler: " + e.message, 5000); }
}

async function zeichneStatus() {
  const items = await queue.all().catch(() => []);
  const dot = $("queueDot"), txt = $("queueText");
  if (items.length) {
    dot.className = "dot warn";
    txt.textContent = items.length + (items.length === 1 ? " Beleg wartet" : " Belege warten") +
      (!navigator.onLine ? " (kein Netz)" : !backend.verbunden() ? " (noch nicht eingerichtet)" : " auf Upload");
  } else { dot.className = "dot ok"; txt.textContent = "Alles hochgeladen"; versuch = ""; }
  $("queueInfo").textContent = versuch;
  $("btnNochmal").classList.toggle("hidden", !items.length || laeuft);
  const wl = $("warteListe"); wl.innerHTML = "";
  for (const it of items) {
    const li = document.createElement("li"), links = document.createElement("div"); links.className = "links";
    const wer = document.createElement("div"); wer.className = "wer"; wer.textContent = (it.meta && it.meta.titel) || it.name;
    const was = document.createElement("div"); was.className = "was"; was.style.whiteSpace = "normal";
    was.textContent = new Date(it.zeit).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) +
      " · " + (it.blob.size / 1e6).toFixed(1).replace(".", ",") + " MB" + (uploadFehler[it.id] ? " · Fehler: " + uploadFehler[it.id] : "");
    links.append(wer, was);
    const b = document.createElement("button"); b.textContent = "Teilen"; b.onclick = () => belegTeilen(it);
    li.append(links, b); wl.appendChild(li);
  }
  const ul = $("log"); ul.innerHTML = "";
  for (const l of store.get("log", [])) {
    const li = document.createElement("li");
    const a = document.createElement("span"); a.textContent = l.name;
    const b = document.createElement("span"); b.className = "muted"; b.textContent = l.ziel;
    li.append(a, b); ul.appendChild(li);
  }
  $("hinweisSetup").textContent = backend.verbunden() ? "" : "Noch nicht eingerichtet. Belege werden gesammelt und später hochgeladen.";
}

// ---------- Google-Skript (nimmt Belege an, legt sie in Google Drive ab) ----------
const backend = {
  url() { return store.get("gUrl", "") || CFG.skriptUrl; },
  verbunden() { return !!(this.url() && store.get("gToken", "")); },
  async rufen(daten, maxMs) {
    // text/plain, damit der Browser keine Vorabanfrage schickt (Google-Skripte beantworten die nicht)
    const abbruch = new AbortController();
    const uhr = maxMs && setTimeout(() => abbruch.abort(), maxMs);
    try {
      const r = await fetch(this.url(), { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify(Object.assign({ token: store.get("gToken", "") }, daten)), signal: abbruch.signal });
      if (!r.ok) throw new Error("Server " + r.status);
      const j = await r.json();
      if (!j.ok) throw new Error(j.fehler || "unbekannter Fehler");
      return j;
    } finally { clearTimeout(uhr); }
  }
};

// ---------- Vorschläge aus den Postfächern ----------
async function ladeVorschlaege() {
  if (!backend.verbunden() || !navigator.onLine) return;
  let liste;
  try { liste = (await backend.rufen({ action: "vorschlaege" })).vorschlaege || []; } catch { return; }
  $("mailCard").classList.toggle("hidden", !liste.length);
  $("mailTitel").textContent = liste.length === 1 ? "1 Beleg neu aus der Mail" : liste.length + " Belege neu aus der Mail";
  const ul = $("mailListe"); ul.innerHTML = "";
  for (const v of liste) {
    const m = v.meta || {}, z = CFG.ziele.find((x) => x.id === m.bereich);
    const li = document.createElement("li");
    const links = document.createElement("div"); links.className = "links";
    const wer = document.createElement("div"); wer.className = "wer"; wer.textContent = m.titel || m.haendler || v.name;
    const was = document.createElement("div"); was.className = "was";
    was.textContent = [m.betrag && m.betrag + " €", z && z.name, (m.mail || {}).konto].filter(Boolean).join(" · ");
    links.append(wer, was);
    const b = document.createElement("button"); b.textContent = "Prüfen";
    b.onclick = () => oeffneVorschlag(v);
    li.append(links, b); ul.appendChild(li);
  }
}

function oeffneVorschlag(v) {
  neuerBeleg();
  beleg.mail = v;
  kiUebernehmen(Object.assign({}, v.meta || {}));
  zeige("vBeleg");
}

// ---------- Einstellungen ----------
function zeichneSettings() {
  $("inUrl").value = backend.url();
  $("inToken").value = store.get("gToken", "");
  $("verbDot").className = "dot " + (backend.verbunden() ? "ok" : "warn");
  $("verbText").textContent = backend.verbunden() ? "Eingerichtet" : "Noch nicht eingerichtet";
}

// ---------- Teilen aus anderen Apps (WhatsApp, Mail …) ----------
async function geteilteDateienHolen() {
  if (!("caches" in window)) return;
  const c = await caches.open("share-inbox");
  const keys = await c.keys();
  const files = [];
  for (const k of keys) {
    const res = await c.match(k);
    const blob = await res.blob();
    files.push(new File([blob], decodeURIComponent(res.headers.get("x-name") || "geteilt"), { type: blob.type }));
    await c.delete(k);
  }
  if (files.length) { neuerBeleg(); await dateienHinzufuegen(files); }
}

// ---------- Verdrahtung ----------
$("btnFoto").onclick = () => { neuerBeleg(); kamera.oeffnen(); };
$("btnSeite").onclick = () => kamera.oeffnen();
$("ausloeser").onclick = () => kamera.ausloesen();
$("kameraFertig").onclick = () => kamera.fertig();
$("kameraAbbrechen").onclick = () => kamera.abbrechen();
$("btnDatei").onclick = () => { neuerBeleg(); $("fileAny").click(); };
$("fileCam").onchange = (e) => { const f = [...e.target.files]; e.target.value = ""; dateienHinzufuegen(f); };
$("fileAny").onchange = (e) => { const f = [...e.target.files]; e.target.value = ""; dateienHinzufuegen(f); };
$("btnVerwerfen").onclick = async () => {
  if (beleg.mail) {
    try { await backend.rufen({ action: "verwerfen", id: beleg.mail.id }); toast("Verworfen"); }
    catch (e) { toast("Fehler: " + e.message, 5000); return; }
    neuerBeleg(); zeige("vStart"); ladeVorschlaege(); return;
  }
  beleg.seiten.forEach((s) => URL.revokeObjectURL(s.url)); neuerBeleg(); zeige("vStart");
};
$("inFrist").onchange = () => { beleg.frist = $("inFrist").value; };
$("formatSeg").onclick = (e) => { const f = e.target.dataset && e.target.dataset.f; if (f && !e.target.disabled) { beleg.format = f; zeichneBeleg(); } };
$("btnSettings").onclick = () => { zeichneSettings(); zeige("vSettings"); };
$("btnZurueck").onclick = () => { zeige("vStart"); zeichneStatus(); };
$("btnSave").onclick = () => {
  store.set("gUrl", $("inUrl").value.trim()); store.set("gToken", $("inToken").value.trim());
  toast("Gespeichert"); zeige("vStart"); zeichneStatus(); hochladen();
};
$("btnTest").onclick = async () => {
  store.set("gUrl", $("inUrl").value.trim()); store.set("gToken", $("inToken").value.trim());
  try { await backend.rufen({ action: "test" }); toast("Verbindung klappt"); } catch (e) { toast("Fehler: " + e.message, 5000); }
  zeichneSettings();
};
$("btnNochmal").onclick = () => hochladen();
window.addEventListener("online", hochladen);
document.addEventListener("visibilitychange", () => { if (!document.hidden) { hochladen(); ladeVorschlaege(); } });

// Einrichtung per QR-Code vom Mac: #setup=<base64 {url, token}>, der Teil hinter # geht nie an einen Server
function einrichtungAusLink() {
  const m = location.hash.match(/^#setup=(.+)$/);
  if (!m) return;
  try { const c = JSON.parse(atob(decodeURIComponent(m[1]))); store.set("gUrl", c.url); store.set("gToken", c.token); toast("Eingerichtet"); }
  catch { toast("Einrichtungslink ungültig", 5000); }
  history.replaceState(null, "", REDIRECT);
  zeichneStatus(); hochladen(); ladeVorschlaege();
}
window.addEventListener("hashchange", einrichtungAusLink);

(async function start() {
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
  const p = new URLSearchParams(location.search);
  einrichtungAusLink();
  await zeichneStatus();
  hochladen(); ladeVorschlaege();
  if (p.get("share")) { history.replaceState(null, "", REDIRECT); await geteilteDateienHolen(); }
})();
