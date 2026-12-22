import type { RuleExpectation } from '../types';

export const expected: RuleExpectation[] = [
  { rule: 'throw-type-mismatch', line: 15, messageId: 'transitiveError', note: 'one branch of a ternary' },
  { rule: 'throw-type-mismatch', line: 20, messageId: 'transitiveError', note: 'an element of Promise.all' },
  // This one SHOULD be flagged — plain await of mismatching call
  { rule: 'throw-type-mismatch', line: 25, messageId: 'transitiveError', note: 'plain await of mismatched call' },
];
