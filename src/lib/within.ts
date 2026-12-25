/** `work`, or a rejection with `late` when it takes longer than `ms`. The work itself goes on. */
export function within<T>(work: Promise<T>, ms: number, late: Error): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(late), ms);
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}
