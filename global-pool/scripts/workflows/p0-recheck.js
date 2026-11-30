export const meta = {
  name: 'gp-p0-recheck',
  description: 'Independent skeptic check (read-only + running the proving tests) of close-out fixes that were never verified',
  phases: [{ title: 'Check', detail: 'one skeptic per fix' }],
}
// args: { file: '/abs/path/recheck.json', detailsFile?: '/abs/path/closeout-items-*.json' }
const BASE = `You are an independent skeptic on GLOBAL POOL (DEMO/testnet web3 jackpot + crypto games platform) in /home/user/Claude/global-pool. An engineer claims ONE close-out item is FIXED. Do NOT change any code or commit. Read the original problem (full text in the details file, entry with the same id), the changed files and the proving test; check that the fix addresses the root cause on EVERY path (other callers, other endpoints, UI and API, loading/error states, mobile) and that it introduces no regression (especially: money amounts, RG/compliance blocking, auth redirects). Run the proving test(s) (use your own ports: web 3321, API 4321; build into NEXT_DIST_DIR=.next-rc-<id>, serialize web builds with flock /tmp/gp-web-build.lock, remove your build dirs after; unit/e2e tests via "pnpm --filter <pkg> exec vitest run <file>"). Default to fixed=false if you cannot confirm. Report concrete evidence (commands + results). If you find a remaining path or regression, describe exactly where and how to reproduce it.`
const VERDICT = { type: 'object', properties: { id: { type: 'string' }, fixed: { type: 'boolean' }, reason: { type: 'string' }, remaining: { type: 'array', items: { type: 'string' } } }, required: ['id', 'fixed', 'reason'] }
const todo = (args && args.todo) || []
const details = (args && args.detailsFile) || '/home/user/Claude/global-pool/docs/closeout-items-pass2.json'
phase('Check')
const res = await parallel(todo.map(t => () => agent(`${BASE}\n\nDETAILS FILE: ${details}\nITEM: ${t.id}\nORIGINAL (summary): ${t.orig}\nCLAIM: files=${JSON.stringify(t.files)} test=${t.test}\nNOTE: ${t.note}`, { label: 'recheck:' + t.id, phase: 'Check', schema: VERDICT })))
const ok = res.filter(Boolean)
log(`${ok.filter(r => r.fixed).length}/${todo.length} confirmed fixed; ${todo.length - ok.length} checks failed to run`)
return { results: ok, failedToRun: todo.length - ok.length }
