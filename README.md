# pi-ext

Monorepo of extensions for the [pi coding agent](https://pi.dev).

## Packages

| Package | Description |
|---------|-------------|
| [`agents`](./packages/agents) | Delegate tasks to specialized agents (scout, planner, reviewer, worker) with parallel, chain, and dispatch modes |
| [`goal-mode`](./packages/goal-mode) | Goal-driven autonomous mode with auto-continue loop, progress tracking, cost budgeting, and turn limits |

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

Delegate work to specialized agents running in isolated `pi` processes.

```bash
pi install ./packages/agents
```

**Modes:**
- **Single**: `{ agent: "scout", task: "..." }` — one agent, one task
- **Parallel**: `{ tasks: [{ agent, task }, ...] }` — true parallel spawning
- **Chain**: `{ chain: [{ agent, task }, ...] }` — sequential with `{previous}` placeholder
- **Dispatch**: `{ description: "..." }` — auto-picks the right agent

Agents are defined as Markdown files in `~/.pi/agent/agents/*.md`.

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
    ├── agents/               # Agent delegation extension
    │   ├── package.json      # pi package manifest
    │   ├── index.ts          # Extension entry
    │   ├── agents.ts         # Agent discovery logic
    │   ├── agents/*.md       # Sample agent definitions
    │   ├── prompts/*.md      # Workflow prompt templates
    │   └── README.md
    ├── goal-mode/            # Goal-driven autonomous mode
    │   ├── package.json
    │   ├── index.ts
    │   ├── SKILL.md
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
