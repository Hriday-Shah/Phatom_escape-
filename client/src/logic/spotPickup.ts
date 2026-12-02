/**
 * What Interact does when a searching player taps an already-open hiding spot.
 * Contents of a closed drawer are not on the phone until the server confirms the
 * open, so a failed pick-up must not close the drawer (that was eating the item).
 */
export function resolveOpenSpotTap(input: {
  pickedUp: boolean;
  hasItem: boolean;
  pending: boolean;
}): 'done' | 'wait' | 'close' {
  if (input.pickedUp) return 'done';
  if (input.hasItem || input.pending) return 'wait';
  return 'close';
}
