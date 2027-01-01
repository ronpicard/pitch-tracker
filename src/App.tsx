import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { clampA4, frequencyToMidi, midiToFrequency, noteFromMidi, readNote } from './audio/notes'
import { parseBalance, useRecorder, type Take } from './audio/recorder'
import { ToneVoice } from './audio/tone'
import { isEmbedded, useMicPitch, type MicStatus, type PitchFrame } from './audio/useMicPitch'
import { canCaptureTabAudio, useSongPitch, type SongSource } from './audio/useSongPitch'
import { PhraseLoop } from './components/PhraseLoop'
import { Roll } from './components/Roll'
import { SuiteNav } from './components/SuiteNav'
import {
  accuracy,
  centsOff,
  findPreset,
  followRange,
  LINE_WIDTHS,
  OCTAVE_CHOICES,
  parseLineWidth,
  parseOctaves,
  parseWindow,
  RANGE_PRESETS,
  resizeRange,
  scoreWindow,
  trim,
  type LineWidth,
  type Range,
  type Sample,
  WINDOWS,
} from './roll'
import { centsFromSinger, MelodyTrack, octaveShift, parseYouTubeId, scoreAgainst, singAlongAccuracy } from './song'
import { roomPhrase } from './room'
import { viewSetting, load, migrateSettings, save } from './storage'
import { useYouTube } from './youtube'

/** History kept: the longest window plus a margin, so the left edge never runs dry. */
const KEEP_SECONDS = 65
const SCORE_SECONDS = 10

type Mode = 'voice' | 'song'
type PracticeSource = 'youtube' | 'screen' | 'room'

const practiceSources = [
  { id: 'youtube', label: 'YouTube' },
  { id: 'screen', label: 'Another tab' },
  { id: 'room', label: 'In the room' },
] as const

const songKey = (id: string) => `pt.song.${id}`

migrateSettings()

export function App() {
  const [presetId, setPresetId] = useState(() => findPreset(load('pt.range')).id)
  const [windowSeconds, setWindowSeconds] = useState(() => parseWindow(viewSetting('pt.window')))
  const [a4, setA4] = useState(() => clampA4(Number(load('pt.a4') ?? 440)))
  const [target, setTarget] = useState<number | null>(null)
  const [drone, setDrone] = useState(false)
  const [paused, setPaused] = useState(false)
  const [octaves, setOctaves] = useState(() => parseOctaves(viewSetting('pt.octaves')))
  const [lineWidth, setLineWidth] = useState<LineWidth>(() => parseLineWidth(viewSetting('pt.line')))
  const [classic, setClassic] = useState(() => load('pt.classic') === '1')
  const span = Math.round(octaves * 12)
  const spanRef = useRef(span)
  spanRef.current = span
  const [autoRange, setAutoRange] = useState<Range>(() => resizeRange({ low: 52, high: 70 }, span))
  const [mode, setMode] = useState<Mode>('song') // Always opens in Sing along
  const [practiceSource, setPracticeSource] = useState<PracticeSource>('youtube')
  const [expanded, setExpanded] = useState(false)
  const [phrase, setPhrase] = useState<ReturnType<typeof roomPhrase>>(null)
  const replaying = useRef(false)
  replaying.current = phrase !== null
  const [roomError, setRoomError] = useState('')
  const [videoId, setVideoId] = useState<string | null>(() => parseYouTubeId(load('pt.video') ?? ''))
  const [link, setLink] = useState(() => (videoId ? `https://youtu.be/${videoId}` : ''))
  const [linkError, setLinkError] = useState<string | null>(null)
  const [anyOctave, setAnyOctave] = useState(() => load('pt.octave') !== '0')
  // Sing along: colour both lines by accuracy (on) or draw them cyan and orange (off).
  const [accuracyColours, setAccuracyColours] = useState(() => viewSetting('pt.colours') !== '0')
  const [learned, setLearned] = useState(0)

  const samples = useRef<Sample[]>([])
  // The singer's line: per video (saved), or a rolling live line with no video.
  const track = useRef(new MelodyTrack())
  const playerHost = useRef<HTMLDivElement>(null)
  // A video picked inside the player (end screen, playlist) becomes the loaded video.
  const followVideo = useCallback((id: string) => {
    setVideoId(id)
    setLink(`https://youtu.be/${id}`)
    save('pt.video', id)
  }, [])
  const video = useYouTube(playerHost, mode === 'song' ? videoId : null, followVideo)
  const onVideo = mode === 'song' && video.status === 'ready'
  const onVideoRef = useRef(onVideo)
  onVideoRef.current = onVideo
  const modeRef = useRef(mode)
  modeRef.current = mode
  // A video is chosen but its player isn't ready: there is no timeline to record on yet.
  const waitingForVideoRef = useRef(false)
  waitingForVideoRef.current = mode === 'song' && videoId !== null && !onVideo
  const clock = useRef({ origin: performance.now(), pausedAt: null as number | null })
  const voice = useMemo(() => new ToneVoice(), [])
  const pausedRef = useRef(paused)
  pausedRef.current = paused
  const a4Ref = useRef(a4)
  a4Ref.current = a4
  const anyOctaveRef = useRef(anyOctave)
  anyOctaveRef.current = anyOctave
  /** Octaves your line is shifted by to sit on the singer's (song mode, any octave). */
  const shift = useRef(0)

  const videoClock = video.clock
  /** Timeline position for a performance.now() reading: video time with a video, else the session clock. */
  const timeAt = useCallback(
    (wallMs: number) => {
      if (onVideoRef.current) return videoClock.current.time(wallMs)
      const c = clock.current
      return ((c.pausedAt ?? wallMs) - c.origin) / 1000
    },
    [videoClock],
  )
  const now = useCallback(() => timeAt(performance.now()), [timeAt])

  const follow = useCallback((midi: number | null) => {
    setAutoRange((r) => {
      const next = followRange(r, midi, spanRef.current)
      return next.low === r.low ? r : next
    })
  }, [])

  const onFrame = useCallback(
    (frame: PitchFrame) => {
      if (pausedRef.current) return
      if (onVideoRef.current && !videoClock.current.isPlaying) return
      const t = timeAt(frame.time)
      const list = samples.current
      // Seeking back in the video restarts your line.
      if (list.length && t < list[list.length - 1]!.t - 0.05) list.length = 0
      let midi = frame.frequency ? frequencyToMidi(frame.frequency, a4Ref.current) : null
      if (midi !== null && modeRef.current === 'song' && anyOctaveRef.current) {
        // Draw your line in the singer's octave so a part sung an octave away stays on screen.
        shift.current = octaveShift(midi, track.current.near(t), shift.current)
        midi += 12 * shift.current
      } else {
        shift.current = 0
      }
      list.push({ t, midi })
      trim(list, t, KEEP_SECONDS)
      if (modeRef.current === 'voice' || (!onVideoRef.current && !replaying.current)) follow(midi)
    },
    [timeAt, follow, videoClock],
  )

  const mic = useMicPitch({ fftSize: 2048, minFrequency: 55, maxFrequency: 1600, smoothing: 3, onFrame })

  const lastSave = useRef(0)
  const onSongFrame = useCallback(
    (frame: PitchFrame) => {
      if (pausedRef.current || waitingForVideoRef.current) return
      const midi = frame.frequency ? frequencyToMidi(frame.frequency, a4Ref.current) : null
      if (onVideoRef.current) {
        if (!videoClock.current.isPlaying) return
        track.current.set(timeAt(frame.time), midi)
      } else {
        const t = timeAt(frame.time)
        track.current.set(t, midi)
        track.current.trimBefore(t - KEEP_SECONDS)
        follow(midi)
      }
      if (frame.time - lastSave.current > 2000) {
        lastSave.current = frame.time
        setLearned(track.current.covered)
      }
    },
    [timeAt, follow, videoClock],
  )
  const song = useSongPitch({ onFrame: onSongFrame })
  // Records your voice mixed with the song whenever the app is hearing it. A
  // mic that is listening to the room is a voice-level input, not a full-level song.
  const [balance, setBalance] = useState(() => parseBalance(load('pt.mix')))
  const roomStream = song.source === 'mic' ? song.stream : null
  const recorder = useRecorder(mic.stream ?? roomStream, roomStream ? null : song.stream, balance)
  const recording = recorder.status === 'recording'

  useEffect(() => save('pt.range', presetId), [presetId])
  useEffect(() => save('pt.window', String(windowSeconds)), [windowSeconds])
  useEffect(() => save('pt.line', lineWidth), [lineWidth])
  useEffect(() => save('pt.classic', classic ? '1' : '0'), [classic])
  useEffect(() => {
    save('pt.octaves', String(octaves))
    setAutoRange((r) => resizeRange(r, span))
  }, [octaves, span])
  useEffect(() => save('pt.a4', String(a4)), [a4])
  useEffect(() => save('pt.octave', anyOctave ? '1' : '0'), [anyOctave])
  useEffect(() => save('pt.colours', accuracyColours ? '1' : '0'), [accuracyColours])
  useEffect(() => save('pt.mix', String(balance)), [balance])

  // A new mode or video starts a fresh timeline: unpause and drop your old line.
  // Each video keeps its own learned melody; with no video the singer's line is live only.
  useEffect(() => {
    const c = clock.current
    if (c.pausedAt !== null) c.origin += performance.now() - c.pausedAt
    c.pausedAt = null
    setPaused(false)
    samples.current.length = 0
    if (mode !== 'song') return
    track.current = videoId ? MelodyTrack.parse(load(songKey(videoId))) : new MelodyTrack()
    setLearned(track.current.covered)
  }, [mode, videoId])

  // Save what has been learned as it grows, and when leaving the video.
  useEffect(() => {
    if (!videoId || mode !== 'song') return
    const current = track.current
    const store = () => {
      if (current.size) save(songKey(videoId), current.serialize())
    }
    const timer = window.setInterval(store, 5000)
    return () => {
      window.clearInterval(timer)
      store()
    }
  }, [videoId, mode])

  // Keep the roll on the singer's coming notes while a video plays.
  useEffect(() => {
    if (!onVideo && !phrase) return
    const timer = window.setInterval(() => {
      const t = phrase ? Math.max(2, now()) : now()
      let midi: number | null = null
      // Look a little back too, so the roll follows a song while it is being learned.
      for (let dt = -0.3; dt <= 1 && midi === null; dt += 0.1) midi = track.current.near(t + dt)
      follow(midi)
    }, 100)
    return () => window.clearInterval(timer)
  }, [onVideo, now, follow, phrase])

  // While the app is hearing the song, a newly loaded video starts by itself, so
  // switching videos with tab audio shared just keeps going.
  const songListeningRef = useRef(false)
  songListeningRef.current = song.status === 'listening'
  const playVideo = video.play
  useEffect(() => {
    if (onVideo && songListeningRef.current) playVideo()
  }, [onVideo, videoId, playVideo])

  // Leaving song mode stops listening to the song.
  useEffect(() => {
    if (mode === 'voice') song.stop()
  }, [mode, song.stop])
  useEffect(() => () => voice.stop(), [voice])

  // The drone holds the target note while it is on.
  useEffect(() => {
    if (drone && target !== null) {
      voice.setVolume(0.35)
      void voice.start(midiToFrequency(target, a4))
    } else {
      voice.stop()
    }
  }, [drone, target, a4, voice])

  const preset = findPreset(presetId)
  const range = preset.range ?? autoRange

  const pick = (midi: number) => {
    if (mode === 'song') {
      voice.setVolume(0.5)
      void voice.pluck(midiToFrequency(midi, a4), 1.2)
      return
    }
    if (midi === target) {
      setTarget(null)
      return
    }
    setTarget(midi)
    if (!drone) {
      voice.setVolume(0.5)
      void voice.pluck(midiToFrequency(midi, a4), 1.2)
    }
  }

  const togglePause = () => {
    const c = clock.current
    if (paused) {
      // Shift the origin so the roll resumes where it stopped, with a gap.
      if (c.pausedAt !== null) c.origin += performance.now() - c.pausedAt
      c.pausedAt = null
    } else {
      c.pausedAt = performance.now()
    }
    setPaused(!paused)
  }

  const clear = () => {
    samples.current.length = 0
    if (mode === 'song' && !videoId && !phrase) track.current.clear()
  }

  const loadLink = (e: React.FormEvent) => {
    e.preventDefault()
    if (!link.trim()) {
      song.stop()
      mic.stop()
      setVideoId(null)
      save('pt.video', '')
      setLinkError(null)
      return
    }
    const id = parseYouTubeId(link)
    if (!id) {
      setLinkError('That doesn’t look like a YouTube link. Paste the address of a video, e.g. https://youtu.be/…')
      return
    }
    // Keep hearing the tab (and recording) across videos; the new one plays when it's ready.
    setLinkError(null)
    setExpanded(false)
    setVideoId(id)
    save('pt.video', id)
  }

  const removeVideo = () => {
    setVideoId(null)
    setLink('')
    save('pt.video', '')
  }

  const forgetMelody = () => {
    if (!videoId) return
    track.current.clear()
    save(songKey(videoId), '')
    setLearned(0)
  }

  const singerAt = useCallback((t: number) => track.current.near(t), [])
  const reference = useCallback((from: number, to: number) => track.current.between(from, to), [])

  // Keep the current note readout moving if the video plays without song capture.
  const [, setTick] = useState(0)
  const playingUnheard = onVideo && video.playing && song.status !== 'listening'
  useEffect(() => {
    if (!playingUnheard) return
    const timer = window.setInterval(() => setTick((n) => n + 1), 500)
    return () => window.clearInterval(timer)
  }, [playingUnheard])

  const toggleRecord = async () => {
    if (recording) {
      recorder.stop()
      return
    }
    let voiceStream = mic.stream
    // Turn the mic on to record, unless it is busy listening to the song.
    if (!voiceStream && !(song.status === 'listening' && song.source === 'mic')) voiceStream = await mic.start()
    if (!voiceStream && !song.stream) return
    if (song.source === 'mic') recorder.start(voiceStream ?? song.stream, null)
    else recorder.start(voiceStream, song.stream)
  }

  const frame = mic.frame
  const reading = frame.frequency ? readNote(frame.frequency, a4) : null
  // Analysis frames arrive slightly behind the playback clock. Read the last
  // detected pitch while learning instead of sampling a future, empty slot.
  const liveMidi = song.frame.frequency ? frequencyToMidi(song.frame.frequency, a4) : null
  const singerNow = mode === 'song' ? (song.status === 'listening' ? liveMidi : track.current.near(now())) : null
  const userMidi = reading ? frequencyToMidi(reading.measured, a4) : null
  const cents =
    userMidi === null ? null : mode === 'song' ? (singerNow === null ? null : centsFromSinger(userMidi, singerNow, anyOctave)) : centsOff(userMidi, target)
  const grade = cents === null ? null : mode === 'song' ? singAlongAccuracy(cents) : accuracy(cents)
  const stats = mode === 'song' ? scoreAgainst(samples.current, now() - SCORE_SECONDS, singerAt, anyOctave) : scoreWindow(samples.current, now() - SCORE_SECONDS, target)
  const listening = mic.status === 'listening'
  const songListening = song.status === 'listening'
  const targetNote = target !== null ? noteFromMidi(target, a4) : null
  const singerNote = singerNow !== null ? noteFromMidi(Math.round(singerNow), a4) : null
  const micBusyWithSong = songListening && song.source === 'mic'
  const tabAudio = canCaptureTabAudio()
  const starting = song.status === 'starting' || mic.status === 'starting'
  const setup = mode === 'song' && !songListening && !listening && !recording
  const compact = mode === 'song' && !setup && !expanded && !starting && !video.error &&
    ((listening && (songListening || (onVideo && learned > 0) || !!phrase)) || (practiceSource === 'room' && micBusyWithSong)) && mic.status !== 'denied' && song.status !== 'denied'
  const learningVideo = micBusyWithSong && onVideo
  const voiceError = micErrorMessage(mic.status)
  const songError =
    song.status === 'no-audio' ? 'No audio was shared. Turn on Share tab audio in the sharing window and try again.'
    : song.status === 'denied' ? 'Access was cancelled or blocked. Allow access in your browser and try again.'
    : song.status === 'error' || song.status === 'unsupported' ? 'The singer’s audio couldn’t start in this browser.'
    : null

  const resetTimeline = () => {
    clock.current = { origin: performance.now(), pausedAt: null }
    samples.current.length = 0
    shift.current = 0
    pausedRef.current = false
    setPaused(false)
  }

  const tryPhrase = async () => {
    const next = phrase ?? roomPhrase(track.current, now())
    if (!next) {
      setRoomError('No clear notes yet. Have the singer hold a note for a moment, then try again.')
      return
    }
    song.stop()
    setExpanded(false)
    setPhrase(next)
    setRoomError('')
    track.current = next.track
    if (listening || await mic.start()) resetTimeline()
  }

  useEffect(() => {
    if (!phrase || paused || !listening) return
    const timer = window.setInterval(() => {
      if (now() < phrase.end) return
      clock.current.pausedAt = clock.current.origin + phrase.end * 1000
      pausedRef.current = true
      setPaused(true)
    }, 60)
    return () => window.clearInterval(timer)
  }, [phrase, paused, listening, now])

  const startSource = async (source: SongSource, sing: boolean) => {
    setExpanded(false)
    if (source === 'mic') mic.stop()
    if (!videoId) {
      setPhrase(null)
      setRoomError('')
      track.current = new MelodyTrack()
      resetTimeline()
    }
    const ok = await song.start(source)
    if (!ok) return
    if (sing && !listening) await mic.start()
    if (source !== 'screen' && onVideo) video.play()
  }

  const singWithSavedNotes = async () => {
    setExpanded(false)
    video.pause()
    song.stop()
    if (listening || await mic.start()) {
      samples.current.length = 0
      video.restart()
    }
  }

  const chooseSource = (source: PracticeSource) => {
    if (source === practiceSource || starting) return
    song.stop()
    mic.stop()
    setPhrase(null)
    setRoomError('')
    track.current = new MelodyTrack()
    resetTimeline()
    removeVideo()
    setLinkError(null)
    setExpanded(false)
    setPracticeSource(source)
  }

  const changeMode = (nextMode: Mode) => {
    if (nextMode === mode || starting) return
    setPhrase(null)
    setRoomError('')
    setDrone(false)
    mic.stop()
    setExpanded(false)
    setMode(nextMode)
  }

  const practiceBar = (
        <div className="bar">
          <div className={`score ${stats.onPitch === null ? '' : `score--${stats.onPitch >= 0.6 ? 'good' : stats.onPitch >= 0.3 ? 'ok' : 'off'}`}`} title={
              mode === 'song'
                ? `Over the last ${SCORE_SECONDS} seconds, how much of the singer's held notes you were within a half step of. Fast runs and slides between notes count much less.`
                : `Over the last ${SCORE_SECONDS} seconds, how much of your held notes were within 10 cents of ${targetNote ? targetNote.label : 'the nearest note'}. Fast runs and slides between notes count much less.`
            }>
            <strong>{stats.onPitch === null ? '—' : `${Math.round(stats.onPitch * 100)}%`}</strong>
            <span>{mode === 'song' ? 'within ½ step' : 'on pitch'}</span>
          </div>
          <div className="score">
            <strong>{stats.meanCents === null ? '—' : `±${Math.round(stats.meanCents)}`}</strong>
            <span>avg cents</span>
          </div>
          <div className="actions">
            <button type="button" className={`btn btn--rec ${recording ? 'btn--rec-on' : ''}`} onClick={() => void toggleRecord()} disabled={starting && !recording} aria-pressed={recording}>
              {recording ? `■ Stop recording · ${formatTime(recorder.elapsed)}` : '● Record'}
            </button>
            <button type="button" className="btn" onClick={onVideo ? (video.playing ? video.pause : video.play) : togglePause} disabled={(!listening && !songListening) || !!phrase} hidden={!!phrase} aria-pressed={onVideo ? !video.playing : paused}>
              {(onVideo ? !video.playing : paused) ? 'Resume' : 'Pause'}
            </button>
            <button type="button" className="btn" onClick={clear}>
              Clear
            </button>
            {listening && !compact ? (
              <button type="button" className="btn btn--quiet" onClick={mic.stop} disabled={starting}>
                Stop mic
              </button>
            ) : null}
          </div>
        </div>

  )

  return (
    <div className={compact ? 'app focused' : 'app'}>
      <header className="topbar">
        <h1 className="brand">
          <span className="brand__mark" aria-hidden="true">〽</span> Pitch Tracker
        </h1>
        <SuiteNav current="pitch-tracker" />
        <div className={`readout ${grade ? `readout--${grade}` : ''}`}>
          <span className="readout__note">
            {reading ? (
              <>
                {reading.name}
                <sub>{reading.octave}</sub>
              </>
            ) : (
              '–'
            )}
          </span>
          <span className="readout__detail">
            {reading ? (
              <>
                <span>{`${reading.measured.toFixed(1)} Hz`}</span>
                <span>
                  {cents !== null ? `${cents > 0 ? '+' : ''}${Math.round(cents)} ¢` : '—'}
                  {mode === 'song' ? (singerNote ? ` vs singer ${singerNote.label}` : '') : targetNote ? ` vs ${targetNote.label}` : ''}
                </span>
              </>
            ) : (
              <span className="readout__idle">{listening ? 'Listening…' : 'Your note'}</span>
            )}
          </span>
        </div>
      </header>

      <div className="modes" role="tablist" aria-label="Mode">
        <button type="button" role="tab" aria-selected={mode === 'song'} disabled={starting} className={`modes__item ${mode === 'song' ? 'modes__item--on' : ''}`} onClick={() => changeMode('song')}>
          Sing along
        </button>
        <button type="button" role="tab" aria-selected={mode === 'voice'} disabled={starting} className={`modes__item ${mode === 'voice' ? 'modes__item--on' : ''}`} onClick={() => changeMode('voice')}>
          My voice
        </button>
      </div>

      <main className={`layout${mode === 'song' ? ' layout--song' : ''}${setup ? ' layout--setup' : ''}`}>
        {mode === 'song' ? (
          <section className="video" aria-label="Song">
            {!setup && !starting && (compact || expanded) && (
              <div className="practice-tools">
                <button className="chip" type="button" onClick={() => setExpanded(!expanded)} disabled={starting}>
                  {compact ? 'Setup' : 'Back to practice'}
                </button>
                {compact && roomError && <p role="alert" className="video__note video__note--error">{roomError}</p>}
            {compact && practiceSource === 'room' && <button type="button" className="chip chip--on" onClick={() => void tryPhrase()}>{phrase ? 'Try again' : 'My turn'}</button>}
                {compact && listening && <button className="chip" type="button" onClick={mic.stop}>Stop mic</button>}
                {compact && songListening && <button type="button" className="chip" onClick={song.stop}>Stop {micBusyWithSong ? 'listening' : 'sharing'}</button>}
                {compact && onVideo && <button type="button" className="chip" onClick={video.restart}>Restart video</button>}
              </div>
            )}

            {compact && roomError && <p role="alert" className="video__note video__note--error">{roomError}</p>}
            {compact && practiceSource === 'room' && !phrase && <p className="hint">Have your friend sing alone. Choose My turn to follow their last 15 seconds of notes.</p>}
            {compact && onVideo && songListening && (
              <p className="hint">
                {classic ? 'Following live. Replay a section to see the singer’s notes ahead.' : 'Following live. The singer’s current note is highlighted in cyan on the right.'}
              </p>
            )}
            {compact && onVideo && !songListening && <p className="hint">Following saved notes. Open Setup to learn a new section.</p>}
            <section className="source-card" aria-labelledby="source-title">
              <h2 id="source-title">{setup ? 'Who are you singing with?' : 'Practice source'}</h2>
              <div className="sources" role="group" aria-label="Singer source">
                {practiceSources.filter(({ id }) => id !== 'screen' || tabAudio).map(({ id, label }) => (
                  <button key={id} type="button" className="chip" aria-pressed={practiceSource === id} disabled={starting} onClick={() => chooseSource(id)}>
                    {label}
                  </button>
                ))}
              </div>
              {practiceSource === 'youtube' && (
                <>
                  <form className="video__form" onSubmit={loadLink}>
                    <label className="visually-hidden" htmlFor="yt-link">Paste YouTube link</label>
                    <input id="yt-link" type="text" inputMode="url" autoComplete="off" spellCheck={false} placeholder="Paste YouTube link" value={link} onChange={(e) => setLink(e.target.value)} disabled={starting} />
                    <button type="submit" className="btn" disabled={starting || !link.trim()}>Load video</button>
                  </form>
                  {linkError && <p className="video__note video__note--error" role="alert">{linkError}</p>}
                  {!videoId && <p className="hint">Choose a song with a clear lead vocal. Headphones help the mic hear just you.</p>}
                  {video.status === 'loading' && <p className="hint" role="status">Loading video…</p>}
                  {onVideo && (
                    <>
                      {!songListening && !listening && tabAudio && (
                        <p className="hint">In the sharing window, choose this tab and turn on Share tab audio. Wear headphones so your mic hears your voice clearly.</p>
                      )}
                      {learningVideo
                        ? <p className="hint">Learning the melody. Stay quiet for this pass, then put on headphones and choose Sing with saved notes.</p>
                        : !tabAudio && !songListening && !listening && <p className="hint">To learn with the mic, play the video out loud and stay quiet. Then sing with the saved melody using headphones.</p>}
                      <div className="row">
                        {!songListening && tabAudio && (
                          <button type="button" className="primary" disabled={starting} onClick={() => void startSource('this-tab', true)}>Share audio &amp; sing</button>
                        )}
                        {!songListening && tabAudio && !listening && (
                          <button type="button" className="chip" disabled={starting} onClick={() => void startSource('this-tab', false)}>Listen only</button>
                        )}
                        {!songListening && !listening && (
                          <button type="button" className={tabAudio ? 'chip' : 'primary'} disabled={starting} onClick={() => void startSource('mic', false)}>Learn with the mic</button>
                        )}
                        {learned > 0 && !listening && (learningVideo || !songListening) && (
                          <button type="button" className={learningVideo ? 'primary' : 'chip'} disabled={starting} onClick={() => void singWithSavedNotes()}>Sing with saved notes</button>
                        )}
                        {listening && <button type="button" className="chip" disabled={starting} onClick={video.restart}>Restart video</button>}
                      </div>
                    </>
                  )}
                </>
              )}
              {practiceSource === 'screen' && (
                <>
                  <p className="hint">Play the song in another tab. In the sharing window, select that tab and turn on Share tab audio. Use headphones so your mic hears your voice clearly.</p>
                  {!songListening && <button type="button" className="primary" disabled={starting} onClick={() => void startSource('screen', true)}>Share another tab &amp; sing</button>}
                </>
              )}
              {practiceSource === 'room' && (
                <>
                  <p className="hint">{phrase
                    ? 'Follow the saved notes after the two-second count-in. Only the pitch pattern is kept for this exercise.'
                    : songListening ? 'Let the other person sing alone, then choose My turn. The last 15 seconds of notes will become your guide.'
                    : 'Take turns with a friend. Let them sing a short phrase, then match their notes on the screen. One microphone can’t separate two voices.'}</p>
                  {!compact && roomError && <p role="alert" className="video__note video__note--error">{roomError}</p>}
                  {(songListening || phrase) && <button className="primary" type="button" disabled={starting} onClick={() => void tryPhrase()}>{phrase ? 'Try again' : 'My turn'}</button>}
                  {!songListening && <button type="button" className={phrase ? 'chip' : 'primary'} disabled={starting} onClick={() => void startSource('mic', false)}>{phrase ? 'New phrase' : 'Listen to the singer'}</button>}
                </>
              )}
              {(!setup || starting) && <><div className="row source-status">
                <span role="status">Singer audio · {phrase ? 'Saved phrase' : songListening ? 'Listening' : song.status === 'starting' ? 'Connecting…' : 'Off'}</span>
                {songListening && <button type="button" className="chip" disabled={starting} onClick={song.stop}>Stop singer audio</button>}
              </div>
              <div className="row source-status">
                <span role="status">Your mic · {listening ? 'On' : mic.status === 'starting' ? 'Starting…' : micBusyWithSong ? 'Used for singer audio' : 'Off'}</span>
                {!listening && songListening && !micBusyWithSong && <button type="button" className="primary" disabled={starting} onClick={() => void mic.start()}>Turn on my mic</button>}
              </div>
              </>}
              {songError && <p className="video__note video__note--error" role="alert">{songError}</p>}
              {playingUnheard && !learned && <p role="status" className="hint">The video is playing without pitch tracking. {tabAudio ? 'Share this tab with audio to follow the singer.' : 'Choose Learn with the mic to hear the singer.'}</p>}
              {voiceError && <p className="video__note video__note--error" role="alert">{voiceError}</p>}
              {isEmbedded() && <a className="chip" href={window.location.href} target="_blank" rel="noopener noreferrer">Open Pitch Tracker in its own tab</a>}
            </section>
            <div className={`video__frame ${videoId ? '' : 'video__frame--empty'}`}>
              <div ref={playerHost} className="video__player" />
            </div>
            {video.error && <p className="video__note video__note--error" role="alert">{video.error}</p>}
            {onVideo && <PhraseLoop key={videoId} position={video.position} seek={video.seek} playing={video.playing} ended={video.ended} />}
            {videoId && (
              <p className="video__note">
                {learned > 0 ? `Singer’s notes saved for ${formatTime(learned)} of this video.` : 'No singer notes saved yet.'}{' '}
                {learned > 0 && <button type="button" className="linkish" onClick={forgetMelody} disabled={starting}>Forget notes</button>}
                <button type="button" className="linkish" disabled={starting} onClick={() => { song.stop(); mic.stop(); removeVideo() }}>Remove video</button>
              </p>
            )}
          </section>
        ) : null}

        {setup && (
          <section className="guide-example" aria-label="Pitch matching example">
            <h2>How to read the lines</h2>
            <svg viewBox="0 0 320 108" role="img" aria-label="Your example notes rise toward the singer’s notes">
              <path d="M10 46 H96 L113 30 H220" fill="none" stroke="#55ddff" strokeWidth="4" strokeLinecap="round" />
              <path d="M10 84 Q50 80 80 84 T119 70 L168 64 Q192 61 220 30" fill="none" stroke="#ffa066" strokeWidth="4" strokeLinecap="round" />
              <text x="232" y="30" fill="#55ddff">Singer</text>
              <text x="232" y="56" fill="#ffa066">You</text>
            </svg>
            <p>In this example your voice starts low. Sing a little higher until the two lines meet.</p>
          </section>
        )}

        <div className="practice">
          {mode === 'song' && !setup && (
            <div className="coach">
              <span className="coach__singer">Singer <strong>{singerNote?.label ?? '—'}</strong></span>
              <span className="coach__you">You <strong>{listening ? (reading?.label ?? '—') : '—'}</strong></span>
              <strong className="coach__cue">{phrase && paused ? 'Phrase complete' : phrase && now() < 2 ? 'Get ready · ' + Math.ceil(2 - now()) : !listening ? 'Listening to the singer' : !singerNote ? 'Waiting for a singer note' : cents === null ? 'Sing a note' : Math.abs(cents) <= 25 ? 'On pitch' : cents < 0 ? 'Sing higher ↑' : 'Sing lower ↓'}</strong>
            </div>
          )}
        <div className="stage">
          <Roll
            samples={samples}
            now={now}
            range={range}
            windowSeconds={windowSeconds}
            lineWidth={LINE_WIDTHS[lineWidth]}
            classic={classic}
            singerMidi={singerNow}
            target={mode === 'song' ? null : target}
            a4={a4}
            onPick={pick}
            reference={mode === 'song' ? reference : undefined}
            solo={mode === 'song'}
            accuracyColours={accuracyColours}
          />
          {mode === 'voice' && !listening && (
            <div className="stage__overlay">
              <MicGate status={mic.status} onStart={() => void mic.start()} />
            </div>
          )}
          {mode === 'song' && !setup ? (
            <div className={`legend ${accuracyColours ? 'legend--graded' : ''}`} aria-hidden="true">
              <span className="legend__singer">Singer</span>
              <span className="legend__you">You</span>
              {accuracyColours ? (
                <span className="legend__grades">
                  <i className="good" /> ±10¢ <i className="ok" /> ±25¢ <i className="off" /> off
                </span>
              ) : null}
            </div>
          ) : null}
          {paused && !phrase ? <div className="stage__badge">Paused</div> : null}
          {recording ? (
            <div className="stage__rec" role="status">
              <span className="live__dot" aria-hidden="true" /> REC {formatTime(recorder.elapsed)}
            </div>
          ) : null}
        </div>
        {mode === 'song' && practiceBar}
        </div>

        <aside className="side">
        {mode === 'voice' && practiceBar}
        <Takes takes={recorder.takes} status={recorder.status} onRemove={recorder.remove} />

        <section className="panel" aria-label="Settings">
          {mode === 'voice' ? (
          <>
          <div className="field">
            <span>Target note</span>
            <div className="target">
              <button type="button" className="round" onClick={() => setTarget((t) => (t === null ? 57 : Math.max(24, t - 1)))} aria-label="Target down a semitone">
                −
              </button>
              <output>{targetNote ? `${targetNote.label} · ${targetNote.frequency.toFixed(1)} Hz` : 'None (nearest note)'}</output>
              <button type="button" className="round" onClick={() => setTarget((t) => (t === null ? 57 : Math.min(96, t + 1)))} aria-label="Target up a semitone">
                +
              </button>
              {target !== null ? (
                <button type="button" className="chip" onClick={() => setTarget(null)}>
                  Clear
                </button>
              ) : null}
            </div>
          </div>
          <div className="field">
            <span>Reference</span>
            <div className="row">
              <button type="button" className="chip" disabled={target === null} onClick={() => target !== null && voice.pluck(midiToFrequency(target, a4), 1.2)}>
                ▶ Play target
              </button>
              <label className="toggle">
                <input type="checkbox" checked={drone} onChange={(e) => setDrone(e.target.checked)} disabled={target === null} />
                <span>Drone (hold the note; use headphones)</span>
              </label>
            </div>
          </div>
          </>
          ) : null}
          {mode === 'song' && (
            <label className="toggle">
              <input type="checkbox" checked={anyOctave} onChange={(e) => { samples.current.length = 0; setAnyOctave(e.target.checked) }} />
              <span>Count any octave</span>
            </label>
          )}
          {mode === 'song' && (
            <label className="field mix">
              <span>Recording mix</span>
              <div className="mix__row">
                <span>Voice</span>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={balance}
                  onChange={(e) => setBalance(parseBalance(e.target.value))}
                  aria-valuetext={balance === 0.5 ? 'Even' : balance < 0.5 ? 'More voice' : 'More song'}
                />
                <span>Song</span>
              </div>
            </label>
          )}
          <details className="viewsettings">
            <summary>
              <span>View</span>
              <span className="viewsettings__now">
                {preset.range ? preset.name : `${octaves} octaves`} · {windowSeconds}s
              </span>
            </summary>
            <div className="viewsettings__body">
          <label className="field">
            <span>Range</span>
            <select value={presetId} onChange={(e) => setPresetId(e.target.value)}>
              {RANGE_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <div className="field">
            <span>Octaves shown</span>
            <div className="row" role="radiogroup" aria-label="Octaves shown">
              {OCTAVE_CHOICES.map((o) => (
                <button
                  key={o}
                  type="button"
                  role="radio"
                  aria-checked={octaves === o}
                  className={`chip ${octaves === o ? 'chip--on' : ''}`}
                  onClick={() => {
                    setOctaves(o)
                    // A fixed range ignores this, so switch back to following your voice.
                    setPresetId('auto')
                  }}
                >
                  {o}
                </button>
              ))}
            </div>
          </div>
          <div className="field">
            <span>Line</span>
            <div className="row" role="radiogroup" aria-label="Line thickness">
              {(Object.keys(LINE_WIDTHS) as LineWidth[]).map((w) => (
                <button key={w} type="button" role="radio" aria-checked={lineWidth === w} className={`chip ${lineWidth === w ? 'chip--on' : ''}`} onClick={() => setLineWidth(w)}>
                  {w[0]!.toUpperCase() + w.slice(1)}
                </button>
              ))}
            </div>
          </div>
          <label className="toggle">
            <input type="checkbox" checked={classic} onChange={(e) => setClassic(e.target.checked)} />
            <span>Classic layout</span>
          </label>
          {mode === 'song' ? (
            <label className="toggle">
              <input type="checkbox" checked={accuracyColours} onChange={(e) => setAccuracyColours(e.target.checked)} />
              <span>Colour both lines by pitch accuracy (green within 10 cents of a note, yellow within 25, red beyond)</span>
            </label>
          ) : null}
          <div className="field">
            <span>Time shown</span>
            <div className="row" role="radiogroup" aria-label="Time shown">
              {WINDOWS.map((s) => (
                <button key={s} type="button" role="radio" aria-checked={windowSeconds === s} className={`chip ${windowSeconds === s ? 'chip--on' : ''}`} onClick={() => setWindowSeconds(s)}>
                  {s}s
                </button>
              ))}
            </div>
          </div>
          <label className="field">
            <span>Reference pitch</span>
            <select value={a4} onChange={(e) => setA4(clampA4(Number(e.target.value)))}>
              {[415, 432, 440, 442].map((v) => (
                <option key={v} value={v}>
                  A4 = {v} Hz
                </option>
              ))}
            </select>
          </label>
            </div>
          </details>
        </section>
        </aside>
      </main>

      <footer className="footer">
        {setup ? 'Pitch analysis runs on your device.' : mode === 'song'
          ? <>
              {classic
                ? 'The middle line marks now. Upcoming singer notes scroll in from the right.'
                : 'Current notes appear on the right. Cyan highlights the singer’s note and orange highlights yours.'}
              {accuracyColours
                ? ' The singer’s line follows the blue band. Both lines turn green within 10 cents of a note, yellow within 25, and red beyond.'
                : ' The singer’s line is cyan and yours is orange.'}
              {' Audio stays on your device.'}
            </>
          : `${classic ? 'Your pitch starts at the middle line' : 'Your pitch appears beside the highlighted note on the right'} and scrolls left. Tap any lane to hear that note and aim for it. Green is within 10 cents, yellow within 25. Audio stays on your device.`}{' '}
        <a href="https://github.com/ronpicard/pitch-tracker" target="_blank" rel="noopener noreferrer">
          Source
        </a>
      </footer>
    </div>
  )
}

function micErrorMessage(status: MicStatus) {
  if (status === 'denied') return 'Microphone access was denied. Allow it in your browser’s site settings and try again.'
  if (status === 'unsupported') return 'No microphone was found, or this browser can’t record audio.'
  if (status === 'error') return 'The microphone couldn’t start. Try again.'
  return null
}

function MicGate({ status, onStart }: { status: MicStatus; onStart: () => void }) {
  if (status === 'denied' && isEmbedded()) {
    return (
      <div className="gate">
        <p>The microphone is blocked inside this embedded preview.</p>
        <a className="primary" href={window.location.href} target="_blank" rel="noopener noreferrer">
          Open Pitch Tracker in its own tab
        </a>
      </div>
    )
  }
  return (
    <div className="gate">
      <button type="button" className="primary" onClick={onStart} disabled={status === 'starting'}>
        {status === 'starting' ? 'Starting…' : 'Start singing'}
      </button>
      {micErrorMessage(status) && <p>{micErrorMessage(status)}</p>}
      {status === 'idle' ? <p>Sing, hum, or play one note at a time.</p> : null}
    </div>
  )
}

function Takes({ takes, status, onRemove }: { takes: Take[]; status: string; onRemove: (id: number) => void }) {
  if (!takes.length && status !== 'unsupported' && status !== 'error') return null
  return (
    <section className="panel takes" aria-label="Recordings">
      <div className="field">
        <span>Recordings</span>
        {status === 'unsupported' ? <p className="hint">This browser can’t record audio.</p> : null}
        {status === 'error' ? <p className="hint">The recording couldn’t start. Try again.</p> : null}
        <ol className="takes__list">
          {takes.map((take, i) => (
            <li key={take.id} className="take">
              <div className="take__head">
                <strong>Take {takes.length - i}</strong>
                <span>{formatTime(take.seconds)}</span>
              </div>
              <audio controls preload="metadata" src={take.url} onLoadedMetadata={fixDuration} />
              <div className="row">
                <a className="chip" href={take.url} download={take.name}>
                  ⬇ Download
                </a>
                <button type="button" className="chip" onClick={() => onRemove(take.id)}>
                  Delete
                </button>
              </div>
            </li>
          ))}
        </ol>
        <p className="hint">Recordings stay on this page until you leave it. Download the ones you want to keep.</p>
      </div>
    </section>
  )
}

/**
 * Chrome's recorded WebM carries no duration, so the player can't seek. Asking
 * for a far-off time makes it scan to the end and learn the real length.
 */
function fixDuration(e: React.SyntheticEvent<HTMLAudioElement>) {
  const audio = e.currentTarget
  if (Number.isFinite(audio.duration)) return
  const rewind = () => {
    audio.removeEventListener('durationchange', rewind)
    audio.currentTime = 0
  }
  audio.addEventListener('durationchange', rewind)
  audio.currentTime = 1e101
}

function formatTime(seconds: number): string {
  const s = Math.round(seconds)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
