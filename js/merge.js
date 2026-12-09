// When the same record was changed on two devices, the later change wins.
// Each record carries updatedAt (when it was last saved, on whichever device saved it).
// If both were saved in the same millisecond, the sealed text decides, the same way on
// every device, so all of them end up with the same copy.
//
// Returns 'take' (use the copy from the server), 'keep' (this device's copy is newer:
// send it again) or 'same'.
export function pick(local, remote, localCt = '', remoteCt = '') {
  if (!local) return 'take';
  const a = Number(local.updatedAt) || 0;
  const b = Number(remote.updatedAt) || 0;
  if (b > a) return 'take';
  if (b < a) return 'keep';
  if (localCt === remoteCt) return 'same';
  return remoteCt > localCt ? 'take' : 'keep';
}
