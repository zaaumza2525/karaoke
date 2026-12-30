import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  AlertTriangle,
  Check,
  Clock,
  Database,
  Disc3,
  History,
  ListMusic,
  Mic2,
  Play,
  Plus,
  QrCode,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Settings2,
  SkipForward,
  Trash2,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {
  addSong,
  cleanupExpiredSession24h,
  clearHistory,
  clearQueue,
  deleteSong,
  fetchBridgeStatus,
  fetchCatalogCount,
  fetchHistory,
  fetchQueue,
  finishAndAdvance,
  isConfigured,
  playSongNow,
  searchCatalog,
  subscribeBridgeStatus,
  subscribeQueue,
  updateSongStatus,
} from './lib/queueApi';

const STATUS_LABEL = {
  pending: 'รอส่งเข้าโปรแกรม',
  sent: 'ส่งเข้าโปรแกรมแล้ว',
  playing: 'กำลังเล่น',
  error: 'ส่งไม่สำเร็จ',
};

function getInitialView() {
  return window.location.hash === '#/admin' || window.location.pathname === '/admin'
    ? 'admin'
    : 'guest';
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
            <Clock size={11} />
            {formatDuration(item.duration_sec)}
          </span>
        ) : null}
        {item.song_artist ? <span>{item.song_artist}</span> : null}
        <span>
          {item.requested_by ? `ขอโดย ${item.requested_by}` : 'ไม่ระบุชื่อ'}
        </span>
        {showTime && item.updated_at ? (
          <span>· เล่นเมื่อ {formatTime(item.updated_at)}</span>
        ) : null}
        {item.error_message ? <span>· {item.error_message}</span> : null}
      </div>
    </div>
  );
}

export default function App() {
  const [view, setView] = useState(getInitialView);
  const [listTab, setListTab] = useState('queue'); // 'queue' | 'history'
  const [queue, setQueue] = useState([]);
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [requestedBy, setRequestedBy] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [advancing, setAdvancing] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [bridge, setBridge] = useState(null);
  const [copied, setCopied] = useState(false);

  const [catalogCount, setCatalogCount] = useState(0);
  const [searchResults, setSearchResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const searchSeqRef = useRef(0);
  const searchInputRef = useRef(null);
  const autoAdvancedIdRef = useRef(null);

  const switchView = (next) => {
    setView(next);
    window.location.hash = next === 'admin' ? '#/admin' : '#/';
  };

  const loadAll = useCallback(async () => {
    try {
      const [items, hist] = await Promise.all([fetchQueue(), fetchHistory(50)]);
      setQueue(items);
      setHistory(hist);
    } catch (err) {
      setFeedback({ type: 'err', text: err.message || 'โหลดคิวไม่สำเร็จ' });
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

  useEffect(() => {
    cleanupExpiredSession24h()
      .catch(() => false)
      .finally(() => {
        loadAll();
      });
    loadBridge();
    loadCatalogCount();
    const unsubQueue = subscribeQueue(loadAll);
    const unsubBridge = subscribeBridgeStatus(loadBridge);
    const bridgeTimer = setInterval(loadBridge, 15000);
    const clockTimer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => {
      unsubQueue();
      unsubBridge();
      clearInterval(bridgeTimer);
      clearInterval(clockTimer);
    };
  }, [loadAll, loadBridge, loadCatalogCount]);

  // Run search directly (never gated on catalogCount so mobile always shows suggestions)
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

  // Identify Now Playing song and remaining Up Next queue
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

  const handleSelectSong = async (song) => {
    setSubmitting(true);
    setFeedback(null);
    try {
      await addSong({
        query: song.code,
        songCode: song.code,
        songTitle: song.title,
        songArtist: song.artist || '',
        requestedBy,
      });
      setQuery('');
      setSearchResults([]);
      setFeedback({
        type: 'ok',
        text: `เพิ่มเพลง "${song.title}" (#${song.code}) เข้าคิวแล้ว!`,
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
        text: `ขอเพลง "${item.song_title || item.query}" อีกครั้งแล้ว!`,
      });
      setListTab('queue');
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'err', text: err.message || 'ขอเพลงไม่สำเร็จ' });
    } finally {
      setSubmitting(false);
    }
  };

  // Explicit manual raw submission only (not triggered by Enter in search box)
  const handleManualSend = async () => {
    if (!query.trim()) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      await addSong({ query, requestedBy });
      setQuery('');
      setSearchResults([]);
      setFeedback({
        type: 'ok',
        text: 'เพิ่มเพลงเข้าคิวแล้ว! ระบบจะส่งเข้าโปรแกรมคาราโอเกะให้อัตโนมัติ',
      });
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'err', text: err.message || 'เพิ่มเพลงไม่สำเร็จ' });
    } finally {
      setSubmitting(false);
    }
  };

  // Pressing Enter / mobile Search key triggers search & closes keyboard instead of blindly submitting
  const handleSearchFormSubmit = (e) => {
    e.preventDefault();
    if (!query.trim()) return;
    runSearch(query);
    searchInputRef.current?.blur();
  };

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

  // Auto-advance safety net when current song reaches its full duration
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
    return `ล้างอัตโนมัติใน ${hrs} ชม. ${mins} นาที`;
  }, [queue, history, nowMs]);

  const handleFinishCurrent = async () => {
    if (!nowPlaying || advancing) return;
    setAdvancing(true);
    try {
      await finishAndAdvance(nowPlaying.id, { triggerBridgeSkip: true });
      await loadAll();
    } catch (err) {
      setFeedback({ type: 'err', text: err.message || 'เลื่อนเพลงถัดไปไม่สำเร็จ' });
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
      // ignore clipboard errors
    }
  };

  const handleClearQueue = async () => {
    if (!window.confirm('ต้องการล้างคิวที่รออยู่ทั้งหมดใช่ไหม?')) return;
    await clearQueue();
    await loadAll();
  };

  const handleClearHistory = async () => {
    if (!window.confirm('ต้องการล้างประวัติเพลงที่เล่นแล้วทั้งหมดใช่ไหม?')) return;
    await clearHistory();
    await loadAll();
  };

  const renderNowPlayingBar = () => {
    if (!nowPlaying) {
      return (
        <section className="now-playing-card idle" aria-label="กำลังเล่นตอนนี้">
          <div className="now-playing-left">
            <div className="now-playing-disc">
              <Disc3 size={18} />
            </div>
            <div className="now-playing-body">
              <div className="now-playing-title" style={{ fontSize: '0.92rem', color: 'var(--text-muted)' }}>
                ยังไม่มีเพลงกำลังเล่น — ค้นหาและเลือกเพลงด้านล่างเพื่อเริ่มร้องได้เลย
              </div>
            </div>
          </div>
          <span className={`bridge-pill ${bridgeOnline ? 'bridge-online' : 'bridge-offline'}`}>
            {bridgeOnline ? <Wifi size={13} /> : <WifiOff size={13} />}
            {bridgeOnline ? 'โปรแกรมพร้อมรับเพลง' : 'รอเชื่อมต่อตัวกลาง'}
          </span>
        </section>
      );
    }

    return (
      <section className="now-playing-card" aria-label="กำลังเล่นตอนนี้">
        <div className="now-playing-left">
          <div className="now-playing-disc">
            <Disc3 size={22} />
          </div>
          <div className="now-playing-body">
            <div className="now-playing-kicker">
              <span className="pulse-dot" />
              กำลังเล่นตอนนี้
            </div>
            <div className="now-playing-title">
              {nowPlaying.song_title || nowPlaying.query}
            </div>
            <div className="now-playing-meta">
              {nowPlaying.song_code ? (
                <span className="code-badge">#{nowPlaying.song_code}</span>
              ) : null}
              {nowPlaying.song_artist ? <span>{nowPlaying.song_artist}</span> : null}
              <span>
                {nowPlaying.requested_by
                  ? `ขอโดย ${nowPlaying.requested_by}`
                  : 'ไม่ระบุชื่อ'}
              </span>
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
            className="btn btn-ok btn-sm"
            type="button"
            onClick={handleFinishCurrent}
            disabled={advancing}
            title="ข้ามเพลงนี้ในโปรแกรมทันที แล้วเลื่อนเพลงถัดไปขึ้นมาเล่น"
          >
            <SkipForward size={14} />
            {advancing ? 'กำลังข้าม...' : 'ข้ามเพลง → ถัดไป'}
          </button>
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
            <ListMusic size={14} />
            คิวรอเล่น ({upNextQueue.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={listTab === 'history'}
            className={`sub-tab ${listTab === 'history' ? 'active' : ''}`}
            onClick={() => setListTab('history')}
          >
            <History size={14} />
            ประวัติ ({history.length})
          </button>
        </div>

        <div className="actions-row">
          <button
            className="btn btn-ghost btn-sm"
            type="button"
            onClick={() => {
              loadAll();
              loadCatalogCount();
            }}
          >
            <RefreshCw size={13} />
            รีเฟรช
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
        </div>
      </div>

      {listTab === 'queue' ? (
        loading ? (
          <div className="empty-state">กำลังโหลดคิว...</div>
        ) : upNextQueue.length === 0 ? (
          <div className="empty-state">
            {nowPlaying
              ? 'ยังไม่มีคิวถัดไป — เลือกเพลงเพิ่มได้เลย!'
              : 'ยังไม่มีเพลงในคิว — ค้นหาและเลือกเพลงเพื่อเริ่มร้องเลย!'}
          </div>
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
                      <span className="dot" />
                      {STATUS_LABEL[item.status] || item.status}
                    </span>

                    {item.status !== 'pending' && (
                      <button
                        className="btn btn-ghost btn-sm"
                        type="button"
                        title="ส่งเข้าโปรแกรมอีกครั้ง"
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
                      title="ตั้งเป็นกำลังเล่นตอนนี้"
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
                      title="ย้ายไปประวัติ (เล่นจบแล้ว)"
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
                      title="ลบเพลง"
                      onClick={async () => {
                        await deleteSong(item.id);
                        await loadAll();
                      }}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                ) : (
                  <span className={`badge badge-${item.status}`}>
                    <span className="dot" />
                    {STATUS_LABEL[item.status] || item.status}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )
      ) : history.length === 0 ? (
        <div className="empty-state">ยังไม่มีประวัติเพลงที่เล่นแล้ว</div>
      ) : (
        <ul className="queue-list">
          {history.map((item) => (
            <li key={item.id} className="queue-item">
              <div className="queue-item-main">
                <span className="queue-num history-num">
                  <Clock size={13} />
                </span>
                <SongQueueDisplay item={item} showTime />
              </div>

              <div className="actions-row">
                <button
                  className="btn btn-ghost btn-sm"
                  type="button"
                  disabled={submitting}
                  onClick={() => handleRequeueFromHistory(item)}
                  title="ขอเพลงนี้เข้าคิวอีกครั้ง"
                >
                  <Plus size={13} />
                  ร้องอีกครั้ง
                </button>
                {isAdmin && (
                  <button
                    className="btn btn-danger btn-sm"
                    type="button"
                    title="ลบออกจากประวัติ"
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
      )}
    </section>
  );

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-icon">
            <Mic2 size={18} />
          </div>
          <div>
            <h1>Karaoke Queue</h1>
            <p>สแกน QR ขอเพลง · ห้องเดียว · ส่งเข้าโปรแกรมแยกอัตโนมัติ</p>
          </div>
        </div>

        <div className="topbar-right">
          <nav className="nav-tabs" aria-label="สลับหน้าจอ">
            <button
              className={`nav-tab ${view === 'guest' ? 'active' : ''}`}
              onClick={() => switchView('guest')}
              type="button"
            >
              <Send size={14} />
              ขอเพลง
            </button>
            <button
              className={`nav-tab ${view === 'admin' ? 'active' : ''}`}
              onClick={() => switchView('admin')}
              type="button"
            >
              <Settings2 size={14} />
              แอดมิน / QR
            </button>
          </nav>
        </div>
      </header>

      {!isConfigured && (
        <div className="demo-banner">
          <AlertTriangle size={16} style={{ flexShrink: 0 }} />
          <span>
            กำลังทำงานใน <strong>Demo Mode</strong> (ยังไม่ได้ใส่ค่า Supabase ใน{' '}
            <code>web/.env</code>)
          </span>
        </div>
      )}

      {renderNowPlayingBar()}

      {view === 'guest' ? (
        <main className="grid-guest">
          <section className="card">
            <div className="card-header">
              <h2 className="card-title">
                <Search size={17} />
                ค้นหาและเลือกเพลงเข้าคิว
              </h2>
              <span className="catalog-meta">
                <Database size={12} />
                {catalogCount > 0
                  ? `${catalogCount.toLocaleString()} เพลง`
                  : 'คลังเพลงออนไลน์'}
              </span>
            </div>

            <form className="form" onSubmit={handleSearchFormSubmit}>
              <div className="field-row">
                <div className="field">
                  <label htmlFor="song-query">
                    ชื่อเพลง / เว้นวรรคตามด้วยศิลปิน / รหัสเพลง
                  </label>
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
                        aria-label="ล้างคำค้นหา"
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
                  <label htmlFor="requested-by">ชื่อคนขอ (ไม่บังคับ)</label>
                  <input
                    id="requested-by"
                    className="input"
                    type="text"
                    placeholder="เช่น บีม"
                    value={requestedBy}
                    onChange={(e) => setRequestedBy(e.target.value)}
                    maxLength={40}
                  />
                </div>
              </div>

              {query.trim() && (
                <div className="search-results">
                  {searching ? (
                    <div className="search-status">กำลังค้นหาเพลง...</div>
                  ) : searchError ? (
                    <div className="search-status">{searchError}</div>
                  ) : searchResults.length === 0 ? (
                    <div className="search-status">
                      ไม่พบเพลงที่ตรงกับ &ldquo;{query.trim()}&rdquo; ในคลังเพลง
                    </div>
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
                              {song.source ? <span>· {song.source}</span> : null}
                            </div>
                          </div>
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
                  ส่ง &ldquo;{query.trim()}&rdquo; เองโดยไม่เลือกจากลิสต์
                </button>
              )}
            </form>

            {feedback && (
              <div className={`toast ${feedback.type}`}>{feedback.text}</div>
            )}
          </section>

          {renderQueueAndHistoryCard(false)}
        </main>
      ) : (
        <main className="grid-admin">
          <aside className="card qr-box">
            <h2 className="card-title">
              <QrCode size={17} />
              QR สำหรับสแกนขอเพลง
            </h2>
            <div className="qr-frame">
              <QRCodeSVG value={guestUrl} size={185} level="M" />
            </div>
            <div className="qr-url">{guestUrl}</div>
            <button
              className="btn btn-ghost btn-sm"
              type="button"
              onClick={handleCopyUrl}
            >
              {copied ? <Check size={14} /> : <QrCode size={14} />}
              {copied ? 'คัดลอกลิงก์แล้ว' : 'คัดลอกลิงก์หน้าขอเพลง'}
            </button>

            <div
              className={`bridge-pill ${
                bridgeOnline ? 'bridge-online' : 'bridge-offline'
              }`}
            >
              {bridgeOnline ? <Wifi size={13} /> : <WifiOff size={13} />}
              {bridgeOnline
                ? `Bridge ออนไลน์ (${bridge.mode})`
                : 'Bridge ออฟไลน์'}
            </div>

            <div className="bridge-pill bridge-offline">
              <Database size={13} />
              คลังเพลง: {catalogCount.toLocaleString()} เพลง
            </div>

            {sessionResetLabel ? (
              <div className="bridge-pill bridge-offline">
                <Clock size={13} />
                {sessionResetLabel}
              </div>
            ) : null}
          </aside>

          {renderQueueAndHistoryCard(true)}
        </main>
      )}
    </div>
  );
}
