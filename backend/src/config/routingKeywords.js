/**
 * Keyword groups for heuristic prompt complexity scoring and task-type classification.
 * Kept in sync with scripts/train_router.py.
 */

export const SIMPLE_KEYWORDS = Object.freeze([
  'summarize',
  'summarise',
  'rewrite',
  'fix grammar',
  'fix spelling',
  'proofread',
  'translate',
  'extract',
  'format',
  'reformat',
  'list',
  'define',
  'shorten',
  'bullet points',
  'capitalize',
  'typo',
]);

export const COMPLEX_KEYWORDS = Object.freeze([
  'compare',
  'analyze',
  'analyse',
  'evaluate',
  'trade-offs',
  'tradeoffs',
  'trade-off',
  'plan',
  'strategy',
  'strategic',
  'root cause',
  'root-cause',
  'recommend',
  'recommendation',
  'design',
  'forecast',
  'architect',
  'architecture',
  'migration',
  'roadmap',
  'postmortem',
  'risk assessment',
  'why did',
]);

export const TASK_TYPE_PATTERNS = Object.freeze([
  { type: 'plan', patterns: [/\b(plan|roadmap|strategy|strategic|design|architect|migration)\b/i] },
  { type: 'analyze', patterns: [/\b(analy[sz]e|root[- ]cause|postmortem|evaluate|forecast|audit|threat model)\b/i] },
  { type: 'compare', patterns: [/\b(compare|versus|\bvs\.?\b|trade-?offs?|pros and cons|difference between)\b/i] },
  { type: 'summarize', patterns: [/\b(summari[sz]e|summary|key takeaways|digest|tldr)\b/i] },
  { type: 'rewrite', patterns: [/\b(rewrite|reformat|fix grammar|fix spelling|proofread|shorten|translate|capitalize|typo|punctuation|active voice)\b/i] },
  { type: 'extract', patterns: [/\b(extract|pull out|find the|list all|count how many)\b/i] },
  { type: 'explain', patterns: [/\b(explain|define|how does|why is|what is the purpose)\b/i] },
  { type: 'qa', patterns: [/\?$/] },
]);
