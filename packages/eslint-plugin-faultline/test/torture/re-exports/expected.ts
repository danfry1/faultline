import type { RuleExpectation } from '../types';

export const expected: RuleExpectation[] = [
  { rule: 'uncovered-catch', line: 14, shouldNotReport: true, note: 'aliased narrowError import should still cover' },
];
