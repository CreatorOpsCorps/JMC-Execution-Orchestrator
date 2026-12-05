// Trusted host postcondition verifier required; not a security boundary or automatic hook.
export function assertCommandCompletion({requiredCommands, dispositions, verifyEvidence}) {
 if (!Array.isArray(requiredCommands)||!requiredCommands.length||requiredCommands.some(id=>typeof id!=='string'||!id.trim())||new Set(requiredCommands).size!==requiredCommands.length||!Array.isArray(dispositions)||typeof verifyEvidence!=='function') throw Error('invalid command ledger');
 const records=new Map();
 for (const d of dispositions) {
  if (!d||!requiredCommands.includes(d.id)||records.has(d.id)) throw Error('invalid or duplicate command disposition');
  records.set(d.id,d);
 }
 const remaining=[];
 for (const id of requiredCommands) {
  const d=records.get(id);
  if (!d||!['executed_verified','not_applicable'].includes(d.status)||!Array.isArray(d.evidence)||!d.evidence.length||d.evidence.some(e=>typeof e!=='string'||!e.trim())||verifyEvidence(id,d)!==true) remaining.push(id);
 }
 return {ok:remaining.length===0,remaining};
}
