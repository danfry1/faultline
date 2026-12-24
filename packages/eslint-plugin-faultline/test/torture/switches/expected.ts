import type { RuleExpectation } from '../types';

export const expected: RuleExpectation[] = [
  { rule: 'uncovered-switch', line: 12, messageId: 'uncoveredCases' },
  { rule: 'uncovered-switch', line: 22, messageId: 'uncoveredCases' },
  { rule: 'uncovered-switch', line: 36, messageId: 'uncoveredCases', note: 'narrowError adds System.Unexpected' },
  { rule: 'uncovered-switch', line: 47, messageId: 'uncoveredCases', note: 'no error and an unknown one both go on' },
  { rule: 'uncovered-switch', line: 56, messageId: 'uncoveredCases', note: 'logging before is not handling' },
  { rule: 'uncovered-switch', line: 64, messageId: 'uncoveredCases', note: 'result.value is not the error' },
];
