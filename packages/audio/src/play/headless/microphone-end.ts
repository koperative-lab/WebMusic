/**
 * Listen for the end of a microphone's stream: it was unplugged, or its
 * permission taken back. A stream says nothing more after that and its nodes
 * give silence for ever. One that its owner stops ends without a word. Returns
 * the cleanup.
 */
export function onMicrophoneEnd(stream: MediaStream, ended: () => void): () => void {
  const tracks = stream.getTracks();
  for (const track of tracks) track.addEventListener?.('ended', ended);
  return () => { for (const track of tracks) track.removeEventListener?.('ended', ended); };
}

/** Whether it ended before anybody listened. */
export const microphoneEnded = (stream: MediaStream): boolean => stream.getTracks().some(track => track.readyState === 'ended');

export const microphoneEndError = (): Error => new Error('The microphone ended: it was unplugged, or its permission was taken back.');
