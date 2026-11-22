import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { clampA4, frequencyToMidi, midiToFrequency, noteFromMidi, readNote } from './audio/notes'
import { useRecorder, type Take } from './audio/recorder'
import { ToneVoice } from './audio/tone'
import { isEmbedded, useMicPitch, type MicStatus, type PitchFrame } from './audio/useMicPitch'
import { canCaptureTabAudio, useSongPitch, type SongSource, type SongStatus } from './audio/useSongPitch'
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
import { load, migrateSettings, save } from './storage'
import { useYouTube } from './youtube'

/** History kept: the longest window plus a margin, so the left edge never runs dry. */
const KEEP_SECONDS = 65
const SCORE_SECONDS = 10

type Mode = 'voice' | 'song'

const songKey = (id: string) => `pt.song.${id}`

migrateSettings()

export function App() {
  const [presetId, setPresetId] = useState(() => findPreset(load('pt.range')).id)
  const [windowSeconds, setWindowSeconds] = useState(() => parseWindow(load('pt.window')))
  const [a4, setA4] = useState(() => clampA4(Number(load('pt.a4') ?? 440)))
  const [target, setTarget] = useState<number | null>(null)
  const [drone, setDrone] = useState(false)
  const [paused, setPaused] = useState(false)
  const [octaves, setOctaves] = useState(() => parseOctaves(load('pt.octaves')))
  const [lineWidth, setLineWidth] = useState<LineWidth>(() => parseLineWidth(load('pt.line')))
  const span = Math.round(octaves * 12)
  const spanRef = useRef(span)
  spanRef.current = span
  const [autoRange, setAutoRange] = useState<Range>(() => resizeRange({ low: 52, high: 70 }, span))
  const [mode, setMode] = useState<Mode>('song') // Always opens in Sing along
  const [videoId, setVideoId] = useState<string | null>(() => parseYouTubeId(load('pt.video') ?? ''))
  const [link, setLink] = useState(() => (videoId ? `https://youtu.be/${videoId}` : ''))
  const [linkError, setLinkError] = useState<string | null>(null)
  const [anyOctave, setAnyOctave] = useState(() => load('pt.octave') !== '0')
  // Sing along: colour both lines by accuracy (on) or draw them cyan and orange (off).
  const [accuracyColours, setAccuracyColours] = useState(() => load('pt.colours') !== '0')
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
        shift.current = octaveShift(midi, track.current.at(t), shift.current)
        midi += 12 * shift.current
      } else {
        shift.current = 0
      }
      list.push({ t, midi })
      trim(list, t, KEEP_SECONDS)
      if (modeRef.current === 'voice' || !onVideoRef.current) follow(midi)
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
  // Records your mic mixed with the song whenever the app is hearing it.
  const recorder = useRecorder([mic.stream, song.stream])
  const recording = recorder.status === 'recording'

  useEffect(() => save('pt.range', presetId), [presetId])
  useEffect(() => save('pt.window', String(windowSeconds)), [windowSeconds])
  useEffect(() => save('pt.line', lineWidth), [lineWidth])
  useEffect(() => {
    save('pt.octaves', String(octaves))
    setAutoRange((r) => resizeRange(r, span))
  }, [octaves, span])
  useEffect(() => save('pt.a4', String(a4)), [a4])
  useEffect(() => save('pt.octave', anyOctave ? '1' : '0'), [anyOctave])
  useEffect(() => save('pt.colours', accuracyColours ? '1' : '0'), [accuracyColours])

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
    if (!onVideo) return
    const timer = window.setInterval(() => {
      const t = now()
      let midi: number | null = null
      // Look a little back too, so the roll follows a song while it is being learned.
      for (let dt = -0.3; dt <= 1 && midi === null; dt += 0.1) midi = track.current.at(t + dt)
      follow(midi)
    }, 100)
    return () => window.clearInterval(timer)
  }, [onVideo, now, follow])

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
    if (mode === 'song' && !videoId) track.current.clear()
  }

  const loadLink = (e: React.FormEvent) => {
    e.preventDefault()
    if (!link.trim()) {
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

  const singerAt = useCallback((t: number) => track.current.at(t), [])
  const reference = useCallback((from: number, to: number) => track.current.between(from, to), [])

  // A YouTube video plays in YouTube's own frame, so the app hears it only while
  // this tab's audio is shared (or the mic listens). Re-check every half second
  // while it plays unheard, to say so instead of showing an empty roll.
  const [, setTick] = useState(0)
  const playingUnheard = onVideo && video.playing && song.status !== 'listening'
  useEffect(() => {
    if (!playingUnheard) return
    const timer = window.setInterval(() => setTick((n) => n + 1), 500)
    return () => window.clearInterval(timer)
  }, [playingUnheard])
  const showDeaf = playingUnheard && track.current.between(now() - 1.5, now() + 0.5).every((s) => s.midi === null)

  const toggleRecord = async () => {
    if (recording) {
      recorder.stop()
      return
    }
    let voiceStream = mic.stream
    // Turn the mic on to record, unless it is busy listening to the song.
    if (!voiceStream && !(song.status === 'listening' && song.source === 'mic')) voiceStream = await mic.start()
    if (!voiceStream && !song.stream) return
    recorder.start([voiceStream, song.stream])
  }

  /** One tap: hear the video (tab audio, or the mic on phones), turn on your mic if possible, then play. */
  const playAndSing = async () => {
    const tabAudio = canCaptureTabAudio()
    if (!tabAudio && listening) mic.stop()
    const ok = await song.start(tabAudio ? 'this-tab' : 'mic')
    if (!ok) return
    if (tabAudio && !listening) await mic.start()
    video.play()
  }

  const frame = mic.frame
  const reading = frame.frequency ? readNote(frame.frequency, a4) : null
  const singerNow = mode === 'song' ? track.current.at(now()) : null
  const userMidi = reading ? frequencyToMidi(reading.measured, a4) : null
  const cents =
    userMidi === null ? null : mode === 'song' ? (singerNow === null ? null : centsFromSinger(userMidi, singerNow, anyOctave)) : centsOff(userMidi, target)
  const grade = cents === null ? null : mode === 'song' ? singAlongAccuracy(cents) : accuracy(cents)
  const stats = mode === 'song' ? scoreAgainst(samples.current, now() - SCORE_SECONDS, singerAt, anyOctave) : scoreWindow(samples.current, now() - SCORE_SECONDS, target)
  const listening = mic.status === 'listening'
  const songListening = song.status === 'listening'
  const targetNote = target !== null ? noteFromMidi(target, a4) : null
  const singerNote = singerNow !== null ? noteFromMidi(Math.round(singerNow), a4) : null
  const songFrame = song.frame
  const singerLive = songFrame.frequency ? readNote(songFrame.frequency, a4) : null
  const micBusyWithSong = songListening && song.source === 'mic'
  const showGate = mode === 'voice' ? !listening : !listening && !songListening && !onVideo

  return (
    <div className="app">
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
        <button type="button" role="tab" aria-selected={mode === 'voice'} className={`modes__item ${mode === 'voice' ? 'modes__item--on' : ''}`} onClick={() => setMode('voice')}>
          🎤 My voice
        </button>
        <button type="button" role="tab" aria-selected={mode === 'song'} className={`modes__item ${mode === 'song' ? 'modes__item--on' : ''}`} onClick={() => setMode('song')}>
          🎵 Sing along
        </button>
      </div>

      <main className={`layout ${mode === 'song' ? 'layout--song' : ''}`}>
        {mode === 'song' ? (
          <section className="video" aria-label="Song">
            <SongControls section="hear"
              hasVideo={onVideo}
              playing={video.playing}
              song={song}
              singerLive={singerLive ? `${singerLive.label}` : null}
              listening={listening}
              micStatus={mic.status}
              micBusyWithSong={micBusyWithSong}
              anyOctave={anyOctave}
              onAnyOctave={(on) => {
                // Your line was drawn for the old setting; start it fresh.
                samples.current.length = 0
                setAnyOctave(on)
              }}
              onListen={(source) => {
                if (source === 'mic' && listening) mic.stop()
                // Start the video once its audio is being heard, so the first notes aren't missed.
                void song.start(source).then((ok) => {
                  if (ok && onVideo && source !== 'screen') video.play()
                })
              }}
              onSing={() => void mic.start()}
              onPlayAndSing={() => void playAndSing()}
              onRestart={video.restart}
  linkForm={
                <>
                  <form className="video__form" onSubmit={loadLink}>
                    <label className="visually-hidden" htmlFor="yt-link">
                      YouTube link
                    </label>
                    <input id="yt-link" type="text" inputMode="url" autoComplete="off" spellCheck={false} placeholder="Or paste a YouTube link" value={link} onChange={(e) => setLink(e.target.value)} />
                    <button type="submit" className="btn">
                      Load
                    </button>
                  </form>
                  {linkError ? <p className="video__note video__note--error">{linkError}</p> : null}
                </>
              }
            />
            <div className={`video__frame ${videoId ? '' : 'video__frame--empty'}`}>
              <div ref={playerHost} className="video__player" />
            </div>
            {video.error ? <p className="video__note video__note--error">{video.error}</p> : null}
            {videoId ? (
              <p className="video__note">
                {learned > 0 ? `Singer’s notes learned for ${formatTime(learned)} of this video.` : 'The singer’s notes haven’t been learned yet. Listen to the song once to learn them.'}{' '}
                {learned > 0 ? (
                  <button type="button" className="linkish" onClick={forgetMelody}>
                    Forget
                  </button>
                ) : null}
                <button type="button" className="linkish" onClick={removeVideo}>
                  Remove video
                </button>
              </p>
            ) : null}
          </section>
        ) : null}

        <div className="stage">
          <Roll
            samples={samples}
            now={now}
            range={range}
            windowSeconds={windowSeconds}
            lineWidth={LINE_WIDTHS[lineWidth]}
            target={mode === 'song' ? null : target}
            a4={a4}
            onPick={pick}
            reference={mode === 'song' ? reference : undefined}
            solo={mode === 'song'}
            accuracyColours={accuracyColours}
          />
          {showDeaf ? (
            <div className="notice" role="status">
              <p>
                <strong>🔇 The app can’t hear this video yet.</strong> It plays in YouTube’s own player, and your browser only lets the app hear it when you share this tab’s audio.
              </p>
              <button type="button" className="chip chip--on" onClick={() => void playAndSing()}>
                {canCaptureTabAudio() ? '🎧 Share the audio and sing along' : '🎙️ Listen with the mic'}
              </button>
            </div>
          ) : null}
          {showGate ? (
            <div className="stage__overlay">
              {mode === 'voice' ? (
                <MicGate status={mic.status} onStart={() => void mic.start()} />
              ) : (
                <div className="gate">
                  <p>Load a YouTube video, or listen to a song playing anywhere, to see the singer’s notes. Then sing along and compare.</p>
                </div>
              )}
            </div>
          ) : null}
          {mode === 'song' && !showGate ? (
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
          {paused ? <div className="stage__badge">Paused</div> : null}
          {recording ? (
            <div className="stage__rec" role="status">
              <span className="live__dot" aria-hidden="true" /> REC {formatTime(recorder.elapsed)}
            </div>
          ) : null}
        </div>

        <aside className="side">
        <div className="bar">
          <div className={`score ${stats.onPitch === null ? '' : `score--${stats.onPitch >= 0.6 ? 'good' : stats.onPitch >= 0.3 ? 'ok' : 'off'}`}`} title={
              mode === 'song'
                ? `Over the last ${SCORE_SECONDS} seconds, how much of the singer's held notes you were within a half step of. Fast runs and slides between notes count much less.`
                : `Over the last ${SCORE_SECONDS} seconds, how much of your held notes were within 10 cents of ${targetNote ? targetNote.label : 'the nearest note'}. Fast runs and slides between notes count much less.`
            }>
            <strong>{stats.onPitch === null ? '—' : `${Math.round(stats.onPitch * 100)}%`}</strong>
            <span>on pitch</span>
          </div>
          <div className="score">
            <strong>{stats.meanCents === null ? '—' : `±${Math.round(stats.meanCents)}`}</strong>
            <span>avg cents</span>
          </div>
          <div className="actions">
            <button type="button" className={`btn btn--rec ${recording ? 'btn--rec-on' : ''}`} onClick={() => void toggleRecord()} aria-pressed={recording}>
              {recording ? `■ Stop recording · ${formatTime(recorder.elapsed)}` : '● Record'}
            </button>
            <button type="button" className="btn" onClick={togglePause} disabled={(!listening && !songListening) || onVideo} aria-pressed={paused}>
              {paused ? '▶ Resume' : '❚❚ Pause'}
            </button>
            <button type="button" className="btn" onClick={clear}>
              Clear
            </button>
            {listening ? (
              <button type="button" className="btn btn--quiet" onClick={mic.stop}>
                Stop mic
              </button>
            ) : null}
          </div>
        </div>

        <Takes takes={recorder.takes} status={recorder.status} onRemove={recorder.remove} />

        {mode === 'song' ? (
          <SongControls section="sing"
            hasVideo={onVideo}
            playing={video.playing}
            song={song}
            singerLive={singerLive ? `${singerLive.label}` : null}
            listening={listening}
            micStatus={mic.status}
            micBusyWithSong={micBusyWithSong}
            anyOctave={anyOctave}
            onAnyOctave={(on) => {
              // Your line was drawn for the old setting; start it fresh.
              samples.current.length = 0
              setAnyOctave(on)
            }}
            onListen={(source) => {
              if (source === 'mic' && listening) mic.stop()
              // Start the video once its audio is being heard, so the first notes aren't missed.
              void song.start(source).then((ok) => {
                if (ok && onVideo && source !== 'screen') video.play()
              })
            }}
            onSing={() => void mic.start()}
            onPlayAndSing={() => void playAndSing()}
            onRestart={video.restart}
          />
        ) : null}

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
        {mode === 'song'
          ? accuracyColours
            ? 'Now is the middle line: the singer (the line on the blue band) scrolls in from the right, and your line trails off to the left. Each is green within 10 cents of a note, yellow within 25, red beyond. Audio stays on your device.'
            : 'Now is the middle line: the singer (cyan) scrolls in from the right, and your line (orange) trails off to the left. Audio stays on your device.'
          : 'Now is the middle line, with your pitch trailing off to the left. Tap any lane to hear that note and aim for it. Green is within 10 cents, yellow within 25. Audio stays on your device.'}{' '}
        <a href="https://github.com/ronpicard/pitch-tracker" target="_blank" rel="noopener noreferrer">
          Source
        </a>
      </footer>
    </div>
  )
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
        {status === 'starting' ? 'Starting…' : '🎤 Start singing'}
      </button>
      {status === 'denied' ? <p>Microphone access was denied. Allow it in your browser’s site settings and try again.</p> : null}
      {status === 'unsupported' ? <p>No microphone was found, or this browser can’t record audio.</p> : null}
      {status === 'error' ? <p>The microphone couldn’t start. Try again.</p> : null}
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

type SongControlsProps = {
  /** `hear`: step 1, getting the song's audio (top of the column). `sing`: step 2, your mic. */
  section: 'hear' | 'sing'
  /** The YouTube link box, shown under the listen buttons. */
  linkForm?: React.ReactNode
  hasVideo: boolean
  playing: boolean
  song: { status: SongStatus; source: SongSource | null; stop: () => void }
  singerLive: string | null
  listening: boolean
  micStatus: MicStatus
  micBusyWithSong: boolean
  anyOctave: boolean
  onAnyOctave: (on: boolean) => void
  onListen: (source: SongSource) => void
  onSing: () => void
  onPlayAndSing: () => void
  onRestart: () => void
}

function SongControls({ section, linkForm, hasVideo, playing, song, singerLive, listening, micStatus, micBusyWithSong, anyOctave, onAnyOctave, onListen, onSing, onPlayAndSing, onRestart }: SongControlsProps) {
  const tabAudio = canCaptureTabAudio()
  const songOn = song.status === 'listening'
  const blocked = (song.status === 'denied' || micStatus === 'denied') && isEmbedded()
  if (section === 'hear')
    return (
      <section className="panel songpanel" aria-label="Hear the singer">
        <div className="field">
        <span>1 · Hear the singer</span>
        {songOn ? (
          <div className="row">
            <span className="live">
              <span className="live__dot" aria-hidden="true" />
              {song.source === 'mic' ? 'Listening through the mic' : song.source === 'this-tab' ? 'Listening to the video' : 'Listening to shared audio'}
              {singerLive ? ` · ${singerLive}` : ''}
            </span>
            <button type="button" className="chip" onClick={song.stop}>
              Stop
            </button>
          </div>
        ) : (
          <div className="row">
            {hasVideo ? (
              <button
                type="button"
                className="chip chip--on"
                onClick={onPlayAndSing}
                title={tabAudio ? 'Share this tab’s audio, turn on your mic, and play the video' : 'Listen to the video through the mic and play it'}
              >
                {tabAudio ? '▶ Play & sing along' : '▶ Play & learn the notes'}
              </button>
            ) : null}
            {hasVideo && tabAudio ? (
              <button type="button" className="chip" onClick={() => onListen('this-tab')} title="Share this tab with its audio so the app can hear the video, without your mic">
                🎧 Listen only
              </button>
            ) : null}
            {!hasVideo && tabAudio ? (
              <button type="button" className="chip" onClick={() => onListen('screen')} title="Share another tab or your screen with its audio, e.g. Spotify or a music app">
                🖥️ Listen to a tab or app
              </button>
            ) : null}
          </div>
        )}
        {linkForm}
        {songOn ? null : (
          <div className="row">
            <button type="button" className="chip" onClick={() => onListen('mic')}>
              🎙️ Listen with the mic
            </button>
          </div>
        )}
        <p className="hint">
          {song.status === 'no-audio'
            ? 'Nothing to hear: tick “Share tab audio” (or “Share system audio”) in the sharing window and try again.'
            : song.status === 'denied' && !isEmbedded()
              ? 'Sharing was cancelled or blocked.'
              : song.status === 'unsupported' || song.status === 'error'
                ? 'The song’s audio couldn’t be opened in this browser. Try “Listen with the mic”.'
                : songOn
                  ? null
                  : hasVideo
                  ? tabAudio
                    ? 'In the sharing window choose this tab and keep “Share tab audio” on; wear headphones. The singer’s line (cyan) and yours (orange) draw together, and the singer’s notes are saved, so next time you see them coming.'
                    : 'The mic listens to the video playing out loud and saves the singer’s notes. Then put on headphones and sing along on the next play.'
                  : tabAudio
                    ? 'Pick the tab playing the song (or your entire screen with system audio) and its singer’s line appears live. Keep Pitch Tracker visible beside it.'
                    : 'Play a song out loud near your phone and its singer’s line appears live.'}
        </p>
        </div>
        {blocked ? (
          <a className="primary" href={window.location.href} target="_blank" rel="noopener noreferrer">
            Open Pitch Tracker in its own tab
          </a>
        ) : null}
      </section>
    )

  return (
    <section className="panel songpanel" aria-label="Sing along">
      <div className="field">
        <span>2 · Sing along</span>
        <div className="row">
          {listening ? (
            <span className="live">
              <span className="live__dot" aria-hidden="true" />
              Your mic is on
            </span>
          ) : (
            <button type="button" className="chip chip--on" onClick={onSing} disabled={micBusyWithSong || micStatus === 'starting'}>
              🎤 Sing along
            </button>
          )}
          {hasVideo ? (
            <button type="button" className="chip" onClick={onRestart}>
              ⏮ {playing ? 'Restart song' : 'Play from the start'}
            </button>
          ) : null}
        </div>
        <p className="hint">
          {micBusyWithSong
            ? 'The mic is listening to the song. Once its notes are learned, stop it, put on headphones, and sing.'
            : 'Use headphones so the mic hears only you.'}
        </p>
        <label className="toggle">
          <input type="checkbox" checked={anyOctave} onChange={(e) => onAnyOctave(e.target.checked)} />
          <span>Count any octave (sing a high part low, or a low part high)</span>
        </label>
      </div>
    </section>
  )
}
