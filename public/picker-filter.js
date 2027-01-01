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

// ---------- provider form and picker curation (pure logic, used by app.js) ----------

// A model is Vibe's own unless the /api/models catalog entry for its id comes from a custom provider:
// a non-empty provider other than "mistral". The entries from Vibe's own cache carry no provider.
export function vibeOwn(entry) {
	return !entry?.provider || entry.provider === "mistral";
}

// The picker curation rows in display order: ticked first, then Vibe's own models, then the rest.
// catalogById maps a model id to its /api/models catalog entry (a Map).
export function orderCurationRows(models, included, catalogById) {
	const ticked = [];
	const own = [];
	const rest = [];
	for (const m of models || []) {
		if (included?.has(m.value)) ticked.push(m);
		else if (vibeOwn(catalogById?.get(m.value))) own.push(m);
		else rest.push(m);
	}
	return [...ticked, ...own, ...rest];
}

// The ids of Vibe's own models in a list of {value} options (used when the curated picker is turned on empty).
export function ownModelIds(models, catalogById) {
	return (models || []).filter((m) => vibeOwn(catalogById?.get(m.value))).map((m) => m.value);
}

// The provider form's tick rows in display order: ticked first, so the 300-row cap never hides them.
export function orderTickRows(rows) {
	const ticked = [];
	const rest = [];
	for (const r of rows || []) (r.ticked ? ticked : rest).push(r);
	return [...ticked, ...rest];
}

// The provider form's tick rows: the models already saved with the provider first (ticked), then the
// models a fetch offers in addition. Existing rows keep their tick state; new rows start ticked only
// when tickNew (a fresh provider with 50 or fewer fetched models).
export function mergeTickRows(rows, fetchedIds, tickNew = false) {
	const out = (rows || []).map((r) => ({ name: r.name, alias: r.alias || "", ticked: !!r.ticked }));
	const have = new Set(out.map((r) => r.name));
	for (const id of fetchedIds || []) {
		if (!id || have.has(id)) continue;
		have.add(id);
		out.push({ name: id, alias: "", ticked: !!tickNew });
	}
	return out;
}

// Which models a provider save writes. A textarea line whose model is listed in the tick rows is saved
// only while ticked: a row with that exact name + alias decides; when no row has that exact alias (the
// user changed the alias), one row with the name decides alone, and several rows save the line if any
// of them is ticked. A line whose model is not listed at all is an extra model and is kept. The alias
// comes from the textarea line. A listed model whose line was deleted from the textarea is not saved.
export function modelsToSave(lines, rows) {
	const exact = new Map(); // name -> Map(alias -> ticked)
	const byName = new Map(); // name -> [ticked, ...]
	for (const r of rows || []) {
		const alias = r.alias || "";
		if (!exact.has(r.name)) exact.set(r.name, new Map());
		exact.get(r.name).set(alias, !!r.ticked);
		const states = byName.get(r.name) || [];
		states.push(!!r.ticked);
		byName.set(r.name, states);
	}
	const out = [];
	for (const l of lines || []) {
		if (!l?.name) continue;
		const alias = l.alias || "";
		let save;
		const aliases = exact.get(l.name);
		if (aliases?.has(alias)) save = aliases.get(alias);
		else if (!byName.has(l.name)) save = true; // not listed at all: an extra model, kept
		else {
			const states = byName.get(l.name);
			save = states.length === 1 ? states[0] : states.some(Boolean);
		}
		if (save) out.push({ name: l.name, alias });
	}
	return out;
}

// The chat picker's ids for a provider's models (alias wins as the id, like listProviderModels).
export function modelPickerIds(models) {
	return (models || []).map((m) => m.alias || m.name);
}

// The picker-include diff a provider save makes (ids are alias || name). When the save changes the
// provider's set of model ids, ALL saved ids are added and the taken-out ones removed — a kept model
// that was never included shows up too. When the set is unchanged (only the key or URL was edited),
// nothing changes, so included stays exactly as it is and a big provider's edit does not flood it.
export function diffPickerIds(before, after) {
	const b = new Set(modelPickerIds(before));
	const a = new Set(modelPickerIds(after));
	const unchanged = b.size === a.size && [...a].every((id) => b.has(id));
	if (unchanged) return { added: [], removed: [] };
	return { added: [...a], removed: [...b].filter((id) => !a.has(id)) };
}

// Applies such a diff to the curated picker's included list.
export function applyPickerDiff(included, diff) {
	const set = new Set(included || []);
	for (const id of diff?.removed || []) set.delete(id);
	for (const id of diff?.added || []) set.add(id);
	return [...set];
}
