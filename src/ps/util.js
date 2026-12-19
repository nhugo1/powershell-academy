// Small helpers shared by the interpreter.

/**
 * Append every item of `items` to `target`.
 * `target.push(...items)` passes each item as a function argument, and
 * JavaScript runs out of stack for very large arrays (around 100,000+
 * items, for example `1..10000000`). A loop has no such limit.
 */
export function pushAll(target, items) {
  for (const x of items) target.push(x);
  return target;
}
