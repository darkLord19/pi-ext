# Goal Mode Extension

Goal-driven autonomous mode for pi. Set a goal and the agent works iteratively until complete, with automatic progress tracking, cost budgeting, turn limits, and dangerous-operation protection.

## Features

- **Auto-continue loop**: Agent is automatically continued after each turn until the goal is met
- **`check_goal` tool**: Agent calls this to report progress; extension validates and provides feedback
- **Guardrails**: Budget ($0.50 default), max turns (50), max auto-continues (30), loop detection
- **Progress widget**: TUI widget shows goal, progress, remaining tasks, blockers, and stats
- **State persistence**: Goal state survives session resume
- **Commands**: `/goal`, `/goal-status`, `/goal-cancel`

## Commands

| Command | Description |
|---------|-------------|
| `/goal "..."` | Start goal-driven autonomous mode |
| `/goal-status` | Show current goal progress and stats |
| `/goal-cancel` | Cancel the current goal |

## Tool

| Tool | Description |
|------|-------------|
| `check_goal` | Called by the agent to report progress (progress, remaining, blocked, confidence) |

## Installation

```bash
# From the monorepo root
pi install ./packages/goal-mode

# Or symlink for development
ln -sf "$PWD/packages/goal-mode" ~/.pi/agent/extensions/goal-mode
```

## Usage

1. Start a goal: `/goal "Build a user authentication system with JWT"`
2. The agent receives the goal and starts working
3. After meaningful progress, the agent calls `check_goal()`
4. The extension validates and provides feedback
5. Agent continues working — loop repeats until done or guardrail triggers
6. When the goal is complete, the agent calls `check_goal()` with `confidence=1.0`

### Guardrails

| Guardrail | Default | Behavior |
|-----------|---------|----------|
| Budget | $0.50 | Pauses goal mode when cost exceeded |
| Max turns | 50 | Pauses goal mode |
| Max auto-continues | 30 | Pauses goal mode |
| Loop detection | 3× same error | Pauses goal mode |

When a guardrail triggers, goal mode pauses. Use `/goal-cancel` to stop or start a new goal to reset limits.
