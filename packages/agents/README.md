# Agents Extension

Specialized sub-agent system for the [pi coding agent](https://pi.dev). Spawns isolated `pi` processes for focused work — code search, implementation, code review, or general tasks — each with its own context window, model, and tool set.

## Features

- **Four agent types**: explore, implementor, reviewer, general-purpose
- **Model tiering**: simple tasks get a fast model, complex ones get a powerful one
- **Three modes**: single agent, parallel agents, background (fire-and-forget)
- **Background execution**: spawn agents and check results later with `get_subagent_result`
- **Steering**: send messages to running agents with `steer_subagent`
- **Interactive management**: `/agents` command for browsing, viewing, editing prompts, enabling/disabling types

## Installation

```bash
# From the monorepo root
pi install ./packages/agents

# Or symlink for development (hot-reloadable with /reload)
ln -sf "$PWD/packages/agents" ~/.pi/agent/extensions/agents
```

## Agent Types

| Type | Model | Tools | Purpose |
|------|-------|-------|---------|
| **explore** | deepseek-v4-flash | read, bash, grep, find, ls | Fast read-only code search |
| **implementor** | flash / kimi-2.7-code / glm-5.2 | (all) | Implementation with self-review |
| **reviewer** | minimax-m3 / glm-5.2 | read, bash, grep, find, ls | Code review using explorer sub-agents |
| **general-purpose** | (parent default) | (all) | Research, data, multi-step tasks |

## Tools

| Tool | Description |
|------|-------------|
| **Agent** | Spawn a sub-agent (single / parallel / background) |
| **get_subagent_result** | Check or retrieve results from a background agent |
| **steer_subagent** | Send a steering message to a running agent |

## Commands

| Command | Description |
|---------|-------------|
| `/agents` | Interactive browser — navigate types, view details, edit prompts, toggle enable/disable |
| `/agents status` | Text overview of all types, running and recent agents |
| `/agents running` | List currently running background agents |
| `/agents view <id>` | Show agent conversation and result in the widget |
| `/agents stop <id>` | Stop a running agent |
| `/agents enable <type>` | Enable a disabled agent type |
| `/agents disable <type>` | Disable an agent type |
| `/agents edit <type>` | Edit an agent's system prompt (session only) |
| `/agents prompt <type>` | View an agent's system prompt in the widget |

## Usage Examples

### Single mode
```
Use explore to find all authentication-related files
```

### Parallel mode
```
Run 2 explorers in parallel: one to find models, one to find routes
```

### Background mode
```
Start a background reviewer, then check results later
```

### Interactive management
```
/agents           — browse types, view/edit prompts
/agents running   — see what's running
```

## Architecture

```
packages/agents/
├── package.json      # pi package manifest
├── index.ts          # Extension entry — tools (Agent, get_subagent_result, steer_subagent) + /agents command
├── agents.ts         # Agent configs: explore, implementor, reviewer, general-purpose
├── runner.ts         # Spawns pi subprocesses per agent, streams JSON events
├── types.ts          # TypeScript type definitions
└── README.md
```

## License

MIT
