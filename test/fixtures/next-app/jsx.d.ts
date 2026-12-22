declare namespace JSX {
  type Element = object;
  type ElementType = string | ((props: any) => unknown);
  interface ElementChildrenAttribute { children: unknown }
  interface IntrinsicElements { [name: string]: object }
}
