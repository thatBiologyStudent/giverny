// The chat model picker's curation filter (Settings › Models › Chat model picker).
// Curated off: every model shows. Curated on: only the included values, plus the session's current
// model — an open session never loses the model it is running on. The Settings dropdowns reuse this
// through settingsModels() in app.js.
export function pickerModels(options, currentValue, picker) {
	if (!picker?.curated) return options;
	const included = new Set(picker.included || []);
	return (options || []).filter((o) => included.has(o.value) || o.value === currentValue);
}
