import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  FileAudio,
  FileMusic,
  FolderOpen,
  Play,
  RotateCcw,
  Square,
  Undo2,
  Wand2,
} from 'lucide-react';
import {
  MidiPreviewPlayer,
  buildCurBytes,
  buildLyrBytes,
  parseLyricsForTapping,
  parseMidiFile,
  triggerDownload,
} from '../lib/ncnBuilder';

const SAMPLE_LYRICS = `ใจ/สั่ง/มา/ให้/รัก/เธอ
รู้/อยู่/เสมอ/ว่า/ไม่/ง่าย/เลย
แต่/หัว/ใจ/มัน/ยัง/ไม่/เคย
จะ/เปลี่ยน/ไป/จาก/เธอ`;

function formatClock(sec) {
  const s = Math.max(0, sec || 0);
  const mins = Math.floor(s / 60);
  const rem = s - mins * 60;
  return `${String(mins).padStart(2, '0')}:${rem.toFixed(1).padStart(4, '0')}`;
}

export default function NcnMaker() {
  const [songCode, setSongCode] = useState('99001');
  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState('');
  const [songKey, setSongKey] = useState('C');
  const [bpm, setBpm] = useState(120);
  const [tapMode, setTapMode] = useState('word'); // 'word' | 'line'
  const [lyricsText, setLyricsText] = useState(SAMPLE_LYRICS);

  const [midiFile, setMidiFile] = useState(null);
  const [parsedMidi, setParsedMidi] = useState(null);
  const [audioUrl, setAudioUrl] = useState('');
  const [audioName, setAudioName] = useState('');
  const [statusMsg, setStatusMsg] = useState(null);

  // Playback & tapping state
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentSec, setCurrentSec] = useState(0);
  const [timings, setTimings] = useState({}); // segIndex -> startSec
  const [cursorIdx, setCursorIdx] = useState(0);

  const audioRef = useRef(null);
  const midiPlayerRef = useRef(null);
  const wallStartRef = useRef(0);
  const rafRef = useRef(null);

  const { lines, segments } = useMemo(
    () => parseLyricsForTapping(lyricsText, tapMode),
    [lyricsText, tapMode]
  );

  // Keep cursorIdx within bounds when lyrics change
  useEffect(() => {
    setTimings({});
    setCursorIdx(0);
  }, [lyricsText, tapMode]);

  // Cleanup audio URL & MIDI player on unmount
  useEffect(() => {
    return () => {
      midiPlayerRef.current?.stop();
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      if (audioUrl) URL.revokeObjectURL(audioUrl);
    };
  }, [audioUrl]);

  const getNowSec = useCallback(() => {
    if (audioUrl && audioRef.current) {
      return audioRef.current.currentTime;
    }
    if (midiPlayerRef.current && midiPlayerRef.current.playing) {
      return midiPlayerRef.current.getCurrentTime();
    }
    if (isPlaying) {
      return (performance.now() - wallStartRef.current) / 1000;
    }
    return currentSec;
  }, [audioUrl, isPlaying, currentSec]);

  const stopPlayback = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
    }
    midiPlayerRef.current?.stop();
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    setIsPlaying(false);
  }, []);

  const startPlayback = useCallback(() => {
    stopPlayback();
    const startAt = currentSec;

    if (audioUrl && audioRef.current) {
      audioRef.current.currentTime = startAt;
      audioRef.current.play().catch(() => {});
    } else if (parsedMidi) {
      const player = new MidiPreviewPlayer(parsedMidi);
      midiPlayerRef.current = player;
      player.start(startAt);
    } else {
      wallStartRef.current = performance.now() - startAt * 1000;
    }

    setIsPlaying(true);

    const tick = () => {
      let t = 0;
      if (audioUrl && audioRef.current) {
        t = audioRef.current.currentTime;
      } else if (midiPlayerRef.current && midiPlayerRef.current.playing) {
        t = midiPlayerRef.current.getCurrentTime();
      } else {
        t = (performance.now() - wallStartRef.current) / 1000;
      }
      setCurrentSec(t);
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  }, [audioUrl, currentSec, parsedMidi, stopPlayback]);

  const handleReset = () => {
    stopPlayback();
    setCurrentSec(0);
    setTimings({});
    setCursorIdx(0);
    if (audioRef.current) audioRef.current.currentTime = 0;
  };

  const handleTapNext = useCallback(() => {
    if (cursorIdx >= segments.length) return;
    const t = getNowSec();
    setTimings((prev) => ({ ...prev, [cursorIdx]: t }));
    setCursorIdx((prev) => Math.min(segments.length, prev + 1));
  }, [cursorIdx, segments.length, getNowSec]);

  const handleUndoTap = useCallback(() => {
    if (cursorIdx <= 0) return;
    const prevIdx = cursorIdx - 1;
    setTimings((prev) => {
      const next = { ...prev };
      delete next[prevIdx];
      return next;
    });
    setCursorIdx(prevIdx);
  }, [cursorIdx]);

  // Global Spacebar / Backspace shortcut while playing (when not typing in inputs)
  useEffect(() => {
    const onKeyDown = (e) => {
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.code === 'Space') {
        e.preventDefault();
        if (!isPlaying) {
          startPlayback();
        } else {
          handleTapNext();
        }
      } else if (e.code === 'Backspace' && isPlaying) {
        e.preventDefault();
        handleUndoTap();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isPlaying, startPlayback, handleTapNext, handleUndoTap]);

  const handleMidiUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const parsed = parseMidiFile(buf);
      setMidiFile(file);
      setParsedMidi(parsed);
      setBpm(parsed.initialBpm || 120);
      if (!title) {
        setTitle(file.name.replace(/\.[^.]+$/, ''));
      }
      setStatusMsg({
        type: 'ok',
        text: `โหลด MIDI "${file.name}" สำเร็จ (${parsed.initialBpm} BPM, ยาว ${formatClock(parsed.durationSec)})`,
      });
    } catch (err) {
      setStatusMsg({ type: 'err', text: err.message || 'อ่านไฟล์ MIDI ไม่สำเร็จ' });
    }
  };

  const handleAudioUpload = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (audioUrl) URL.revokeObjectURL(audioUrl);
    const url = URL.createObjectURL(file);
    setAudioUrl(url);
    setAudioName(file.name);
    if (!title) {
      setTitle(file.name.replace(/\.[^.]+$/, ''));
    }
    setStatusMsg({
      type: 'ok',
      text: `โหลดเสียงอ้างอิง "${file.name}" แล้ว (กดเล่นเพื่อฟังและปาดเนื้อร้อง)`,
    });
  };

  const buildExports = () => {
    const cleanCode = (songCode || '99001').trim().replace(/[^A-Za-z0-9_-]/g, '');
    if (!cleanCode) throw new Error('กรุณากรอกรหัสเพลง (เช่น 99001)');
    if (lines.length === 0) throw new Error('กรุณาใส่เนื้อเพลงอย่างน้อย 1 บรรทัด');

    const timedSegments = segments.map((seg, idx) => ({
      ...seg,
      startSec: timings[idx] ?? null,
    }));

    const timeToNcnTick = parsedMidi
      ? parsedMidi.secToNcnTick
      : (sec) => Math.round(sec * ((Number(bpm) || 120) / 60) * 24);

    const lyrBytes = buildLyrBytes({
      title: title || cleanCode,
      artist,
      key: songKey,
      lines,
    });
    const curBytes = buildCurBytes({
      segments: timedSegments,
      timeToNcnTick,
    });

    return { cleanCode, lyrBytes, curBytes };
  };

  const handleDownloadAll = () => {
    try {
      const { cleanCode, lyrBytes, curBytes } = buildExports();
      triggerDownload(`${cleanCode}.lyr`, lyrBytes);
      setTimeout(() => triggerDownload(`${cleanCode}.cur`, curBytes), 250);
      if (midiFile) {
        setTimeout(() => triggerDownload(`${cleanCode}.mid`, midiFile), 500);
      }
      setStatusMsg({
        type: 'ok',
        text: `ดาวน์โหลดชุดไฟล์ ${cleanCode}.lyr, ${cleanCode}.cur${
          midiFile ? `, ${cleanCode}.mid` : ''
        } เรียบร้อย!`,
      });
    } catch (err) {
      setStatusMsg({ type: 'err', text: err.message });
    }
  };

  const handleDownloadSingle = (ext) => {
    try {
      const { cleanCode, lyrBytes, curBytes } = buildExports();
      if (ext === 'lyr') triggerDownload(`${cleanCode}.lyr`, lyrBytes);
      if (ext === 'cur') triggerDownload(`${cleanCode}.cur`, curBytes);
    } catch (err) {
      setStatusMsg({ type: 'err', text: err.message });
    }
  };

  // Group segments by lineIdx for visual karaoke preview
  const groupedLines = useMemo(() => {
    const map = new Map();
    segments.forEach((seg, idx) => {
      if (!map.has(seg.lineIdx)) map.set(seg.lineIdx, []);
      map.get(seg.lineIdx).push({ ...seg, idx });
    });
    return Array.from(map.values());
  }, [segments]);

  const tappedCount = Object.keys(timings).length;

  return (
    <main className="maker-grid">
      {audioUrl ? (
        <audio
          ref={audioRef}
          src={audioUrl}
          onEnded={stopPlayback}
          style={{ display: 'none' }}
        />
      ) : null}

      <section className="card">
        <div className="card-header">
          <h2 className="card-title">
            <Wand2 size={17} />
            1. ข้อมูลเพลง &amp; เนื้อร้อง (NCN / eXtreme Karaoke)
          </h2>
        </div>

        <div className="form">
          <div className="maker-meta-grid">
            <div className="field">
              <label htmlFor="ncn-code">รหัสเพลง *</label>
              <input
                id="ncn-code"
                className="input"
                value={songCode}
                onChange={(e) => setSongCode(e.target.value)}
                placeholder="99001"
              />
            </div>
            <div className="field">
              <label htmlFor="ncn-title">ชื่อเพลง *</label>
              <input
                id="ncn-title"
                className="input"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="เช่น ใจสั่งมา"
              />
            </div>
            <div className="field">
              <label htmlFor="ncn-artist">ศิลปิน</label>
              <input
                id="ncn-artist"
                className="input"
                value={artist}
                onChange={(e) => setArtist(e.target.value)}
                placeholder="เช่น เสก โลโซ"
              />
            </div>
            <div className="field">
              <label htmlFor="ncn-key">คีย์</label>
              <input
                id="ncn-key"
                className="input"
                value={songKey}
                onChange={(e) => setSongKey(e.target.value)}
                placeholder="C"
              />
            </div>
            <div className="field">
              <label htmlFor="ncn-bpm">BPM</label>
              <input
                id="ncn-bpm"
                className="input"
                type="number"
                min={40}
                max={240}
                value={bpm}
                onChange={(e) => setBpm(Number(e.target.value) || 120)}
              />
            </div>
          </div>

          <div className="maker-upload-row">
            <label className="btn btn-ghost btn-sm upload-btn">
              <FileMusic size={14} />
              {midiFile ? `MIDI: ${midiFile.name}` : 'โหลดไฟล์ .mid (เล่นเสียงได้)'}
              <input
                type="file"
                accept=".mid,.midi"
                onChange={handleMidiUpload}
                hidden
              />
            </label>

            <label className="btn btn-ghost btn-sm upload-btn">
              <FileAudio size={14} />
              {audioName ? `เสียง: ${audioName}` : 'โหลด .mp3 / .wav (ฟังขณะปาด)'}
              <input
                type="file"
                accept="audio/*"
                onChange={handleAudioUpload}
                hidden
              />
            </label>

            <div className="sub-tabs">
              <button
                type="button"
                className={`sub-tab ${tapMode === 'word' ? 'active' : ''}`}
                onClick={() => setTapMode('word')}
              >
                ปาดทีละคำ/พยางค์
              </button>
              <button
                type="button"
                className={`sub-tab ${tapMode === 'line' ? 'active' : ''}`}
                onClick={() => setTapMode('line')}
              >
                ปาดทีละบรรทัด
              </button>
            </div>
          </div>

          <div className="field">
            <label htmlFor="ncn-lyrics">
              เนื้อเพลง (ใส่ <code>/</code> หรือเว้นวรรคเพื่อแบ่งจังหวะปาด เช่น{' '}
              <code>ใจ/สั่ง/มา</code> — ตัว <code>/</code> จะถูกลบออกอัตโนมัติตอนส่งออก)
            </label>
            <textarea
              id="ncn-lyrics"
              className="input maker-textarea"
              rows={6}
              value={lyricsText}
              onChange={(e) => setLyricsText(e.target.value)}
              placeholder="วางเนื้อเพลงที่นี่..."
            />
          </div>
        </div>
      </section>

      <section className="card">
        <div className="card-header">
          <h2 className="card-title">
            <Play size={17} />
            2. ปาดเนื้อร้องสด (กด Spacebar ตามจังหวะร้อง)
          </h2>
          <span className="code-badge">
            {formatClock(currentSec)} · ปาดแล้ว {tappedCount}/{segments.length}
          </span>
        </div>

        <div className="maker-controls">
          {!isPlaying ? (
            <button
              type="button"
              className="btn btn-ok"
              onClick={startPlayback}
              disabled={segments.length === 0}
            >
              <Play size={15} />
              เริ่มเล่น &amp; ปาดเนื้อ
            </button>
          ) : (
            <button type="button" className="btn btn-danger" onClick={stopPlayback}>
              <Square size={15} />
              หยุดชั่วคราว
            </button>
          )}

          <button
            type="button"
            className="btn btn-primary"
            onClick={handleTapNext}
            disabled={cursorIdx >= segments.length}
          >
            ปาดคำถัดไป (Space)
          </button>

          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={handleUndoTap}
            disabled={cursorIdx <= 0}
            title="ย้อน 1 คำ (Backspace)"
          >
            <Undo2 size={14} />
            ย้อน 1 คำ
          </button>

          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={handleReset}
          >
            <RotateCcw size={14} />
            เริ่มใหม่
          </button>
        </div>

        <div className="maker-stage" aria-label="ตัวอย่างการปาดเนื้อร้อง">
          {groupedLines.length === 0 ? (
            <div className="empty-state">กรุณาใส่เนื้อเพลงด้านบนก่อน</div>
          ) : (
            groupedLines.map((lineSegs, lIdx) => (
              <div key={lIdx} className="maker-line">
                {lineSegs.map((seg) => {
                  const isDone = timings[seg.idx] !== undefined;
                  const isCurrent = seg.idx === cursorIdx;
                  return (
                    <span
                      key={seg.id}
                      className={`maker-seg ${
                        isCurrent ? 'current' : isDone ? 'done' : ''
                      }`}
                      title={
                        isDone ? `${formatClock(timings[seg.idx])}` : 'ยังไม่ได้ปาด'
                      }
                      onClick={() => setCursorIdx(seg.idx)}
                    >
                      {seg.text}
                    </span>
                  );
                })}
              </div>
            ))
          )}
        </div>

        <div className="maker-export-bar">
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleDownloadAll}
          >
            <Download size={15} />
            ดาวน์โหลดชุดไฟล์ NCN (.lyr + .cur{midiFile ? ' + .mid' : ''})
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => handleDownloadSingle('lyr')}
          >
            โหลดเฉพาะ .lyr
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => handleDownloadSingle('cur')}
          >
            โหลดเฉพาะ .cur
          </button>
        </div>

        {statusMsg && (
          <div className={`toast ${statusMsg.type}`}>{statusMsg.text}</div>
        )}

        <div className="maker-guide">
          <FolderOpen size={15} style={{ flexShrink: 0, marginTop: 2 }} />
          <div>
            <strong>วิธีนำไฟล์ไปใส่ใน eXtreme Karaoke:</strong>
            <ol>
              <li>
                นำไฟล์ <code>{songCode || '99001'}.mid</code> ใส่โฟลเดอร์{' '}
                <code>Songs\MIDI\NCN\Song\...</code>
              </li>
              <li>
                นำไฟล์ <code>{songCode || '99001'}.lyr</code> ใส่โฟลเดอร์{' '}
                <code>Songs\MIDI\NCN\Lyrics\...</code> (เข้ารหัสภาษาไทย Windows-874
                พร้อมใช้)
              </li>
              <li>
                นำไฟล์ <code>{songCode || '99001'}.cur</code> ใส่โฟลเดอร์{' '}
                <code>Songs\MIDI\NCN\Cursor\...</code>
              </li>
              <li>
                เปิด eXtreme Karaoke → คลิกขวา →{' '}
                <strong>จัดการข้อมูลเพลง → สร้างรายการเพลงใหม่</strong> แล้วรัน{' '}
                <code>py sync_songs.py</code> เพื่อให้ขึ้นบนเว็บ
              </li>
            </ol>
          </div>
        </div>
      </section>
    </main>
  );
}
