/** True when a phase payload actually starts the chase (not a mid-chase rejoin). */
export function shouldPlayChaseStartCue(prev: string | null, next: string): boolean {
  return next === "chase" && prev !== "chase" && prev !== null;
}
