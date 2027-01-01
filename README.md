# Pitch Tracker

Pitch Tracker opens in **Sing along** with YouTube selected. Load a video and follow the singer’s notes on a scrolling piano roll while your own pitch appears alongside them. You can also practice with a friend or track your voice or instrument on its own. Try the [live app](https://ronpicard.github.io/pitch-tracker/) on a phone or desktop.

## Sing along with YouTube

1. Paste a YouTube link and choose **Load video**.
2. In desktop Chrome or Edge, wear headphones and choose **Share audio & sing**. In the sharing window, select the current Pitch Tracker tab and turn on **Share tab audio**. Allow the microphone so the app can hear you. Choose **Listen only** to learn the singer’s notes before you sing.
3. On a phone or when tab sharing is unavailable, choose **Learn with the mic**. Play the video through your speakers and stay quiet as the app learns the melody. Then put on headphones and choose **Sing with saved notes** to restart the video and use the mic for your voice.

The singer’s line is cyan and yours is orange by default. The right-hand scale highlights the singer in cyan and you in orange. To preview upcoming learned notes, enable **View → Classic layout**. The score shows how much of the singer’s held notes you matched within a half step over the last 10 seconds. **Count any octave** is on by default and lets you match the tune in a comfortable octave.

Open **Practice a section** beneath the player. **Replay last 10 seconds** jumps back once. Use **Mark start** and **Mark end and loop** to repeat a section at least one second long, then **Clear loop** to stop repeating.

The app learns the strongest melody as the video plays and saves the notes in your browser for that video. Busy arrangements and harmonies can produce gaps or unexpected notes. Use **Forget notes** to erase the saved melody or **Remove video** to unload the player. If the video blocks embedded playback, try another upload, such as a lyric video.

## Practice with another source

- **Another tab** appears when the browser supports sharing audio. Play the song in the other tab, wear headphones, and choose **Share another tab & sing**. Select the tab playing the song and enable **Share tab audio**.
- **In the room** lets you trade phrases with someone nearby. Choose **Listen to the singer** and let them sing alone. Tap **My turn** to turn up to the last 15 seconds of detected notes into a visual guide. After a two-second count-in, sing along with the notes on screen. This exercise keeps only the pitch pattern. Use **Try again** to repeat it or **New phrase** to listen again. If no clear notes were detected, ask the singer to hold a note and retry.

## Track your own voice or instrument

In **My voice**, choose **Start singing**, allow the microphone, and sing, hum, or play one note at a time. Your pitch appears at the right edge beside the highlighted note and scrolls left. Enable **Classic layout** under **View** to restore the centred playhead and left-hand labels without live highlighting. The browser remembers your choice. The header shows the note, frequency, and distance in cents. Tap a lane to hear its note and set it as your target. Tap again to clear it or use **−** and **+** to move by a semitone. **Play target** repeats the note, and **Drone** holds it while you practice. Wear headphones when using the drone.

**On pitch** shows how much of the last 10 seconds you spent within 10 cents of your target or the nearest note. **Avg cents** shows your average distance. Held notes count more than fast runs and slides.

## View and record

- Open **View** to change the range, number of octaves, line thickness, time shown, or A4 reference pitch. When a preference is missing, the app uses medium lines, a 20-second window, two octaves, and plain singer and voice colors in Sing along. You can turn on **Colour both lines by pitch accuracy** for green within 10 cents, yellow within 25, and red beyond.
- **Pause** pauses the loaded video or freezes the live roll, and **Clear** clears the roll.
- **Record** captures your mic and mixes in song audio when the app is receiving it. Your voice is boosted to sit level with the song; move **Recording mix** toward **Voice** or **Song** to change the balance, also during a take. The song is only in the take while its tab audio is shared and playing with sound, so turn it down in the YouTube player or your headphones instead of muting the tab. Choose **Stop recording** to finish. Play or **Download** your take from **Recordings**. Downloads are WebM in Chrome, Edge, and Firefox and M4A in Safari. Download takes before leaving the page.

## How it works

- Pitch detection uses the McLeod Pitch Method over a 2048-sample window for low latency, which still reaches down to about 55 Hz.
- Each animation frame records one sample (time and fractional MIDI note). A three-reading median filter removes single-frame octave slips, and silence breaks the line so phrases stay separate.
- The roll is drawn on a canvas at the screen's pixel density. Range changes glide rather than jump.
- The microphone is opened with echo cancellation, noise suppression, and auto gain turned off. Audio is analysed on your device and never sent anywhere.
- The singer's pitch in a full mix is found by predominant-melody extraction, after Salamon and Gómez's Melodia: spectral peaks of a 4096-sample window are weighted by an A-weighting curve (which pushes the bass down), every candidate pitch from 75 to 1100 Hz is scored by summing the harmonics that line up above it, the strongest candidates are re-weighted by how many of their harmonics are really present (a voice is rich in harmonics, where keys, pads, and synth leads usually are not) and marked down when strong peaks sit halfway between their lowest harmonics (a sign the real note is an octave below), and a tracker follows one line through the candidates, preferring small moves so a loud chord or bass note doesn't pull it away. With stereo tab or system audio, only sound panned to the centre (where lead vocals sit) is analysed, which removes hard-panned guitars and keys.
- Scores weight each moment by how fast the pitch is moving across ±120 ms (wide enough to average out vibrato): a moment moving 3 semitones a second counts half, and a fast run almost nothing. In Sing along the slower of your line and the singer's decides.
- Recordings use the browser's MediaRecorder on a mix of your mic and the song's audio, made on the same Web Audio context as the pitch detection. Because the mic runs without auto gain, the mix lifts the voice by about 16 dB through a limiter that holds loud notes back, and lowers the song by 8 dB; pitch detection still reads the untouched mic.
- With a video, every pitch is stamped with the video's playback time, read from the YouTube IFrame Player API and interpolated between its coarse position reports, and stored per video in 20 ms steps in your browser's local storage.

## Development

Requires Node.js 22 (see `.nvmrc`).

```bash
npm install
npm run dev
```

```bash
npm test
```

```bash
npm run build
```

`npm test` runs Vitest unit tests covering note math, pitch detection on synthetic signals, singer detection in synthetic mixes (a melody over bass and chords, over a louder hard-panned instrument, over a louder keyboard or piano melody, and in a full band with drums), learned-melody storage, the video clock, YouTube link parsing, roll geometry and both time axis layouts, range following, steadiness-weighted scoring, settings migration, recording formats and mix levels, and microphone error handling. Pushing to `main` runs the tests, builds, and deploys to GitHub Pages through `.github/workflows/deploy.yml`.

When embedded on another site whose iframe blocks the microphone or screen sharing, the app offers a link to open itself in its own tab.

Built with React 19, TypeScript, Vite, and the Web Audio API, with no other runtime dependencies; the YouTube IFrame Player API script is loaded from youtube.com only when a video link is added. Contributor and AI agent rules are in [AGENTS.md](AGENTS.md).

## License

[MIT](LICENSE)
