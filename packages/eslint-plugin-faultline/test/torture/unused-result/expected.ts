import type { RuleExpectation } from '../types';

const ignored: RuleExpectation[] = [12, 13, 14, 15, 16, 17, 18, 19, 20, 50].map((line) => ({
  rule: 'no-unused-result',
  line,
  messageId: 'unusedResult',
}));

// Every other statement is asserted clean: the runner fails on unexpected reports
export const expected: RuleExpectation[] = ignored;
