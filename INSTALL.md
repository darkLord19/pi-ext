# Installation Guide

This guide covers how to install the pi-ext packages and use them with the [pi coding agent](https://pi.dev).

## Prerequisites

- [pi coding agent](https://pi.dev) installed (v0.80+)
- Git

## Method 1: Install from Source (pi install)

Clone the repository and install packages directly:

```bash
# Clone
git clone https://github.com/darkLord19/pi-ext.git
cd pi-ext

# Install agents extension
pi install ./packages/agents

# Install goal-mode extension
pi install ./packages/goal-mode
```

`pi install` adds the package to your user settings (`~/.pi/agent/settings.json`) and makes it available globally.

To list installed packages:

```bash
pi list
```

To remove a package:

```bash
pi remove ./packages/agents
pi remove ./packages/goal-mode
```

## Method 2: Symlink for Development

Symlink packages into the auto-discovery directory for hot-reloadable development:

```bash
# Link all packages
for pkg in packages/*/; do
  name=$(basename "$pkg")
  ln -sfn "$PWD/$pkg" ~/.pi/agent/extensions/"$name"
done

# Or link individually
ln -sfn "$PWD/packages/agents" ~/.pi/agent/extensions/agents
ln -sfn "$PWD/packages/goal-mode" ~/.pi/agent/extensions/goal-mode
```

After editing package code, reload in pi:

```
/reload
```

## Method 3: Project-local Install

Install packages for a specific project only:

```bash
cd my-project
pi install -l ./path/to/pi-ext/packages/agents
pi install -l ./path/to/pi-ext/packages/goal-mode
```

This adds the packages to `.pi/settings.json` in your project. They load only after the project is trusted.

## Verifying Installation

Start pi and check that the extensions are loaded:

```bash
pi
```

You should see:
- For **agents**: The `agents` tool is available. Try `/agent list` to see available agents.
- For **goal-mode**: The `check_goal` tool and `/goal` command are available.

## Setting Up Sample Agents

The agents extension includes sample agent definitions. To use them:

```bash
# Create the agents directory if it doesn't exist
mkdir -p ~/.pi/agent/agents

# Symlink the sample agents
ln -sf "$PWD/packages/agents/agents/scout.md" ~/.pi/agent/agents/scout.md
ln -sf "$PWD/packages/agents/agents/planner.md" ~/.pi/agent/agents/planner.md
ln -sf "$PWD/packages/agents/agents/reviewer.md" ~/.pi/agent/agents/reviewer.md
ln -sf "$PWD/packages/agents/agents/worker.md" ~/.pi/agent/agents/worker.md
```

Or copy them:

```bash
cp packages/agents/agents/*.md ~/.pi/agent/agents/
```

## Setting Up Workflow Prompts

The agents extension includes workflow prompt templates:

```bash
mkdir -p ~/.pi/agent/prompts
cp packages/agents/prompts/*.md ~/.pi/agent/prompts/
```

Then use them in pi:

```
/implement add Redis caching to the session store
/scout-and-plan refactor auth to support OAuth
/implement-and-review add input validation to API endpoints
```

## Updating

```bash
# Pull latest changes
cd pi-ext && git pull

# Reinstall if using pi install
pi install ./packages/agents
pi install ./packages/goal-mode

# Or if using symlinks, just reload
# /reload
```

## Troubleshooting

### Extensions not loading

Make sure the packages are in your settings:

```bash
pi list
```

If using symlinks, verify the symlink target exists:

```bash
ls -la ~/.pi/agent/extensions/
```

### Agent not found

Agents are discovered from `~/.pi/agent/agents/*.md`. Make sure the agent files are there:

```bash
ls ~/.pi/agent/agents/
```

Reload with `/reload` after adding agents.

### Goal mode not working

The `check_goal` tool needs to be active. Check active tools:

```
What tools are available?
```
