// Feste Einstellungen der Beleg-App. Geheimnisse gehören NICHT hierher, die Datei ist öffentlich.
// Adresse und Schlüssel des Google-Skripts kommen per QR-Code vom Mac aufs Handy.
window.BELEGE_CONFIG = {
  skriptUrl: "",
  ziele: [
    { id: "privat",      name: "Privat",                       info: "auch private Post, Bewerbungskosten",   ordner: "privat" },
    { id: "zunftweb",    name: "Zunftweb",                     info: "Webseiten für Handwerksbetriebe",        ordner: "zunftweb" },
    { id: "vermittlung", name: "Vermittlung und Service GmbH", info: "p2hvs, Kamen",                          ordner: "vermittlung" },
    { id: "ggmbh",       name: "people2help gGmbH",            info: "Arbeitgeber, z.B. Reisekosten",          ordner: "ggmbh" }
  ],
  zwecke: [
    { id: "bezahlen",    name: "Bezahlen" },
    { id: "antworten",   name: "Antworten" },
    { id: "steuer",      name: "Für die Steuer" },
    { id: "reisekosten", name: "Reisekosten einreichen" }
  ]
};
