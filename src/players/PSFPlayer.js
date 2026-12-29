import autoBind from 'auto-bind';
import Player from "./Player.js";
import { fetchCompanionFile, resolveCompanionUrl } from '../util';
const encoding = require('encoding-japanese');

const fileExtensions = [
  'psf', 'psf2', 'minipsf', 'minipsf2'
];

const SAMPLES_PER_BUFFER = 16384; // allowed: buffer sizes: 256, 512, 1024, 2048, 4096, 8192, 16384
const PSF_CHANNEL_COUNT = 2; // PSF always outputs interleaved stereo (L/R/L/R...)
const channels = {1 : 24, 2: 48};

class PSFLibWrapper {
  constructor(chipCore) {
    this.psflib = chipCore;
    this.fs = this.psflib.FS;
    this.currentFile = null;
  }

  getAudioBuffer() {
    var ptr = this.psflib.ccall('psf_get_audio_buffer', 'number');
    // make it a this.Module.HEAP16 pointer
    return ptr >> 1;	// 2 x 16 bit samples
  }

  getAudioBufferLength() {
    return this.psflib.ccall('psf_get_audio_buffer_length', 'number');
  }

  computeAudioSamples() {
    return this.psflib.ccall('psf_compute_audio_samples', 'number');
  }

  getMaxPlaybackPosition() {
    return this.psflib.ccall('psf_get_max_position', 'number');
  }

  getPlaybackPosition() {
    return this.psflib.ccall('psf_get_current_position', 'number');
  }

  seekPlaybackPosition(posFrames) {
    if (posFrames < this.getPlaybackPosition()) {
      this.psflib.ccall('psf_init', 'number', ['string', 'string'], ['', this.currentFile]);
    }
    this.psflib.ccall('psf_seek_position', 'number', ['number'], [posFrames]);
  }

  getMetaData() {
    const metaData = [];
    const numOfInfo = 7;
    const trackInfo = this.psflib.ccall('psf_get_track_info', 'number');

    const info = this.psflib.HEAP32.subarray(trackInfo >> 2, (trackInfo >> 2) + numOfInfo);
    for (let i = 0; i < numOfInfo; i++) {
      const raw = [];
      for (let j = 0; j < 256; j++) {
        let char = this.psflib.getValue(info[i] + j, 'i8');
        if (char === 0) {
          break;
        }
        raw.push(char & 0xFF);
      }
      let value = encoding.convert(raw, {to: 'UNICODE', type: 'string'});
      if (i === 0 && !value.length) {
        [value, value] = this.getPathAndFilename(this.currentFile);
      }
      metaData.push(value);
    }
    return metaData;
  }

  getAbsolutePath(paths) {
    const delimiter = '/';
    let absolutePath = '';

    paths.forEach((path, index) => {
      if (index === 0) {
        if (path.startsWith('http') || path.startsWith(delimiter)) {
          absolutePath += path;
        } else {
          absolutePath += delimiter + path;
        }
      } else {
        if (absolutePath.endsWith(delimiter) || path.startsWith(delimiter)) {
          absolutePath += path;
        } else {
          absolutePath += delimiter + path;
        }
      }
    });
    return absolutePath;
  }

  loadMusicData(sampleRate, path, filename) {
    filename = this.getAbsolutePath([path, filename]);
    const result = this.psflib.ccall('psf_init', 'number', ['string', 'string'], ['', filename]);
    if (result === 0) { // result -> 0: success, 1: error
      this.currentFile = filename;
    }

    return result;
  }

  teardown() {
    this.currentFile = null;
    this.psflib.ccall('psf_teardown', 'number');	// just in case
  }

  getSampleRate() {
    return this.psflib.ccall('psf_get_sample_rate', 'number');
  }

  getPathAndFilename(filename) {
    const sp = filename.split('/');
    const fn = sp[sp.length - 1];
    let path = filename.substring(0, filename.lastIndexOf("/"));
    if (path.length) path = path + "/";

    return [path, fn];
  }

  isClosed() {
    return this.currentFile === null;
  }

  setVoices(voices0, voices1) {
    this.psflib.ccall('psf_set_mask', null, ['number', 'number'], [voices0, voices1]);
  }

  setTempo(tempo) {
    //this.mdxpmdlib.ccall('psf_set_tempo', null, ['number'], [tempo]);
  }

  getPsfVersion() {
    return this.psflib.ccall('psf_get_psf_version', 'number');
  }

  setSpuReverb(value) {
    this.psflib.ccall('psf_set_reverb', null, ['number'], [value? 1:0]);
  }

  getDelegate() {
    return this.psflib;
  }

  existsFileData(path, filename) {
    try {
      return this.fs.readdir(path).includes(filename);
    } catch (e) {
      return false; // given path does not exist
    }
  }

  registerFileData(path, filename, data) {
    try {
      let parent = '.';
      path.split('/').forEach((pathToken) => {  // create directories recursive
        if (pathToken.length > 0 && this.fs.readdir(parent).indexOf(pathToken) < 0) {
          this.fs.mkdir(parent + '/' + pathToken);
        }
        parent += '/' + pathToken;
      });
    } catch (ignore) {
    }
    try {
      this.fs.writeFile(path + '/' + filename, new Uint8Array(data));
    } catch (e) {
      // file may already exist, e.g. drag/dropped again.. just keep entry
      return false;
    }
    return true;
  }
}

export default class PSFPlayer extends Player {
  constructor(...args) {
    super(...args);
    autoBind(this);

    this.playerKey = 'psf';
    this.name = 'PSF Player';
    this.core.psxFileRequestCallback = this.fileRequestCallback.bind(this);

    this.lib = new PSFLibWrapper(this.core);
    this.fs = this.lib.fs;
    this.inputSampleRate = this.lib.getSampleRate();
    this.channels = [];
    this.lastLoadedFilename = null;

    this.resampleBuffer = this.allocResampleBuffer(0);
    this.isStereo = true; // updated per callback in processAudioInner

    this.paused = true;
    this.fileExtensions = fileExtensions;
    this.tempo = 1.0;
    this.isFadingOut = false;
    this.fadeOutStartMs = 0;
    this.currentPlaytime = 0;

    this.numberOfSamplesToRender = 0;
    this.sourceBufferIdx = 0;
    this.sourceBuffer = null;
    this.sourceBufferLen = 0;

    this.params = {};
    this.persistedSettings = {};
    this.paramDefs = [
      {
        id: 'spu_reverb',
        label: 'Enable SPU Reverb',
        hint: 'Enable SPU reverb',
        type: 'toggle',
        defaultValue: true,
      },
    ];
    this.voiceMask = [];

  }

  processAudioInner(channels) {
    this.channels = channels;
    this.isStereo = channels.length === 2;

    if (this.paused) {
      for (let i = 0; i < this.channels.length; i++) {
        this.channels[i].fill(0);
      }
      return;
    }

    const outSize = this.channels[0].length;
    this.numberOfSamplesRendered = 0;
    const fadeOutMs = 2000;

    while (this.numberOfSamplesRendered < outSize) {
      if (this.numberOfSamplesToRender === 0) {

        let finished = false;
        this.currentPlaytime = Math.max(this.getPositionMs(), this.currentPlaytime);
        const duration = this.getDurationMs();

        finished = (this.currentPlaytime >= duration + fadeOutMs);
        if (!finished) {
          if (this.currentPlaytime >= duration && !this.isFadingOut) {
            this.setFadeout(this.currentPlaytime);
          }
          finished = (this.lib.computeAudioSamples() === 1);
        }

        if (finished) {
          // no frame left
          this.fillEmpty(outSize);
          this.handleSongEnd();
          return;
        }

        // refresh just in case they are not using one fixed buffer..
        this.sourceBuffer = this.lib.getAudioBuffer();
        this.sourceBufferLen = this.lib.getAudioBufferLength();

        this.numberOfSamplesToRender = this.getResampledAudio();
        this.sourceBufferIdx = 0;

        if (this.isFadingOut) {
          const current = this.currentPlaytime - duration;
          const ratio = Math.max((fadeOutMs - current) / fadeOutMs, 0);
          this.resampleBuffer = this.resampleBuffer.map((value) => {
            return value * ratio
          });
        }
      }

      if (this.isStereo) {
        this.copySamplesStereo();
      } else {
        this.copySamplesMono();
      }
    }
  }

  getResampledAudio(input, len) {
    return this.getResampledFloats(this.sourceBuffer, this.sourceBufferLen, this.sampleRate, this.inputSampleRate);
  }

  getCopiedAudio(input, len, resampleOutput) {
    // just copy the rescaled values so there is no need for special handling in playback loop
    for (let i = 0; i < len * this.channels.length; i++) {
      resampleOutput[i] = this.readFloatSample(input, i);
    }
    return len;
  }

  readFloatSample(buffer, idx) {
    return (this.lib.getDelegate().HEAP16[buffer + idx]) / 0x8000;
  }

  allocResampleBuffer(s) {
    return new Float32Array(s);
  }

  getResampledFloats(input, len, sampleRate, inputSampleRate) {
    let resampleLen = Math.round(len * sampleRate / inputSampleRate);
    const bufSize = resampleLen * this.channels.length;	// for each of the x channels

    if (bufSize > this.resampleBuffer.length) {
      this.resampleBuffer = this.allocResampleBuffer(bufSize);
    }

    if (sampleRate === inputSampleRate) {
      resampleLen = this.getCopiedAudio(input, len, this.resampleBuffer);
    } else {
      // only mono and interleaved stereo data is currently implemented..
      this.resampleToFloat(this.channels, 0, input, len, this.resampleBuffer, resampleLen);
      if (this.isStereo) {
        this.resampleToFloat(this.channels, 1, input, len, this.resampleBuffer, resampleLen);
      }
    }
    return resampleLen;
  }

  resampleToFloat(channels, channelId, inputPtr, len, resampleOutput, resampleLen) {
    const ratio = len / resampleLen;
    for (let i = 0; i < resampleLen; i++) {
      const pos = i * ratio;
      const index = Math.floor(pos);
      const frac = pos - index;

      // Use PSF_CHANNEL_COUNT as the input stride (PSF always outputs interleaved stereo),
      // independent of the output channel count (channels.length).
      const i0 = Math.max(index - 1, 0);
      const i1 = index;
      const i2 = Math.min(index + 1, len - 1);
      const i3 = Math.min(index + 2, len - 1);

      const p0 = this.readFloatSample(inputPtr, (i0 * PSF_CHANNEL_COUNT) + channelId);
      const p1 = this.readFloatSample(inputPtr, (i1 * PSF_CHANNEL_COUNT) + channelId);
      const p2 = this.readFloatSample(inputPtr, (i2 * PSF_CHANNEL_COUNT) + channelId);
      const p3 = this.readFloatSample(inputPtr, (i3 * PSF_CHANNEL_COUNT) + channelId);

      // Catmull-Rom cubic interpolation (4-point)
      const t = frac;
      const t2 = t * t;
      const t3 = t2 * t;
      const sample = 0.5 * (
        (2 * p1) +
        (-p0 + p2) * t +
        (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
        (-p0 + 3 * p1 - 3 * p2 + p3) * t3
      );

      // Catmull-Rom can overshoot at sharp transients, so clamp to valid range.
      resampleOutput[(i * channels.length) + channelId] = Math.max(-1.0, Math.min(1.0, sample));
    }
  }

  copySamplesStereo() {
    let i, l = 0, r = 0;
    const outSize = this.channels[0].length;
    if (this.numberOfSamplesRendered + this.numberOfSamplesToRender > outSize) {
      const availableSpace = outSize - this.numberOfSamplesRendered;

      for (i = 0; i < availableSpace; i++) {
        l = this.resampleBuffer[this.sourceBufferIdx++];
        r = this.resampleBuffer[this.sourceBufferIdx++];

        this.channels[0][i + this.numberOfSamplesRendered] = l;
        this.channels[1][i + this.numberOfSamplesRendered] = r;
      }

      this.numberOfSamplesToRender -= availableSpace;
      this.numberOfSamplesRendered = outSize;
    } else {
      for (i = 0; i < this.numberOfSamplesToRender; i++) {
        l = this.resampleBuffer[this.sourceBufferIdx++];
        r = this.resampleBuffer[this.sourceBufferIdx++];

        this.channels[0][i + this.numberOfSamplesRendered] = l;
        this.channels[1][i + this.numberOfSamplesRendered] = r;
      }
      this.numberOfSamplesRendered += this.numberOfSamplesToRender;
      this.numberOfSamplesToRender = 0;
    }
  }

  copySamplesMono() {
    let o = 0;
    const outSize = this.channels[0].length;
    if (this.numberOfSamplesRendered + this.numberOfSamplesToRender > outSize) {
      let availableSpace = outSize - this.numberOfSamplesRendered;

      for (let i = 0; i < availableSpace; i++) {
        o = this.resampleBuffer[this.sourceBufferIdx++];
        this.channels[0][i + this.numberOfSamplesRendered] = o;
      }
      this.numberOfSamplesToRender -= availableSpace;
      this.numberOfSamplesRendered = outSize;
    } else {
      for (let i = 0; i < this.numberOfSamplesToRender; i++) {
        o = this.resampleBuffer[this.sourceBufferIdx++];
        this.channels[0][i + this.numberOfSamplesRendered] = o;
      }
      this.numberOfSamplesRendered += this.numberOfSamplesToRender;
      this.numberOfSamplesToRender = 0;
    }
  }

  fillEmpty(outSize) {
    const availableSpace = outSize - this.numberOfSamplesRendered;

    for (let i = 0; i < availableSpace; i++) {
      for (let j = 0; j < this.channels.length; j++) {
        this.channels[j][i + this.numberOfSamplesRendered] = 0;
      }
    }
    this.numberOfSamplesToRender = 0;
    this.numberOfSamplesRendered = outSize;
  }

  resetSampleRate(sampleRate, inputSampleRate) {
    if (sampleRate > 0) {
      this.sampleRate = sampleRate;
    }
    if (inputSampleRate > 0) {
      this.inputSampleRate = inputSampleRate;
    }

    const s = Math.round(SAMPLES_PER_BUFFER * (this.sampleRate / this.inputSampleRate)) * this.channels.length;

    if (s > this.resampleBuffer.length) {
      this.resampleBuffer = this.allocResampleBuffer(s);
    }
  }

  init() {
    this.resetSampleRate(this.sampleRate, this.lib.getSampleRate());
    this.currentPlaytime = 0;
    this.isFadingOut = false;
    this.fadeOutStartMs = 0;
    this.params = {};
    this.lastLoadedFilename = null;
    // Resolve params from pinned (persisted) settings, else hard-coded default.
    // resolveParamValues() invokes setParameter() per param, applying side effects.
    this.resolveParamValues(this.persistedSettings);

    this.metadata = this.createMetadata();
  }

  // overrided methods from Player
  restart() {
    this.lib.seekPlaybackPosition(0);
    this.resume();
  }

  async loadData(data, filepath, persistedSettings = {}) {
    const loadSignal = this.pendingLoad?.signal || this.beginLoad();
    if (!this.lib.isClosed()) {
      this.lib.teardown();
    }

    this.persistedSettings = persistedSettings;

    const [path, filename] = this.lib.getPathAndFilename(filepath);
    this.lib.registerFileData(path, filename,  data);
    this.lastLoadedFilename = filename;
    this.lastLoadedFilepath = filepath;

    // Heavy synchronous init blocks the main thread; suspend the audio
    // context so the output doesn't glitch meanwhile.
    return this.muteAudioDuringCall(this.audioNode, () => {
      // The mute waits for the output to ramp down, so a newer song may have
      // been selected in the meantime.
      if (loadSignal.aborted) return;
      if (this.lib.loadMusicData(this.sampleRate, path, filename) === 0) {
        this.voiceMask = Array(this.getNumVoices()).fill(true);
        this.init();
        this.resume();

        this.emit('playerStateUpdate', this.getBasePlayerState());
      }
    });
  }

  createMetadata() {
    const metaData = this.lib.getMetaData();
    return {
      title: metaData[0],
      artist: metaData[1],
      game: metaData[2],
      year: metaData[3],
      genre: metaData[4],
      copyright: metaData[5],
      psfby: metaData[6],
    };
  }

  getNumSubtunes() {
    return 1;
  }

  getSubtune() {
    return 0;
  }

  getPositionMs() {
    const samples = this.lib.getPlaybackPosition();
    return samples * 1000 / this.sampleRate;
  }

  getDurationMs() {
    const samples = this.lib.getMaxPlaybackPosition();
    return samples * 1000 / this.sampleRate;
  }

  getParameter(id) {
    return this.params[id];
  }

  setParameter(id, value) {
    switch (id) {
      case 'spu_reverb':
        this.lib.setSpuReverb(value);
        break;
      default:
        console.warn('PSFPlayer has no parameter with id "%s".', id);
    }
    this.params[id] = value;
  }

  isPlaying() {
    return !this.isPaused() && this.lib.getPlaybackPosition() < this.lib.getMaxPlaybackPosition();
  }

  setTempo(val) {
    this.lib.setTempo(val);
  }

  setFadeout(startMs) {
    this.isFadingOut = true;
    this.fadeOutStartMs = startMs;
  }

  getVoiceGroups() {
    const voices = [];
    for (let i = 0; i < this.getNumVoices(); i++) {
      voices.push({ idx: i, name: this.getVoiceName(i) });
    }
    return voices.length > 0 ? [{ name: 'Voices', voices }] : [];
  }

  getVoiceName(index) {
    return "Ch " + (index + 1);
  }

  getNumVoices() {
    return channels[this.lib.getPsfVersion()];
  }

  setVoiceMask(voices) {
    let masks = [0, 0];
    const channelCount = 24;
    voices.forEach((enabled, i) => {
      const paramIdx = Math.floor(i / channelCount);
      if (!enabled) {
        masks[paramIdx] += (1 << (i - paramIdx * channelCount));
      }
    });
    this.lib.setVoices(masks[0], masks[1]);
    this.voiceMask = voices;
  }

  getVoiceMask() {
    return this.voiceMask;
  }

  seekMs(positionMs) {
    super.seekMs(positionMs);
    const frames = Math.floor(positionMs / 1000 * this.sampleRate);
    this.lib.seekPlaybackPosition(frames);
  }

  stop() {
    super.stop();
    // The Sequencer stops a player again before the next song, right after a
    // natural end already stopped it; tear the engine down only once.
    if (!this.lib.isClosed()) {
      this.lib.teardown();
    }

    console.debug('PSFPlayer.stop()');
  }

  // called from psx_request_file (webpsx/emscripten/heplug.c, EM_JS) via core.psxFileRequestCallback
  fileRequestCallback(p_filenames, count) {
    const psflib = this.lib.getDelegate();
    const pathStrings = psflib.HEAP32.subarray(p_filenames >> 2, (p_filenames >> 2) + count);
    let basePath = null;

    const fetchTasks = [];  // there may be multiple psflibs in the tag
    for (let i = 0; i < count; i++) {
      const fullFilename = psflib.UTF8ToString(pathStrings[i]);
      let [path, filename] = this.lib.getPathAndFilename(fullFilename);
      if (!basePath) basePath = path;
      if (this.lib.existsFileData(path, filename)) {
        continue;
      }

      const remoteUrl = resolveCompanionUrl(this.songUrl, this.lastLoadedFilepath, fullFilename);
      fetchTasks.push(new Promise((resolve, reject) => {
        fetchCompanionFile(remoteUrl)
            .then(response => {
              if (!response.ok) { // 404, 500.. missing pcm can be ignored for playing
                reject(response.statusText);
              }
              return response.arrayBuffer();
            })
            .then(buffer => {
              this.lib.registerFileData(path, filename, buffer);
              resolve(filename);
            })
            .catch(e => { reject(e); });
      }));
    }
    if (fetchTasks.length === 0) {
      return 0;
    }
    Promise.all(fetchTasks).then(() => {
      // Reload only while a load still waits on these files. Otherwise a later
      // init already succeeded (it clears lastLoadedFilename), or the song was
      // replaced or stopped (stop() drops pendingLoad): reloading would
      // start this player under another one.
      if (!this.lastLoadedFilename || !this.pendingLoad) {
        return;
      }
      const loadSignal = this.restartLoad(this.lastLoadedFilepath);
      return this.muteAudioDuringCall(this.audioNode, () => {
        if (loadSignal.aborted) return;
        if (this.lib.loadMusicData(this.sampleRate, basePath, this.lastLoadedFilename) === 0) {
          this.voiceMask = Array(this.getNumVoices()).fill(true);
          this.init();
          this.resume();

          this.emit('playerStateUpdate', this.getBasePlayerState());
        }
      });
    });
    return -1;
  }
}