# Changelog

All notable changes to Pitch Tracker are documented in this file, following the [Keep a Changelog](https://keepachangelog.com/) format.

## [Unreleased]

### Added

- Choose YouTube, another tab or a singer in the room. Follow separate pitch lines with live direction cues, repeat video sections, or take turns matching a short phrase.

- **Sing along** mode. Paste a YouTube link and the app learns the singer's notes as the video plays, by listening to the tab's audio (desktop Chrome and Edge) or through the microphone. The notes are saved for that video, and on the next play they scroll in three seconds ahead as a blue band, with your own line drawn over it and scored against the singer.
- Live singer pitch from any song: share another tab or your computer's sound, or let the microphone hear a song playing in the room, and the lead singer's line is drawn as it plays.
- **Count any octave** scores a part sung an octave away from the singer as on pitch and draws it in the singer's octave.
- **Octaves shown** (1.5, 2, 3, or 4) and **Line** (thin, medium, or thick) settings for the roll.
- **Record** your singing, with the song mixed in whenever the app is hearing it. Each take can be played back on the page or downloaded as an audio file.
- Loading another YouTube video, or picking one inside the player (an end screen or playlist), keeps the shared tab audio, your mic, and any recording going, and the new video starts playing on its own.

### Changed

- **My voice** shows the full pitch history up to the right edge. Note labels appear on the right and highlight your current note. Enable **Classic layout** under **View** to restore the original display.
- The app always opens in **Sing along**, and the roll shows 4 octaves and 60 seconds by default. Octaves and time you had left at the old defaults (3 octaves, 40 seconds) switch to the new ones once; choices you changed are kept.
- Listening to a song and your mic at once is much lighter on the browser, so a YouTube video loads and plays smoothly alongside both lines: the readout refreshes a few times a second instead of on every frame, and the roll draws each phrase as one line.
- In **Sing along** and **Classic layout**, now is the middle of the roll: your line trails off to the left, and in Sing along the singer's coming notes fill the right half, up to half the time shown ahead (was three seconds).
- **On pitch** and **avg cents** count the notes you land on and hold. Fast runs, riffs, and slides between notes (yours or the singer's) count much less, so a quick run no longer drags the score down.
- The singer's line follows the voice more reliably over instruments: a louder keyboard or piano melody no longer takes the line over, and the singer's line jumps up an octave less often.
- **Time shown** offers 20, 40, or 60 seconds (was 5, 10, or 20).
- **Hear the singer** is now at the top of Sing along, with the YouTube link box right under **Listen to a tab or app**. The link box stays there while the app is listening, so you can switch videos without stopping.
- The view settings (range, octaves, line, time, reference pitch) fold away under **View**, and the header reads "Your note" until you sing instead of empty dashes.
- In **Sing along**, both lines are coloured by pitch accuracy, as in My voice: green within 10 cents of a note, yellow within 25, red beyond. That goes for the singer's line, heard from the tab or the mic, and for yours. The singer's line sits on a faint cyan band so the two never look alike. Turn off **Colour both lines by pitch accuracy** under **View** to draw them cyan and orange instead.
- The pitch line is thinner by default, with no glow and no dot at its end, so you can see exactly where it sits.

### Fixed

- Your voice was nearly inaudible in a recording made with a song, because the mic (which runs without auto gain) was mixed far below the song's level. The voice is now boosted and limited, the song is turned down, and a new **Recording mix** slider sets the balance between them, also during a take.
- In Sing along on desktops, the YouTube link box overflowed the side column.
- Pressing play on a pasted YouTube video showed no singer line, because the app can only hear the video while the tab's audio is shared. A new **Play & sing along** button shares the audio, turns on your mic, and starts the video in one tap, and a notice now explains when a video is playing unheard.

## [1.2.0] - 2026-11-07

### Changed

- A brighter, higher-contrast look: a near-black background with orange and pink glows, brighter lane labels and grid in the roll, a glowing pitch line and playhead, and gradient buttons and switcher.
- The on-pitch score turns green, amber, or red depending on how well you are doing.

## [1.1.0] - 2026-11-07

### Added

- A switcher at the top links Tuner, Tones (Frequency Player), and Pitch (Pitch Tracker), so you can move between the three music tools.

### Changed

- On desktops the piano roll fills the height of the window with the score, controls, and settings in a column beside it. On phones the roll fills most of the screen, and held sideways it takes nearly all of it.

## [1.0.1] - 2026-11-07

### Fixed

- Quiet notes are now detected. With the microphone's automatic gain turned off, an instrument heard from a normal distance often arrives too quietly for the old silence threshold, so nothing was detected on many phones and laptops.

## [1.0.0] - 2026-11-07

### Added

- First release: a live piano-roll pitch tracker that draws your voice note by note with accuracy colours, target notes you set by tapping a lane, a reference drone, voice-range presets, and an on-pitch score. Works with mouse, keyboard, and touch on desktops and phones.
