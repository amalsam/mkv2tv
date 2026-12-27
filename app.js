import { Input, Output, Conversion, ConversionCanceledError, BlobSource, StreamTarget,
  Mp4OutputFormat, ALL_FORMATS, QUALITY_HIGH, canEncodeAudio } from 'mediabunny';

const $ = id => document.getElementById(id);
const show = (id, on) => { $(id).hidden = !on; };
$('offline').remove();
const OUT = 'tv-ready.mp4';
const COPY_VIDEO = ['avc', 'hevc'];          // Apple devices and TVs play these as they are
const DOLBY = ['ac3', 'eac3'];
// Sound formats no browser decodes; each decoder is about 1 MB, so load it only when needed.
const DECODERS = {
  ac3: () => import('./lib/ac3.mjs').then(m => m.registerAc3Decoder()),
  dts: () => import('./lib/dts.mjs').then(m => m.registerDtsDecoder()),
  truehd: () => import('./lib/truehd.mjs').then(m => m.registerTrueHdDecoder()),
};
DECODERS.eac3 = DECODERS.ac3;
DECODERS.mlp = DECODERS.truehd;
const NAMES = { avc: 'H.264', hevc: 'H.265', vp9: 'VP9', vp8: 'VP8', av1: 'AV1', aac: 'AAC', ac3: 'Dolby Digital',
  eac3: 'Dolby Digital Plus', dts: 'DTS', truehd: 'Dolby TrueHD', opus: 'Opus', flac: 'FLAC', mp3: 'MP3', vorbis: 'Vorbis' };

let film = null, job = null, outUrl = null, outFile = null;
const loaded = new Set();

const gb = n => n >= 1e9 ? (n / 1e9).toFixed(2) + ' GB' : Math.max(1, Math.round(n / 1e6)) + ' MB';
const clock = s => { s = Math.round(s); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60);
  return h ? `${h} h ${m} min` : m ? `${m} min` : `${s} sec`; };

function screen(big, small, progress = 0) {
  show('msg', true); show('video', false);
  $('big').textContent = big; $('small').textContent = small;
  $('bar').style.transform = `scaleX(${progress})`;
}
function fail(text) { $('err').textContent = text; show('err', !!text); }

function language(code) {
  if (!code || code === 'und') return null;
  try { return new Intl.DisplayNames(['en'], { type: 'language' }).of(code); } catch { return code; }
}

// ---------- choosing a file ----------
$('file').onchange = async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  fail(''); show('opts', false); show('done', false); release();
  screen('Reading…', file.name);
  try {
    film?.input.dispose();
    film = null;
    film = await inspect(file);
    describe();
  } catch (err) {
    console.error(err);
    screen('No film yet', 'Choose one below');
    fail(err.friendly || "This file couldn't be read. It may be incomplete, so check that Telegram finished downloading it.");
  }
};
const friendly = text => Object.assign(new Error(text), { friendly: text });

async function inspect(file) {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  const video = await input.getPrimaryVideoTrack();
  if (!video) throw friendly('There is no video in this file.');
  const vcodec = await video.getCodec();
  if (!vcodec) throw friendly("This film uses an older video format that a browser can't convert. Use the VLC method below.");
  const param = await video.getCodecParameterString() || '';
  const audio = [];
  for (const t of await input.getAudioTracks()) {
    audio.push({ id: t.id, codec: await t.getCodec(), lang: language(await t.getLanguageCode()), name: await t.getName(),
      channels: await t.getNumberOfChannels(), main: (await t.getDisposition()).default });
  }
  return { file, input, vcodec, param, audio, width: await video.getDisplayWidth(), height: await video.getDisplayHeight(),
    duration: await input.computeDuration() };
}

async function describe() {
  const f = film;
  screen(f.file.name.length > 26 ? 'Film ready' : f.file.name, f.file.name.length > 26 ? f.file.name : '');
  $('info').textContent = `${clock(f.duration)}, ${f.width}×${f.height}, ${NAMES[f.vcodec] || f.vcodec} video, ${gb(f.file.size)}`;

  const usable = f.audio.filter(t => t.codec);
  $('audio').replaceChildren(...usable.map((t, i) => {
    const parts = [t.lang || `Track ${i + 1}`, t.name !== t.lang && t.name, NAMES[t.codec] || t.codec, t.channels > 2 ? 'surround' : 'stereo'];
    return new Option(parts.filter(Boolean).join(', '), t.id);
  }));
  const first = usable.find(t => t.main) || usable[0];
  if (first) $('audio').value = first.id;
  show('audioRow', usable.length > 0);
  $('surround').checked = false;
  audioChanged();

  const warn = [];
  if (f.vcodec === 'avc' && /^avc[13]\.(6e|7a|f4)/i.test(f.param))
    warn.push("This film is 10-bit H.264, which iPhones and most TVs can't show. Use the VLC method below.");
  else if (!COPY_VIDEO.includes(f.vcodec))
    warn.push(`${NAMES[f.vcodec] || f.vcodec} video has to be fully re-encoded, which can take as long as the film itself.`);
  if (f.audio.length && !usable.length) warn.push("The sound format isn't supported, so the result would be silent.");
  try {
    const { quota, usage } = await navigator.storage.estimate();
    if (quota - usage < f.file.size) warn.push(`Free up some storage first. This needs about ${gb(f.file.size)}.`);
  } catch {}
  if (f !== film) return;
  $('warn').textContent = warn.join(' '); show('warn', warn.length > 0);
  $('pickText').textContent = 'Choose a different file';
  $('pickBox').className = 'pick alt';
  show('opts', true);
}
function chosenAudio() { return film?.audio.find(t => String(t.id) === $('audio').value && t.codec); }
function audioChanged() { show('surroundRow', DOLBY.includes(chosenAudio()?.codec)); }
$('audio').onchange = audioChanged;

// ---------- writing to disk ----------
async function diskTarget() {
  const worker = new Worker('writer.js');
  const waiting = new Map();
  let next = 0, closed = false;
  worker.onmessage = ({ data }) => {
    const p = waiting.get(data.id); waiting.delete(data.id);
    data.error ? p.reject(new Error(data.error)) : p.resolve();
  };
  worker.onerror = e => { for (const p of waiting.values()) p.reject(new Error(e.message || 'Writer stopped')); waiting.clear(); };
  const send = msg => new Promise((resolve, reject) => {
    waiting.set(++next, { resolve, reject }); worker.postMessage({ ...msg, id: next });
  });
  const close = async () => { if (closed) return; closed = true; try { await send({ op: 'close' }); } finally { worker.terminate(); } };
  try { await send({ op: 'open', name: OUT }); } catch (e) {
    worker.terminate(); console.error(e);
    throw friendly("This browser won't let the page store the film. If this is a private tab, open the page in a normal one.");
  }
  const stream = new WritableStream({
    write: c => send({ op: 'write', data: c.data, position: c.position }), close, abort: close,
  });
  return { close, target: new StreamTarget(stream, { chunked: true, chunkSize: 4 * 2 ** 20 }) };
}
async function savedFile() {
  const dir = await navigator.storage.getDirectory();
  return (await dir.getFileHandle(OUT)).getFile();
}
async function wipe() {
  release();
  try { localStorage.removeItem('tv-ready'); } catch {}
  try { await (await navigator.storage.getDirectory()).removeEntry(OUT); } catch {}
}

// ---------- converting ----------
$('go').onclick = async () => {
  if (job || !film) return;
  const f = film, track = chosenAudio();
  const keepDolby = DOLBY.includes(track?.codec) && $('surround').checked;
  const copyAudio = track?.codec === 'aac' || keepDolby;
  let disk, lock, finished = false;
  const mine = job = { conversion: null, canceled: false };
  fail(''); show('opts', false); show('pickBox', false); show('stop', true);
  screen('Starting…', f.file.name);
  try {
    await wipe();
    lock = await navigator.wakeLock?.request('screen').catch(() => null);
    if (track && !copyAudio) {
      const load = DECODERS[track.codec];
      if (load && !loaded.has(load)) { await load(); loaded.add(load); }
      if (!loaded.has('aac') && !await canEncodeAudio('aac', { numberOfChannels: 2, sampleRate: 48000 })) {
        (await import('./lib/aac-encoder.mjs')).registerAacEncoder();
        loaded.add('aac');
      }
    }
    disk = await diskTarget();
    const output = new Output({ format: new Mp4OutputFormat({ fastStart: false }), target: disk.target });
    const conversion = await Conversion.init({
      input: f.input, output, showWarnings: false,
      copy: { shiftTolerance: Infinity },
      video: v => v.number > 1 ? { discard: true } : COPY_VIDEO.includes(f.vcodec) ? {} : { codec: 'avc', quality: QUALITY_HIGH },
      audio: a => a.id !== track?.id ? { discard: true } : copyAudio ? {} : { codec: 'aac', numberOfChannels: 2, quality: QUALITY_HIGH },
    });
    const used = conversion.utilizedTracks;
    if (!used.some(t => t.isVideoTrack())) throw friendly("This browser can't convert this film's video. Use the VLC method below.");
    if (track && !used.some(t => t.isAudioTrack())) throw friendly("This browser can't convert this sound track. Try another track, or use the VLC method below.");
    mine.conversion = conversion;
    if (mine.canceled) throw new ConversionCanceledError();
    const t0 = performance.now(); let last = 0;
    conversion.onProgress = p => {
      const now = performance.now();
      if (now - last < 200 || mine.canceled) return;
      last = now;
      const left = (now - t0) / 1000 * (1 - p) / p;
      screen(Math.floor(p * 100) + '%', now - t0 > 3000 && p > .01 ? `About ${clock(left)} left. Keep this page open.` : 'Keep this page open', p);
    };
    await conversion.execute();
    await disk.close();
    finished = true;
    const name = f.file.name.replace(/\.[^.]+$/, '') + '.mp4';
    try { localStorage.setItem('tv-ready', name); } catch {}
    await ready(name);
  } catch (err) {
    await disk?.close().catch(() => {});
    if (!finished) await wipe();
    screen('Not converted', f.file.name);
    if (!mine.canceled) {
      console.error(err);
      fail(err.friendly || (/space|quota/i.test(err.message) ? 'The device ran out of storage. Free some up and try again.'
        : `The conversion stopped: ${err.message}`));
    }
    show('opts', true);
  } finally {
    lock?.release().catch(() => {});
    job = null; show('stop', false); show('pickBox', true);
  }
};
$('stop').onclick = () => { if (!job) return; job.canceled = true; screen('Canceling…', ''); job.conversion?.cancel(); };

// ---------- the finished film ----------
function release() {
  $('video').removeAttribute('src'); $('video').load();
  if (outUrl) URL.revokeObjectURL(outUrl);
  outUrl = outFile = null;
}
async function ready(name) {
  outFile = new File([await savedFile()], name, { type: 'video/mp4' });
  outUrl = URL.createObjectURL(outFile);
  $('video').src = outUrl; $('dl').href = outUrl; $('dl').download = name;
  $('bar').style.transform = 'scaleX(0)';
  show('msg', false); show('video', true); show('done', true);
  $('pickText').textContent = 'Choose another film'; $('pickBox').className = 'pick alt';
  let can = false; try { can = navigator.canShare?.({ files: [outFile] }); } catch {}
  show('share', !!can);
  $('dl').className = can ? 'pick alt' : 'pick main';
}
$('share').onclick = async () => {
  try { await navigator.share({ files: [outFile] }); }
  catch (e) { if (e.name !== 'AbortError') fail("The share sheet didn't open. Use Download MP4, then find it in Files under Downloads."); }
};
$('clear').onclick = async () => { await wipe(); show('done', false); screen('No film yet', 'Choose one below');
  $('pickText').textContent = 'Choose MKV file'; $('pickBox').className = 'pick main'; };

// If Safari reloaded the tab after a conversion, the finished film is still on disk.
try {
  const name = localStorage.getItem('tv-ready');
  if (name && !film && !job) { const f = await savedFile(); if (f.size) await ready(name); }
} catch { await wipe(); }
