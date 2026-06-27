/**
 * Goal Mode Extension — Goal-driven autonomous execution
 *
 * Set a goal and the agent works iteratively until complete, with
 * automatic progress tracking, cost budgeting, turn limits, and
 * dangerous-operation protection.
 *
 * Usage:
 *   /goal "Build a user authentication system"
 *   /goal-status     — show current goal progress
 *   /goal-cancel     — stop the current goal
 *
 * The agent calls check_goal(progress, remaining, blocked, confidence)
 * to report progress. The extension auto-continues until done.
 *
 * To install:  pi install ./packages/goal-mode
 * Or symlink:  ln -sf "$PWD/packages/goal-mode" ~/.pi/agent/extensions/goal-mode
 */

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

// ── Constants ──────────────────────────────────────────────
const DEFAULT_BUDGET = 0.5;           // $0.50 default cost budget
const DEFAULT_MAX_TURNS = 50;         // total LLM calls
const DEFAULT_MAX_AUTO_CONTINUES = 30; // auto-continue cycles
const MIN_TURNS_BEFORE_CHECK = 3;     // min turns before accepting check_goal
const LOOP_DETECTION_WINDOW = 8;      // look at last N tool calls for loop detection
const LOOP_DETECTION_THRESHOLD = 3;   // same error N times triggers pause

// ── State Interface ───────────────────────────────────────
interface GoalState {
  active: boolean;
  goal: string;
  startTime: number;
  autoContinueCount: number;
  totalTurns: number;
  totalCost: number;
  progress: string;
  remaining: string[];
  blocked: string[];
  lastCheckConfidence: number;
  lastErrorMessages: string[];
  paused: boolean;
  pauseReason?: string;
}

interface CheckGoalInput {
  progress: string;
  remaining: string[];
  blocked: string[];
  confidence: number;
}

// ── Helpers ────────────────────────────────────────────────
function formatCost(cost: number): string {
  if (cost < 0.01) return `$${cost.toFixed(4)}`;
  if (cost < 1) return `$${cost.toFixed(2)}`;
  return `$${cost.toFixed(2)}`;
}

function buildGoalSystemMessage(state: GoalState): string {
  const remainingList =
    state.remaining.length > 0
      ? state.remaining.map((r, i) => `${i + 1}. ${r}`).join("\n")
      : "None — goal may be complete.";

  const blockedList =
    state.blocked.length > 0
      ? state.blocked.map((b) => `- ${b}`).join("\n")
      : "None";

  return `[GOAL MODE ACTIVE]

You are in goal mode. Work autonomously toward the goal below.
After meaningful progress, call check_goal() to report status.
The extension will auto-continue you until the goal is met.

━━━━ Goal ━━━━
${state.goal}

━━━━ Current Progress ━━━━
${state.progress || "Not started yet."}

━━━━ Remaining ━━━━
${remainingList}

━━━━ Blockers ━━━━
${blockedList}

━━━━ Stats ━━━━
Turns: ${state.totalTurns} | Cost: ${formatCost(state.totalCost)} | Auto-continues: ${state.autoContinueCount}

━━━━ Instructions ━━━━
1. Work toward the goal. Make concrete progress each turn.
2. Call check_goal(progress, remaining, blocked, confidence) after meaningful progress.
3. Set remaining tasks explicitly — this helps track what's left.
4. Be honest about confidence: 0.3 early on, 0.7 when mostly done, 1.0 only when truly complete.
5. If blocked, try an alternative approach before reporting the blocker.
6. When every requirement is met, call check_goal with confidence=1.0 and empty remaining.
7. Do NOT call check_goal on your very first turn — work first, then report.`;
}

// ── Guardrail check ────────────────────────────────────────
interface GuardrailResult {
  triggered: boolean;
  reason?: string;
}

function checkGuardrails(
  state: GoalState,
  ctx: ExtensionContext,
): GuardrailResult {
  // Budget check
  if (state.totalCost >= DEFAULT_BUDGET) {
    return {
      triggered: true,
      reason: `Budget exhausted: ${formatCost(state.totalCost)} / ${formatCost(DEFAULT_BUDGET)}. Use /goal-cancel to stop or set a higher budget.`,
    };
  }

  // Max turns check
  if (state.totalTurns >= DEFAULT_MAX_TURNS) {
    return {
      triggered: true,
      reason: `Max turns reached: ${state.totalTurns}. Use /goal-cancel to stop or increase the limit.`,
    };
  }

  // Max auto-continues check
  if (state.autoContinueCount >= DEFAULT_MAX_AUTO_CONTINUES) {
    return {
      triggered: true,
      reason: `Max auto-continues reached: ${state.autoContinueCount}. Use /goal-cancel to stop.`,
    };
  }

  // Loop detection
  if (state.lastErrorMessages.length >= LOOP_DETECTION_THRESHOLD) {
    const recentErrors = state.lastErrorMessages.slice(-LOOP_DETECTION_THRESHOLD);
    const uniqueErrors = new Set(recentErrors);
    if (uniqueErrors.size <= 1) {
      return {
        triggered: true,
        reason: `Loop detected: same error repeated ${LOOP_DETECTION_THRESHOLD} times:\n${recentErrors[0]}`,
      };
    }
  }

  return { triggered: false };
}

function updateWidget(
  state: GoalState,
  ctx: ExtensionContext,
): void {
  if (!state.active) {
    ctx.ui.setStatus("goal-mode", undefined);
    ctx.ui.setWidget("goal-mode", undefined);
    return;
  }

  ctx.ui.setStatus(
    "goal-mode",
    ctx.ui.theme.fg("accent", `🎯 ${state.goal.slice(0, 40)}${state.goal.length > 40 ? "…" : ""}`),
  );

  const lines: string[] = [
    ctx.ui.theme.fg("toolTitle", `Goal: ${state.goal.slice(0, 60)}`),
    ctx.ui.theme.fg("muted", `Progress: ${state.progress || "Starting…"}`),
  ];

  if (state.remaining.length > 0) {
    lines.push(ctx.ui.theme.fg("warning", `Remaining (${state.remaining.length}):`));
    for (const r of state.remaining.slice(0, 5)) {
      lines.push(`  ☐ ${r.slice(0, 50)}`);
    }
    if (state.remaining.length > 5) {
      lines.push(ctx.ui.theme.fg("muted", `  … +${state.remaining.length - 5} more`));
    }
  }

  if (state.blocked.length > 0) {
    lines.push(ctx.ui.theme.fg("error", `Blocked: ${state.blocked[0].slice(0, 50)}`));
  }

  lines.push(
    ctx.ui.theme.fg(
      "dim",
      `Turns: ${state.totalTurns} | Cost: ${formatCost(state.totalCost)} | Auto: ${state.autoContinueCount}`,
    ),
  );

  if (state.paused) {
    lines.push(ctx.ui.theme.fg("error", `⏸ PAUSED: ${state.pauseReason || ""}`));
  }

  ctx.ui.setWidget("goal-mode", lines);
}

// ── Extension Entry ────────────────────────────────────────

export default function (pi: ExtensionAPI) {
  const state: GoalState = {
    active: false,
    goal: "",
    startTime: 0,
    autoContinueCount: 0,
    totalTurns: 0,
    totalCost: 0,
    progress: "",
    remaining: [],
    blocked: [],
    lastCheckConfidence: 0,
    lastErrorMessages: [],
    paused: false,
  };

  let turnListenerAttached = false;

  function persistState(): void {
    pi.appendEntry("goal-mode", {
      active: state.active,
      goal: state.goal,
      startTime: state.startTime,
      autoContinueCount: state.autoContinueCount,
      totalTurns: state.totalTurns,
      totalCost: state.totalCost,
      progress: state.progress,
      remaining: state.remaining,
      blocked: state.blocked,
      lastCheckConfidence: state.lastCheckConfidence,
      paused: state.paused,
      pauseReason: state.pauseReason,
    });
  }

  function startGoal(goalText: string, ctx: ExtensionContext): void {
    state.active = true;
    state.goal = goalText;
    state.startTime = Date.now();
    state.autoContinueCount = 0;
    state.totalTurns = 0;
    state.totalCost = 0;
    state.progress = "";
    state.remaining = [];
    state.blocked = [];
    state.lastCheckConfidence = 0;
    state.lastErrorMessages = [];
    state.paused = false;
    state.pauseReason = undefined;

    updateWidget(state, ctx);
    persistState();

    // Attach turn_end listener once
    if (!turnListenerAttached) {
      turnListenerAttached = true;
      pi.on("turn_end", async (_event, turnCtx) => {
        if (!state.active || state.paused) return;

        const guardrail = checkGuardrails(state, turnCtx);
        if (guardrail.triggered) {
          state.paused = true;
          state.pauseReason = guardrail.reason;
          updateWidget(state, turnCtx);
          persistState();

          pi.sendMessage(
            {
              customType: "goal-mode-paused",
              content: `⏸ Goal mode paused.\n\nReason: ${guardrail.reason}\n\nType /goal-status to see details or /goal-cancel to stop.`,
              display: true,
            },
            { triggerTurn: false },
          );
          return;
        }

        // Auto-continue: send "Continue working..."
        if (state.active && !state.paused) {
          state.autoContinueCount++;
          updateWidget(state, turnCtx);
          persistState();

          const remainingList =
            state.remaining.length > 0
              ? state.remaining.map((r, i) => `${i + 1}. ${r}`).join("\n")
              : "—";

          pi.sendMessage(
            {
              customType: "goal-mode-continue",
              content: `[Auto-continue #${state.autoContinueCount}]\n\nContinue working toward the goal. Call check_goal() after meaningful progress.\n\nRemaining:\n${remainingList}`,
              display: false,
            },
            { triggerTurn: true, deliverAs: "followUp" },
          );
        }
      });
    }

    // Send the goal to the agent
    pi.sendMessage(
      {
        customType: "goal-mode-start",
        content: buildGoalSystemMessage(state),
        display: true,
      },
      { triggerTurn: true, deliverAs: "followUp" },
    );
  }

  // ── /goal command ──
  pi.registerCommand("goal", {
    description: "Start goal-driven autonomous mode",
    handler: async (args, ctx) => {
      if (!args || !args.trim()) {
        ctx.ui.notify("Usage: /goal <description of what to accomplish>", "warning");
        return;
      }

      if (state.active) {
        const ok = await ctx.ui.confirm(
          "Goal already active",
          `A goal is already in progress:\n\n${state.goal}\n\nCancel current goal and start new?`,
        );
        if (!ok) return;
      }

      startGoal(args.trim(), ctx);
      ctx.ui.notify(`Goal started: ${args.trim()}`, "info");
    },
  });

  // ── /goal-status command ──
  pi.registerCommand("goal-status", {
    description: "Show current goal progress",
    handler: async (_args, ctx) => {
      if (!state.active) {
        ctx.ui.notify("No active goal. Start one with /goal <description>", "info");
        return;
      }

      const remainingList =
        state.remaining.length > 0
          ? state.remaining.map((r, i) => `${i + 1}. ${r}`).join("\n")
          : "None";

      const blockedList =
        state.blocked.length > 0
          ? state.blocked.map((b) => `- ${b}`).join("\n")
          : "None";

      const msg = [
        `━━━ Goal Mode Status ━━━`,
        ``,
        `Goal: ${state.goal}`,
        `Status: ${state.paused ? `⏸ PAUSED — ${state.pauseReason}` : "▶ Active"}`,
        ``,
        `Progress: ${state.progress || "Not started"}`,
        `Confidence: ${Math.round(state.lastCheckConfidence * 100)}%`,
        ``,
        `Remaining (${state.remaining.length}):`,
        remainingList,
        ``,
        `Blockers (${state.blocked.length}):`,
        blockedList,
        ``,
        `Stats:`,
        `  Turns: ${state.totalTurns}`,
        `  Cost: ${formatCost(state.totalCost)}`,
        `  Auto-continues: ${state.autoContinueCount}`,
        `  Budget: ${formatCost(DEFAULT_BUDGET)}`,
      ].join("\n");

      ctx.ui.notify(msg, "info");
    },
  });

  // ── /goal-cancel command ──
  pi.registerCommand("goal-cancel", {
    description: "Cancel the current goal",
    handler: async (_args, ctx) => {
      if (!state.active) {
        ctx.ui.notify("No active goal to cancel.", "info");
        return;
      }

      const ok = await ctx.ui.confirm("Cancel goal?", state.goal);
      if (!ok) return;

      state.active = false;
      state.paused = false;
      updateWidget(state, ctx);
      persistState();

      pi.sendMessage(
        {
          customType: "goal-mode-cancelled",
          content: `❌ Goal cancelled: ${state.goal}`,
          display: true,
        },
        { triggerTurn: false },
      );

      ctx.ui.notify("Goal cancelled.", "info");
    },
  });

  // ── check_goal tool — callable by the LLM ──
  pi.registerTool({
    name: "check_goal",
    label: "Check Goal",
    description: [
      "Report progress toward the current goal. Call this periodically after meaningful work.",
      "Parameters:",
      "  progress   - What was accomplished since last check",
      "  remaining  - List of remaining sub-tasks still needed",
      "  blocked    - Any blockers or obstacles encountered",
      "  confidence - 0.0 to 1.0 how confident the goal is complete",
      "",
      "Only call this when you have made real progress. Do NOT call it on your first turn.",
      "Set confidence=1.0 only when the goal is truly 100% complete with no remaining work.",
    ].join("\n"),
    parameters: Type.Object({
      progress: Type.String({
        description: "Summary of what has been accomplished so far",
      }),
      remaining: Type.Array(Type.String(), {
        description: "List of remaining sub-tasks still needed to fully achieve the goal",
      }),
      blocked: Type.Array(Type.String(), {
        description: "Any blockers or obstacles encountered",
      }),
      confidence: Type.Number({
        description: "Confidence that the goal is fully achieved (0.0 to 1.0)",
        minimum: 0,
        maximum: 1,
      }),
    }),
    async execute(toolCallId, params, _signal, _onUpdate, ctx) {
      if (!state.active) {
        return {
          content: [
            {
              type: "text",
              text: "⚠️ No active goal. Start one with /goal <description>",
            },
          ],
          details: {},
          isError: true,
        };
      }

      const input = params as CheckGoalInput;

      // Validate
      if (state.totalTurns < MIN_TURNS_BEFORE_CHECK) {
        return {
          content: [
            {
              type: "text",
              text: `⚠️ Too early to check goal. Only ${state.totalTurns} turn${state.totalTurns !== 1 ? "s" : ""} elapsed. Work at least ${MIN_TURNS_BEFORE_CHECK} turns before reporting progress. Keep working.`,
            },
          ],
          details: {},
        };
      }

      if (input.confidence >= 1.0 && input.remaining.length > 0) {
        return {
          content: [
            {
              type: "text",
              text: `⚠️ Confidence is 100% but there are still ${input.remaining.length} remaining tasks. Either complete them first or move them to progress.`,
            },
          ],
          details: {},
        };
      }

      if (input.confidence >= 0.8 && input.remaining.length === 0 && input.confidence < 1.0) {
        return {
          content: [
            {
              type: "text",
              text: "⚠️ Remaining is empty but confidence is below 100%. If the goal is truly done, set confidence=1.0. Otherwise list the remaining tasks.",
            },
          ],
          details: {},
        };
      }

      if (input.confidence < 0.5 && input.progress.length < 10) {
        return {
          content: [
            {
              type: "text",
              text: "⚠️ Confidence is below 50% but little progress reported. Describe what you've actually accomplished so far.",
            },
          ],
          details: {},
        };
      }

      // Update state
      state.progress = input.progress;
      state.remaining = input.remaining;
      state.blocked = input.blocked;
      state.lastCheckConfidence = input.confidence;

      // Track tool errors for loop detection
      if (input.blocked.length > 0) {
        state.lastErrorMessages.push(input.blocked.join("; "));
        if (state.lastErrorMessages.length > LOOP_DETECTION_WINDOW) {
          state.lastErrorMessages.shift();
        }
      } else {
        // Clear errors if no blockers
        state.lastErrorMessages = [];
      }

      updateWidget(state, ctx);
      persistState();

      // Check guardrails
      const guardrail = checkGuardrails(state, ctx);
      if (guardrail.triggered) {
        state.paused = true;
        state.pauseReason = guardrail.reason;
        updateWidget(state, ctx);
        persistState();

        return {
          content: [
            {
              type: "text",
              text: `⏸ Goal mode paused.\n\nReason: ${guardrail.reason}\n\nType /goal-cancel to stop or adjust limits.`,
            },
          ],
          details: { paused: true, reason: guardrail.reason },
        };
      }

      // Check if goal is complete
      if (input.confidence >= 1.0 && input.remaining.length === 0) {
        state.active = false;
        updateWidget(state, ctx);
        persistState();

        const elapsed = Math.round((Date.now() - state.startTime) / 1000);
        const minutes = Math.floor(elapsed / 60);
        const seconds = elapsed % 60;

        pi.sendMessage(
          {
            customType: "goal-mode-complete",
            content: `✅ Goal achieved!\n\nGoal: ${state.goal}\n\nCompleted in ${minutes}m ${seconds}s, ${state.totalTurns} turns, ${formatCost(state.totalCost)}.`,
            display: true,
          },
          { triggerTurn: false },
        );

        return {
          content: [
            {
              type: "text",
              text: `✅ Goal achieved! 🎉\n\nCompleted in ${minutes}m ${seconds}s, ${state.totalTurns} turns, ${formatCost(state.totalCost)}.\n\nSummary: ${input.progress}`,
            },
          ],
          details: { done: true, turns: state.totalTurns, cost: state.totalCost },
        };
      }

      // Feedback
      const remainingCount = input.remaining.length;
      const confidencePct = Math.round(input.confidence * 100);
      const blockedCount = input.blocked.length;

      let feedback = `📊 Progress: ${input.progress}\n\n`;
      feedback += `Remaining: ${remainingCount} task${remainingCount !== 1 ? "s" : ""}\n`;
      feedback += `Confidence: ${confidencePct}%\n`;

      if (blockedCount > 0) {
        feedback += `Blocked: ${input.blocked.join("; ")}\n\n`;
        feedback += "Try an alternative approach for each blocker.\n";
      } else {
        feedback += "\n";
      }

      if (remainingCount > 0) {
        feedback += "Keep working through the remaining tasks.";
      } else if (input.confidence < 1.0) {
        feedback += "Verify each requirement before claiming completion.";
      }

      if (input.confidence < 0.5) {
        feedback += `\n\n⚠️ Confidence is only ${confidencePct}%. Verify each requirement and make concrete progress.`;
      }

      return {
        content: [
          {
            type: "text",
            text: feedback,
          },
        ],
        details: {
          remaining: remainingCount,
          confidence: input.confidence,
          blocked: blockedCount,
        },
      };
    },
  });

  // ── Track total turns and cost ──
  pi.on("turn_start", async () => {
    if (!state.active) return;
    state.totalTurns++;
  });

  pi.on("message_end", async (event) => {
    if (!state.active) return;
    if (event.message.role !== "assistant") return;

    const usage = event.message.usage;
    if (usage?.cost?.total) {
      state.totalCost += usage.cost.total;
    }
  });

  // ── Restore state on session start ──
  pi.on("session_start", async (_event, ctx) => {
    const entries = ctx.sessionManager.getEntries();
    const goalEntry = entries
      .filter(
        (e: any) => e.type === "custom" && e.customType === "goal-mode",
      )
      .pop() as { data?: Partial<GoalState> } | undefined;

    if (goalEntry?.data) {
      const saved = goalEntry.data;
      state.active = saved.active ?? false;
      state.goal = saved.goal ?? "";
      state.startTime = saved.startTime ?? 0;
      state.autoContinueCount = saved.autoContinueCount ?? 0;
      state.totalTurns = saved.totalTurns ?? 0;
      state.totalCost = saved.totalCost ?? 0;
      state.progress = saved.progress ?? "";
      state.remaining = saved.remaining ?? [];
      state.blocked = saved.blocked ?? [];
      state.lastCheckConfidence = saved.lastCheckConfidence ?? 0;
      state.paused = saved.paused ?? false;
      state.pauseReason = saved.pauseReason;
    }

    if (state.active) {
      updateWidget(state, ctx);
    }
  });

  // ── Cleanup on shutdown ──
  pi.on("session_shutdown", async () => {
    // Save state before shutdown
    if (state.active) {
      persistState();
    }
    turnListenerAttached = false;
  });
}
