// Baut die Filterlisten in einem eigenen Prozess (utilityProcess), damit Sakura dabei nicht hängt.
// Bekommt den Text der Listen, schickt die fertige, gespeicherte Form (serialize) zurück.
const { FiltersEngine } = require('@ghostery/adblocker');

process.parentPort.once('message', ({ data }) => {
  try {
    const engine = FiltersEngine.parse(data.text, data.config || {});
    if (data.resources) engine.updateResources(data.resources, '' + data.resources.length);
    const popups = FiltersEngine.parse(data.popupText || '', { loadCosmeticFilters: false });
    process.parentPort.postMessage({ ok: true, bin: engine.serialize(), popupBin: popups.serialize() });
  } catch (e) {
    process.parentPort.postMessage({ ok: false, error: String(e && e.message || e) });
  }
  setTimeout(() => process.exit(0), 50);
});
