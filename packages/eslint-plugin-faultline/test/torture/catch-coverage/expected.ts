import type { RuleExpectation } from '../types';

// Every other catch is asserted clean: the runner fails on unexpected reports
export const expected: RuleExpectation[] = [
  { rule: 'uncovered-catch', line: 15, messageId: 'droppedError' },
  { rule: 'uncovered-catch', line: 22, messageId: 'droppedError' },
  { rule: 'uncovered-catch', line: 41, messageId: 'uncheckedCatch' },
  { rule: 'uncovered-catch', line: 49, messageId: 'uncheckedCatch' },
];
