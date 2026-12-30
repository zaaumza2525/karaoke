import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  AlertTriangle,
  BarChart3,
  Check,
  Clock,
  Database,
  Disc3,
  FileText,
  Flame,
  History,
  ListMusic,
  Lock,
  Mic2,
  MicOff,
  Minus,
  Pause,
  Pencil,
  Play,
  Plus,
  QrCode,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Settings2,
  SkipForward,
  SlidersHorizontal,
  Trash2,
  Unlock,
  Volume1,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {
  addSong,
  cleanupExpiredSession24h,
  clearHistory,
  clearQueue,
  clearSongStats,
  deleteSong,
  deleteSongStat,
  fetchBridgeStatus,
  fetchCatalogCount,
  fetchHistory,
  fetchPopularSongs,
  fetchQueue,
  fetchSongLyrics,
  finishAndAdvance,
  isConfigured,
  playSongNow,
  saveSongLyrics,
  searchCatalog,
  sendBridgeCommand,
  subscribeBridgeStatus,
  subscribeQueue,
  updateSongStatus,
} from './lib/queueApi';

/* global __APP_VERSION__ */
const APP_VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : 'dev';
const ADMIN_PIN = '1234';
const ADMIN_SESSION_KEY = 'karaoke_admin_unlocked_v1';

const STATUS_LABEL = {
  pending: 'รอส่ง',
  sent: 'อยู่ในคิว',
  playing: 'กำลังเล่น',
  error: 'ส่งไม่สำเร็จ',
};

function isAdminRoute() {
  return window.location.hash === '#/admin' || window.location.pathname === '/admin';
}

function formatTime(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleTimeString('th-TH', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function formatDuration(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

function SongQueueDisplay({ item, showTime = false }) {
  const hasCatalogInfo = Boolean(item.song_title);
  return (
    <div className="queue-info">
      <div className="queue-query">{hasCatalogInfo ? item.song_title : item.query}</div>
      <div className="queue-meta">
        {item.song_code ? <span className="code-badge">#{item.song_code}</span> : null}
        {item.duration_sec > 0 ? (
          <span className="dur-badge">
            <Clock size={10} />
            {formatDuration(item.duration_sec)}
          </span>
        ) : null}
        {item.song_artist ? <span>{item.song_artist}</span> : null}
        <span>{item.requested_by ? item.requested_by : 'ไม่ระบุชื่อ'}</span>
        {showTime && item.updated_at ? <span>· {formatTime(item.updated_at)}</span> : null}
        {item.error_message ? <span>· {item.error_message}</span> : null}
      </div>
    </div>
  );
}

export default function App() {
  const [adminUnlocked, setAdminUnlocked] = useState(
    () => sessionStorage.getItem(ADMIN_SESSION_KEY) === '1'
  );
  const [view, setView] = useState(() =>
    isAdminRoute() && sessionStorage.getItem(ADMIN_SESSION_KEY) === '1'
      ? 'admin'
      : 'guest'
  );
  const [showPinModal, setShowPinModal] = useState(
    () => isAdminRoute() && sessionStorage.getItem(ADMIN_SESSION_KEY) !== '1'
  );
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState('');

  const [listTab, setListTab] = useState('queue'); // 'queue' | 'history' | 'stats'
  const [queue, setQueue] = useState([]);
  const [history, setHistory] = useState([]);
  const [popularSongs, setPopularSongs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [requestedBy, setRequestedBy] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [advancing, setAdvancing] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [bridge, setBridge] = useState(null);
  const [copied, setCopied] = useState(false);
  const [updatingApp, setUpdatingApp] = useState(false);
  const [lyricsModal, setLyricsModal] = useState(null);
  const [lyricsFontSize, setLyricsFontSize] = useState(16);
  const [showAudioPanel, setShowAudioPanel] = useState(false);
  const [keyOffset, setKeyOffset] = useState(0);
  const [tempoOffset, setTempoOffset] = useState(0);
  const [audioBusy, setAudioBusy] = useState(false);

  const openLyrics = async ({ code, title, artist }) => {
    const cleanCode = (code || '').trim();
    const cleanTitle = (title || cleanCode || '').trim();
    setLyricsModal({
      code: cleanCode,
      title: cleanTitle,
      artist: (artist || '').trim(),
      text: '',
      loading: true,
      editing: false,
      draft: '',
      saving: false,
      error: '',
    });
    try {
      const text = cleanCode ? await fetchSongLyrics(cleanCode) : '';
      setLyricsModal((prev) =>
        prev && prev.code === cleanCode
          ? { ...prev, text, draft: text, loading: false }
          : prev
      );
    } catch {
      setLyricsModal((prev) =>
        prev ? { ...prev, loading: false, error: 'โหลดเนื้อเพลงไม่สำเร็จ' } : prev
      );
    }
  };

  const handleSaveLyrics = async () => {
    if (!lyricsModal || !lyricsModal.code) return;
    setLyricsModal((prev) => ({ ...prev, saving: true, error: '' }));
    try {
      await saveSongLyrics(lyricsModal.code, lyricsModal.draft);
      setLyricsModal((prev) =>
        prev
          ? {
              ...prev,
              text: prev.draft.trim(),
              editing: false,
              saving: false,
            }
          : prev
      );
    } catch (err) {
      setLyricsModal((prev) =>
        prev
          ? { ...prev, saving: false, error: err.message || 'บันทึกไม่สำเร็จ' }
          : prev
      );
    }
  };

  const [catalogCount, setCatalogCount] = useState(0);
  const [searchResults, setSearchResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const searchSeqRef = useRef(0);
  const searchInputRef = useRef(null);
  const pinInputRef = useRef(null);
  const autoAdvancedIdRef = useRef(null);

  const openGuest = () => {
    setView('guest');
    if (listTab === 'stats') setListTab('queue');
    window.location.hash = '#/';
  };

  const requestAdminView = () => {
    if (adminUnlocked) {
      setView('admin');
      window.location.hash = '#/admin';
      return;
    }
    setPinInput('');
    setPinError('');
    setShowPinModal(true);
    setTimeout(() => pinInputRef.current?.focus(), 60);
  };

  const handleLockAdmin = () => {
    sessionStorage.removeItem(ADMIN_SESSION_KEY);
    setAdminUnlocked(false);
    openGuest();
  };

  const handlePinSubmit = (e) => {
    e.preventDefault();
    if (pinInput.trim() === ADMIN_PIN) {
      sessionStorage.setItem(ADMIN_SESSION_KEY, '1');
      setAdminUnlocked(true);
      setShowPinModal(false);
      setPinInput('');
      setPinError('');
      setView('admin');
      window.location.hash = '#/admin';
    } else {
      setPinError('รหัสผ่านไม่ถูกต้อง');
      setPinInput('');
      pinInputRef.current?.focus();
    }
  };

  const loadAll = useCallback(async () => {
    try {
      const [items, hist, popular] = await Promise.all([
        fetchQueue(),
        fetchHistory(50),
        fetchPopularSongs(20),
      ]);
      setQueue(items);
      setHistory(hist);
      setPopularSongs(popular);
    } catch (err) {
      setFeedback({ type: 'err', text: err.message || 'โหลดข้อมูลไม่สำเร็จ' });
    } finally {
      setLoading(false);
    }
  }, []);

  const loadBridge = useCallback(async () => {
    try {
      const status = await fetchBridgeStatus();
      setBridge(status);
    } catch {
      setBridge(null);
    }
  }, []);

  const loadCatalogCount = useCallback(async () => {
    const count = await fetchCatalogCount();
    setCatalogCount(count);
  }, []);

  // Auto-update when a newer build is deployed on Vercel
  const checkAppUpdate = useCallback(async () => {
    if (!import.meta.env.PROD || APP_VERSION === 'dev') return;
    try {
      const res = await fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      if (data?.version && data.version !== APP_VERSION) {
        setUpdatingApp(true);
        if ('caches' in window) {
          const keys = await caches.keys();
          await Promise.all(keys.map((k) => caches.delete(k)));
        }
        setTimeout(() => window.location.reload(), 600);
      }
    } catch {
      // ignore offline errors
    }
  }, []);

  useEffect(() => {
    cleanupExpiredSession24h()
      .catch(() => false)
      .finally(() => {
        loadAll();
      });
    loadBridge();
    loadCatalogCount();
    checkAppUpdate();

    const unsubQueue = subscribeQueue(loadAll);
    const unsubBridge = subscribeBridgeStatus(loadBridge);
    const bridgeTimer = setInterval(loadBridge, 15000);
    const clockTimer = setInterval(() => setNowMs(Date.now()), 1000);
    const updateTimer = setInterval(checkAppUpdate, 60000);

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        checkAppUpdate();
        loadAll();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      unsubQueue();
      unsubBridge();
      clearInterval(bridgeTimer);
      clearInterval(clockTimer);
      clearInterval(updateTimer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [loadAll, loadBridge, loadCatalogCount, checkAppUpdate]);

  const runSearch = useCallback(async (rawTerm) => {
    const term = (rawTerm || '').trim();
    if (!term || !isConfigured) {
      setSearchResults([]);
      setSearching(false);
      setSearchError('');
      return;
    }

    const seq = ++searchSeqRef.current;
    setSearching(true);
    setSearchError('');
    try {
      const rows = await searchCatalog(term, 25);
      if (seq === searchSeqRef.current) {
        setSearchResults(rows);
      }
    } catch (err) {
      if (seq === searchSeqRef.current) {
        setSearchResults([]);
        setSearchError(err.message || 'ค้นหาไม่สำเร็จ');
      }
    } finally {
      if (seq === searchSeqRef.current) {
        setSearching(false);
      }
    }
  }, []);

  useEffect(() => {
    const term = query.trim();
    if (!term) {
      searchSeqRef.current += 1;
      setSearchResults([]);
      setSearching(false);
      setSearchError('');
      return;
    }

    setSearching(true);
    const timer = setTimeout(() => {
      runSearch(term);
    }, 220);

    return () => clearTimeout(timer);
  }, [query, runSearch]);

  const guestUrl = useMemo(() => {
    return `${window.location.origin}${window.location.pathname}#/`;
  }, []);

  const bridgeOnline = useMemo(() => {
    if (!bridge?.last_seen) return false;
    return Date.now() - new Date(bridge.last_seen).getTime() < 30000;
  }, [bridge]);

  const nowPlaying = useMemo(() => {
    const explicit = queue.find((item) => item.status === 'playing');
    if (explicit) return explicit;
    return queue.find((item) => item.status === 'sent') || null;
  }, [queue]);

  const upNextQueue = useMemo(() => {
    if (!nowPlaying) return queue;
    return queue.filter((item) => item.id !== nowPlaying.id);
  }, [queue, nowPlaying]);

  const nextSong = upNextQueue[0] || null;

  const nowPlayingTiming = useMemo(() => {
    if (!nowPlaying) return null;
    const totalSec = Number(nowPlaying.duration_sec) || 0;
    const startTs = nowPlaying.started_at || nowPlaying.updated_at;
    const elapsedSec = startTs
      ? Math.max(0, Math.floor((nowMs - new Date(startTs).getTime()) / 1000))
      : 0;
    const remainingSec = totalSec > 0 ? Math.max(0, totalSec - elapsedSec) : 0;
    const pct = totalSec > 0 ? Math.min(100, (elapsedSec / totalSec) * 100) : 0;
    return { totalSec, elapsedSec, remainingSec, pct };
  }, [nowPlaying, nowMs]);

  useEffect(() => {
    if (!nowPlaying || !nowPlayingTiming || nowPlayingTiming.totalSec <= 0) return;
    if (nowPlayingTiming.elapsedSec < nowPlayingTiming.totalSec) return;
    if (autoAdvancedIdRef.current === nowPlaying.id) return;

    autoAdvancedIdRef.current = nowPlaying.id;
    finishAndAdvance(nowPlaying.id, { triggerBridgeSkip: false })
      .then(() => loadAll())
      .catch(() => {
        autoAdvancedIdRef.current = null;
      });
  }, [nowPlaying, nowPlayingTiming, loadAll]);

  const sessionResetLabel = useMemo(() => {
    const all = [...queue, ...history];
    if (all.length === 0) return null;
    const earliestMs = Math.min(
      ...all
        .map((i) => new Date(i.created_at).getTime())
        .filter((t) => Number.isFinite(t))
    );
    if (!Number.isFinite(earliestMs)) return null;
    const remainingMs = Math.max(0, earliestMs + 24 * 60 * 60 * 1000 - nowMs);
    const hrs = Math.floor(remainingMs / 3600000);
    const mins = Math.floor((remainingMs % 3600000) / 60000);
    return `ล้างคิวใน ${hrs} ชม. ${mins} นาที`;
  }, [queue, history, nowMs]);

  const handleSelectSong = async (song) => {
    setSubmitting(true);
    setFeedback(null);
    try {
      await addSong({
        query: song.code || song.song_code || song.title || song.song_title,
        songCode: song.code || song.song_code || '',
        songTitle: song.title || song.song_title || '',
        songArtist: song.artist || song.song_artist || '',
        requestedBy,
      });
      setQuery('');
      setSearchResults([]);
      setFeedback({
        type: 'ok',
        text: `เพิ่ม "${song.title || song.song_title}" เข้าคิวแล้ว`,
      });
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'err', text: err.message || 'เพิ่มเพลงไม่สำเร็จ' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleRequeueFromHistory = async (item) => {
    setSubmitting(true);
    setFeedback(null);
    try {
      await addSong({
        query: item.song_code || item.query,
        songCode: item.song_code || '',
        songTitle: item.song_title || '',
        songArtist: item.song_artist || '',
        requestedBy: requestedBy || item.requested_by || '',
      });
      setFeedback({
        type: 'ok',
        text: `เพิ่ม "${item.song_title || item.query}" เข้าคิวแล้ว`,
      });
      setListTab('queue');
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'err', text: err.message || 'เพิ่มเพลงไม่สำเร็จ' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleManualSend = async () => {
    if (!query.trim()) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      await addSong({ query, requestedBy });
      setQuery('');
      setSearchResults([]);
      setFeedback({ type: 'ok', text: 'เพิ่มเข้าคิวแล้ว' });
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'err', text: err.message || 'เพิ่มเพลงไม่สำเร็จ' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleSearchFormSubmit = (e) => {
    e.preventDefault();
    if (!query.trim()) return;
    runSearch(query);
    searchInputRef.current?.blur();
  };

  const handleFinishCurrent = async () => {
    if (!nowPlaying || advancing) return;
    setAdvancing(true);
    try {
      await finishAndAdvance(nowPlaying.id, { triggerBridgeSkip: true });
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'err', text: err.message || 'ข้ามเพลงไม่สำเร็จ' });
    } finally {
      setAdvancing(false);
    }
  };

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(guestUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
    }
  };

  const handleClearQueue = async () => {
    if (!window.confirm('ล้างคิวที่รออยู่ทั้งหมด?')) return;
    await clearQueue();
    await loadAll();
  };

  const handleClearHistory = async () => {
    if (!window.confirm('ล้างประวัติเพลงที่เล่นแล้วทั้งหมด?')) return;
    await clearHistory();
    await loadAll();
  };

  const handleClearStats = async () => {
    if (!window.confirm('ล้างสถิติเพลงที่ขอกันบ่อยทั้งหมด?')) return;
    await clearSongStats();
    await loadAll();
  };

  useEffect(() => {
    setKeyOffset(0);
    setTempoOffset(0);
  }, [nowPlaying?.id]);

  const handleAudioCmd = async (cmd) => {
    setAudioBusy(true);
    try {
      await sendBridgeCommand(cmd);
      if (cmd === 'key_up') setKeyOffset((v) => Math.min(12, v + 1));
      else if (cmd === 'key_down') setKeyOffset((v) => Math.max(-12, v - 1));
      else if (cmd === 'key_reset') setKeyOffset(0);
      else if (cmd === 'tempo_up') setTempoOffset((v) => Math.min(20, v + 1));
      else if (cmd === 'tempo_down') setTempoOffset((v) => Math.max(-20, v - 1));
    } catch {
      setFeedback({ type: 'err', text: 'ส่งคำสั่งเสียงไม่สำเร็จ' });
    } finally {
      setTimeout(() => setAudioBusy(false), 180);
    }
  };

  const renderNowPlayingBar = () => {
    if (!nowPlaying) {
      return (
        <section className="now-playing-card idle" aria-label="กำลังเล่น">
          <div className="now-playing-left">
            <div className="now-playing-disc">
              <Disc3 size={16} />
            </div>
            <div className="now-playing-body">
              <div className="now-playing-title" style={{ fontSize: '0.88rem', color: 'var(--text-muted)' }}>
                ยังไม่มีเพลงกำลังเล่น
              </div>
            </div>
          </div>
          <button
            className={`btn btn-sm ${showAudioPanel ? 'btn-primary' : 'btn-ghost'}`}
            type="button"
            onClick={() => setShowAudioPanel((v) => !v)}
          >
            <SlidersHorizontal size={13} />
            เสียง/คีย์
          </button>
        </section>
      );
    }

    return (
      <section className="now-playing-card" aria-label="กำลังเล่น">
        <div className="now-playing-left">
          <div className="now-playing-disc">
            <Disc3 size={20} />
          </div>
          <div className="now-playing-body">
            <div className="now-playing-kicker">กำลังเล่น</div>
            <div className="now-playing-title">
              {nowPlaying.song_title || nowPlaying.query}
            </div>
            <div className="now-playing-meta">
              {nowPlaying.song_code ? (
                <span className="code-badge">#{nowPlaying.song_code}</span>
              ) : null}
              {nowPlaying.song_artist ? <span>{nowPlaying.song_artist}</span> : null}
              <span>{nowPlaying.requested_by || 'ไม่ระบุชื่อ'}</span>
            </div>

            {nowPlayingTiming && nowPlayingTiming.totalSec > 0 ? (
              <div className="np-progress-wrap">
                <div className="np-progress-bar">
                  <div
                    className="np-progress-fill"
                    style={{ width: `${nowPlayingTiming.pct}%` }}
                  />
                </div>
                <div className="np-time-row">
                  <span>
                    {formatDuration(
                      Math.min(nowPlayingTiming.elapsedSec, nowPlayingTiming.totalSec)
                    )}{' '}
                    / {formatDuration(nowPlayingTiming.totalSec)}
                  </span>
                  <span>เหลือ {formatDuration(nowPlayingTiming.remainingSec)}</span>
                </div>
              </div>
            ) : null}
          </div>
        </div>

        <div className="now-playing-right">
          {nextSong ? (
            <div className="next-up-pill" title={nextSong.song_title || nextSong.query}>
              ถัดไป: <strong>{nextSong.song_title || nextSong.query}</strong>
            </div>
          ) : (
            <div className="next-up-pill">ไม่มีคิวถัดไป</div>
          )}

          <button
            className={`btn btn-sm ${showAudioPanel ? 'btn-primary' : 'btn-ghost'}`}
            type="button"
            onClick={() => setShowAudioPanel((v) => !v)}
          >
            <SlidersHorizontal size={14} />
            เสียง/คีย์
          </button>

          <button
            className="btn btn-ghost btn-sm"
            type="button"
            onClick={() =>
              openLyrics({
                code: nowPlaying.song_code || nowPlaying.query,
                title: nowPlaying.song_title || nowPlaying.query,
                artist: nowPlaying.song_artist || '',
              })
            }
          >
            <FileText size={14} />
            เนื้อเพลง
          </button>

          <button
            className="btn btn-ok btn-sm"
            type="button"
            onClick={handleFinishCurrent}
            disabled={advancing}
          >
            <SkipForward size={14} />
            {advancing ? 'กำลังข้าม...' : 'ข้ามเพลง'}
          </button>
        </div>
      </section>
    );
  };

  const renderAudioPanel = () => {
    if (!showAudioPanel) return null;
    return (
      <section className="audio-panel" aria-label="ปรับคีย์และเสียง">
        <div className="audio-grid">
          <div className="audio-group">
            <div className="audio-label">
              <span>คีย์ร้อง (Key)</span>
              <span>แตะเลขเพื่อรีเซ็ต</span>
            </div>
            <div className="audio-stepper">
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={audioBusy}
                onClick={() => handleAudioCmd('key_down')}
                aria-label="ลดคีย์"
              >
                <Minus size={14} />
              </button>
              <button
                type="button"
                className="audio-val"
                disabled={audioBusy}
                onClick={() => handleAudioCmd('key_reset')}
                title="รีเซ็ตคีย์เดิม"
              >
                {keyOffset > 0 ? `+${keyOffset}` : keyOffset}
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={audioBusy}
                onClick={() => handleAudioCmd('key_up')}
                aria-label="เพิ่มคีย์"
              >
                <Plus size={14} />
              </button>
            </div>
          </div>

          <div className="audio-group">
            <div className="audio-label">
              <span>ความเร็ว (Tempo)</span>
            </div>
            <div className="audio-stepper">
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={audioBusy}
                onClick={() => handleAudioCmd('tempo_down')}
                aria-label="ลดความเร็ว"
              >
                <Minus size={14} />
              </button>
              <span className="audio-val">
                {tempoOffset > 0 ? `+${tempoOffset}` : tempoOffset}
              </span>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={audioBusy}
                onClick={() => handleAudioCmd('tempo_up')}
                aria-label="เพิ่มความเร็ว"
              >
                <Plus size={14} />
              </button>
            </div>
          </div>

          <div className="audio-group">
            <div className="audio-label">
              <span>ระดับเสียงเพลง</span>
            </div>
            <div className="audio-stepper">
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={audioBusy}
                onClick={() => handleAudioCmd('vol_down')}
                aria-label="ลดเสียง"
              >
                <Volume1 size={15} />
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={audioBusy}
                onClick={() => handleAudioCmd('mute')}
                aria-label="ปิดหรือเปิดเสียง"
              >
                <VolumeX size={15} />
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={audioBusy}
                onClick={() => handleAudioCmd('vol_up')}
                aria-label="เพิ่มเสียง"
              >
                <Volume2 size={15} />
              </button>
            </div>
          </div>

          <div className="audio-group">
            <div className="audio-label">
              <span>ควบคุมเสียงร้อง / เล่น</span>
            </div>
            <div className="audio-btn-pair">
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={audioBusy}
                onClick={() => handleAudioCmd('play_pause')}
              >
                <Pause size={13} />
                พัก/เล่น
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={audioBusy}
                onClick={() => handleAudioCmd('vocal_toggle')}
              >
                <MicOff size={13} />
                เสียงร้อง
              </button>
            </div>
          </div>
        </div>
      </section>
    );
  };

  const renderQueueAndHistoryCard = (isAdmin) => (
    <section className="card">
      <div className="card-header">
        <div className="sub-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={listTab === 'queue'}
            className={`sub-tab ${listTab === 'queue' ? 'active' : ''}`}
            onClick={() => setListTab('queue')}
          >
            <ListMusic size={13} />
            คิว ({upNextQueue.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={listTab === 'history'}
            className={`sub-tab ${listTab === 'history' ? 'active' : ''}`}
            onClick={() => setListTab('history')}
          >
            <History size={13} />
            ประวัติ ({history.length})
          </button>
          {isAdmin && (
            <button
              type="button"
              role="tab"
              aria-selected={listTab === 'stats'}
              className={`sub-tab ${listTab === 'stats' ? 'active' : ''}`}
              onClick={() => setListTab('stats')}
            >
              <BarChart3 size={13} />
              เพลงฮิต ({popularSongs.length})
            </button>
          )}
        </div>

        <div className="actions-row">
          <button
            className="btn btn-ghost btn-sm"
            type="button"
            onClick={() => {
              loadAll();
              loadCatalogCount();
            }}
            aria-label="รีเฟรช"
          >
            <RefreshCw size={13} />
          </button>
          {isAdmin && listTab === 'queue' && (
            <button
              className="btn btn-danger btn-sm"
              type="button"
              onClick={handleClearQueue}
              disabled={upNextQueue.length === 0}
            >
              <Trash2 size={13} />
              ล้างคิว
            </button>
          )}
          {isAdmin && listTab === 'history' && (
            <button
              className="btn btn-danger btn-sm"
              type="button"
              onClick={handleClearHistory}
              disabled={history.length === 0}
            >
              <Trash2 size={13} />
              ล้างประวัติ
            </button>
          )}
          {isAdmin && listTab === 'stats' && (
            <button
              className="btn btn-danger btn-sm"
              type="button"
              onClick={handleClearStats}
              disabled={popularSongs.length === 0}
            >
              <Trash2 size={13} />
              ล้างสถิติ
            </button>
          )}
        </div>
      </div>

      {listTab === 'queue' ? (
        loading ? (
          <div className="empty-state">กำลังโหลด...</div>
        ) : upNextQueue.length === 0 ? (
          <div className="empty-state">ไม่มีคิวรอเล่น</div>
        ) : (
          <ul className="queue-list">
            {upNextQueue.map((item, idx) => (
              <li key={item.id} className="queue-item">
                <div className="queue-item-main">
                  <span className="queue-num">{idx + 1}</span>
                  <SongQueueDisplay item={item} />
                </div>

                {isAdmin ? (
                  <div className="actions-row">
                    <span className={`badge badge-${item.status}`}>
                      {STATUS_LABEL[item.status] || item.status}
                    </span>

                    <button
                      className="btn btn-ghost btn-sm"
                      type="button"
                      title="เนื้อเพลง"
                      onClick={() =>
                        openLyrics({
                          code: item.song_code || item.query,
                          title: item.song_title || item.query,
                          artist: item.song_artist || '',
                        })
                      }
                    >
                      <FileText size={13} />
                    </button>

                    {item.status !== 'pending' && (
                      <button
                        className="btn btn-ghost btn-sm"
                        type="button"
                        title="ส่งซ้ำ"
                        onClick={async () => {
                          await updateSongStatus(item.id, 'pending');
                          await loadAll();
                        }}
                      >
                        <RotateCcw size={13} />
                      </button>
                    )}

                    <button
                      className="btn btn-ghost btn-sm"
                      type="button"
                      title="ตั้งเป็นกำลังเล่น"
                      onClick={async () => {
                        await playSongNow(item.id);
                        await loadAll();
                      }}
                    >
                      <Play size={13} />
                    </button>

                    <button
                      className="btn btn-ghost btn-sm"
                      type="button"
                      title="ย้ายไปประวัติ"
                      onClick={async () => {
                        await updateSongStatus(item.id, 'done');
                        await loadAll();
                      }}
                    >
                      <Check size={13} />
                    </button>

                    <button
                      className="btn btn-danger btn-sm"
                      type="button"
                      title="ลบ"
                      onClick={async () => {
                        await deleteSong(item.id);
                        await loadAll();
                      }}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                ) : (
                  <div className="actions-row">
                    <button
                      className="btn btn-ghost btn-sm"
                      type="button"
                      title="ดูเนื้อเพลง"
                      onClick={() =>
                        openLyrics({
                          code: item.song_code || item.query,
                          title: item.song_title || item.query,
                          artist: item.song_artist || '',
                        })
                      }
                    >
                      <FileText size={13} />
                      เนื้อเพลง
                    </button>
                    <span className={`badge badge-${item.status}`}>
                      {STATUS_LABEL[item.status] || item.status}
                    </span>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )
      ) : listTab === 'history' ? (
        history.length === 0 ? (
          <div className="empty-state">ยังไม่มีประวัติ</div>
        ) : (
          <ul className="queue-list">
            {history.map((item) => (
              <li key={item.id} className="queue-item">
                <div className="queue-item-main">
                  <span className="queue-num">
                    <Clock size={12} />
                  </span>
                  <SongQueueDisplay item={item} showTime />
                </div>

                <div className="actions-row">
                  <button
                    className="btn btn-ghost btn-sm"
                    type="button"
                    title="ดูเนื้อเพลง"
                    onClick={() =>
                      openLyrics({
                        code: item.song_code || item.query,
                        title: item.song_title || item.query,
                        artist: item.song_artist || '',
                      })
                    }
                  >
                    <FileText size={13} />
                  </button>
                  <button
                    className="btn btn-ghost btn-sm"
                    type="button"
                    disabled={submitting}
                    onClick={() => handleRequeueFromHistory(item)}
                  >
                    <Plus size={13} />
                    ขออีก
                  </button>
                  {isAdmin && (
                    <button
                      className="btn btn-danger btn-sm"
                      type="button"
                      onClick={async () => {
                        await deleteSong(item.id);
                        await loadAll();
                      }}
                    >
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )
      ) : popularSongs.length === 0 ? (
        <div className="empty-state">ยังไม่มีสถิติเพลงที่ขอกันบ่อย</div>
      ) : (
        <ul className="queue-list">
          {popularSongs.map((stat, idx) => (
            <li key={stat.song_key} className="queue-item">
              <div className="queue-item-main">
                <span className="queue-num">{idx + 1}</span>
                <div className="queue-info">
                  <div className="queue-query">{stat.song_title}</div>
                  <div className="queue-meta">
                    {stat.song_code ? (
                      <span className="code-badge">#{stat.song_code}</span>
                    ) : null}
                    {stat.song_artist ? <span>{stat.song_artist}</span> : null}
                  </div>
                </div>
              </div>

              <div className="actions-row">
                <span className="count-badge">{stat.play_count} ครั้ง</span>
                <button
                  className="btn btn-ghost btn-sm"
                  type="button"
                  disabled={submitting}
                  onClick={() => handleSelectSong(stat)}
                >
                  <Plus size={13} />
                  เพิ่ม
                </button>
                <button
                  className="btn btn-danger btn-sm"
                  type="button"
                  title="ลบออกจากสถิติ"
                  onClick={async () => {
                    await deleteSongStat(stat.song_key);
                    await loadAll();
                  }}
                >
                  <Trash2 size={13} />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">
            <Mic2 size={17} />
          </div>
          <h1>คาราโอเกะ</h1>
        </div>

        <nav className="nav-tabs" aria-label="เมนูหลัก">
          <button
            className={`nav-tab ${view === 'guest' ? 'active' : ''}`}
            onClick={openGuest}
            type="button"
          >
            <Send size={13} />
            ขอเพลง
          </button>
          <button
            className={`nav-tab ${view === 'admin' ? 'active' : ''}`}
            onClick={requestAdminView}
            type="button"
          >
            {adminUnlocked ? <Settings2 size={13} /> : <Lock size={13} />}
            จัดการ
          </button>
        </nav>
      </header>

      {updatingApp && (
        <div className="update-banner">
          <RefreshCw size={14} />
          พบเวอร์ชันใหม่ กำลังอัปเดตหน้าเว็บ...
        </div>
      )}

      {!isConfigured && (
        <div className="demo-banner">
          <AlertTriangle size={15} />
          <span>Demo Mode (ยังไม่ได้ตั้งค่า Supabase ใน web/.env)</span>
        </div>
      )}

      {renderNowPlayingBar()}
      {renderAudioPanel()}

      {view === 'guest' ? (
        <main className="grid-guest">
          <section className="card">
            <div className="card-header">
              <h2 className="card-title">
                <Search size={16} />
                ค้นหาเพลง
              </h2>
              {catalogCount > 0 && (
                <span className="catalog-meta">
                  <Database size={12} />
                  {catalogCount.toLocaleString()} เพลง
                </span>
              )}
            </div>

            <form className="form" onSubmit={handleSearchFormSubmit}>
              <div className="field-row">
                <div className="field">
                  <label htmlFor="song-query">ชื่อเพลง / ศิลปิน / รหัส</label>
                  <div className="input-wrap">
                    <input
                      ref={searchInputRef}
                      id="song-query"
                      className="input has-clear"
                      type="search"
                      enterKeyHint="search"
                      placeholder="เช่น ฟ้า หรือ ฟ้า tattoo"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      autoComplete="off"
                      autoCorrect="off"
                      spellCheck={false}
                    />
                    {query && (
                      <button
                        type="button"
                        className="input-clear"
                        aria-label="ล้าง"
                        onClick={() => {
                          setQuery('');
                          setSearchResults([]);
                          searchInputRef.current?.focus();
                        }}
                      >
                        <X size={16} />
                      </button>
                    )}
                  </div>
                </div>

                <div className="field">
                  <label htmlFor="requested-by">ชื่อผู้ขอ</label>
                  <input
                    id="requested-by"
                    className="input"
                    type="text"
                    placeholder="ไม่ระบุก็ได้"
                    value={requestedBy}
                    onChange={(e) => setRequestedBy(e.target.value)}
                    maxLength={40}
                  />
                </div>
              </div>

              {query.trim() && (
                <div className="search-results">
                  {searching ? (
                    <div className="search-status">กำลังค้นหา...</div>
                  ) : searchError ? (
                    <div className="search-status">{searchError}</div>
                  ) : searchResults.length === 0 ? (
                    <div className="search-status">ไม่พบเพลง &ldquo;{query.trim()}&rdquo;</div>
                  ) : (
                    <ul className="search-list">
                      {searchResults.map((song) => (
                        <li
                          key={song.code}
                          className="search-item"
                          onClick={() => !submitting && handleSelectSong(song)}
                        >
                          <div className="search-item-info">
                            <div className="search-item-title">{song.title}</div>
                            <div className="search-item-sub">
                              <span className="code-badge">#{song.code}</span>
                              {song.artist ? <span>{song.artist}</span> : null}
                            </div>
                          </div>
                          <div className="actions-row">
                            <button
                              className="btn btn-ghost btn-sm"
                              type="button"
                              title="ดูเนื้อเพลง"
                              onClick={(e) => {
                                e.stopPropagation();
                                openLyrics({
                                  code: song.code,
                                  title: song.title,
                                  artist: song.artist || '',
                                });
                              }}
                            >
                              <FileText size={13} />
                            </button>
                            <button
                              className="btn btn-primary btn-sm"
                              type="button"
                              disabled={submitting}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleSelectSong(song);
                              }}
                            >
                              <Plus size={14} />
                              เลือก
                            </button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {query.trim() && !searching && (
                <button
                  className="btn btn-ghost btn-sm"
                  type="button"
                  disabled={submitting}
                  onClick={handleManualSend}
                >
                  <Send size={13} />
                  ส่ง &ldquo;{query.trim()}&rdquo; โดยตรง
                </button>
              )}
            </form>

            {feedback && (
              <div className={`toast ${feedback.type}`}>{feedback.text}</div>
            )}

            {!query.trim() && popularSongs.length > 0 && (
              <div className="popular-section">
                <div className="popular-header">
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <Flame size={14} style={{ color: 'var(--accent)' }} />
                    เพลงแนะนำ (ขอกันบ่อย)
                  </span>
                </div>
                <ul className="popular-list">
                  {popularSongs.slice(0, 6).map((song) => (
                    <li
                      key={song.song_key}
                      className="popular-item"
                      onClick={() => !submitting && handleSelectSong(song)}
                    >
                      <div className="search-item-info">
                        <div className="search-item-title">{song.song_title}</div>
                        <div className="search-item-sub">
                          {song.song_code ? (
                            <span className="code-badge">#{song.song_code}</span>
                          ) : null}
                          {song.song_artist ? <span>{song.song_artist}</span> : null}
                          <span className="count-badge">{song.play_count} ครั้ง</span>
                        </div>
                      </div>
                      <div className="actions-row">
                        <button
                          className="btn btn-ghost btn-sm"
                          type="button"
                          title="ดูเนื้อเพลง"
                          onClick={(e) => {
                            e.stopPropagation();
                            openLyrics({
                              code: song.song_code || song.song_key,
                              title: song.song_title,
                              artist: song.song_artist || '',
                            });
                          }}
                        >
                          <FileText size={13} />
                        </button>
                        <button
                          className="btn btn-primary btn-sm"
                          type="button"
                          disabled={submitting}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleSelectSong(song);
                          }}
                        >
                          <Plus size={14} />
                          เลือก
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>

          {renderQueueAndHistoryCard(false)}
        </main>
      ) : (
        <main className="grid-admin">
          <aside className="card qr-box">
            <h2 className="card-title">
              <QrCode size={16} />
              QR ขอเพลง
            </h2>
            <div className="qr-frame">
              <QRCodeSVG value={guestUrl} size={180} level="M" />
            </div>
            <div className="qr-url">{guestUrl}</div>
            <button
              className="btn btn-ghost btn-sm"
              type="button"
              onClick={handleCopyUrl}
            >
              {copied ? <Check size={14} /> : <QrCode size={14} />}
              {copied ? 'คัดลอกแล้ว' : 'คัดลอกลิงก์'}
            </button>

            <div className={`status-pill ${bridgeOnline ? 'online' : ''}`}>
              {bridgeOnline ? <Wifi size={12} /> : <WifiOff size={12} />}
              {bridgeOnline ? `Bridge ออนไลน์ (${bridge.mode})` : 'Bridge ออฟไลน์'}
            </div>

            <div className="status-pill">
              <Database size={12} />
              คลังเพลง {catalogCount.toLocaleString()} เพลง
            </div>

            {sessionResetLabel ? (
              <div className="status-pill">
                <Clock size={12} />
                {sessionResetLabel}
              </div>
            ) : null}

            <button
              className="btn btn-ghost btn-sm"
              type="button"
              onClick={handleLockAdmin}
            >
              <Unlock size={13} />
              ล็อกหน้าจัดการ
            </button>
          </aside>

          {renderQueueAndHistoryCard(true)}
        </main>
      )}

      {lyricsModal && (
        <div
          className="pin-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="เนื้อเพลง"
          onClick={() => setLyricsModal(null)}
        >
          <div className="lyrics-modal" onClick={(e) => e.stopPropagation()}>
            <div className="lyrics-header">
              <div>
                <h3>{lyricsModal.title}</h3>
                <div className="lyrics-sub">
                  {lyricsModal.code ? (
                    <span className="code-badge">#{lyricsModal.code}</span>
                  ) : null}
                  {lyricsModal.artist ? <span>{lyricsModal.artist}</span> : null}
                </div>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setLyricsModal(null)}
                aria-label="ปิด"
              >
                <X size={15} />
              </button>
            </div>

            <div className="lyrics-toolbar">
              <div className="actions-row">
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setLyricsFontSize((s) => Math.max(13, s - 2))}
                >
                  A-
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setLyricsFontSize((s) => Math.min(28, s + 2))}
                >
                  A+
                </button>
              </div>

              {!lyricsModal.loading && !lyricsModal.editing && lyricsModal.code && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => {
                    if (adminUnlocked) {
                      setLyricsModal((prev) => ({
                        ...prev,
                        editing: true,
                        draft: prev.text,
                        error: '',
                      }));
                    } else {
                      setLyricsModal(null);
                      requestAdminView();
                    }
                  }}
                >
                  <Pencil size={13} />
                  {lyricsModal.text ? 'แก้ไขเนื้อเพลง' : 'เพิ่มเนื้อเพลง'}
                </button>
              )}
            </div>

            <div className="lyrics-body">
              {lyricsModal.loading ? (
                <div className="empty-state">กำลังโหลดเนื้อเพลง...</div>
              ) : lyricsModal.editing ? (
                <textarea
                  className="input lyrics-editor"
                  value={lyricsModal.draft}
                  onChange={(e) =>
                    setLyricsModal((prev) => ({ ...prev, draft: e.target.value }))
                  }
                  placeholder="วางเนื้อเพลงที่นี่..."
                  autoFocus
                />
              ) : lyricsModal.text ? (
                <pre
                  className="lyrics-text"
                  style={{ fontSize: `${lyricsFontSize}px` }}
                >
                  {lyricsModal.text}
                </pre>
              ) : (
                <div className="empty-state">
                  ยังไม่มีเนื้อเพลงของเพลงนี้
                  <br />
                  (ซิงก์จากไฟล์ .lyr ด้วย <code>py sync_songs.py ... --lyrics-only</code>{' '}
                  หรือกด &ldquo;เพิ่มเนื้อเพลง&rdquo; ด้านบน)
                </div>
              )}

              {lyricsModal.error ? (
                <div className="toast err">{lyricsModal.error}</div>
              ) : null}
            </div>

            {lyricsModal.editing ? (
              <div className="lyrics-footer">
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() =>
                    setLyricsModal((prev) => ({
                      ...prev,
                      editing: false,
                      error: '',
                    }))
                  }
                >
                  ยกเลิก
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={lyricsModal.saving}
                  onClick={handleSaveLyrics}
                >
                  {lyricsModal.saving ? 'กำลังบันทึก...' : 'บันทึกเนื้อเพลง'}
                </button>
              </div>
            ) : null}
          </div>
        </div>
      )}

      {showPinModal && (
        <div
          className="pin-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="รหัสผ่านผู้ดูแล"
          onClick={() => {
            setShowPinModal(false);
            if (isAdminRoute()) openGuest();
          }}
        >
          <form
            className="pin-modal"
            onSubmit={handlePinSubmit}
            onClick={(e) => e.stopPropagation()}
          >
            <h3>
              <Lock size={16} />
              ใส่รหัสผ่านหน้าจัดการ
            </h3>
            <p>กรอกรหัสผ่าน 4 หลักเพื่อเข้าใช้งานหน้าแอดมิน</p>
            <input
              ref={pinInputRef}
              className="input pin-input"
              type="password"
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={4}
              placeholder="••••"
              value={pinInput}
              onChange={(e) => {
                setPinInput(e.target.value.replace(/\D/g, '').slice(0, 4));
                setPinError('');
              }}
              autoFocus
            />
            {pinError && <div className="toast err" style={{ marginTop: 0 }}>{pinError}</div>}
            <div className="pin-actions">
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  setShowPinModal(false);
                  if (isAdminRoute()) openGuest();
                }}
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={pinInput.length < 4}
              >
                เข้าสู่ระบบ
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
