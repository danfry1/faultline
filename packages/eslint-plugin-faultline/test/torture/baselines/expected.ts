import type { RuleExpectation } from '../types';

export const expected: RuleExpectation[] = [
  { rule: 'uncovered-catch', line: 16, shouldNotReport: true, note: 'isErrorTag covers tag' },
  { rule: 'uncovered-catch', line: 27, shouldNotReport: true, note: 'narrowError covers tag' },
  { rule: 'no-raw-throw', line: 20, shouldNotReport: true, note: 'rethrowing the caught error is not a raw throw' },
];
