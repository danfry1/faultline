import { defineErrors, err, gen, ok, type Infer, type Result } from 'faultline';

const E = defineErrors('E', { Bad: {} });
declare function save(): Result<void, Infer<typeof E.Bad>>;
declare function saveAsync(): Promise<Result<void, Infer<typeof E.Bad>>>;
declare function plain(): Promise<number>;
declare const maybe: { save(): Result<void, Infer<typeof E.Bad>> } | undefined;
declare const on: boolean;
const unannotated = () => (on ? err(E.Bad()) : ok(1));

export async function ignored() {
  save();
  await saveAsync();
  saveAsync();
  maybe?.save();
  on && save();
  unannotated();
  save().map(() => 1);
  await Promise.all([saveAsync(), saveAsync()]);
  Promise.all([1, 2].map(() => saveAsync()));
}

export async function handled() {
  const kept = save();
  let later = kept;
  later = save();
  void save();
  void saveAsync();
  save().tapError((e) => console.error(e));
  save().match({ ok: () => {}, _: () => {} });
  await plain();
  await Promise.all([plain(), plain()]);
  [kept].reverse();
  console.log(later.unwrapOr(undefined));
  gen(function* () {
    yield* save();
    return 1;
  }).tapError((e) => console.error(e));
  return kept;
}

type Json = string | number | null | Json[] | { [key: string]: Json };
type Results = Result<void, Infer<typeof E.Bad>> | Results[];
declare function parse(): Json;
declare function saveTree(): Results;

export async function recursiveTypes() {
  parse();
  await Promise.all([parse()]);
  saveTree();
}
