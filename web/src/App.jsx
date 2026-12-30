import { useCallback, useEffect, useMemo, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  Check,
  Database,
  Mic2,
  Play,
  Plus,
  QrCode,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Settings2,
  Trash2,
  Wifi,
  WifiOff,
  AlertTriangle,
} from 'lucide-react';
import {
  addSong,
  clearQueue,
  deleteSong,
  fetchBridgeStatus,
  fetchCatalogCount,
  fetchQueue,
  isConfigured,
  searchCatalog,
  subscribeBridgeStatus,
  subscribeQueue,
  updateSongStatus,
} from './lib/queueApi';

const STATUS_LABEL = {
  pending: 'รอส่งเข้าโปรแกรม',
  sent: 'ส่งแล้ว',
  playing: 'กำลังเล่น',
  error: 'ส่งไม่สำเร็จ',
};

function getInitialView() {
  return window.location.hash === '#/admin' || window.location.pathname === '/admin'
    ? 'admin'
    : 'guest';
}

function SongQueueDisplay({ item }) {
  const hasCatalogInfo = Boolean(item.song_title);
  return (
    <div className="queue-info">
      <div className="queue-query">{hasCatalogInfo ? item.song_title : item.query}</div>
      <div className="queue-meta">
        {item.song_code ? <span className="code-badge">#{item.song_code}</span> : null}
        {item.song_artist ? ` ${item.song_artist}` : ''}
        {hasCatalogInfo && (item.song_artist || item.song_code) ? ' · ' : ''}
        {item.requested_by ? `ขอโดย ${item.requested_by}` : 'ไม่ระบุชื่อ'}
        {item.error_message ? ` · ${item.error_message}` : ''}
      </div>
    </div>
  );
}

export default function App() {
  const [view, setView] = useState(getInitialView);
  const [queue, setQueue] = useState([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [requestedBy, setRequestedBy] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [bridge, setBridge] = useState(null);
  const [copied, setCopied] = useState(false);

  const [catalogCount, setCatalogCount] = useState(0);
  const [searchResults, setSearchResults] = useState([]);
  const [searching, setSearching] = useState(false);

  const switchView = (next) => {
    setView(next);
    window.location.hash = next === 'admin' ? '#/admin' : '#/';
  };

  const loadQueue = useCallback(async () => {
    try {
      const items = await fetchQueue();
      setQueue(items);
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
    loadQueue();
    loadBridge();
    loadCatalogCount();
    const unsubQueue = subscribeQueue(loadQueue);
    const unsubBridge = subscribeBridgeStatus(loadBridge);
    const interval = setInterval(loadBridge, 15000);
    return () => {
      unsubQueue();
      unsubBridge();
      clearInterval(interval);
    };
  }, [loadQueue, loadBridge, loadCatalogCount]);

  // Debounced live song catalog search
  useEffect(() => {
    const term = query.trim();
    if (!term || catalogCount === 0) {
      setSearchResults([]);
      setSearching(false);
      return;
    }

    let cancelled = false;
    setSearching(true);
    const timer = setTimeout(async () => {
      try {
        const rows = await searchCatalog(term);
        if (!cancelled) setSearchResults(rows);
      } catch {
        if (!cancelled) setSearchResults([]);
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 220);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, catalogCount]);

  const guestUrl = useMemo(() => {
    return `${window.location.origin}${window.location.pathname}#/`;
  }, []);

  const bridgeOnline = useMemo(() => {
    if (!bridge?.last_seen) return false;
    return Date.now() - new Date(bridge.last_seen).getTime() < 30000;
  }, [bridge]);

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
      await loadQueue();
    } catch (err) {
      setFeedback({ type: 'err', text: err.message || 'เพิ่มเพลงไม่สำเร็จ' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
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
      await loadQueue();
    } catch (err) {
      setFeedback({ type: 'err', text: err.message || 'เพิ่มเพลงไม่สำเร็จ' });
    } finally {
      setSubmitting(false);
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
    await loadQueue();
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-icon">
            <Mic2 size={20} />
          </div>
          <div>
            <h1>Karaoke Queue</h1>
            <p>สแกน QR ขอเพลง · ห้องเดียว · ส่งเข้าโปรแกรมแยกอัตโนมัติ</p>
          </div>
        </div>

        <nav className="nav-tabs" aria-label="สลับหน้าจอ">
          <button
            className={`nav-tab ${view === 'guest' ? 'active' : ''}`}
            onClick={() => switchView('guest')}
            type="button"
          >
            <Send size={15} />
            ขอเพลง
          </button>
          <button
            className={`nav-tab ${view === 'admin' ? 'active' : ''}`}
            onClick={() => switchView('admin')}
            type="button"
          >
            <Settings2 size={15} />
            แอดมิน / QR
          </button>
        </nav>
      </header>

      {!isConfigured && (
        <div className="demo-banner">
          <AlertTriangle size={17} style={{ flexShrink: 0 }} />
          <span>
            กำลังทำงานใน <strong>Demo Mode</strong> (ยังไม่ได้ใส่ค่า Supabase ใน{' '}
            <code>web/.env</code>) คิวจะถูกเก็บไว้ในเบราว์เซอร์เครื่องนี้เท่านั้น
          </span>
        </div>
      )}

      {view === 'guest' ? (
        <main className="grid-guest">
          <section className="card">
            <div className="card-header">
              <h2 className="card-title">
                <Search size={18} />
                ค้นหาและเพิ่มเพลงเข้าคิว
              </h2>
              <span
                className={`bridge-pill ${
                  bridgeOnline ? 'bridge-online' : 'bridge-offline'
                }`}
              >
                {bridgeOnline ? <Wifi size={13} /> : <WifiOff size={13} />}
                {bridgeOnline ? 'โปรแกรมพร้อมรับเพลง' : 'รอเชื่อมต่อตัวกลาง'}
              </span>
            </div>

            <form className="form" onSubmit={handleSubmit}>
              <div className="field">
                <label htmlFor="song-query">
                  ค้นหาชื่อเพลง / ศิลปิน / รหัสเพลง *
                </label>
                <input
                  id="song-query"
                  className="input"
                  type="text"
                  placeholder={
                    catalogCount > 0
                      ? 'พิมพ์ชื่อเพลงหรือศิลปินเพื่อเลือกจากรายการ...'
                      : 'เช่น ใจสั่งมา เสก โลโซ หรือ รหัสเพลง 10245'
                  }
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  required
                  autoComplete="off"
                />
              </div>

              <div className="catalog-meta">
                <Database size={12} style={{ verticalAlign: -2, marginRight: 5 }} />
                {catalogCount > 0
                  ? `ค้นหาจากคลังเพลงจริง ${catalogCount.toLocaleString()} เพลง`
                  : 'ยังไม่ได้ซิงก์รายชื่อเพลงจาก PC (รัน py sync_songs.py เพื่อเปิดค้นหาจากไฟล์จริง)'}
              </div>

              {query.trim() && catalogCount > 0 && (
                <div className="search-results">
                  {searching ? (
                    <div className="search-status">กำลังค้นหาเพลง...</div>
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

              <div className="field">
                <label htmlFor="requested-by">ชื่อคนขอเพลง (ไม่บังคับ)</label>
                <input
                  id="requested-by"
                  className="input"
                  type="text"
                  placeholder="เช่น บีม / พี่ต้น"
                  value={requestedBy}
                  onChange={(e) => setRequestedBy(e.target.value)}
                  maxLength={40}
                />
              </div>

              <button
                className={catalogCount > 0 && searchResults.length > 0 ? 'btn btn-ghost' : 'btn btn-primary'}
                type="submit"
                disabled={submitting || !query.trim()}
              >
                <Send size={16} />
                {submitting
                  ? 'กำลังส่ง...'
                  : catalogCount > 0
                  ? 'ส่งข้อความที่พิมพ์เอง (กรณีไม่พบในลิสต์)'
                  : 'ส่งเพลงเข้าคิว'}
              </button>
            </form>

            {feedback && (
              <div className={`toast ${feedback.type}`}>{feedback.text}</div>
            )}
          </section>

          <section className="card">
            <div className="card-header">
              <h2 className="card-title">คิวเพลงปัจจุบัน ({queue.length})</h2>
              <button
                className="btn btn-ghost btn-sm"
                type="button"
                onClick={loadQueue}
              >
                <RefreshCw size={14} />
                รีเฟรช
              </button>
            </div>

            {loading ? (
              <div className="empty-state">กำลังโหลดคิว...</div>
            ) : queue.length === 0 ? (
              <div className="empty-state">
                ยังไม่มีเพลงในคิว — พิมพ์ชื่อเพลงด้านบนเพื่อเริ่มร้องเลย!
              </div>
            ) : (
              <ul className="queue-list">
                {queue.map((item, idx) => (
                  <li key={item.id} className="queue-item">
                    <div className="queue-item-main">
                      <span className="queue-num">{idx + 1}</span>
                      <SongQueueDisplay item={item} />
                    </div>
                    <span className={`badge badge-${item.status}`}>
                      <span className="dot" />
                      {STATUS_LABEL[item.status] || item.status}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </main>
      ) : (
        <main className="grid-admin">
          <aside className="card qr-box">
            <h2 className="card-title">
              <QrCode size={18} />
              QR สำหรับสแกนขอเพลง
            </h2>
            <div className="qr-frame">
              <QRCodeSVG value={guestUrl} size={200} level="M" />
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
              style={{ marginTop: 6 }}
            >
              {bridgeOnline ? <Wifi size={14} /> : <WifiOff size={14} />}
              {bridgeOnline
                ? `Bridge ออนไลน์ (${bridge.mode})`
                : 'Bridge ออฟไลน์'}
            </div>

            <div className="bridge-pill bridge-offline">
              <Database size={13} />
              คลังเพลง: {catalogCount.toLocaleString()} เพลง
            </div>
          </aside>

          <section className="card">
            <div className="card-header">
              <h2 className="card-title">จัดการคิวเพลง ({queue.length})</h2>
              <div className="actions-row">
                <button
                  className="btn btn-ghost btn-sm"
                  type="button"
                  onClick={() => {
                    loadQueue();
                    loadCatalogCount();
                  }}
                >
                  <RefreshCw size={14} />
                  รีเฟรช
                </button>
                <button
                  className="btn btn-danger btn-sm"
                  type="button"
                  onClick={handleClearQueue}
                  disabled={queue.length === 0}
                >
                  <Trash2 size={14} />
                  ล้างคิว
                </button>
              </div>
            </div>

            {queue.length === 0 ? (
              <div className="empty-state">ไม่มีเพลงในคิว</div>
            ) : (
              <ul className="queue-list">
                {queue.map((item, idx) => (
                  <li key={item.id} className="queue-item">
                    <div className="queue-item-main">
                      <span className="queue-num">{idx + 1}</span>
                      <SongQueueDisplay item={item} />
                    </div>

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
                            await loadQueue();
                          }}
                        >
                          <RotateCcw size={13} />
                        </button>
                      )}

                      {item.status !== 'playing' && (
                        <button
                          className="btn btn-ghost btn-sm"
                          type="button"
                          title="ทำเครื่องหมายว่ากำลังเล่น"
                          onClick={async () => {
                            await updateSongStatus(item.id, 'playing');
                            await loadQueue();
                          }}
                        >
                          <Play size={13} />
                        </button>
                      )}

                      <button
                        className="btn btn-ghost btn-sm"
                        type="button"
                        title="เล่นจบแล้ว / นำออกจากคิว"
                        onClick={async () => {
                          await updateSongStatus(item.id, 'done');
                          await loadQueue();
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
                          await loadQueue();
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
        </main>
      )}
    </div>
  );
}
