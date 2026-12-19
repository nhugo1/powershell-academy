// Shows answer options in a random order, so the right answer is not always
// in the same place. Returns indexes into the original options array.
export function shuffledOrder(n, random = Math.random) {
  const order = [...Array(n).keys()];
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}
