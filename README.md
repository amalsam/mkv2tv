# mkv2tv

Convert an MKV into an MP4 that your iPhone, iPad or Mac can AirPlay to a TV. Everything runs in the browser. Nothing is uploaded.

## Why

AirPlay doesn't accept MKV files, and VLC may send only the sound. Most MKVs hold H.264 or H.265 video, which Apple devices and TVs already play. mkv2tv moves that video into an MP4 without re-encoding it, and converts the sound only when it has to.

## Use

1. Open the hosted page in Safari, in a normal tab (private tabs can't store the film).
2. Choose the MKV and the audio track, then tap **Make it TV ready**.
3. Save the MP4 to Photos or Files, open it there, and tap AirPlay.

AirPlay straight from the page doesn't work, because the TV can't reach a file that exists only inside the browser.

## What it handles

| In the MKV | Result |
| --- | --- |
| H.264, H.265 video | Copied, no quality loss |
| VP9, AV1 video | Re-encoded to H.264 if the browser can, slow |
| AAC sound | Copied |
| Dolby Digital, Dolby Digital Plus | AAC stereo, or kept as surround |
| DTS, TrueHD, Opus, FLAC, MP3 | AAC stereo |
| Subtitles | Not carried over |
| XviD, DivX, 10-bit H.264 | Not supported. Use VLC with Screen Mirroring |

The MP4 is written to disk as it is made, so long films don't need to fit in memory. You need free space for a second copy of the film.

## Run it locally

There is no build step. Serve the folder over HTTP, because opening `index.html` as a file won't work:

```
python3 -m http.server 8000
```

Then open http://localhost:8000.

## Built with

[Mediabunny](https://github.com/Vanilagy/mediabunny) 1.66.8 and its ac3, dts, truehd and aac-encoder extensions (MPL-2.0), copied unmodified into `lib/`. The extensions contain WebAssembly builds of parts of [FFmpeg](https://ffmpeg.org) (LGPL-2.1). Their licenses are in `lib/`, and the source and build steps are in the Mediabunny repository.
