# Execution patterns

## Bounded independent reads
Use a host-supported native batch endpoint where available. Otherwise the following JavaScript is an illustrative orchestration pattern, not an assertion that any particular tool is exposed. Bind `readOne` to a discovered authorized read-only action. Do not use parallel invocation when a tool contract forbids it.

```js
async function readInWaves(items, readOne, width = 4) {
  if (!Number.isInteger(width) || width < 1 || width > 10) throw Error('invalid width');
  const results = [];
  for (let i = 0; i < items.length; i += width) {
    const wave = items.slice(i, i + width);
    const settled = await Promise.allSettled(wave.map(x => Promise.resolve().then(() => readOne(x))));
    for (let j = 0; j < settled.length; j++) {
      const r = settled[j];
      results.push(r.status === 'fulfilled'
        ? { input: wave[j], ok: true, value: r.value }
        : { input: wave[j], ok: false, error: String(r.reason) });
    }
  }
  return results;
}
```
Use compact projections when returning results; redact secrets and retain exact source references needed for verification. Bound pagination and report incomplete coverage. No timer, network, filesystem or connector capabilities are implied by this sample.

## Dependent stages
Read metadata -> validate identifiers -> read required content in bounded waves -> deterministic checks -> return exceptions plus source evidence -> model judges semantic findings -> execute approved changes -> verify actual resulting state. A failed required stage blocks only its dependents; independent authorized work can continue.

## Mutation example
For repository work, group related edits using a supported atomic commit operation instead of separate file writes if possible. Check branch/base revision, respect user authorization, inspect conflicts, and verify the resulting commit and file contents. If an operation returns an ambiguous failure, check the target state before considering a retry. Never use retries to bypass gates.

## Comparative benchmark
Choose a representative read-only workload with fixed inputs and the same acceptance checks. Run direct sequential and programmatically chained/batched variants, respecting rate limits and cache effects; repeat when practical. Measure elapsed time externally if available, tool count, model/tool transitions where observable, successful results, errors and evidence completeness. Report sample size, concurrency, environment and limitations. Do not infer actual provider costs or performance from hypothetical arithmetic.

## Recovery checkpoint
Record workflow ID, source version, stage, completed item IDs, failures, artifact references, verification state and next dependency. Write only to a user-authorized persistent location. Resume by validating the checkpoint against current source state and execute only outstanding or invalidated work.

## Native fast path
For compatible host-native programmable tool execution, use discovered authorized bindings directly. Map each result to the required fields inside the execution block, handle per-item errors, and emit only the aggregate and evidence references. Do not stringify raw tool envelopes or load all reference files just to select an execution method. If the host cannot programmatically access a tool, use its direct supported interface. The optional core is not a prerequisite. For source material that is needed for semantic judgment, retain the exact relevant text and citations, not just counts.
