import { MelodyTrack } from './song'

/** Extract the recent sung phrase with space before and after it for replay. */
export function roomPhrase(track: MelodyTrack, now: number): { track: MelodyTrack; end: number } | null {
  const samples = track.between(now - 15, now)
  const voiced = samples.filter(sample => sample.midi !== null)
  if (voiced.length < 10) return null

  const first = voiced[0]!.t
  const last = voiced[voiced.length - 1]!.t
  const leadIn = 2
  const phrase = new MelodyTrack()
  for (const { t, midi } of samples) {
    if (t >= first && t <= last) phrase.set(leadIn + (t - first), midi)
  }
  return { track: phrase, end: leadIn + (last - first) + 0.8 }
}
