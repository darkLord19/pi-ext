# Agents Extension

Delegate tasks to specialized agents running in isolated `pi` processes. Each agent gets its own context window, model, and tool set.

## Features

- **Isolated context**: Each agent runs in a separate `pi` process
- **True parallel spawning**: All parallel tasks run simultaneously with no artificial concurrency limit
- **Dispatch mode**: Auto-picks the right agent (scout/planner/reviewer/worker) based on your task description
- **Streaming output**: See progress and tool calls in real-time
- **Three modes**: Single, Parallel, Chain (with `{previous}` placeholder)
- **Usage tracking**: Shows turns, tokens, cost, and context per agent
- **Abort support**: Ctrl+C propagates to kill agent processes
- **Custom TUI rendering**: Collapsed/expanded views with Markdown output

## Tool Modes

| Mode | Parameter | Description |
|------|-----------|-------------|
| **Single** | `{ agent, task }` | One agent, one task |
| **Parallel** | `{ tasks: [...] }` | Multiple agents run simultaneously |
| **Chain** | `{ chain: [...] }` | Sequential with `{previous}` placeholder |
| **Dispatch** | `{ description }` | Auto-picks the best agent |

## Usage

### Single mode
```
Use scout to find all authentication code
```

### Dispatch mode (auto-pick agent)
```
Explore the codebase for database models
```

### Parallel mode
```
Run 2 scouts in parallel: one to find models, one to find providers
```

### Chain mode
```
Use a chain: first have scout find the read tool, then have planner suggest improvements
```

## Sample Agents

| Agent | Purpose | Model | Tools |
|-------|---------|-------|-------|
| `scout` | Fast codebase recon | Haiku | read, grep, find, ls, bash |
| `planner` | Implementation plans | Sonnet | read, grep, find, ls |
| `reviewer` | Code review | Sonnet | read, grep, find, ls, bash |
| `worker` | General-purpose | Sonnet | (all default) |

## Workflow Prompts

| Prompt | Flow |
|--------|------|
| `/implement <query>` | scout → planner → worker |
| `/scout-and-plan <query>` | scout → planner |
| `/implement-and-review <query>` | worker → reviewer → worker |

## Custom Agents

Define your own agents as Markdown files with YAML frontmatter:

```markdown
---
name: my-agent
description: What this agent does
tools: read, grep, find, ls
model: claude-haiku-4-5
---

System prompt for the agent goes here.
```

**Location:** `~/.pi/agent/agents/*.md` (user-level) or `.pi/agents/*.md` (project-level)

## Installation

```bash
# From the monorepo root
pi install ./packages/agents

# Or symlink for development
ln -sf "$PWD/packages/agents" ~/.pi/agent/extensions/agents
```

## Security

Project-local agents (`.pi/agents/*.md`) are repo-controlled prompts. The extension prompts for confirmation before running them. Set `confirmProjectAgents: false` to disable.
