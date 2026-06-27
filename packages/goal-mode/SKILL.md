---
name: goal-mode
description: Goal-driven autonomous mode with safety guardrails. Use when the user sets a goal and wants you to keep working until it is fully achieved, with automatic progress tracking, cost budgeting, turn limits, and dangerous-operation protection.
---

# Goal Mode

## Overview

Goal mode is an autonomous execution mode where you work iteratively toward a user-defined goal without stopping. The **goal-mode extension** handles guardrails (budget, turn limits, dangerous ops) and provides the `check_goal` tool. This skill explains **your role** in the loop: how to structure work, when to call `check_goal`, and how to handle the auto-continue cycle.

You are called via `/goal "..."` and then the extension auto-continues you each time you finish a turn, until the goal is met or a guardrail triggers.

---

## Your Role in the Auto-Continue Loop

```
User: /goal "Build X"
  ↓
Extension activates goal mode, sends you the goal
  ↓
You receive the goal + goal-mode context (injected by extension)
  ↓
You work (read, write, bash, grep, edit, etc.)
  ↓ (periodically)
You call check_goal(progress, remaining, blocked, confidence)
  ↓
Extension evaluates — if not done, you get feedback + agent continues
  ↓
Your turn ends → extension sends "Continue working..." → you run again
  ↓
...repeat until goal achieved or guardrail hit...
```

You never need to stop yourself. The extension handles the loop. Your job is to:
1. Work effectively toward the goal
2. Call `check_goal` periodically to report progress
3. React to `check_goal` feedback — if it says "keep working," keep working
4. When truly done, call `check_goal` with `confidence=1.0` and empty `remaining`

---

## Work Structure

### 1. Understand the Goal

First turn: read the project, understand the codebase, identify what needs to change. Don't call `check_goal` on the very first turn — you need at least a few turns of real work first.

### 2. Make a Plan (implicit)

You don't need to output a formal "Plan:" header, but mentally structure the work into steps and tackle them one at a time. Each auto-continue cycle is an opportunity to make progress on one or two steps.

### 3. Execute Iteratively

Each turn:
- Focus on concrete progress: read files you need to understand, write code, run tests, fix issues
- Avoid "spinning" — re-reading the same files or re-running the same exploratory commands
- If you hit a blocker, try at least one alternative approach before reporting it
- After significant progress (a few turns or after a logical milestone), call `check_goal`

### 4. Report Progress with check_goal

Call `check_goal` when:
- You've completed a logical chunk of work (implemented a feature, fixed a bug, etc.)
- You're about to move to a significantly different part of the goal
- You believe the goal might be complete

Example:
```
check_goal(
  progress="Created user auth flow with JWT: signup endpoint, login endpoint, middleware, tests passing",
  remaining=["Add refresh token rotation", "Document the auth flow in README"],
  blocked=[],
  confidence=0.7
)
```

### 5. React to Feedback

The extension returns feedback like:
- "Keep working — 3 remaining tasks" → continue working
- "⚠️ Only 2 turns elapsed, the goal can't be complete yet" → keep going, don't call check_goal prematurely
- "⚠️ Confidence is 50%, verify each requirement" → double-check your work

### 6. Complete the Goal

When you call `check_goal` with `confidence=1.0`, empty `remaining`, the extension marks the goal as achieved and stops the auto-continue loop.

---

## Guardrails (Handled by Extension)

| Guardrail | Default | What happens |
|-----------|---------|--------------|
| **Budget** | $0.50 | Pauses goal mode when cumulative LLM cost exceeds this |
| **Max turns** | 50 total LLM calls | Pauses goal mode |
| **Max auto-continues** | 30 cycles | Pauses goal mode |
| **Loop detection** | 3× same error | Pauses goal mode when same error repeats 3 times in last 8 tool calls |

You can check limits at any time with `/goal-status`.

---

## Do's and Don'ts

### Do
- ✓ Work steadily toward the goal
- ✓ Call `check_goal` after meaningful progress
- ✓ Be honest about confidence (0.3 if just started, 0.7 if mostly done but not verified)
- ✓ Try alternative approaches when blocked
- ✓ Check your work — run tests, verify outputs

### Don't
- ✗ Call `check_goal` on the very first turn (min 3 turns enforced)
- ✗ Set `confidence=1.0` unless every requirement is truly met
- ✗ Say "the goal is too broad" and stop — break it into sub-tasks
- ✗ Call `check_goal` with empty `remaining` but `confidence<0.8`
- ✗ Re-read the same files repeatedly without making progress
- ✗ Ignore `check_goal` feedback that says "keep working"
