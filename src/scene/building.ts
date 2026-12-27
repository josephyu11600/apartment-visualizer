import { sceneRefs } from './refs';

let last: Promise<unknown> = Promise.resolve();

/** Builds one part of the scene at a time with a pause between, so the page keeps answering while a room goes up. */
export function inTurn<T>(build: () => T | Promise<T>): Promise<T> {
  sceneRefs.building++;
  const result = last.then(() => new Promise((next) => setTimeout(next))).then(build);
  last = result.catch(() => {});
  // Leave React a moment to put the part in the scene before lighting starts.
  void last.then(() => setTimeout(() => { sceneRefs.building--; }, 60));
  return result;
}
