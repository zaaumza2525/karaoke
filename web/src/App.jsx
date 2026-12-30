import { useCallback, useEffect, useMemo, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  Check,
  Mic2,
  Play,
  QrCode,
  RefreshCw,
  RotateCcw,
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
  fetchQueue,
  isConfigured,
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

  useEffect(() => {
    loadQueue();
    loadBridge();
    const unsubQueue = subscribeQueue(loadQueue);
    const unsubBridge = subscribeBridgeStatus(loadBridge);
    const interval = setInterval(loadBridge, 15000);
    return () => {
      unsubQueue();
      unsubBridge();
      clearInterval(interval);
    };
  }, [loadQueue, loadBridge]);

  const guestUrl = useMemo(() => {
    return `${window.location.origin}${window.location.pathname}#/`;
  }, []);

  const bridgeOnline = useMemo(() => {
    if (!bridge?.last_seen) return false;
    return Date.now() - new Date(bridge.last_seen).getTime() < 30000;
  }, [bridge]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!query.trim()) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      await addSong({ query, requestedBy });
      setQuery('');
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
              <h2 className="card-title">เพิ่มเพลงเข้าคิว</h2>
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
                <label htmlFor="song-query">ชื่อเพลง / ศิลปิน / รหัสเพลง *</label>
                <input
                  id="song-query"
                  className="input"
                  type="text"
                  placeholder="เช่น ใจสั่งมา เสก โลโซ หรือ รหัสเพลง 10245"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  required
                  autoComplete="off"
                />
              </div>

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
                className="btn btn-primary"
                type="submit"
                disabled={submitting || !query.trim()}
              >
                <Send size={16} />
                {submitting ? 'กำลังส่ง...' : 'ส่งเพลงเข้าคิว'}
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
                      <div className="queue-info">
                        <div className="queue-query">{item.query}</div>
                        <div className="queue-meta">
                          {item.requested_by
                            ? `ขอโดย ${item.requested_by}`
                            : 'ไม่ระบุชื่อ'}
                        </div>
                      </div>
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
          </aside>

          <section className="card">
            <div className="card-header">
              <h2 className="card-title">จัดการคิวเพลง ({queue.length})</h2>
              <div className="actions-row">
                <button
                  className="btn btn-ghost btn-sm"
                  type="button"
                  onClick={loadQueue}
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
                      <div className="queue-info">
                        <div className="queue-query">{item.query}</div>
                        <div className="queue-meta">
                          {item.requested_by
                            ? `ขอโดย ${item.requested_by}`
                            : 'ไม่ระบุชื่อ'}
                          {item.error_message ? ` · ${item.error_message}` : ''}
                        </div>
                      </div>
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
