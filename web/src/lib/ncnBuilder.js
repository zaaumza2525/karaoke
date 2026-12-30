/**
 * NCN Karaoke File Builder & Lightweight MIDI Preview Player
 * Supports eXtreme Karaoke / Nick Karaoke (.lyr + .cur + .mid)
 *
 * - .lyr : Windows-874 / TIS-620 encoded text (Line 1: Title, Line 2: Artist, Line 3: Key, Line 4: blank, Line 5+: lyrics)
 * - .cur : Binary little-endian uint16 array (1/24 beat ticks) per character in lyrics body, terminated by 0xFFFF
 */

const WIN874_EXTRAS = {
  0x20ac: 0x80,
  0x2026: 0x85,
  0x2018: 0x91,
  0x2019: 0x92,
  0x201c: 0x93,
  0x201d: 0x94,
  0x2022: 0x95,
  0x2013: 0x96,
  0x2014: 0x97,
};

/**
 * Encode a JS string into Windows-874 / TIS-620 bytes for eXtreme / Nick Karaoke.
 */
export function encodeWindows874(text) {
  const bytes = [];
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 0x80) {
      bytes.push(code);
    } else if (code >= 0x0e01 && code <= 0x0e5b) {
      bytes.push(code - 0x0e00 + 0xa0);
    } else if (WIN874_EXTRAS[code] !== undefined) {
      bytes.push(WIN874_EXTRAS[code]);
    } else if (code === 0x00a0) {
      bytes.push(0x20);
    } else {
      bytes.push(0x3f); // '?'
    }
  }
  return new Uint8Array(bytes);
}

/**
 * Parse lyrics input into lines and tappable segments.
 * Users can separate syllables/words with spaces or '/' (e.g. "ใจ/สั่ง/มา" or "ใจ สั่ง มา").
 * '/' markers are stripped from the exported .lyr file while keeping exact tap boundaries.
 */
export function parseLyricsForTapping(rawText, mode = 'word') {
  const rawLines = (rawText || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  const lines = [];
  const segments = [];

  rawLines.forEach((rawLine, lineIdx) => {
    let parts;
    if (mode === 'line') {
      parts = [rawLine.replace(/\//g, '')];
    } else if (rawLine.includes('/')) {
      parts = rawLine.split('/').filter((p) => p.length > 0);
    } else {
      // Split by spaces while keeping spaces attached to the preceding token so .lyr preserves spacing
      const matches = rawLine.match(/\S+\s*/g);
      parts = matches && matches.length > 0 ? matches : [rawLine];
    }

    const cleanLine = parts.join('');
    lines.push(cleanLine);

    let charOffset = 0;
    parts.forEach((segText) => {
      segments.push({
        id: `${lineIdx}-${charOffset}`,
        lineIdx,
        text: segText,
        charCount: segText.length,
        startSec: null,
      });
      charOffset += segText.length;
    });
  });

  return { lines, segments };
}

/**
 * Build Windows-874 .lyr file bytes.
 */
export function buildLyrBytes({ title, artist, key = '', lines }) {
  const header = [
    (title || 'Untitled').trim(),
    (artist || '').trim(),
    (key || '').trim(),
    '',
  ];
  const fullText = [...header, ...lines].join('\r\n') + '\r\n';
  return encodeWindows874(fullText);
}

/**
 * Build NCN .cur binary bytes (little-endian uint16 per lyrics character + 0xFFFF terminator).
 */
export function buildCurBytes({ segments, timeToNcnTick }) {
  const ticks = [];

  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i];
    const nextSeg = segments[i + 1];

    const startSec =
      seg.startSec !== null
        ? seg.startSec
        : i > 0 && segments[i - 1].startSec !== null
        ? segments[i - 1].startSec + 0.5
        : i * 0.6;

    const endSec =
      nextSeg && nextSeg.startSec !== null && nextSeg.startSec > startSec
        ? nextSeg.startSec
        : startSec + Math.max(0.25, Math.min(2.0, seg.charCount * 0.12));

    const startTick = Math.max(0, Math.min(65534, timeToNcnTick(startSec)));
    const endTick = Math.max(startTick, Math.min(65534, timeToNcnTick(endSec)));
    const count = Math.max(1, seg.charCount);

    for (let c = 0; c < count; c += 1) {
      const ratio = count === 1 ? 0 : c / count;
      const tick = Math.round(startTick + (endTick - startTick) * ratio);
      ticks.push(Math.max(0, Math.min(65534, tick)));
    }
  }

  // Ensure monotonic non-decreasing ticks
  for (let i = 1; i < ticks.length; i += 1) {
    if (ticks[i] < ticks[i - 1]) {
      ticks[i] = ticks[i - 1];
    }
  }

  // Append 0xFFFF end-of-cursor marker
  const buf = new ArrayBuffer((ticks.length + 1) * 2);
  const view = new DataView(buf);
  ticks.forEach((t, idx) => {
    view.setUint16(idx * 2, t, true);
  });
  view.setUint16(ticks.length * 2, 0xffff, true);
  return new Uint8Array(buf);
}

export function triggerDownload(filename, data, mime = 'application/octet-stream') {
  const blob = data instanceof Blob ? data : new Blob([data], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// --- Lightweight Standard MIDI File (SMF) Parser & Web Audio Preview Synth ---

function readVarLen(view, state) {
  let value = 0;
  while (state.pos < view.byteLength) {
    const b = view.getUint8(state.pos++);
    value = (value << 7) | (b & 0x7f);
    if ((b & 0x80) === 0) break;
  }
  return value;
}

export function parseMidiFile(arrayBuffer) {
  const view = new DataView(arrayBuffer);
  if (view.byteLength < 14) throw new Error('ไฟล์ MIDI ไม่ถูกต้อง');

  const magic = String.fromCharCode(
    view.getUint8(0),
    view.getUint8(1),
    view.getUint8(2),
    view.getUint8(3)
  );
  if (magic !== 'MThd') throw new Error('ไม่ใช่ไฟล์ Standard MIDI (.mid)');

  const headerLen = view.getUint32(4);
  const trackCount = view.getUint16(10);
  const division = view.getUint16(12);
  const ppq = division & 0x8000 ? 480 : division || 480;

  let offset = 8 + headerLen;
  const rawEvents = [];
  const tempoChanges = [{ tick: 0, tempoUs: 500000 }]; // default 120 BPM

  for (let t = 0; t < trackCount && offset + 8 <= view.byteLength; t += 1) {
    const chunkId = String.fromCharCode(
      view.getUint8(offset),
      view.getUint8(offset + 1),
      view.getUint8(offset + 2),
      view.getUint8(offset + 3)
    );
    const chunkLen = view.getUint32(offset + 4);
    offset += 8;
    const trackEnd = Math.min(view.byteLength, offset + chunkLen);

    if (chunkId !== 'MTrk') {
      offset = trackEnd;
      continue;
    }

    const state = { pos: offset };
    let tick = 0;
    let runningStatus = 0;

    while (state.pos < trackEnd) {
      tick += readVarLen(view, state);
      if (state.pos >= trackEnd) break;

      let status = view.getUint8(state.pos);
      if (status < 0x80) {
        status = runningStatus;
      } else {
        state.pos += 1;
        if (status < 0xf0) runningStatus = status;
      }

      if (status === 0xff) {
        const metaType = view.getUint8(state.pos++);
        const len = readVarLen(view, state);
        if (metaType === 0x51 && len === 3 && state.pos + 3 <= trackEnd) {
          const tempoUs =
            (view.getUint8(state.pos) << 16) |
            (view.getUint8(state.pos + 1) << 8) |
            view.getUint8(state.pos + 2);
          tempoChanges.push({ tick, tempoUs });
        }
        state.pos += len;
      } else if (status === 0xf0 || status === 0xf7) {
        const len = readVarLen(view, state);
        state.pos += len;
      } else {
        const eventType = status & 0xf0;
        const channel = status & 0x0f;
        if (eventType === 0xc0 || eventType === 0xd0) {
          state.pos += 1;
        } else {
          const d1 = view.getUint8(state.pos++);
          const d2 = view.getUint8(state.pos++);
          if (eventType === 0x90 && d2 > 0) {
            rawEvents.push({ tick, type: 'on', channel, note: d1, velocity: d2 });
          } else if (eventType === 0x80 || (eventType === 0x90 && d2 === 0)) {
            rawEvents.push({ tick, type: 'off', channel, note: d1, velocity: 0 });
          }
        }
      }
    }

    offset = trackEnd;
  }

  // Sort and deduplicate tempo map
  tempoChanges.sort((a, b) => a.tick - b.tick);
  const tempoMap = [];
  let accSec = 0;
  let lastTick = 0;
  let lastTempoUs = 500000;
  for (const tc of tempoChanges) {
    if (tc.tick > lastTick) {
      accSec += ((tc.tick - lastTick) * lastTempoUs) / (ppq * 1_000_000);
      lastTick = tc.tick;
    }
    lastTempoUs = tc.tempoUs;
    tempoMap.push({ tick: tc.tick, tempoUs: tc.tempoUs, timeSec: accSec });
  }

  const tickToSec = (targetTick) => {
    let seg = tempoMap[0];
    for (let i = 1; i < tempoMap.length; i += 1) {
      if (tempoMap[i].tick <= targetTick) seg = tempoMap[i];
      else break;
    }
    return seg.timeSec + ((targetTick - seg.tick) * seg.tempoUs) / (ppq * 1_000_000);
  };

  const secToTick = (targetSec) => {
    let seg = tempoMap[0];
    for (let i = 1; i < tempoMap.length; i += 1) {
      if (tempoMap[i].timeSec <= targetSec) seg = tempoMap[i];
      else break;
    }
    return seg.tick + ((targetSec - seg.timeSec) * ppq * 1_000_000) / seg.tempoUs;
  };

  // Pair note-on / note-off for Web Audio preview
  rawEvents.sort((a, b) => a.tick - b.tick);
  const active = new Map();
  const notes = [];
  let maxSec = 0;

  for (const ev of rawEvents) {
    const key = `${ev.channel}-${ev.note}`;
    const sec = tickToSec(ev.tick);
    if (sec > maxSec) maxSec = sec;
    if (ev.type === 'on') {
      active.set(key, { sec, velocity: ev.velocity, channel: ev.channel, note: ev.note });
    } else {
      const start = active.get(key);
      if (start) {
        active.delete(key);
        notes.push({
          timeSec: start.sec,
          durationSec: Math.max(0.05, Math.min(4.0, sec - start.sec)),
          note: start.note,
          velocity: start.velocity,
          channel: start.channel,
        });
      }
    }
  }

  const initialBpm = Math.round(60_000_000 / (tempoMap[0]?.tempoUs || 500000));

  return {
    ppq,
    initialBpm,
    durationSec: Math.max(maxSec + 1, 1),
    notes,
    secToNcnTick: (sec) => Math.round((secToTick(sec) * 24) / ppq),
  };
}

export class MidiPreviewPlayer {
  constructor(parsedMidi) {
    this.midi = parsedMidi;
    this.ctx = null;
    this.playing = false;
    this.startAudioTime = 0;
    this.startOffsetSec = 0;
    this.nextNoteIdx = 0;
    this.timer = null;
  }

  getCurrentTime() {
    if (!this.playing || !this.ctx) return this.startOffsetSec;
    return this.startOffsetSec + (this.ctx.currentTime - this.startAudioTime);
  }

  start(fromSec = 0) {
    this.stop();
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();
    this.playing = true;
    this.startOffsetSec = Math.max(0, fromSec);
    this.startAudioTime = this.ctx.currentTime;

    this.nextNoteIdx = this.midi.notes.findIndex((n) => n.timeSec >= this.startOffsetSec);
    if (this.nextNoteIdx === -1) this.nextNoteIdx = this.midi.notes.length;

    const scheduleAhead = () => {
      if (!this.playing || !this.ctx) return;
      const nowSongSec = this.getCurrentTime();
      const horizonSec = nowSongSec + 0.35;

      while (
        this.nextNoteIdx < this.midi.notes.length &&
        this.midi.notes[this.nextNoteIdx].timeSec <= horizonSec
      ) {
        const n = this.midi.notes[this.nextNoteIdx++];
        if (n.channel === 9) continue; // skip percussion channel for clean tone
        const when = this.startAudioTime + (n.timeSec - this.startOffsetSec);
        if (when < this.ctx.currentTime - 0.05) continue;

        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = n.note < 52 ? 'triangle' : 'sine';
        osc.frequency.value = 440 * Math.pow(2, (n.note - 69) / 12);

        const vol = Math.min(0.11, (n.velocity / 127) * 0.09);
        gain.gain.setValueAtTime(0.0001, when);
        gain.gain.linearRampToValueAtTime(vol, when + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, when + n.durationSec + 0.05);

        osc.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start(when);
        osc.stop(when + n.durationSec + 0.07);
      }
    };

    scheduleAhead();
    this.timer = setInterval(scheduleAhead, 100);
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.ctx) {
      try {
        this.ctx.close();
      } catch {
        // ignore
      }
      this.ctx = null;
    }
    this.playing = false;
  }
}
