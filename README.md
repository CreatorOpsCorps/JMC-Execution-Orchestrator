# JMC Execution Orchestrator

**Less waiting. Less context. More execution.**

A lightweight, dependency-free JavaScript framework and agent skill for context-budgeted tool execution, scoped evidence, and recoverable workflows.

## Three layers

1. **Skill** — portable instructions for compatible AI hosts. Prefer native batching, bounded concurrency and compact results.
2. **Core** — context selection, evidence deduplication, incremental indexing, versioned caching, dependency scheduling, checkpoint validation and metrics.
3. **Adapters** — in-memory and Node filesystem stores, explicit host bindings and an MCP read-only client adapter.

## Quick start

Requires Node.js 22 or newer. No dependencies to install.

```sh
git clone https://github.com/CreatorOpsCorps/JMC-Execution-Orchestrator.git
cd JMC-Execution-Orchestrator
npm test
npm run benchmark
```

For compatible agent skill hosts, load `skills/execution-orchestration/SKILL.md` using the host's supported skill installation mechanism. The skill uses available native execution tools; installing it does not automatically execute the bundled JavaScript or enable a global hook.

For library use, import the ES modules directly. See the [context engine contract](skills/execution-orchestration/references/context-engine.md), [host adapters](skills/execution-orchestration/references/host-adapters.md), and [execution patterns](skills/execution-orchestration/references/execution-patterns.md).

## Automatic checkpoints

The orchestration skill detects material milestone, blocker, scope-change, work-interval and completion events during active execution. It produces concise graphical status and qualification reports where supported, suppresses duplicates, and resumes work without routine approval. See the [checkpoint reporting contract](skills/execution-orchestration/references/checkpoint-reporting.md) and [dynamic discovery protocol](skills/execution-orchestration/pia-core/DYNAMIC-DISCOVERY.md). Reports are not background monitoring; unavailable evidence remains unscored.

## Status and limitations

Version 2.4.0 adds live specialist discovery and evidence-based automatic milestone reports. The original local test suite passed 17 tests. A controlled v2.0 synthetic benchmark reported 99.22% fewer serialized bytes and about 4x faster simulated independent reads; those figures are not live model token, billing, or network measurements. Reproduce using the benchmark script. Actual results vary with evidence requirements and host capabilities.

No arbitrary tool access, global interception, background execution, or automatic host context eviction is provided. The host controls permissions and skill activation. Do not use this library as a security sandbox. Use trusted bindings, explicit authorization, scoped storage and host-enforced isolation. Cross-platform qualification, real-world benchmarks, adaptive rate limiting and critical-path optimization remain future work.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).

## License

Apache-2.0. See [LICENSE](LICENSE).
