/** Returns a function that runs the jobs it's given one at a time, in order. */
export function createQueue(): <T>(job: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve();
  return (job) => {
    const run = tail.then(job, job);
    tail = run.catch(() => undefined);
    return run;
  };
}

/** Long SMS jobs share one queue: the MiFi keeps a single session. */
export const withSmsSession = createQueue();
