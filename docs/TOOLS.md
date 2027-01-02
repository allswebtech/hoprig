# Tools

The **Tools** page (More → Tools) holds daily tools of one computer. With several computers, each has its own page:
the computer switcher picks it.

Nothing is downloaded, installed or running until you press.

- **Add** downloads the tool from its maker, at a version Hoprig pins: the size and the SHA-256 of every file are
  checked, and a download that differs is thrown away. The row shows how big it is before you press, and how far it is
  while it runs. **Stop** ends it and leaves nothing behind.
- **Open** opens the tool's own screen.
- **Remove** deletes what Add put there and says how much disk it freed.
- **Update** appears when a newer Hoprig pins a newer version. Nothing updates by itself.

A row says why when this computer cannot run a tool.

A tool that runs on the computer works one job at a time; others wait. Its program ends with the job and gets none of
your provider keys. A file you give it is deleted when the job ends, and results are deleted after 24 hours. Neither
your text nor your audio is written to a log. Files are kept in Hoprig's state folder, under `tools/tools/<tool>/` and
`tools-results/`.

Tia can open this page, and Add or Remove a tool after you confirm her card.

## Read aloud

Type or paste text and hear it in your browser's own voice. Nothing is downloaded and the text is not sent to Hoprig.
The voice follows **Settings → New sessions → Voice typing**; a browser may offer an online voice only when you allow
it there.

## Download and convert media

Add downloads [yt-dlp](https://github.com/yt-dlp/yt-dlp) (about 40 MB); the computer needs `ffmpeg` and `ffprobe`.

- **Download** takes the address of one page with a video (up to 1080p) or its sound (MP3 or M4A). Download only what
  you have the right to. Playlists give their first entry; live streams are not taken.
- **Convert a file** makes an MP4, MP3, M4A or WAV from a file of yours, smaller or at better quality.

Addresses on this computer or a private network are refused, also when a page redirects to one. A download is cut at
2 GB, 3 hours of playing time or 30 minutes of downloading; a file you send may be 500 MB.

## Text to speech

Type or paste up to 5,000 characters, choose a Hindi or English voice and a speed, and get a WAV file to play or
download. Write Hindi in Devanagari; English words inside it are read too. The text stays on the computer.

- **Add** downloads the Kokoro model (132 MB, Apache-2.0) and the sherpa-onnx engine (about 11 MB, Apache-2.0) with
  npm; about 200 MB on the disk. The engine and the model's data include espeak-ng, which is GPL-3.0.
- It uses up to about 650 MB of memory while it works, and none afterwards. On a four-core computer from 2014, one second of
  speech takes one to two seconds to make.
- It runs on Linux, macOS (Intel and Apple silicon) and Windows on x64. It has been run on Linux x64 only.

## Speech to text

Press **Record** and speak, or choose (or drop) an audio or video file, and the words appear. Hindi and English; mixed
Hindi and English speech is heard too, written partly in Devanagari. Add downloads about 70 MB from the maker of
[tinyasr](https://github.com/dkaraush/tinyasr). Recognition runs in your browser: the computer only serves the model
files, and your audio is not sent to it. It uses some 150 MB of the browser's memory while it works and frees it a
minute later. The microphone needs the https address or the computer itself; choosing a file does not. With "Hindi or
English" the first words can take about five seconds, while the language is found out. Recognition needs a reasonably
fast device: on a busy 2014 desktop processor it was only 1.2 to 1.6 times faster than speech.

**Settings → New sessions → Voice typing → Recognition: On this device** makes the microphone button of Tia's box and
the App use it too, also in Firefox. It uses the tool added on the computer your dashboard page comes from.

Accuracy, measured on 2 January 2027 with public recordings (word error rate, punctuation not counted): 9 % on 40
Hindi sentences read aloud (FLEURS), 8 % on 15 English ones, about 30 % on 30 clips of spontaneous Hindi-English talk
(IndicVoices), where a number or an English word written another way counts as an error. Check the text before you
rely on it.
