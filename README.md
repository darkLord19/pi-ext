# pi-ext

Monorepo of extensions for the [pi coding agent](https://pi.dev).

## Packages

| Package | Description |
|---------|-------------|
| [`agents`](./packages/agents) | Specialized sub-agents — explore (code search), implementor (implementation), reviewer (code review), and general-purpose — with model tiering, parallel spawning, and background execution |
| [`goal-mode`](./packages/goal-mode) | Goal-driven autonomous mode with auto-continue loop, progress tracking, cost budgeting, and turn limits |
| [`memory`](./packages/memory) | Persistent memory for learning style, preferences, and workflows — remembers across sessions with `memory_read`, `memory_write`, and `memory_load` tools |

## Quick Install

```bash
# Install from source
git clone https://github.com/darkLord19/pi-ext.git
cd pi-ext

# Install individual packages
pi install ./packages/agents
pi install ./packages/goal-mode

# Or symlink for development (hot-reloadable with /reload)
ln -sf "$PWD/packages/agents" ~/.pi/agent/extensions/agents
ln -sf "$PWD/packages/goal-mode" ~/.pi/agent/extensions/goal-mode
```

## Package Details

### agents

Specialized sub-agents spawned in isolated `pi` processes, each with its own context window, model, and tool set.

```bash
pi install ./packages/agents
```

**Agent types:**
- **explore** — Fast read-only code search (deepseek-v4-flash)
- **implementor** — Task implementation with model tiering (flash → kimi-2.7-code → glm-5.2) and mandatory self-review
- **reviewer** — Code review using explorer sub-agents per dimension (minimax-m3, falls back to glm-5.2 for complex tasks)
- **general-purpose** — Full-capability agent for research, data, multi-step tasks

**Modes:**
- **Single**: `{ agent, task }` — one agent, one task
- **Parallel**: `{ tasks: [{ agent, task }, ...] }` — true parallel spawning
- **Background**: `{ agent, task, run_in_background: true }` — fire-and-forget with `get_subagent_result`

**Commands:** `/agents` (interactive browser), `/agents status`, `/agents running`, `/agents view <id>`, `/agents stop <id>`, `/agents enable/disable/edit <type>`, `/agents prompt <type>`

### goal-mode

Autonomous goal execution. Set a goal and the agent works until complete.

```bash
pi install ./packages/goal-mode
```

**Commands:** `/goal "..."`, `/goal-status`, `/goal-cancel`
**Guardrails:** Budget ($0.50), max turns (50), loop detection

## Architecture

```
pi-ext/
├── package.json              # Workspace root (npm workspaces)
├── README.md                 # This file
├── INSTALL.md               # Detailed installation guide
└── packages/
    ├── agents/               # Sub-agent system extension
    │   ├── package.json      # pi package manifest
    │   ├── index.ts          # Extension entry (tools + commands)
    │   ├── agents.ts         # Agent configs (explore, implementor, reviewer, general-purpose)
    │   ├── runner.ts         # Agent process execution (pi subprocess spawning)
    │   ├── types.ts          # TypeScript type definitions
    │   └── README.md
    ├── goal-mode/            # Goal-driven autonomous mode
    │   ├── package.json
    │   ├── index.ts
    │   ├── SKILL.md
    │   └── README.md
    ├── memory/               # Persistent memory extension
    │   ├── package.json
    │   ├── index.ts
    │   └── README.md
    └── ...                   # More extensions welcome
```

## Development

Each package is a standalone pi package installable with `pi install`. They can also be symlinked into `~/.pi/agent/extensions/` for hot-reloadable development.

```bash
# Link all packages for development
for pkg in packages/*/; do
  name=$(basename "$pkg")
  ln -sf "$PWD/$pkg" ~/.pi/agent/extensions/"$name"
done

# After editing, reload in pi
# /reload
```

## License

MIT
