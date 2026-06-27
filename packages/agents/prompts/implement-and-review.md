Implement the feature, review the changes, then fix any issues found.

/subagent {
  "chain": [
    { "agent": "worker", "task": "Implement: {input}" },
    { "agent": "reviewer", "task": "Review these changes:\n{previous}\n\nRun git diff to see what was changed." },
    { "agent": "worker", "task": "Fix the issues found in review:\n\nReview findings:\n{previous}" }
  ]
}
