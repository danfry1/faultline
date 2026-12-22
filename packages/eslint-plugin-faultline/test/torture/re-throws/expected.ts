import type { RuleExpectation } from '../types';

export const expected: RuleExpectation[] = [
  // Design constraint: uncovered-catch requires the called function to have a declared
  // error return type (TypedPromise/Result). `getUser` here has no such annotation,
  // so the rule produces zero tags and does not report. See LIMITATIONS.md.
  { rule: 'uncovered-catch', line: 17, shouldNotReport: true, note: 'design: requires declared error return type' },
  // Rethrowing the caught error is not a raw throw
  { rule: 'no-raw-throw', line: 18, shouldNotReport: true },
  { rule: 'uncovered-catch', line: 26, shouldNotReport: true, note: 'design: requires declared error return type' },
  // Rethrowing the caught error is not a raw throw
  { rule: 'no-raw-throw', line: 27, shouldNotReport: true },
  { rule: 'uncovered-catch', line: 37, shouldNotReport: true, note: 'throwing a typed factory is fine' },
  { rule: 'no-raw-throw', line: 44, messageId: 'noRawThrowUseFactory', note: 'e was not caught' },
];
