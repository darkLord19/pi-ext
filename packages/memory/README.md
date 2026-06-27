# Memory Extension

Persistent memory for the [pi coding agent](https://pi.dev). Remembers your learning style, preferences, workflows, and any other information worth keeping across sessions.

## Features

- **Three tools** — `memory_write` (save), `memory_read` (retrieve), `memory_load` (index + batch load)
- **Auto-load on session start** — memory index is injected into the system prompt so the LLM always knows what's stored
- **Auto-detection** — detects memory-worthy content (phrases like "I prefer", "my workflow") and suggests saving it
- **Markdown storage** — memories are plain markdown files in `~/.pi/agent/memories/`
- **Index file** — `~/.pi/agent/MEMORY.md` keeps a table of contents

## Installation

```bash
# From the monorepo root
pi install ./packages/memory

# Or symlink for development (hot-reloadable with /reload)
ln -sf "$PWD/packages/memory" ~/.pi/agent/extensions/memory
```

## Storage Layout

```
~/.pi/agent/
  MEMORY.md                  # Index: |name|description|
  memories/
    learning-style.md        # Full memory content (markdown)
    git-workflow.md
    debugging-tips.md
    ...
```

## Tools

### memory_write

Save or update a memory.

| Parameter | Type | Description |
|-----------|------|-------------|
| `name` | `string` | Kebab-case name (e.g., `learning-python`) |
| `description` | `string` | One-line description for the index |
| `content` | `string` | Full markdown content |

### memory_read

Read the full content of a specific memory.

| Parameter | Type | Description |
|-----------|------|-------------|
| `name` | `string` | Name of the memory to read |

### memory_load

Load memories into context.

| Parameter | Type | Description |
|-----------|------|-------------|
| `names` | `string[]` (optional) | Memory names to load. Omit to list index. |

## Usage

The extension works automatically after installation:

1. Every session starts with the memory index loaded — the LLM sees what's stored
2. When relevant, the LLM calls `memory_read` to pull full memory content
3. When the LLM discovers something new about you, it calls `memory_write` to save it
4. After conversations containing memory cues ("I prefer", "my workflow", etc.), you get a subtle follow-up suggesting a memory save

You can also explicitly say things like:
- "Remember that I prefer tabs over spaces"
- "Save this as a memory"
- "Load my learning preferences"

## Development

```bash
# Edit the extension
vim packages/memory/index.ts

# In a running pi session, reload
# /reload
```

## License

MIT
