// Reading a session's log for two ways an agent stops making progress without being finished.

const sinceLastUser = (log) => {
	for (let i = log.length - 1; i >= 0; i--) if (log[i].kind === "user") return i + 1;
	return 0;
};

// The last sentence says what the agent is about to do ("Now checking whether…", "Let me look at…").
const ANNOUNCES =
	/^(?:(?:ok(?:ay)?|good|right|sorry|great|so|now|next|then|first|meanwhile|while (?:it|that|this) runs)[,.!—–-]*\s+)*(?:let me(?! know)|let's(?! (?:know|discuss))|i'll|i will|i'm going to|i am going to|going to|i need to (?:check|look|find|run|see)|(?:now |next,? |then )?(?:checking|looking|running|searching|starting|trying|reading|opening|building|fetching|verifying|testing|installing|moving on|kicking off|digging))\b/i;
function lastSentence(text) {
	const para = text.trim().split(/\n\s*\n/).pop().trim();
	const parts = para.split(/(?<=[.!])\s+(?=[A-Z*`"'(])/);
	return parts[parts.length - 1].replace(/^[*_>#\s-]+/, "").trim();
}

// Some models end a turn right after announcing their next step ("Clicking it:", "Now checking X.") without
// taking it. Returns why the turn looks stalled, or "".
export function stalledTurn(log) {
	let tools = 0;
	let tail = "";
	for (const ev of log.slice(sinceLastUser(log))) {
		const u = ev.kind === "update" ? ev.update : null;
		if (!u) continue;
		if (u.sessionUpdate === "tool_call") (tools++, (tail = ""));
		else if (u.sessionUpdate === "agent_message_chunk" && u.content?.type === "text") tail += u.content.text;
	}
	if (!tools) return "";
	const t = tail.trim();
	if (!t) return "it stopped after a tool call without a word";
	if (/[:：]$|\.\.\.$|…$/.test(t)) return "it announced a step and stopped";
	// A question for you, or a long write-up, is a real end of turn.
	if (t.length > 600 || /\?\s*$/.test(t)) return "";
	if (ANNOUNCES.test(lastSentence(t))) return "it announced a step and stopped";
	return "";
}

// What the agent is waiting on right now: a wait tool still running in this turn, and the subagents it started.
export function waitState(log) {
	const tools = new Map();
	const children = new Set();
	for (const ev of log.slice(Math.max(0, sinceLastUser(log) - 1))) {
		const u = ev.kind === "update" && ev.update;
		if (!u || (u.sessionUpdate !== "tool_call" && u.sessionUpdate !== "tool_call_update")) continue;
		const t = tools.get(u.toolCallId) || { at: ev.t };
		if (u._meta?.tool_name) t.name = u._meta.tool_name;
		if (u.title) t.title = u.title;
		if (u.status) t.status = u.status;
		tools.set(u.toolCallId, t);
		if (u._meta?.child_session_id) children.add(u._meta.child_session_id);
	}
	const wait = [...tools.values()].find((t) => (t.name === "self.wait" || /^Waiting for background work/.test(t.title || "")) && (t.status === "in_progress" || t.status === "pending"));
	return { waitingSince: wait?.at || 0, children: [...children] };
}
