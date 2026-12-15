/**
 * English basemap messages — SURVEM-PS-19 (D-264).
 * Glossary: Basemap, Satellite, Streets, Outdoor,
 * Attribution. Western digits everywhere (D-127). The Esri
 * attribution text itself is never translated (D-256).
 */
export const enBasemap = {
  "basemap.toggle": "Esri basemap",
  "basemap.layer": "Basemap layer",
  "basemap.layer.imagery": "Satellite",
  "basemap.layer.streets": "Streets",
  "basemap.layer.outdoor": "Outdoor",
  "basemap.privacyTitle": "Before the basemap turns on",
  "basemap.privacyBody":
    "Basemap tiles are requested from Esri over the network, so the job area and the time of viewing are visible to Esri. The basemap is online only: SURVEM never stores tiles, though your browser HTTP cache may hold them briefly. Points and stored coordinates do not change.",
  "basemap.privacyConfirm": "I understand — turn on",
  "basemap.privacyCancel": "Keep it off",
  "basemap.accuracyNote":
    "Visual context only: imagery may be old or shifted by metres. Never measure or capture coordinates from the basemap.",
  "basemap.unavailableNoKey":
    "Basemap unavailable: no Esri API key is configured (NEXT_PUBLIC_ESRI_API_KEY). The grid map keeps working.",
  "basemap.blockedEgypt1907":
    "Basemap blocked on Egypt 1907 datasets until owner ground-truth validation (D-99/D-260): satellite imagery under unvalidated coordinates would mislead.",
  "basemap.crsUndeclared":
    "Basemap unavailable: this dataset has no declared CRS, so its points cannot be placed on the earth.",
  "basemap.loadError":
    "Basemap tiles could not be loaded (network or key). Showing the grid instead.",
  "basemap.retry": "Retry tiles",
  "basemap.loading": "Loading basemap tiles…",
  "basemap.attributionLabel": "Basemap attribution",
  "basemap.privacyShow": "Privacy",
  "basemap.privacyClose": "Close",
  "basemap.privacyRevoke": "Withdraw acknowledgement and turn off",
  "basemap.maxZoom":
    "Maximum basemap zoom reached: imagery detail does not increase beyond this level.",
  "basemap.partialError":
    "Some basemap tiles could not be loaded; showing what arrived over the grid.",
} as const;
