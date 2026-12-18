/*
 * Example template, based on the "mock" example cube in the pylindas repository
 * (example/Cubes/mock/description.yml, MIT licence).
 * "ui" shows how an expert marks fields for a contributor.
 */
window.CUBE_EXAMPLE = {
  data: {
    "Name": { de: "Mock Cube", fr: "Cube fictif", it: "Cubo fittizio", en: "Mock Cube" },
    "Description": {
      de: "Ein Beispiel-Cube, der simulierte Daten enthält",
      en: "An example cube containing some simulated data"
    },
    "Publisher": [{ IRI: "https://register.ld.admin.ch/opendataswiss/org/office_of_Mock" }],
    "Creator": [{ IRI: "https://register.ld.admin.ch/opendataswiss/org/office_of_Mock" }],
    "Contributor": [{ IRI: "https://register.ld.admin.ch/opendataswiss/org/bundesamt-fur-umwelt-bafu", Name: "Bundesamt für Mock Data" }],
    "Date Created": "2024-08-26",
    "Contact Point": { "E-Mail": "contact@mock.ld.admin.ch", "Name": "Bundesamt für Mock Data" },
    "Base-URI": "https://mock.ld.admin.ch/",
    "Identifier": "mock-example",
    "Version": 1,
    "Work Status": "Draft",
    "Visualize": true,
    "Accrual Periodicity": "yearly",
    "Namespace": "mock",
    "dimensions": {
      "Jahr": {
        name: { de: "Jahr", fr: "Année", it: "Anno", en: "Year" },
        description: { de: "Jahr der Erhebung" },
        "dimension-type": "Key Dimension",
        datatype: "URI",
        "scale-type": "ordinal",
        path: "year",
        "data-kind": { type: "temporal", unit: "year" },
        mapping: { type: "additive", base: "https://ld.admin.ch/time/year/" }
      },
      "Station": {
        name: { de: "Station", fr: "Station", it: "Stazione", en: "Station" },
        description: { de: "Station der Untersuchung" },
        "dimension-type": "Key Dimension",
        "scale-type": "nominal",
        datatype: "URI",
        path: "station",
        mapping: {
          type: "replace",
          replacements: { "Bern": "https://mock.ld.admin.ch/station/01", "Zürich": "https://mock.ld.admin.ch/station/02" }
        }
      },
      "Wert": {
        name: { de: "Wert", fr: "Valeur", it: "Valore", en: "Value" },
        description: { de: "Gemessener Wert an der Station" },
        "dimension-type": "Measure Dimension",
        datatype: "float",
        "scale-type": "interval",
        path: "value"
      },
      "Standardfehler": {
        name: { de: "Standardfehler", fr: "Erreur standard", it: "Errore standard", en: "Standard error" },
        description: { de: "Standardfehler des berechneten Werts" },
        "dimension-type": "Standard Error",
        datatype: "float",
        "relates-to": "value",
        "scale-type": "ratio",
        path: "standardError",
        unit: "PERCENT"
      }
    }
  },
  ui: {
    title: "",      // empty: automatic title with the cube name
    message: "",    // empty: the generic default message, in the contributor's language
    returnEmail: "",
    langs: { de: "required", fr: "required", it: "required", en: "required", rm: "optional" },
    othersEditable: false,
    lang: "de",
    highlight: ["/Description", "/dimensions/*/description", "/dimensions/Wert/unit", "/Contact Point/E-Mail"],
    notes: { "/dimensions/Wert/unit": "In welcher Einheit wird gemessen? z. B. KiloGM, PERCENT, NUM" }
  }
};
