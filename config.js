// Feste Einstellungen der Beleg-App. Geheimnisse gehören NICHT hierher, die Datei ist öffentlich.
// Adresse und Schlüssel des Google-Skripts kommen per QR-Code vom Mac aufs Handy.
window.BELEGE_CONFIG = {
  skriptUrl: "",
  ziele: [
    { id: "privat",      name: "Privat",                  info: "Privatausgaben",                  ordner: "privat" },
    { id: "vermittlung", name: "Vermittlung und Service", info: "p2hvs gGmbH",                     ordner: "vermittlung" },
    { id: "zunftweb",    name: "Zunftweb",                info: "Webseiten für Handwerksbetriebe", ordner: "zunftweb" },
    { id: "gmbh",        name: "people2help GmbH",        info: "",                                ordner: "gmbh", klein: true }
  ]
};
