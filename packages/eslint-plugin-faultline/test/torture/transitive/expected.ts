import type { RuleExpectation } from '../types';

const reported = (messageId: string, lines: number[]): RuleExpectation[] =>
  lines.map((line) => ({ rule: 'throw-type-mismatch', line, messageId }));

// Every other line is asserted clean: the runner fails on unexpected reports
export const expected: RuleExpectation[] = [
  ...reported('mismatch', [10, 26]),
  ...reported('transitiveError', [11, 16, 17, 18, 19, 22, 50, 52, 55, 66]),
  { rule: 'uncovered-catch', line: 40, messageId: 'uncheckedCatch', note: '.catch(() => 0) drops the error' },
];
