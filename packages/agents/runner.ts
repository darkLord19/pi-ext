/**
 * runner.ts — Agent process execution
 *
 * Spawns a separate pi process for each subagent invocation, giving it
 * an isolated context window. Supports foreground (awaited) and background
 * (fire-and-forget with result retrieval) modes.
 */

import { spawn } from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import type { AgentTypeName, AgentRecord, ComplexityLevel } from './types.ts'
import { getAgentConfig, resolveAgentModel } from './agents.ts'
import { withFileMutationQueue } from '@earendil-works/pi-coding-agent'

const PER_TASK_OUTPUT_CAP = 50 * 1024 // 50KB
const MAX_CONCURRENCY = 4

function getPiInvocation(args: string[]): { command: string; args: string[] } {
  const currentScript = process.argv[1]
  const isBunVirtualScript = currentScript?.startsWith('/$bunfs/root/')
  if (currentScript && !isBunVirtualScript && fs.existsSync(currentScript)) {
    return { command: process.execPath, args: [currentScript, ...args] }
  }

  const execName = path.basename(process.execPath).toLowerCase()
  const isGenericRuntime = /^(node|bun)(\.exe)?$/.test(execName)
  if (!isGenericRuntime) {
    return { command: process.execPath, args }
  }

  return { command: 'pi', args }
}

async function writePromptToTempFile(
  agentName: string,
  prompt: string,
): Promise<{ dir: string; filePath: string }> {
  const tmpDir = await fs.promises.mkdtemp(
    path.join(os.tmpdir(), 'pi-subagent-'),
  )
  const safeName = agentName.replace(/[^\w.-]+/g, '_')
  const filePath = path.join(tmpDir, `prompt-${safeName}.md`)
  await withFileMutationQueue(filePath, async () => {
    await fs.promises.writeFile(filePath, prompt, {
      encoding: 'utf-8',
      mode: 0o600,
    })
  })
  return { dir: tmpDir, filePath }
}

/** Creates a new agent record with the given params */
export function createAgentRecord(
  id: string,
  type: AgentTypeName,
  task: string,
  model?: string,
  toolCallId?: string,
): AgentRecord {
  const config = getAgentConfig(type)
  return {
    id,
    type,
    description: config?.displayName ?? type,
    task,
    status: 'running',
    startedAt: Date.now(),
    messages: [],
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, turns: 0 },
    toolUses: 0,
    turnCount: 0,
    model,
    toolCallId,
  }
}

/**
 * Run a single agent and return the result.
 *
 * @returns The completed AgentRecord
 */
export async function runSingleAgent(
  cwd: string,
  type: AgentTypeName,
  task: string,
  options: {
    complexity?: ComplexityLevel
    model?: string
    maxTurns?: number
    signal?: AbortSignal
    inheritContext?: boolean
    isolated?: boolean
    onUpdate?: (record: AgentRecord) => void
    toolCallId?: string
  } = {},
): Promise<AgentRecord> {
  const config = getAgentConfig(type)
  if (!config) {
    return {
      id: 'error',
      type,
      description: type,
      task,
      status: 'error',
      messages: [],
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, turns: 0 },
      toolUses: 0,
      turnCount: 0,
      error: `Unknown agent type: "${type}"`,
      startedAt: Date.now(),
      completedAt: Date.now(),
    }
  }

  const model = resolveAgentModel(type, options.complexity, options.model)
  const id = `${type}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
  const record = createAgentRecord(id, type, task, model, options.toolCallId)

  const args: string[] = ['--mode', 'json', '-p', '--no-session']
  if (model) args.push('--model', model)
  if (options.maxTurns) args.push('--max-turns', String(options.maxTurns))
  if (options.inheritContext) args.push('--inherit-context')

  // Restrict tools for read-only agent types
  if (config.tools && config.tools.length > 0) {
    args.push('--tools', config.tools.join(','))
  }

  let tmpPromptDir: string | null = null
  let tmpPromptPath: string | null = null

  try {
    // Write system prompt to temp file
    const systemPrompt = config.systemPrompt
    if (systemPrompt.trim()) {
      const tmp = await writePromptToTempFile(type, systemPrompt)
      tmpPromptDir = tmp.dir
      tmpPromptPath = tmp.filePath
      args.push('--append-system-prompt', tmpPromptPath)
    }

    args.push(`Task: ${task}`)

    const exitCode = await new Promise<number>((resolve) => {
      const invocation = getPiInvocation(args)
      const proc = spawn(invocation.command, invocation.args, {
        cwd,
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      record.process = proc

      let buffer = ''

      const processLine = (line: string) => {
        if (!line.trim()) return
        let event: any
        try {
          event = JSON.parse(line)
        } catch {
          return
        }

        if (event.type === 'message_end' && event.message) {
          const msg = event.message as any
          record.messages.push(msg)

          if (msg.role === 'assistant') {
            record.turnCount++
            const usage = msg.usage
            if (usage) {
              record.usage.input += usage.input || 0
              record.usage.output += usage.output || 0
              record.usage.cacheRead += usage.cacheRead || 0
              record.usage.cacheWrite += usage.cacheWrite || 0
              record.usage.cost += usage.cost?.total || 0
            }
            if (!record.model && msg.model) record.model = msg.model
            if (msg.stopReason) {
              if (msg.stopReason === 'error') {
                record.status = 'error'
                record.error = msg.errorMessage || 'LLM error'
              } else if (msg.stopReason === 'aborted') {
                record.status = 'aborted'
              }
            }
            if (msg.errorMessage) record.error = msg.errorMessage
          }
          options.onUpdate?.({ ...record })
        }

        if (event.type === 'tool_result_end' && event.message) {
          record.messages.push(event.message as any)
          record.toolUses++
          options.onUpdate?.({ ...record })
        }

        // Track usage from assistant messages
        if (event.type === 'assistant_message' && event.usage) {
          record.usage.input += event.usage.input || 0
          record.usage.output += event.usage.output || 0
          record.usage.cacheRead += event.usage.cacheRead || 0
          record.usage.cacheWrite += event.usage.cacheWrite || 0
        }
      }

      proc.stdout.on('data', (data: Buffer) => {
        buffer += data.toString()
        const lines = buffer.split('\n')
        buffer = lines.pop() || ''
        for (const line of lines) processLine(line)
      })

      proc.stderr.on('data', (data: Buffer) => {
        if (!record.error) record.error = ''
        record.error += data.toString()
      })

      proc.on('close', (code) => {
        if (buffer.trim()) processLine(buffer)
        resolve(code ?? 0)
      })

      proc.on('error', (err) => {
        record.error = err.message
        resolve(1)
      })

      // Handle abort signal
      if (options.signal) {
        const killProc = () => {
          if (!proc.killed) {
            record.status = 'aborted'
            proc.kill('SIGTERM')
            setTimeout(() => {
              if (!proc.killed) proc.kill('SIGKILL')
            }, 5000)
          }
        }
        if (options.signal.aborted) killProc()
        else options.signal.addEventListener('abort', killProc, { once: true })
      }
    })

    record.completedAt = Date.now()
    if (exitCode !== 0 && record.status === 'running') {
      record.status = 'error'
      if (!record.error) record.error = `Process exited with code ${exitCode}`
    } else if (record.status === 'running') {
      record.status = 'completed'
    }

    // Extract final output text
    record.result = getFinalOutput(record.messages)

    return record
  } finally {
    if (tmpPromptPath)
      try {
        fs.unlinkSync(tmpPromptPath)
      } catch {
        /* ignore */
      }
    if (tmpPromptDir)
      try {
        fs.rmdirSync(tmpPromptDir)
      } catch {
        /* ignore */
      }
  }
}

/** Get the final assistant text output from messages */
function getFinalOutput(messages: any[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i]
    if (msg.role === 'assistant') {
      for (const part of msg.content) {
        if (part.type === 'text') return part.text
      }
    }
  }
  return ''
}

/** Run multiple agents with concurrency limit */
export async function mapWithConcurrencyLimit<TIn, TOut>(
  items: TIn[],
  concurrency: number,
  fn: (item: TIn, index: number) => Promise<TOut>,
): Promise<TOut[]> {
  if (items.length === 0) return []
  const limit = Math.max(1, Math.min(concurrency, items.length))
  const results: TOut[] = new Array(items.length)
  let nextIndex = 0
  const workers = new Array(limit).fill(null).map(async () => {
    while (true) {
      const current = nextIndex++
      if (current >= items.length) return
      results[current] = await fn(items[current], current)
    }
  })
  await Promise.all(workers)
  return results
}

/** Truncate output for display but keep full in details */
export function truncateOutput(output: string): string {
  const byteLength = Buffer.byteLength(output, 'utf8')
  if (byteLength <= PER_TASK_OUTPUT_CAP) return output

  let truncated = output.slice(0, PER_TASK_OUTPUT_CAP)
  while (Buffer.byteLength(truncated, 'utf8') > PER_TASK_OUTPUT_CAP) {
    truncated = truncated.slice(0, -1)
  }
  return `${truncated}\n\n[Output truncated: ${byteLength - Buffer.byteLength(truncated, 'utf8')} bytes omitted. Full output preserved in tool details.]`
}

/** Check if a result indicates failure */
export function isFailedResult(record: AgentRecord): boolean {
  return record.status === 'error' || record.status === 'aborted'
}

/** Get the output or error message from a record */
export function getResultOutput(record: AgentRecord): string {
  if (isFailedResult(record)) {
    return record.error || record.result || '(no output)'
  }
  return record.result || '(no output)'
}
