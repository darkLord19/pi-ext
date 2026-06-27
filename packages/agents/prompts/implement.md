Scout the codebase first, then plan the implementation, then execute it.

/subagent {
  "chain": [
    { "agent": "scout", "task": "Explore the codebase for: {input}" },
    { "agent": "planner", "task": "Based on these findings, create a plan for: {input}\n\nFindings:\n{previous}" },
    { "agent": "worker", "task": "Execute this implementation plan:\n{previous}" }
  ]
}
