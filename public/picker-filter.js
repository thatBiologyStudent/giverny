// The chat model picker's curation filter (Settings › Models › Chat model picker).
// Curated off: every model shows. Curated on: only the included values, plus the session's current
// model — an open session never loses the model it is running on. The Settings dropdowns reuse this
// through settingsModels() in app.js.
export function pickerModels(options, currentValue, picker) {
	if (!picker?.curated) return options;
	const included = new Set(picker.included || []);
	return (options || []).filter((o) => included.has(o.value) || o.value === currentValue);
}

// What a new session will start with: the agent's reported options with the defaults from Settings on top.
// The server applies the same defaults when the session starts (POST /api/sessions); the list itself comes
// from a bare session, which knows nothing of them. A default the agent does not offer is left out, except
// that a missing agent falls back to Giverny, as on the server.
export function withDefaults(options, defaults) {
	const ids = { agent: ["agent"], model: ["model"], thinking: ["thinking", "thought_level"], mode: ["mode"] };
	return (options || []).map((o) => {
		const key = Object.keys(ids).find((k) => ids[k].includes(o.id) || ids[k].includes(o.category));
		const want = key && defaults?.[key];
		if (!want) return o;
		const values = (o.options || []).flatMap((x) => (Array.isArray(x.options) ? x.options : [x])).map((x) => x.value);
		const value = values.includes(want) ? want : key === "agent" && values.includes("giverny") ? "giverny" : null;
		return value ? { ...o, currentValue: value } : o;
	});
}
