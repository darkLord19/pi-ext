/**
 * Memory Extension - Persistent memory for learning style, preferences, and workflows
 *
 * Stores memories in ~/.pi/agent/MEMORY.md (index) and ~/.pi/agent/memories/ (content).
 * Automatically loads the memory index at session start and provides tools
 * for the LLM to read, write, and load memories.
 *
 * Tools:
 *   - memory_write   — Save a new memory or update an existing one
 *   - memory_read    — Read the full content of a specific memory
 *   - memory_load    — Load memory index or specific memories into context
 *
 * Events:
 *   - session_start        — Load memory index into cache, ensure directories
 *   - before_agent_start   — Inject memory context into system prompt
 *   - agent_end            — Detect potential memory-worthy content
 *
 * To install:  pi install ./packages/memory
 * Or symlink:  ln -sf "$PWD/packages/memory" ~/.pi/agent/extensions/memory
 *
 * @package @pi-ext/memory
 */

import { Type } from "typebox";
import { join, dirname } from "node:path";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";

// ── Storage paths ──────────────────────────────────────────────────────────
const PI_CONFIG_DIR = join(homedir(), ".pi", "agent");
const MEMORY_INDEX_PATH = join(PI_CONFIG_DIR, "MEMORY.md");
const MEMORIES_DIR = join(PI_CONFIG_DIR, "memories");

// ── In-memory cache of the memory index ────────────────────────────────────
interface MemoryEntry {
	name: string;
	description: string;
}
let memoryIndex: MemoryEntry[] = [];

// ── File helpers ───────────────────────────────────────────────────────────

async function ensureDirectories() {
	await mkdir(MEMORIES_DIR, { recursive: true });
}

/**
 * Parse MEMORY.md and extract the index table.
 *
 * Expected format:
 *   |name|description|
 *   |---|---|
 *   |my-memory|What this memory is about|
 */
async function loadMemoryIndexFromFile(): Promise<MemoryEntry[]> {
	try {
		const content = await readFile(MEMORY_INDEX_PATH, "utf-8");
		const entries: MemoryEntry[] = [];
		let inTable = false;

		for (const line of content.split("\n")) {
			const trimmed = line.trim();
			if (!trimmed.startsWith("|") || !trimmed.endsWith("|")) {
				inTable = false;
				continue;
			}

			// Skip the separator row (|---|---|)
			if (trimmed.includes("---")) continue;

			// Skip the header row
			if (
				trimmed.toLowerCase().includes("name") &&
				trimmed.toLowerCase().includes("description")
			) {
				inTable = true;
				continue;
			}

			if (!inTable) continue;

			const parts = trimmed.split("|").filter((p) => p.trim());
			if (parts.length >= 2) {
				entries.push({
					name: parts[0].trim(),
					description: parts.slice(1).join("|").trim(),
				});
			}
		}
		return entries;
	} catch {
		return [];
	}
}

/**
 * Generate MEMORY.md content from the in-memory index.
 */
function generateIndexMarkdown(entries: MemoryEntry[]): string {
	const lines = ["# Memory Index", "", "|name|description|", "|---|---|"];
	for (const entry of entries) {
		const safeName = entry.name.replace(/\|/g, "\\|");
		const safeDesc = entry.description.replace(/\|/g, "\\|");
		lines.push(`|${safeName}|${safeDesc}|`);
	}
	lines.push("");
	return lines.join("\n");
}

async function saveMemoryIndexToFile() {
	const content = generateIndexMarkdown(memoryIndex);
	await mkdir(dirname(MEMORY_INDEX_PATH), { recursive: true });
	await writeFile(MEMORY_INDEX_PATH, content, "utf-8");
}

async function readMemoryFile(name: string): Promise<string | null> {
	try {
		return await readFile(join(MEMORIES_DIR, `${name}.md`), "utf-8");
	} catch {
		return null;
	}
}

async function writeMemoryFile(name: string, content: string) {
	await mkdir(MEMORIES_DIR, { recursive: true });
	await writeFile(join(MEMORIES_DIR, `${name}.md`), content, "utf-8");
}

// ── Prompt hints for auto-detection ────────────────────────────────────────
const MEMORY_HINTS = [
	"remember",
	"save this",
	"this is how",
	"I prefer",
	"I like",
	"my workflow",
	"I usually",
	"always do",
	"never do",
	"I learn best",
	"teach me",
	"show me how",
	"a good way to",
	"the way I",
	"my setup",
	"my config",
	"I use",
	"I need",
];

/**
 * Check if text contains phrases that suggest memory-worthy content.
 */
function hasMemoryCues(text: string): boolean {
	const lower = text.toLowerCase();
	return MEMORY_HINTS.some((hint) => lower.includes(hint));
}

// ── Extension entry point ──────────────────────────────────────────────────

export default function (pi: ExtensionAPI) {
	// ── Session start: load memory index ──────────────────────────────────
	pi.on("session_start", async (_event, _ctx) => {
		await ensureDirectories();
		memoryIndex = await loadMemoryIndexFromFile();
	});

	// ── Before agent start: inject memory context into system prompt ──────
	pi.on("before_agent_start", async (event, _ctx) => {
		if (memoryIndex.length === 0) return;

		let memoryContext = "\n\n## Stored Memories\n\n";
		memoryContext +=
			"The following memories have been recorded about the user's " +
			"preferences, learning style, workflows, and other recurring patterns. " +
			"When relevant to the current task, use `memory_read` to load the full content. " +
			"Use `memory_write` to save new insights you discover.\n\n";
		memoryContext += "|memory|description|\n";
		memoryContext += "|---|---|\n";

		for (const mem of memoryIndex) {
			memoryContext += `|${mem.name}|${mem.description}|\n`;
		}

		memoryContext +=
			"\n**Guideline:** If you discover something specific about how this user " +
			"works, learns, or prefers things — or if the user explicitly asks you to " +
			"remember something — save it with `memory_write` so it persists across sessions.";

		return {
			systemPrompt: event.systemPrompt + memoryContext,
		};
	});

	// ── Agent end: detect potential memory-worthy content ─────────────────
	pi.on("agent_end", async (event, _ctx) => {
		const lastUserMsg = event.messages.filter((m) => m.role === "user").pop();
		if (!lastUserMsg) return;

		const text =
			lastUserMsg.content
				?.map((c: { type: string; text?: string }) =>
					c.type === "text" ? c.text ?? "" : "",
				)
				.join(" ") ?? "";

		// Only trigger if there's a strong memory cue
		if (!hasMemoryCues(text)) return;

		// Skip very short messages (likely just "yes"/"ok")
		if (text.trim().split(/\s+/).length < 3) return;

		// Send a subtle follow-up suggestion
		pi.sendUserMessage(
			"I noticed some information that might be useful to remember for future sessions. " +
				"If any part of this conversation contains details about my preferences, " +
				"learning style, workflow, or setup that you think is worth keeping, " +
				"please use `memory_write` to save it.",
			{ deliverAs: "followUp" },
		);
	});

	// ═════════════════════════════════════════════════════════════════════
	// memory_write — Save a memory
	// ═════════════════════════════════════════════════════════════════════
	pi.registerTool({
		name: "memory_write",
		label: "Memory Write",
		description:
			"Save a memory about the user's preferences, learning style, workflows, " +
			"or other information worth remembering across sessions. " +
			"Provide a short kebab-case name, a one-line description, " +
			"and the full content to store. " +
			"If a memory with the same name exists, it is updated.",
		promptSnippet:
			"Save a memory about the user (preferences, learning style, workflow) so it persists across sessions",
		promptGuidelines: [
			"Use memory_write when you discover something specific about how this user works, learns, or prefers things.",
			"Use memory_write when the user says something like 'remember this', 'I always do X', or 'my preferred way is Y'.",
			"Use memory_write for generic, reusable information that applies beyond the current task.",
			"Keep memory names concise and kebab-case (e.g., 'learning-python', 'git-workflow', 'debugging-style').",
			"Keep memory descriptions as one short line that lets you tell at a glance if it's relevant.",
			"Memory content can be detailed markdown — include examples, preferences, anti-preferences, and context.",
		],
		parameters: Type.Object({
			name: Type.String({
				description:
					"Memory name in kebab-case (e.g., 'learning-python', 'git-workflow', 'debugging-style'). Use short, descriptive names.",
			}),
			description: Type.String({
				description:
					"Short one-line description of what this memory contains. This is shown in the index listing.",
			}),
			content: Type.String({
				description:
					"Full markdown content of the memory. Be detailed, specific, and include examples where relevant.",
			}),
		}),
		async execute(_toolCallId, params, _signal, _onUpdate, _ctx) {
			await ensureDirectories();

			const existing = memoryIndex.find((m) => m.name === params.name);
			const action = existing ? "updated" : "created";

			if (existing) {
				existing.description = params.description;
			} else {
				memoryIndex.push({ name: params.name, description: params.description });
			}

			await writeMemoryFile(params.name, params.content);
			await saveMemoryIndexToFile();

			return {
				content: [
					{
						type: "text",
						text: `Memory "${params.name}" ${action} successfully. ${
							memoryIndex.length
						} total memories stored.`,
					},
				],
				details: { action, name: params.name },
			};
		},

		renderCall(args, theme, _context) {
			const label =
				theme.fg("toolTitle", theme.bold("memory_write ")) +
				theme.fg("accent", args.name) +
				theme.fg("dim", ` — ${args.description}`);
			return new Text(label, 0, 0);
		},

		renderResult(result, _options, theme, _context) {
			const details = result.details as
				| { action?: string; name?: string }
				| undefined;
			if (!details) return;

			const icon =
				details.action === "created"
					? theme.fg("success", "✓")
					: theme.fg("warning", "↻");
			const label = `${icon} ${theme.fg("accent", details.name ?? "")} (${details.action})`;
			return new Text(label, 0, 0);
		},
	});

	// ═════════════════════════════════════════════════════════════════════
	// memory_read — Read a specific memory
	// ═════════════════════════════════════════════════════════════════════
	pi.registerTool({
		name: "memory_read",
		label: "Memory Read",
		description:
			"Read the full content of a specific memory by name. " +
			"Use this when a memory from the index seems relevant to the current task. " +
			"Throws an error if the memory is not found.",
		promptSnippet: "Read the full content of a stored memory by name",
		parameters: Type.Object({
			name: Type.String({
				description:
					"Name of the memory to read (e.g., 'learning-python', 'git-workflow'). Use memory_load without arguments to list available memories.",
			}),
		}),
		async execute(_toolCallId, params, _signal, _onUpdate, _ctx) {
			await ensureDirectories();

			const entry = memoryIndex.find((m) => m.name === params.name);
			if (!entry) {
				throw new Error(
					`Memory "${params.name}" not found. Use memory_load to list available memories.`,
				);
			}

			const content = await readMemoryFile(params.name);
			if (content === null) {
				throw new Error(
					`Memory "${params.name}" is listed in the index but its content file is missing. ` +
						"This may indicate a corrupted storage. Consider using memory_write to recreate it.",
				);
			}

			return {
				content: [{ type: "text", text: content }],
				details: { name: params.name },
			};
		},

		renderCall(args, theme, _context) {
			const label =
				theme.fg("toolTitle", theme.bold("memory_read ")) +
				theme.fg("accent", args.name);
			return new Text(label, 0, 0);
		},

		renderResult(_result, { isPartial }, theme, _context) {
			if (isPartial) {
				return new Text(theme.fg("dim", "Loading memory..."), 0, 0);
			}
			return;
		},
	});

	// ═════════════════════════════════════════════════════════════════════
	// memory_load — Load memory index or specific memories
	// ═════════════════════════════════════════════════════════════════════
	pi.registerTool({
		name: "memory_load",
		label: "Memory Load",
		description:
			"Load memories into context. Call with no arguments to list all available memories with descriptions. " +
			"Call with memory names to load their full content. " +
			"Use this at the start of relevant tasks to ensure all applicable knowledge is available.",
		promptSnippet:
			"Load memory index or full content of specific memories into context",
		promptGuidelines: [
			"Call memory_load at the start of a session or when starting a relevant task to load applicable memories.",
			"Call memory_load with no arguments first to see what's available, then call again with specific names to load full content.",
		],
		parameters: Type.Object({
			names: Type.Optional(
				Type.Array(Type.String(), {
					description:
						"Optional list of memory names to load full content for. " +
						"If omitted, returns the index listing all memories with their descriptions.",
				}),
			),
		}),
		async execute(_toolCallId, params, _signal, _onUpdate, _ctx) {
			await ensureDirectories();

			// Reload index from disk to ensure we have the latest
			memoryIndex = await loadMemoryIndexFromFile();

			if (!params.names || params.names.length === 0) {
				// Return the full index
				if (memoryIndex.length === 0) {
					return {
						content: [
							{
								type: "text",
								text:
									"No memories stored yet. Use `memory_write` to save information " +
									"about the user's preferences, learning style, or workflows.",
							},
						],
						details: { memories: [] },
					};
				}

				let text = "# Memory Index\n\n";
				text += `**${memoryIndex.length} memories stored**\n\n`;
				text += "|name|description|\n|---|---|\n";
				for (const mem of memoryIndex) {
					text += `|${mem.name}|${mem.description}|\n`;
				}
				text +=
					"\n\nUse `memory_read <name>` to read the full content of any memory, " +
					"or `memory_load { names: [...] }` to load multiple at once.";

				return {
					content: [{ type: "text", text }],
					details: { memories: memoryIndex },
				};
			}

			// Load specific memories
			const loaded: string[] = [];
			const notFound: string[] = [];
			const parts: string[] = [];

			for (const name of params.names) {
				const entry = memoryIndex.find((m) => m.name === name);
				if (!entry) {
					notFound.push(name);
					continue;
				}
				const content = await readMemoryFile(name);
				if (content) {
					loaded.push(name);
					parts.push(`## ${name}\n\n*${entry.description}*\n\n${content}`);
				} else {
					notFound.push(name);
				}
			}

			let result = parts.join("\n\n---\n\n");
			if (notFound.length > 0) {
				result += `\n\n**Not found:** ${notFound.join(", ")}`;
			}
			if (result.length === 0) {
				result = "No memories were found with those names.";
			}

			return {
				content: [{ type: "text", text: result }],
				details: { loaded, notFound },
			};
		},

		renderCall(args, theme, _context) {
			const names = args.names;
			const label = names?.length
				? theme.fg("toolTitle", theme.bold("memory_load ")) +
					theme.fg("accent", names.join(", "))
				: theme.fg("toolTitle", theme.bold("memory_load ")) +
					theme.fg("muted", "index");
			return new Text(label, 0, 0);
		},

		renderResult(_result, { isPartial }, theme, _context) {
			if (isPartial) {
				return new Text(theme.fg("dim", "Loading memories..."), 0, 0);
			}
			return;
		},
	});
}
