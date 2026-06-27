/**
 * pi Sub-agent Extension
 *
 * Custom sub-agent system for pi. Provides four agent types with model tiering
 * and three spawn/control tools.
 *
 * Agent types:
 *   - explore:          Fast read-only code search (deepseek-v4-flash)
 *   - implementor:      Task implementation with model tiering and self-review
 *   - reviewer:         Code review using explorer sub-agents per dimension (minimax-m3)
 *   - general-purpose:  All-purpose agent for research, data manipulation, etc.
 *
 * Tools:
 *   - Agent              — Spawn a subagent (single / parallel / background)
 *   - get_subagent_result — Check or retrieve background agent results
 *   - steer_subagent     — Send a steering message to a running agent
 *
 * Commands:
 *   /agents               — Interactive agent type selector (navigate, select, view/edit/toggle)
 *   /agents status        — Text overview
 *   /agents running       — List running background agents
 *   /agents view <id>     — View an agent's conversation in the widget
 *   /agents stop <id>     — Stop a running agent
 *   /agents enable <type> — Enable an agent type
 *   /agents disable <type> — Disable an agent type
 *   /agents edit <type>   — Edit an agent's system prompt
 *   /agents prompt <type> — View an agent's system prompt
 *   /agents back          — Clear agent widget
 */

import { Text } from '@earendil-works/pi-tui'
import { type ExtensionAPI } from '@earendil-works/pi-coding-agent'
import { StringEnum } from '@earendil-works/pi-ai'
import { Type } from 'typebox'
import type { AgentRecord, ComplexityLevel, AgentTypeName } from './types.ts'
import { AGENT_CONFIGS, getAgentConfig, formatAgentList } from './agents.ts'
import {
  runSingleAgent,
  mapWithConcurrencyLimit,
  truncateOutput,
  isFailedResult,
  getResultOutput,
} from './runner.ts'

const MAX_PARALLEL_TASKS = 8

// ===== Module-level state =====
const backgroundAgents = new Map<string, AgentRecord>()
const disabledAgentTypes = new Set<string>()
let uiRef: {
  setStatus: (key: string, text: string) => void
  setWidget: (key: string, lines: string[]) => void
  notify: (msg: string, type: 'info' | 'error' | 'warn') => void
} | null = null

let nextId = 1
function generateId(type: string): string {
  return `${type}#${nextId++}`
}

// ===== UI sync helpers =====
function getStatusLine(): string {
  const running = Array.from(backgroundAgents.values()).filter(
    (r) => r.status === 'running',
  )
  if (running.length === 0) return ''
  const ids = running.map((r) => r.id).join(', ')
  return `agents: ${running.length} running [${ids}]`
}

function getWidgetLines(): string[] {
  const lines: string[] = []
  const agents = Array.from(backgroundAgents.values())

  // Running agents first
  const running = agents.filter((r) => r.status === 'running')
  const recent = agents
    .filter((r) => r.status !== 'running')
    .sort((a, b) => (b.completedAt ?? 0) - (a.completedAt ?? 0))
    .slice(0, 3)

  if (running.length > 0) {
    lines.push('── Running ──')
    for (const r of running) {
      const elapsed = Math.round((Date.now() - r.startedAt) / 1000)
      lines.push(`  ⏳ ${r.id} — ${r.description} — ${elapsed}s`)
    }
  }

  if (recent.length > 0) {
    lines.push('── Recent ──')
    for (const r of recent) {
      const icon =
        r.status === 'completed'
          ? '✓'
          : r.status === 'error'
            ? '✗'
            : '⚡'
      lines.push(`  ${icon} ${r.id} — ${r.description}`)
    }
  }

  if (running.length === 0) return []

  lines.push('')
  lines.push('/agents attach <id> to watch')

  return lines
}

function syncAgentStatus() {
  if (!uiRef) return
  const status = getStatusLine()
  const widget = getWidgetLines()
  if (status) {
    uiRef.setStatus('agents', status)
  } else {
    uiRef.setStatus('agents', '')
  }
  if (widget.length > 0) {
    uiRef.setWidget('agents', widget)
  } else {
    uiRef.setWidget('agents', [])
  }
}

function formatTokens(count: number): string {
  if (count < 1000) return String(count)
  if (count < 10000) return `${(count / 1000).toFixed(1)}k`
  if (count < 1000000) return `${Math.round(count / 1000)}k`
  return `${(count / 1000000).toFixed(1)}M`
}

function formatUsageStats(usage: {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  cost: number
  turns: number
}): string {
  const parts: string[] = []
  if (usage.turns) parts.push(`${usage.turns} turn${usage.turns > 1 ? 's' : ''}`)
  if (usage.input) parts.push(`↑${formatTokens(usage.input)}`)
  if (usage.output) parts.push(`↓${formatTokens(usage.output)}`)
  if (usage.cost) parts.push(`$${usage.cost.toFixed(4)}`)
  return parts.join(' ')
}

function formatToolCall(
  toolName: string,
  args: Record<string, unknown>,
  themeFg: (color: any, text: string) => string,
): string {
  switch (toolName) {
    case 'bash': {
      const command = (args.command as string) || '...'
      const preview = command.length > 60 ? `${command.slice(0, 60)}...` : command
      return themeFg('muted', '$ ') + themeFg('toolOutput', preview)
    }
    case 'read': {
      const filePath = (args.path || args.file_path || '...') as string
      const offset = args.offset as number | undefined
      const limit = args.limit as number | undefined
      let text = themeFg('accent', filePath)
      if (offset !== undefined || limit !== undefined) {
        const startLine = offset ?? 1
        const endLine = limit !== undefined ? startLine + limit - 1 : ''
        text += themeFg('warning', `:${startLine}${endLine ? `-${endLine}` : ''}`)
      }
      return themeFg('muted', 'read ') + text
    }
    case 'write': {
      const filePath = (args.path || args.file_path || '...') as string
      const content = (args.content || '') as string
      const lines = content.split('\n').length
      let text = themeFg('muted', 'write ') + themeFg('accent', filePath)
      if (lines > 1) text += themeFg('dim', ` (${lines} lines)`)
      return text
    }
    case 'edit': {
      const filePath = (args.path || args.file_path || '...') as string
      return themeFg('muted', 'edit ') + themeFg('accent', filePath)
    }
    case 'grep': {
      const pattern = (args.pattern || '') as string
      return themeFg('muted', 'grep ') + themeFg('accent', `/${pattern}/`)
    }
    case 'find': {
      const pattern = (args.pattern || '*') as string
      return themeFg('muted', 'find ') + themeFg('accent', pattern)
    }
    default: {
      const argsStr = JSON.stringify(args)
      const preview = argsStr.length > 50 ? `${argsStr.slice(0, 50)}...` : argsStr
      return themeFg('accent', toolName) + themeFg('dim', ` ${preview}`)
    }
  }
}

type DisplayItem =
  | { type: 'text'; text: string }
  | { type: 'toolCall'; name: string; args: Record<string, any> }

function getDisplayItems(messages: any[]): DisplayItem[] {
  const items: DisplayItem[] = []
  for (const msg of messages) {
    if (msg.role === 'assistant') {
      for (const part of msg.content) {
        if (part.type === 'text') items.push({ type: 'text', text: part.text })
        else if (part.type === 'toolCall')
          items.push({ type: 'toolCall', name: part.name, args: part.arguments })
      }
    }
  }
  return items
}

// ===== Agent background spawn helper =====
function spawnBackgroundAgent(
  cwd: string,
  agentName: AgentTypeName,
  task: string,
  options: {
    complexity?: ComplexityLevel
    model?: string
    maxTurns?: number
    signal?: AbortSignal
  } = {},
): string {
  const config = getAgentConfig(agentName)
  const id = generateId(agentName)

  const record: AgentRecord = {
    id,
    type: agentName,
    description: config?.displayName ?? agentName,
    task,
    status: 'running',
    startedAt: Date.now(),
    messages: [],
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, turns: 0 },
    toolUses: 0,
    turnCount: 0,
    model: options.model || config?.model,
  }
  backgroundAgents.set(id, record)
  syncAgentStatus()

  runSingleAgent(cwd, agentName, task, {
    complexity: options.complexity,
    model: options.model,
    maxTurns: options.maxTurns,
    signal: options.signal,
    onUpdate: (updated) => {
      backgroundAgents.set(id, { ...updated })
    },
  })
    .then((result) => {
      backgroundAgents.set(id, result)
      syncAgentStatus()
    })
    .catch((err) => {
      backgroundAgents.set(id, {
        ...record,
        status: 'error',
        error: err.message,
        completedAt: Date.now(),
      })
      syncAgentStatus()
    })

  return id
}

// ===== Agent Type Schema =====
const AgentTypeSchema = StringEnum(
  ['explore', 'implementor', 'reviewer', 'general-purpose'] as const,
  {
    description: `Agent type to spawn. Types:\n${formatAgentList()}`,
  },
)

const ComplexitySchema = StringEnum(
  ['simple', 'medium', 'complex'] as const,
  {
    description:
      'Task complexity for model selection (Implementor/Reviewer). simple=flash, medium=pro/kimi, complex=glm-5.2',
  },
)

const TaskItem = Type.Object({
  agent: AgentTypeSchema,
  task: Type.String({ description: 'Task to delegate to the agent' }),
  complexity: Type.Optional(ComplexitySchema),
  cwd: Type.Optional(Type.String({ description: 'Working directory' })),
})

const AgentParams = Type.Object({
  agent: Type.Optional(AgentTypeSchema),
  task: Type.Optional(Type.String({ description: 'Task to delegate (for single mode)' })),
  tasks: Type.Optional(
    Type.Array(TaskItem, {
      description: 'Array of {agent, task} for parallel execution',
    }),
  ),
  complexity: Type.Optional(ComplexitySchema),
  run_in_background: Type.Optional(
    Type.Boolean({
      description: 'Run in background (returns agent ID for later retrieval)',
      default: false,
    }),
  ),
  model: Type.Optional(
    Type.String({ description: 'Override model (e.g. opencode-go/deepseek-v4-pro)' }),
  ),
  max_turns: Type.Optional(
    Type.Number({ description: 'Maximum turns before agent stops' }),
  ),
  cwd: Type.Optional(Type.String({ description: 'Working directory for the agent' })),
})

// ===== Agent names description =====
function getAgentNamesDesc(): string {
  return Object.keys(AGENT_CONFIGS).join(', ')
}

// ===== Main Extension =====
export default function (pi: ExtensionAPI) {
  // Store UI reference from any command/tool handler for background updates
  function captureUi(ctx: any) {
    if (ctx?.ui) uiRef = ctx.ui
  }

  // ===== Agent argument completions =====
  const AGENT_SUBCOMMANDS = ['status', 'running', 'view', 'attach', 'stop', 'enable', 'disable', 'edit', 'prompt', 'back'] as const

  function getAgentIdCompletions(prefix: string): { value: string; label: string }[] | null {
    const items = Array.from(backgroundAgents.values()).map((r) => ({
      value: r.id,
      label: `${r.id} — ${r.description} (${r.status})`,
    }))
    const filtered = items.filter((i) => i.value.startsWith(prefix))
    return filtered.length > 0 ? filtered : null
  }

  function getAgentTypeCompletions(prefix: string): { value: string; label: string }[] | null {
    const items = Object.entries(AGENT_CONFIGS).map(([name, cfg]) => ({
      value: name,
      label: `${name} — ${cfg.description.slice(0, 60)}`,
    }))
    const filtered = items.filter((i) => i.value.toLowerCase().startsWith(prefix.toLowerCase()))
    return filtered.length > 0 ? filtered : null
  }

  // ===== Command: /agents =====
  pi.registerCommand('agents', {
    description: 'Manage subagents: list, view, enable/disable, edit prompts, stop, or show status.',
    getArgumentCompletions: (prefix: string) => {
      // Provide sub-command completion
      const subPrefix = prefix.split(/\s+/)[0]
      const subItems = AGENT_SUBCOMMANDS.filter((c) => c.startsWith(subPrefix)).map((c) => ({
        value: c,
        label: c,
      }))
      if (subItems.length > 0 && !AGENT_SUBCOMMANDS.includes(subPrefix as any)) {
        return subItems
      }

      // After sub-command, provide type/ID completions
      const parts = prefix.split(/\s+/)
      if (parts.length === 1 && AGENT_SUBCOMMANDS.includes(parts[0] as any)) {
        return undefined // generic
      }
      const cmd = parts[0]
      const argPrefix = parts.slice(1).join(' ') || ''
      if (cmd === 'view' || cmd === 'attach' || cmd === 'stop') {
        return getAgentIdCompletions(argPrefix) ?? undefined
      }
      if (['enable', 'disable', 'edit', 'prompt'].includes(cmd)) {
        return getAgentTypeCompletions(argPrefix) ?? undefined
      }
      return undefined
    },
    handler: async (args, ctx) => {
      captureUi(ctx)
      const parts = (args || '').trim().split(/\s+/)
      const sub = parts[0]?.toLowerCase() || ''
      const arg = parts.slice(1).join(' ')

      switch (sub) {
        // ===== /agents (no args) — interactive agent type selector =====
        case '': {
          const typeNames = Object.keys(AGENT_CONFIGS) as AgentTypeName[]

          // Helper to build agent details text for popup
          const buildDetailText = (name: AgentTypeName): string => {
            const c = AGENT_CONFIGS[name]
            if (!c) return ''
            const modelInfo = c.modelForComplexity
              ? `simple→${c.modelForComplexity.simple?.split('/').pop()}, medium→${c.modelForComplexity.medium?.split('/').pop()}, complex→${c.modelForComplexity.complex?.split('/').pop()}`
              : c.model
                ? c.model.split('/').pop()
                : '(parent default)'
            const running = Array.from(backgroundAgents.values()).filter(
              (r) => r.type === name && r.status === 'running',
            )
            const lines = [
              `=== ${name} ===`,
              `Model: ${modelInfo}`,
              `Status: ${disabledAgentTypes.has(name) ? 'Disabled' : 'Enabled'}`,
              `Prompt: ${c.systemPrompt.split('\n').length} lines`,
              '',
              `Description: ${c.description}`,
              '',
            ]
            if (running.length > 0) {
              lines.push(`--- Running Instances (${running.length}) ---`)
              for (const r of running) {
                const elapsed = Math.round((Date.now() - r.startedAt) / 1000)
                lines.push(`  ${r.id} — ${elapsed}s — ${r.task.slice(0, 100)}`)
              }
              lines.push('')
              lines.push('Use /agents attach <id> to watch an agent\'s output')
            } else {
              lines.push('(no running instances)')
            }
            return lines.join('\n')
          }

          // Outer loop: agent type list
          while (true) {
            // --- Level 1: Agent type list ---
            const choices = typeNames.map((name) => {
              const cfg = AGENT_CONFIGS[name]
              const disabled = disabledAgentTypes.has(name)
              const modelInfo = cfg.modelForComplexity
                ? `[simple→${cfg.modelForComplexity.simple?.split('/').pop()}]`
                : cfg.model
                  ? `[${cfg.model.split('/').pop()}]`
                  : ''
              const running = Array.from(backgroundAgents.values()).filter(
                (r) => r.type === name && r.status === 'running',
              ).length
              const badge = running > 0 ? ` (${running} running)` : ''
              return `${disabled ? '🔴' : '🟢'} ${name} ${modelInfo}${badge} — ${cfg.description.slice(0, 75)}`
            })

            const selected = await ctx.ui.select('Select agent type (ESC to exit):', choices)
            if (!selected) break // ESC → exit interactive mode

            const selectedName = typeNames.find((name) =>
              selected.startsWith(`🟢 ${name}`) || selected.startsWith(`🔴 ${name}`),
            )
            if (!selectedName) continue

            const cfg = AGENT_CONFIGS[selectedName]
            if (!cfg) continue

            // Inner loop: action menu for this agent
            while (true) {
              const disabled = disabledAgentTypes.has(selectedName)
              const runningCount = Array.from(backgroundAgents.values()).filter(
                (r) => r.type === selectedName && r.status === 'running',
              ).length

              const actionLabels: Record<string, string> = {}
              actionLabels.view = `View ${selectedName} details`
              if (runningCount > 0) {
                actionLabels.attach = `Attach to running ${selectedName} agent`
              }
              actionLabels.toggle = `${disabled ? 'Enable' : 'Disable'} ${selectedName}`
              actionLabels.edit = `Edit ${selectedName} system prompt`
              actionLabels.prompt = `View ${selectedName} system prompt`
              actionLabels.back = 'Back to agent list'

              const actionChosen = await ctx.ui.select(
                `Agent: ${selectedName} — choose action (ESC to go back):`,
                Object.values(actionLabels),
              )
              if (!actionChosen) break // ESC → back to agent list

              const actionKey =
                Object.entries(actionLabels).find(
                  ([, label]) => label === actionChosen,
                )?.[0] || 'back'

              if (actionKey === 'back') break // Back → agent list

              // --- View (popup via editor) ---
              if (actionKey === 'view') {
                const text = buildDetailText(selectedName)
                await ctx.ui.editor(`View: ${selectedName}`, text)
                // user pressed ESC or saved (no-op)
                continue
              }

              // --- Attach to running agent (popup via editor) ---
              if (actionKey === 'attach') {
                const running = Array.from(backgroundAgents.values()).filter(
                  (r) => r.type === selectedName && r.status === 'running',
                )
                if (running.length === 1) {
                  const r = running[0]
                  const elapsed = Math.round((Date.now() - r.startedAt) / 1000)
                  const lines = [
                    `=== ${r.id} ===`,
                    `Type: ${r.description} (${r.type})`,
                    `Status: running (${elapsed}s)`,
                    `Task: ${r.task}`,
                    r.model ? `Model: ${r.model}` : '',
                    `Turns: ${r.turnCount}, Tools: ${r.toolUses}`,
                    '',
                    '--- Latest Output ---',
                    r.result || '(waiting for output...)',
                    '',
                    '--- Messages ---',
                    ...r.messages.slice(-10).flatMap((m: any) => {
                      if (m.role === 'assistant') {
                        return ['', ...(m.content || []).map((p: any) => p.text || '').filter(Boolean)]
                      }
                      return []
                    }),
                  ]
                  await ctx.ui.editor(`Agent: ${r.id}`, lines.filter(Boolean).join('\n'))
                } else {
                  // Multiple running — let user pick
                  const ids = running.map((r) => {
                    const el = Math.round((Date.now() - r.startedAt) / 1000)
                    return { value: r.id, label: `${r.id} — ${el}s — ${r.task.slice(0, 60)}` }
                  })
                  const picked = await ctx.ui.select('Select running agent:', ids.map(i => i.label))
                  if (picked) {
                    const r = running.find((a) =>
                      picked.startsWith(a.id),
                    )
                    if (r) {
                      const elapsed2 = Math.round((Date.now() - r.startedAt) / 1000)
                      const lines = [
                        `=== ${r.id} ===`,
                        `Type: ${r.description} (${r.type})`,
                        `Status: running (${elapsed2}s)`,
                        `Task: ${r.task}`,
                        r.model ? `Model: ${r.model}` : '',
                        `Turns: ${r.turnCount}, Tools: ${r.toolUses}`,
                        '',
                        '--- Latest Output ---',
                        r.result || '(waiting for output...)',
                        '',
                        '--- Messages ---',
                        ...r.messages.slice(-10).flatMap((m: any) => {
                          if (m.role === 'assistant') {
                            return ['', ...(m.content || []).map((p: any) => p.text || '').filter(Boolean)]
                          }
                          return []
                        }),
                      ]
                      await ctx.ui.editor(`Agent: ${r.id}`, lines.filter(Boolean).join('\n'))
                    }
                  }
                }
                continue
              }

              // --- Toggle enable/disable ---
              if (actionKey === 'toggle') {
                if (disabledAgentTypes.has(selectedName)) {
                  disabledAgentTypes.delete(selectedName)
                  ctx.ui.notify(`✅ ${selectedName} enabled`, 'info')
                } else {
                  disabledAgentTypes.add(selectedName)
                  ctx.ui.notify(`🔴 ${selectedName} disabled`, 'info')
                }
                syncAgentStatus()
                continue
              }

              // --- View prompt (popup via editor) ---
              if (actionKey === 'prompt') {
                await ctx.ui.editor(
                  `System prompt: ${selectedName}`,
                  cfg.systemPrompt,
                )
                continue
              }

              // --- Edit prompt ---
              if (actionKey === 'edit') {
                const currentPrompt = cfg.systemPrompt
                const newPrompt = await ctx.ui.editor(
                  `Edit system prompt for ${selectedName}:`,
                  currentPrompt,
                )
                if (
                  newPrompt !== null &&
                  newPrompt !== undefined &&
                  newPrompt !== currentPrompt
                ) {
                  ;(AGENT_CONFIGS[selectedName] as any).systemPrompt = newPrompt
                  ctx.ui.notify(`✅ ${selectedName} prompt updated (session only)`, 'info')
                } else if (newPrompt !== null) {
                  ctx.ui.notify('No changes made', 'info')
                }
                continue
              }

              continue
            }
            // End inner loop — back to agent list
          }
          // End outer loop — exited interactive mode
          syncAgentStatus()
          ctx.ui.notify('Exited agent browser', 'info')
          return
        }

        // ===== /agents running — list running agents =====
        case 'running': {
          const running = Array.from(backgroundAgents.values()).filter(
            (r) => r.status === 'running',
          )
          if (running.length === 0) {
            ctx.ui.notify('No running agents', 'info')
            ctx.ui.setWidget('agents', ['No running agents.'])
            return
          }

          const lines: string[] = ['── Running Agents ──', '']
          for (const r of running) {
            const elapsed = Math.round((Date.now() - r.startedAt) / 1000)
            lines.push(`  ${r.id}`)
            lines.push(`    type: ${r.description} (${r.type})`)
            lines.push(`    elapsed: ${elapsed}s`)
            lines.push(`    task: ${r.task.slice(0, 120)}`)
            lines.push('')
          }
          lines.push('Use /agents view <id> to see conversation')
          lines.push('Use /agents stop <id> to stop an agent')
          ctx.ui.setWidget('agents', lines)
          ctx.ui.notify(
            `${running.length} agent${running.length > 1 ? 's' : ''} running`,
            'info',
          )
          return
        }

        // ===== /agents attach <id> — open agent output in editor popup =====
        case 'attach': {
          if (!arg) {
            ctx.ui.notify('Usage: /agents attach <agent-id>', 'error')
            return
          }
          const record = backgroundAgents.get(arg.trim())
          if (!record) {
            ctx.ui.notify(`No agent found: "${arg.trim()}"`, 'error')
            return
          }
          const elapsed = Math.round((Date.now() - record.startedAt) / 1000)
          const statusLabel = record.status === 'running' ? `running (${elapsed}s)` : record.status
          const lines = [
            `=== ${record.id} ===`,
            `Type: ${record.description} (${record.type})`,
            `Status: ${statusLabel}`,
            `Task: ${record.task}`,
            record.model ? `Model: ${record.model}` : '',
            `Turns: ${record.turnCount}, Tools: ${record.toolUses}`,
            formatUsageStats(record.usage) ? `Usage: ${formatUsageStats(record.usage)}` : '',
            '',
            '--- Latest Output ---',
            record.result || '(no output yet)',
            '',
            '--- Messages ---',
            ...record.messages.slice(-15).flatMap((m: any) => {
              if (m.role === 'assistant') {
                return ['', ...(m.content || []).map((p: any) => p.text || '').filter(Boolean)]
              }
              return []
            }),
            '',
            record.status === 'completed' && record.result ? '--- Full Result ---' : '',
            record.status === 'completed' && record.result ? record.result : '',
            record.error ? `--- Error ---\n${record.error}` : '',
          ].filter(Boolean)

          await ctx.ui.editor(`Agent: ${record.id}`, lines.join('\n'))
          return
        }

        // ===== /agents view <id> — show agent conversation =====
        case 'view': {
          if (!arg) {
            ctx.ui.notify('Usage: /agents view <agent-id>', 'error')
            return
          }
          const record = backgroundAgents.get(arg.trim())
          if (!record) {
            ctx.ui.notify(`No agent found: "${arg.trim()}"`, 'error')
            return
          }

          const lines: string[] = [
            `── Agent: ${record.id} ──`,
            `Type: ${record.description} (${record.type})`,
            `Status: ${record.status}`,
            `Task: ${record.task}`,
            record.model ? `Model: ${record.model}` : '',
            `Turns: ${record.turnCount}, Tools: ${record.toolUses}`,
            record.completedAt
              ? `Duration: ${record.completedAt - record.startedAt}ms`
              : `Elapsed: ${Math.round((Date.now() - record.startedAt) / 1000)}s`,
            formatUsageStats(record.usage) ? `Usage: ${formatUsageStats(record.usage)}` : '',
            '',
          ].filter(Boolean)

          if (record.messages.length > 0) {
            lines.push('── Conversation ──')
            lines.push('')
            for (const msg of record.messages.slice(-20)) {
              if (msg.role === 'assistant') {
                for (const part of msg.content) {
                  if (part.type === 'text' && part.text) {
                    lines.push(
                      ...part.text.split('\n').slice(0, 15).map((l: string) => `  ${l}`),
                    )
                  }
                }
              }
            }
          }

          if (record.result) {
            lines.push('')
            lines.push('── Result ──')
            lines.push(
              ...record.result.split('\n').slice(0, 20).map((l: string) => `  ${l}`),
            )
          }

          if (record.error) {
            lines.push('')
            lines.push('── Error ──')
            lines.push(`  ${record.error}`)
          }

          ctx.ui.setWidget('agents', lines)
          ctx.ui.notify(`Viewing agent: ${record.id}`, 'info')

          // Show navigation hint
          lines.push('')
          lines.push('Use /agents back to return to main view')
          return
        }

        // ===== /agents stop <id> =====
        case 'stop': {
          if (!arg) {
            ctx.ui.notify('Usage: /agents stop <agent-id>', 'error')
            return
          }
          const record = backgroundAgents.get(arg.trim())
          if (!record) {
            ctx.ui.notify(`No agent found: "${arg.trim()}"`, 'error')
            return
          }
          if (record.status !== 'running') {
            ctx.ui.notify(`Agent "${arg.trim()}" is not running`, 'error')
            return
          }

          // Kill the process
          if (record.process && !record.process.killed) {
            try {
              record.process.kill('SIGTERM')
              setTimeout(() => {
                if (record.process && !record.process.killed) record.process.kill('SIGKILL')
              }, 3000)
            } catch {
              // ignore
            }
          }
          record.status = 'aborted'
          record.completedAt = Date.now()
          syncAgentStatus()
          ctx.ui.notify(`Agent ${arg.trim()} stopped`, 'warn')
          return
        }

        // ===== /agents enable <type> =====
        case 'enable': {
          if (!arg) {
            ctx.ui.notify(`Usage: /agents enable <type>\nTypes: ${getAgentNamesDesc()}`, 'error')
            return
          }
          const type = arg.trim()
          if (!AGENT_CONFIGS[type as AgentTypeName]) {
            ctx.ui.notify(`Unknown agent type: "${type}". Types: ${getAgentNamesDesc()}`, 'error')
            return
          }
          if (disabledAgentTypes.has(type)) {
            disabledAgentTypes.delete(type)
            syncAgentStatus()
            ctx.ui.notify(`✅ ${type} enabled`, 'info')
          } else {
            ctx.ui.notify(`${type} is already enabled`, 'info')
          }
          return
        }

        // ===== /agents disable <type> =====
        case 'disable': {
          if (!arg) {
            ctx.ui.notify(`Usage: /agents disable <type>\nTypes: ${getAgentNamesDesc()}`, 'error')
            return
          }
          const type = arg.trim()
          if (!AGENT_CONFIGS[type as AgentTypeName]) {
            ctx.ui.notify(`Unknown agent type: "${type}". Types: ${getAgentNamesDesc()}`, 'error')
            return
          }
          disabledAgentTypes.add(type)
          syncAgentStatus()
          ctx.ui.notify(`🔴 ${type} disabled`, 'warn')
          return
        }

        // ===== /agents edit <type> — edit system prompt =====
        case 'edit': {
          if (!arg) {
            ctx.ui.notify(`Usage: /agents edit <type>\nTypes: ${getAgentNamesDesc()}`, 'error')
            return
          }
          const type = arg.trim() as AgentTypeName
          if (!AGENT_CONFIGS[type]) {
            ctx.ui.notify(`Unknown agent type: "${arg.trim()}". Types: ${getAgentNamesDesc()}`, 'error')
            return
          }
          const cfg = AGENT_CONFIGS[type]
          const currentPrompt = cfg.systemPrompt
          const newPrompt = await ctx.ui.editor(
            `Edit system prompt for ${type}:`,
            currentPrompt,
          )
          if (newPrompt !== null && newPrompt !== undefined && newPrompt !== currentPrompt) {
            ;(AGENT_CONFIGS[type] as any).systemPrompt = newPrompt
            ctx.ui.notify(`✅ ${type} prompt updated (session only)`, 'info')
            syncAgentStatus()
          } else if (newPrompt !== null) {
            ctx.ui.notify('No changes made', 'info')
          }
          return
        }

        // ===== /agents prompt <type> — show prompt =====
        case 'prompt': {
          if (!arg) {
            ctx.ui.notify(`Usage: /agents prompt <type>\nTypes: ${getAgentNamesDesc()}`, 'error')
            return
          }
          const type = arg.trim() as AgentTypeName
          const cfg = AGENT_CONFIGS[type]
          if (!cfg) {
            ctx.ui.notify(`Unknown agent type: "${arg.trim()}". Types: ${getAgentNamesDesc()}`, 'error')
            return
          }
          const preview = cfg.systemPrompt.split('\n').slice(0, 30)
          ctx.ui.setWidget('agents', [
            `── ${type} System Prompt ──`,
            '',
            ...preview,
            preview.length < cfg.systemPrompt.split('\n').length ? '... (truncated)' : '',
          ].filter(Boolean))
          ctx.ui.notify(`${type} prompt shown in widget`, 'info')
          return
        }

        // ===== /agents back — return to main view =====
        case 'back': {
          syncAgentStatus()
          ctx.ui.notify('Back to main view', 'info')
          return
        }

        // ===== /agents <unknown> — show status + help =====
        default:
        case 'status': {
          const now = Date.now()
          const lines: string[] = [
            '━━━ Agent Types ━━━',
            '',
          ]

          for (const [name, config] of Object.entries(AGENT_CONFIGS)) {
            const disabled = disabledAgentTypes.has(name)
            const modelInfo = config.modelForComplexity
              ? `models: simple→${config.modelForComplexity.simple?.split('/').pop()}, medium→${config.modelForComplexity.medium?.split('/').pop()}, complex→${config.modelForComplexity.complex?.split('/').pop()}`
              : config.model
                ? `model: ${config.model.split('/').pop()}`
                : 'model: (parent default)'
            lines.push(`  ${disabled ? '🔴' : '🟢'} ${name}`)
            lines.push(`    ${modelInfo}`)
            lines.push(`    ${config.description.slice(0, 120)}...`)
            lines.push('')
          }

          // Show running background agents
          const running = Array.from(backgroundAgents.values()).filter(
            (r) => r.status === 'running',
          )
          if (running.length > 0) {
            lines.push('━━━ Running Background Agents ━━━')
            lines.push('')
            for (const r of running) {
              const elapsed = now - r.startedAt
              lines.push(
                `  ⏳ ${r.id} — ${r.description} (${r.type}) — ${Math.round(elapsed / 1000)}s elapsed`,
              )
              lines.push(`    task: ${r.task.slice(0, 100)}`)
              lines.push('')
            }
          } else {
            lines.push('━━━ Running Background Agents ━━━')
            lines.push('  (none)')
            lines.push('')
          }

          // Recent completed agents
          const recent = Array.from(backgroundAgents.values())
            .filter((r) => r.status !== 'running')
            .sort((a, b) => (b.completedAt ?? 0) - (a.completedAt ?? 0))
            .slice(0, 5)

          if (recent.length > 0) {
            lines.push('━━━ Recent Agents ━━━')
            lines.push('')
            for (const r of recent) {
              const statusIcon =
                r.status === 'completed'
                  ? '✓'
                  : r.status === 'error'
                    ? '✗'
                    : '⚡'
              lines.push(
                `  ${statusIcon} ${r.id} — ${r.description} (${r.type}) — ${r.status}`,
              )
            }
            lines.push('')
          }

          lines.push('━━━ Sub-commands ━━━')
          lines.push('  /agents              — Interactive type browser (navigate, select, view/edit/toggle)')
          lines.push('  /agents status       — Text overview')
          lines.push('  /agents running      — Show running agents')
          lines.push('  /agents view <id>    — View agent conversation')
          lines.push('  /agents stop <id>    — Stop a running agent')
          lines.push('  /agents enable  <type> — Enable agent type')
          lines.push('  /agents disable <type> — Disable agent type')
          lines.push('  /agents edit   <type> — Edit agent system prompt')
          lines.push('  /agents prompt <type> — View agent system prompt')
          lines.push('  /agents back    — Clear agent widget')

          ctx.ui.setWidget('agents', lines.slice(0, 16))
          ctx.ui.notify(
            `Agents: ${Object.keys(AGENT_CONFIGS).length} types, ${running.length} running, ${disabledAgentTypes.size} disabled`,
            'info',
          )
          return
        }
      }
    },
  })

  // ===== Tool: Agent =====
  pi.registerTool({
    name: 'Agent',
    label: 'Agent',
    description: [
      'Spawn a specialized sub-agent with an isolated context window.',
      'Agent types: explore (code search), implementor (code changes), reviewer (code review), general-purpose (research/data).',
      'Supports single mode (agent + task), parallel mode (tasks array), and background execution.',
      'The reviewer uses explorer sub-agents internally for each review dimension.',
      `Available types:\n${formatAgentList()}`,
    ].join('\n'),
    parameters: AgentParams,

    async execute(_toolCallId, params, signal, onUpdate, ctx) {
      captureUi(ctx)

      const hasSingle = Boolean(params.agent && params.task)
      const hasTasks = (params.tasks?.length ?? 0) > 0
      const modeCount = Number(hasSingle) + Number(hasTasks)

      if (modeCount !== 1) {
        return {
          content: [
            {
              type: 'text',
              text: 'Provide exactly one mode: either agent+task (single) or tasks[] (parallel).',
            },
          ],
        }
      }

      if (hasTasks && params.tasks!.length > MAX_PARALLEL_TASKS) {
        return {
          content: [
            {
              type: 'text',
              text: `Too many parallel tasks (${params.tasks!.length}). Max is ${MAX_PARALLEL_TASKS}.`,
            },
          ],
        }
      }

      const runInBackground = params.run_in_background ?? false

      // Check disabled types
      if (params.agent && disabledAgentTypes.has(params.agent)) {
        return {
          content: [
            {
              type: 'text',
              text: `Agent type "${params.agent}" is disabled. Use /agents enable ${params.agent} to re-enable.`,
            },
          ],
          isError: true,
        }
      }

      // Single mode
      if (params.agent && params.task) {
        const agentName = params.agent as AgentTypeName
        const config = getAgentConfig(agentName)
        if (!config) {
          return {
            content: [{ type: 'text', text: `Unknown agent type: "${agentName}". Available: ${formatAgentList()}` }],
          }
        }

        if (runInBackground) {
          const id = spawnBackgroundAgent(ctx.cwd, agentName, params.task, {
            complexity: params.complexity as ComplexityLevel | undefined,
            model: params.model,
            maxTurns: params.max_turns,
            signal,
          })

          return {
            content: [
              {
                type: 'text',
                text: `Agent "${agentName}" started in background (ID: ${id}). Use get_subagent_result to check status.`,
              },
            ],
            details: {
              agentId: id,
              type: agentName,
              status: 'running',
            },
          }
        }

        // Foreground single agent
        const result = await runSingleAgent(ctx.cwd, agentName, params.task, {
          complexity: params.complexity as ComplexityLevel | undefined,
          model: params.model,
          maxTurns: params.max_turns,
          signal,
          onUpdate: (record) => {
            if (onUpdate) {
              onUpdate({
                content: [{ type: 'text', text: record.result || '(running...)' }],
                details: { agentId: record.id, type: record.type, status: record.status },
              })
            }
          },
        })

        const isError = isFailedResult(result)
        const output = getResultOutput(result)

        return {
          content: [{ type: 'text', text: isError ? `Agent failed: ${output}` : output }],
          details: {
            agentId: result.id,
            type: result.type,
            status: result.status,
            model: result.model,
            turns: result.turnCount,
            toolUses: result.toolUses,
            usage: result.usage,
          },
          isError,
        }
      }

      // Parallel mode
      if (params.tasks && params.tasks.length > 0) {
        // Check disabled types
        for (const t of params.tasks) {
          if (disabledAgentTypes.has(t.agent)) {
            return {
              content: [
                {
                  type: 'text',
                  text: `Agent type "${t.agent}" is disabled. Use /agents enable ${t.agent} to re-enable.`,
                },
              ],
              isError: true,
            }
          }
        }

        if (runInBackground) {
          const ids: string[] = []
          for (const t of params.tasks) {
            const id = spawnBackgroundAgent(
              t.cwd || ctx.cwd,
              t.agent as AgentTypeName,
              t.task,
              {
                complexity: t.complexity as ComplexityLevel | undefined,
                model: params.model,
                signal,
              },
            )
            ids.push(id)
          }

          return {
            content: [
              {
                type: 'text',
                text: `Started ${ids.length} background agents. IDs: ${ids.join(', ')}. Use get_subagent_result to check status.`,
              },
            ],
            details: { agentIds: ids },
          }
        }

        // Foreground parallel
        const allResults: AgentRecord[] = new Array(params.tasks.length)

        const emitUpdate = () => {
          if (onUpdate) {
            const done = allResults.filter((r) => r && r.status !== 'running').length
            const total = params.tasks!.length
            onUpdate({
              content: [{ type: 'text', text: `Parallel: ${done}/${total} done...` }],
              details: { parallel: true, done, total },
            })
          }
        }

        const results = await mapWithConcurrencyLimit(
          params.tasks,
          4,
          async (t, index) => {
            const result = await runSingleAgent(
              t.cwd || ctx.cwd,
              t.agent as AgentTypeName,
              t.task,
              {
                complexity: t.complexity as ComplexityLevel | undefined,
                model: params.model,
                signal,
                onUpdate: (record) => {
                  allResults[index] = record
                  emitUpdate()
                },
              },
            )
            allResults[index] = result
            emitUpdate()
            return result
          },
        )

        const successCount = results.filter((r) => !isFailedResult(r)).length
        const summaries = results.map((r, i) => {
          const output = truncateOutput(getResultOutput(r))
          const status = isFailedResult(r) ? `failed` : 'completed'
          return `### [${params.tasks![i].agent}] ${status}\n\n${output}`
        })

        return {
          content: [
            {
              type: 'text',
              text: `Parallel: ${successCount}/${results.length} succeeded\n\n${summaries.join('\n\n---\n\n')}`,
            },
          ],
          details: {
            parallel: true,
            results: results.map((r) => ({
              agentId: r.id,
              type: r.type,
              status: r.status,
              turns: r.turnCount,
              usage: r.usage,
            })),
          },
        }
      }

      return {
        content: [{ type: 'text', text: 'Invalid parameters. Provide agent+task or tasks[].' }],
      }
    },

    renderCall(args: any, theme: any) {
      const text =
        theme.fg('toolTitle', theme.bold('Agent ')) +
        (args.tasks
          ? theme.fg('accent', `parallel (${args.tasks.length} tasks)`)
          : args.run_in_background
            ? theme.fg('warning', `${args.agent || 'agent'} (background)`)
            : theme.fg('accent', args.agent || 'agent'))

      return new Text(text, 0, 0)
    },

    renderResult(result: any, { expanded }: any, theme: any) {
      const text = result.content[0]
      if (!text) return new Text('(no output)', 0, 0)

      return new Text(text.type === 'text' ? text.text : '(no output)', 0, 0)
    },
  })

  // ===== Tool: get_subagent_result =====
  pi.registerTool({
    name: 'get_subagent_result',
    label: 'Get Subagent Result',
    description:
      'Check the status and retrieve results from a background sub-agent started with Agent(run_in_background=true). Optionally wait for completion.',
    parameters: Type.Object({
      agent_id: Type.String({ description: 'Agent ID returned by Agent tool' }),
      wait: Type.Optional(
        Type.Boolean({
          description: 'If true, wait for the agent to complete before returning',
          default: false,
        }),
      ),
      verbose: Type.Optional(
        Type.Boolean({
          description: 'If true, include full message history',
          default: false,
        }),
      ),
    }),

    async execute(_toolCallId, params) {
      const { agent_id, wait, verbose } = params
      const record = backgroundAgents.get(agent_id)

      if (!record) {
        return {
          content: [{ type: 'text', text: `No agent found with ID: "${agent_id}"` }],
          isError: true,
        }
      }

      if (wait && record.status === 'running') {
        await new Promise<void>((resolve) => {
          const check = setInterval(() => {
            const current = backgroundAgents.get(agent_id)
            if (current && current.status !== 'running') {
              clearInterval(check)
              resolve()
            }
          }, 500)
          setTimeout(() => {
            clearInterval(check)
            resolve()
          }, 5 * 60 * 1000)
        })
        const updated = backgroundAgents.get(agent_id)
        if (updated) {
          return buildAgentResult(updated, verbose ?? false)
        }
        return {
          content: [{ type: 'text', text: `Agent "${agent_id}" not found after wait.` }],
          isError: true,
        }
      }

      return buildAgentResult(record, verbose ?? false)
    },
  })

  function buildAgentResult(record: AgentRecord, verbose: boolean) {
    const statusIcon =
      record.status === 'completed'
        ? '✓'
        : record.status === 'error'
          ? '✗'
          : record.status === 'aborted'
            ? '⚡'
            : '⏳'

    const lines: string[] = [
      `Agent: ${record.description} (${record.type})`,
      `Status: ${statusIcon} ${record.status}`,
      `Task: ${record.task}`,
    ]

    if (record.model) lines.push(`Model: ${record.model}`)
    if (record.turnCount > 0) lines.push(`Turns: ${record.turnCount}`)
    if (record.toolUses > 0) lines.push(`Tool uses: ${record.toolUses}`)

    const usageStr = formatUsageStats(record.usage)
    if (usageStr) lines.push(`Usage: ${usageStr}`)

    if (record.completedAt) {
      const duration = record.completedAt - record.startedAt
      lines.push(`Duration: ${duration}ms`)
    }

    if (record.status === 'completed' && record.result) {
      lines.push('')
      lines.push('--- Result ---')
      lines.push(verbose ? record.result : record.result.slice(0, 2000))
    }

    if (record.status === 'error' && record.error) {
      lines.push('')
      lines.push('--- Error ---')
      lines.push(record.error)
    }

    return {
      content: [{ type: 'text', text: lines.join('\n') }],
      details: {
        agentId: record.id,
        type: record.type,
        status: record.status,
        model: record.model,
        turns: record.turnCount,
        toolUses: record.toolUses,
        usage: record.usage,
        result: record.result,
        error: record.error,
        durationMs: record.completedAt ? record.completedAt - record.startedAt : undefined,
      },
    }
  }

  // ===== Tool: steer_subagent =====
  pi.registerTool({
    name: 'steer_subagent',
    label: 'Steer Subagent',
    description:
      'Send a steering message to a running background agent. The message will interrupt the agent after its current tool execution and steer its behavior. Only works on running agents.',
    parameters: Type.Object({
      agent_id: Type.String({ description: 'Agent ID returned by Agent tool' }),
      message: Type.String({ description: 'Steering message to send to the agent' }),
    }),

    async execute(_toolCallId, params) {
      const { agent_id, message } = params
      const record = backgroundAgents.get(agent_id)

      if (!record) {
        return {
          content: [{ type: 'text', text: `No agent found with ID: "${agent_id}"` }],
          isError: true,
        }
      }

      if (record.status !== 'running') {
        return {
          content: [
            {
              type: 'text',
              text: `Agent "${agent_id}" is not running (status: ${record.status}). Can only steer running agents.`,
            },
          ],
          isError: true,
        }
      }

      if (!record.pendingSteers) record.pendingSteers = []
      record.pendingSteers.push(message)
      record.steered = true

      if (record.process && record.process.stdin) {
        try {
          record.process.stdin.write(`${message}\n`)
        } catch {
          // OK — may be closed
        }
      }

      return {
        content: [
          {
            type: 'text',
            text: `Steering message sent to agent "${agent_id}": "${message.slice(0, 200)}"`,
          },
        ],
        details: { agentId: agent_id, steered: true },
      }
    },
  })
}
