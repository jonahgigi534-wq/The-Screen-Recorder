# TheScreenRecorder

A screen recorder for Windows 11 that works like Loom. Pick a screen, a window or a region, hit record, and you get an MP4 on disk. Built with Electron and TypeScript.

## What it does

- Records a full monitor, a single window, or a region you drag out
- Optional round webcam bubble that you can drag, resize and toggle. It shows up in the recording
- Microphone with a mute toggle, plus optional system audio
- Floating control bar while recording (timer, pause, stop, mute, discard). It is hidden from the capture itself
- 3-2-1 countdown before it starts
- Global hotkey to start and stop, Ctrl+Shift+R by default, changeable in Settings
- Saves MP4 files to `Videos\TheScreenRecorder` by default, and you can pick another folder
- Review screen after each recording: preview, trim, rename, copy the file path, delete
- Library of past recordings with thumbnails, length and date
- Tray icon with start, open and quit

## Running it

You need Node.js 18 or newer on Windows.

```powershell
npm install
npm run dev
```

## Scripts

| Script | What it does |
| --- | --- |
| `npm run dev` | Builds and launches the app |
| `npm run build` | Generates icons and bundles everything into `dist/` |
| `npm run typecheck` | Runs `tsc --noEmit` |
| `npm run dist` | Builds, type checks, and makes the Windows installer |

## Building the installer

```powershell
npm run dist
```

The installer ends up at `release/TheScreenRecorder-Setup-<version>.exe`. It is a one-click NSIS installer that installs per user, so it does not need admin rights. ffmpeg is bundled, so nobody has to install anything else.

The installer is not code signed, so Windows SmartScreen will warn on first run. Click "More info", then "Run anyway". If you want to distribute it, sign it with your own certificate.

## Layout

```
src/
  main/        Electron main process
    main.ts      startup, single instance lock, display media handler
    flow.ts      recording state machine (region, countdown, record, convert)
    windows.ts   window creation for the launcher, control bar, bubble and overlays
    ipc.ts       ipcMain handlers
    ffmpeg.ts    convert, trim, thumbnails and duration probing
    library.ts   recording list and thumbnail cache
    settings.ts  settings file, save folder and disk space checks
    tray.ts      tray icon and menu
    hotkeys.ts   global hotkey
  preload/     contextBridge API used by every renderer
  renderer/
    launcher/    main window: source picker, library, review and trim, settings
    controlbar/  floating recording controls
    bubble/      webcam bubble
    region/      region picker and the border shown while recording a region
    countdown/   3-2-1 overlay
  shared/      types used by all of the above
scripts/
  build.mjs      esbuild bundling
  make-icons.mjs draws the app icon and tray icon from code
```

## How recording works

The launcher window picks the source and options, then the main process runs the flow: region overlay if needed, hide the launcher, show the webcam bubble, run the countdown.

The capture itself happens in the launcher window, which stays open but hidden. It calls `getDisplayMedia` (the main process answers with the chosen screen or window, and Windows loopback audio if system audio is on), grabs the mic with `getUserMedia`, mixes the audio with WebAudio, and records with `MediaRecorder`. Chunks are sent to the main process and written straight to disk, so long recordings do not pile up in memory.

When you stop, ffmpeg turns the WebM into an MP4. If the video is already H.264 it just copies the stream, which is fast. Region recordings capture the whole display and get cropped in this step.

## Things worth knowing

- The control bar, countdown and region border use `setContentProtection(true)`, so they do not appear in recordings.
- The webcam bubble is a normal window, so it is captured in full screen and region mode. Window mode records the target window's own surface, so the bubble is not in it.
- Trimming re-encodes the video. Renaming does not.
- Deleting sends the file to the Recycle Bin.
- If the MP4 conversion fails, the raw `.webm` is kept so the recording is not lost.

## Troubleshooting

- **Mic or camera blocked:** turn on access under Windows Settings > Privacy & security > Microphone or Camera.
- **Hotkey does nothing:** another app probably owns it. Pick a different one in Settings.
- **No system audio:** switch "System audio" on before you start recording.

## License

[MIT](LICENSE)
