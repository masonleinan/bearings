// What needs you, on Tasks & Planning: this week's question, plans to look at, what's drifting, and
// beliefs that pull against each other. No screen here (views/planning.js draws it).

import { activePlans, planGaps, conflictPairs, isPractice } from './life.js';
import { weeklyQuestion, drift, stalledPlans } from './magnetism.js';
import { standing } from './tree.js';

// data: the state's life, tasks, moneyPlans, accounts and transactions. cats: the money categories.
export function needsYou(data, cats, today) {
  const { ended, recheck, noFramework, unused } = planGaps(data.life, today);
  // A plan that's already up for a look isn't named again for having stopped moving, and a plan the line
  // calls moving isn't stalled.
  const named = new Set([...ended, ...recheck.map((x) => x.plan)]);
  const stalled = stalledPlans(data.life, data.tasks, data.moneyPlans, today)
    .filter((p) => !named.has(p) && standing(p, data, today).key !== 'moving');
  return {
    question: weeklyQuestion(data.life, today),
    ended, recheck, stalled,
    drifting: drift(data, cats, today),
    pairs: conflictPairs(data.life),
    noFramework,
    // A practice that a routine carries out has its place already.
    unused: activePlans(data.life).length ? unused.filter((f) => !isPractice(f) || !data.tasks.some((t) => !t.deleted && (t.pieceIds || []).includes(f.id))) : [],
  };
}

const plural = (n, one, many = `${one}s`) => `${n}\u00a0${n === 1 ? one : many}`; // the number stays on the line of what it counts

// What's waiting, in words: ["this week's question", "2 stalled plans", "1 pair of beliefs that conflicts"].
// Plans with no belief yet, and beliefs with no plan, are worth knowing but aren't waiting.
export function waitingFor(n) {
  const all = n.drifting.map((d) => d.piece);
  const what = all.every(isPractice) ? ['practice'] : all.some(isPractice) ? ['practice or belief', 'practices and beliefs'] : ['belief'];
  return [
    n.question && !n.question.done && 'this week\'s question',
    n.ended.length && `${plural(n.ended.length, 'plan')} whose time is over`,
    n.recheck.length && `${plural(n.recheck.length, 'plan')} to check`,
    all.length && `${plural(all.length, ...what)} drifting`,
    n.stalled.length && plural(n.stalled.length, 'stalled plan'),
    n.pairs.length && `${plural(n.pairs.length, 'pair')} of beliefs that ${n.pairs.length === 1 ? 'conflicts' : 'conflict'}`,
  ].filter(Boolean);
}

export const listed = (words) => words.join(', ').replace(/, ([^,]*)$/, ' and $1');

// The same in a line, for Tasks. Empty when nothing is waiting.
export function needWords(n) {
  const list = waitingFor(n);
  if (list.length > 3) list.splice(2, list.length, `${list.length - 2} more`);
  return listed(list);
}
