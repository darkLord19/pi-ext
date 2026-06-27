Scout the codebase and produce a plan without implementing.

/subagent {
  "chain": [
    { "agent": "scout", "task": "Explore the codebase for: {input}" },
    { "agent": "planner", "task": "Based on these findings, create a detailed implementation plan for:\n{input}\n\nFindings:\n{previous}" }
  ]
}
