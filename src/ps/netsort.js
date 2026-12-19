// A port of .NET's List<T>.Sort (ArraySortHelper<T>.IntrospectiveSort).
//
// Why: PowerShell 7's Sort-Object (without -Stable, -Top or -Bottom) calls
// List.Sort, which is NOT stable. Items with equal keys come out in an order
// that depends on this exact algorithm. Using the same algorithm makes the
// simulator show the same order as real PowerShell.
// Source: PowerShell v7.7.1 Sort-Object.cs (FullSort), and dotnet/runtime
// src/libraries/System.Private.CoreLib/src/System/Collections/Generic/ArraySortHelper.cs.
// Checked against golden case gsv-sort-status.

const THRESHOLD = 16; // IntrosortSizeThreshold

/** Sorts `a` in place with comparison `cmp`, exactly like .NET. */
export function netSort(a, cmp) {
  if (a.length > 1) introSort(a, 0, a.length, 2 * (Math.floor(Math.log2(a.length)) + 1), cmp);
  return a;
}

function swap(a, i, j) { const t = a[i]; a[i] = a[j]; a[j] = t; }
function swapIfGreater(a, i, j, cmp) { if (cmp(a[i], a[j]) > 0) swap(a, i, j); }

// Works on the slice a[lo .. lo+size).
function introSort(a, lo, size, depth, cmp) {
  while (size > 1) {
    if (size <= THRESHOLD) {
      if (size === 2) { swapIfGreater(a, lo, lo + 1, cmp); return; }
      if (size === 3) {
        swapIfGreater(a, lo, lo + 1, cmp);
        swapIfGreater(a, lo, lo + 2, cmp);
        swapIfGreater(a, lo + 1, lo + 2, cmp);
        return;
      }
      insertionSort(a, lo, size, cmp);
      return;
    }
    if (depth === 0) { heapSort(a, lo, size, cmp); return; }
    depth--;
    const p = pickPivotAndPartition(a, lo, size, cmp); // index relative to lo
    introSort(a, lo + p + 1, size - (p + 1), depth, cmp);
    size = p;
  }
}

function pickPivotAndPartition(a, lo, size, cmp) {
  const hi = size - 1;
  const mid = hi >> 1;
  swapIfGreater(a, lo, lo + mid, cmp);
  swapIfGreater(a, lo, lo + hi, cmp);
  swapIfGreater(a, lo + mid, lo + hi, cmp);
  const pivot = a[lo + mid];
  swap(a, lo + mid, lo + hi - 1);
  let left = 0;
  let right = hi - 1;
  while (left < right) {
    while (cmp(a[lo + ++left], pivot) < 0);
    while (cmp(pivot, a[lo + --right]) < 0);
    if (left >= right) break;
    swap(a, lo + left, lo + right);
  }
  if (left !== hi - 1) swap(a, lo + left, lo + hi - 1);
  return left;
}

function insertionSort(a, lo, size, cmp) {
  for (let i = 0; i < size - 1; i++) {
    const t = a[lo + i + 1];
    let j = i;
    while (j >= 0 && cmp(t, a[lo + j]) < 0) { a[lo + j + 1] = a[lo + j]; j--; }
    a[lo + j + 1] = t;
  }
}

function heapSort(a, lo, n, cmp) {
  for (let i = n >> 1; i >= 1; i--) downHeap(a, i, n, lo, cmp);
  for (let i = n; i > 1; i--) { swap(a, lo, lo + i - 1); downHeap(a, 1, i - 1, lo, cmp); }
}

function downHeap(a, i, n, lo, cmp) {
  const d = a[lo + i - 1];
  while (i <= n >> 1) {
    let child = 2 * i;
    if (child < n && cmp(a[lo + child - 1], a[lo + child]) < 0) child++;
    if (!(cmp(d, a[lo + child - 1]) < 0)) break;
    a[lo + i - 1] = a[lo + child - 1];
    i = child;
  }
  a[lo + i - 1] = d;
}
