/**
 * types.ts — Type definitions for the custom subagent system
 */

export type AgentTypeName = 'explore' | 'implementor' | 'reviewer' | 'general-purpose'

export type ComplexityLevel = 'simple' | 'medium' | 'complex'

export interface AgentConfig {
  name: AgentTypeName
  displayName: string
  description: string
  systemPrompt: string
  /** Tool names available to this agent (undefined = all default tools) */
  tools?: string[]
  /** Default model for this agent type */
  model?: string
  /** Model selection by complexity tier (for Implementor, Reviewer) */
  modelForComplexity?: Record<ComplexityLevel, string>
}

export interface AgentRecord {
  id: string
  type: AgentTypeName
  description: string
  task: string
  status: 'running' | 'completed' | 'error' | 'aborted' | 'steered'
  result?: string
  error?: string
  startedAt: number
  completedAt?: number
  messages: any[]
  usage: {
    input: number
    output: number
    cacheRead: number
    cacheWrite: number
    cost: number
    turns: number
  }
  model?: string
  toolUses: number
  turnCount: number
  process?: any
  abortController?: AbortController
  resultConsumed?: boolean
  pendingSteers?: string[]
  outputFile?: string
  /** Tool call ID from the spawning Agent tool call */
  toolCallId?: string
  /** Signal that a steer was sent and agent should wrap up */
  steered?: boolean
}

export interface SubagentInvocation {
  agent: string
  task: string
  cwd?: string
  model?: string
  complexity?: ComplexityLevel
  max_turns?: number
  run_in_background?: boolean
  inherit_context?: boolean
  isolated?: boolean
}
