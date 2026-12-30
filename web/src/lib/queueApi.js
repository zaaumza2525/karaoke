import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

export const isConfigured =
  Boolean(supabaseUrl) &&
  Boolean(supabaseAnonKey) &&
  !supabaseUrl.includes('YOUR_PROJECT_ID') &&
  !supabaseAnonKey.includes('YOUR_SUPABASE_ANON_KEY');

export const supabase = isConfigured
  ? createClient(supabaseUrl, supabaseAnonKey)
  : null;

const DEMO_STORAGE_KEY = 'karaoke_demo_queue_v2';
const demoChannel =
  typeof BroadcastChannel !== 'undefined'
    ? new BroadcastChannel('karaoke_demo_queue')
    : null;

function readDemoAll() {
  try {
    const raw = localStorage.getItem(DEMO_STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function writeDemoAll(items) {
  localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(items));
  demoChannel?.postMessage({ type: 'refresh' });
}

export async function fetchQueue() {
  if (!isConfigured) {
    return readDemoAll()
      .filter((i) => i.status !== 'done')
      .sort((a, b) => a.position - b.position);
  }
  const { data, error } = await supabase
    .from('songs_queue')
    .select('*')
    .neq('status', 'done')
    .order('position', { ascending: true });
  if (error) throw error;
  return data ?? [];
}

export async function fetchHistory(limit = 50) {
  if (!isConfigured) {
    return readDemoAll()
      .filter((i) => i.status === 'done')
      .sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at))
      .slice(0, limit);
  }
  const { data, error } = await supabase
    .from('songs_queue')
    .select('*')
    .eq('status', 'done')
    .order('updated_at', { ascending: false })
    .limit(limit);
  if (error) throw error;
  return data ?? [];
}

export async function addSong({
  query,
  requestedBy,
  songCode = '',
  songTitle = '',
  songArtist = '',
}) {
  const cleanQuery = (query || '').trim();
  const cleanName = (requestedBy || '').trim();
  if (!cleanQuery) throw new Error('กรุณากรอกชื่อเพลงหรือรหัสเพลง');

  if (!isConfigured) {
    const items = readDemoAll();
    const hasPlaying = items.some((i) => i.status === 'playing');
    const newItem = {
      id: crypto.randomUUID(),
      query: cleanQuery,
      song_code: songCode,
      song_title: songTitle,
      song_artist: songArtist,
      requested_by: cleanName,
      status: hasPlaying ? 'pending' : 'playing',
      error_message: '',
      position: Date.now(),
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    writeDemoAll([...items, newItem]);
    return newItem;
  }

  const { data, error } = await supabase
    .from('songs_queue')
    .insert({
      query: cleanQuery,
      song_code: songCode,
      song_title: songTitle,
      song_artist: songArtist,
      requested_by: cleanName,
      status: 'pending',
    })
    .select()
    .single();
  if (error) throw error;

  // Record popularity stats (best-effort, non-blocking)
  const statKey = (songCode || cleanQuery).trim().toLowerCase();
  const statTitle = (songTitle || cleanQuery).trim();
  supabase
    .rpc('record_song_play', {
      p_song_key: statKey,
      p_song_code: songCode || '',
      p_song_title: statTitle,
      p_song_artist: songArtist || '',
    })
    .then(() => {})
    .catch(() => {});

  return data;
}

export async function fetchPopularSongs(limit = 12) {
  if (!isConfigured) {
    const counts = new Map();
    for (const item of readDemoAll()) {
      const key = (item.song_code || item.query).toLowerCase();
      const prev = counts.get(key);
      if (prev) {
        prev.play_count += 1;
      } else {
        counts.set(key, {
          song_key: key,
          song_code: item.song_code || '',
          song_title: item.song_title || item.query,
          song_artist: item.song_artist || '',
          play_count: 1,
          last_played_at: item.created_at,
        });
      }
    }
    return Array.from(counts.values())
      .sort((a, b) => b.play_count - a.play_count)
      .slice(0, limit);
  }

  const { data, error } = await supabase
    .from('song_stats')
    .select('song_key,song_code,song_title,song_artist,play_count,last_played_at')
    .order('play_count', { ascending: false })
    .order('last_played_at', { ascending: false })
    .limit(limit);
  if (error) return [];
  return data ?? [];
}

export async function deleteSongStat(songKey) {
  if (!isConfigured) return;
  const { error } = await supabase
    .from('song_stats')
    .delete()
    .eq('song_key', songKey);
  if (error) throw error;
}

export async function clearSongStats() {
  if (!isConfigured) return;
  const { error } = await supabase
    .from('song_stats')
    .delete()
    .neq('song_key', '__never__');
  if (error) throw error;
}

const DEMO_LYRICS_KEY = 'karaoke_demo_lyrics_v1';

export async function fetchSongLyrics(code) {
  const key = (code || '').trim();
  if (!key) return '';
  if (!isConfigured) {
    try {
      const map = JSON.parse(localStorage.getItem(DEMO_LYRICS_KEY) || '{}');
      return map[key] || '';
    } catch {
      return '';
    }
  }

  const { data, error } = await supabase
    .from('song_lyrics')
    .select('lyrics')
    .eq('code', key)
    .maybeSingle();
  if (error) return '';
  return data?.lyrics || '';
}

export async function saveSongLyrics(code, lyrics) {
  const key = (code || '').trim();
  const cleanLyrics = (lyrics || '').trim();
  if (!key) throw new Error('ไม่พบรหัสเพลง');

  if (!isConfigured) {
    const map = JSON.parse(localStorage.getItem(DEMO_LYRICS_KEY) || '{}');
    if (cleanLyrics) map[key] = cleanLyrics;
    else delete map[key];
    localStorage.setItem(DEMO_LYRICS_KEY, JSON.stringify(map));
    return;
  }

  if (!cleanLyrics) {
    const { error } = await supabase.from('song_lyrics').delete().eq('code', key);
    if (error) throw error;
    return;
  }

  const { error } = await supabase
    .from('song_lyrics')
    .upsert(
      { code: key, lyrics: cleanLyrics, updated_at: new Date().toISOString() },
      { onConflict: 'code' }
    );
  if (error) throw error;
}

export async function fetchCatalogCount() {
  if (!isConfigured) return 0;
  const { count, error } = await supabase
    .from('songs_catalog')
    .select('code', { count: 'estimated', head: true });
  if (error) return 0;
  return count ?? 0;
}

export async function searchCatalog(term, limit = 25) {
  const clean = (term || '').trim();
  if (!clean || !isConfigured) return [];

  const { data, error } = await supabase.rpc('search_songs_catalog', {
    search_query: clean,
    max_results: limit,
  });
  if (error) throw error;
  return data ?? [];
}

export async function updateSongStatus(id, status, errorMessage = '') {
  const now = new Date().toISOString();
  if (!isConfigured) {
    const items = readDemoAll().map((item) =>
      item.id === id
        ? { ...item, status, error_message: errorMessage, updated_at: now }
        : item
    );
    writeDemoAll(items);
    return;
  }

  const { error } = await supabase
    .from('songs_queue')
    .update({
      status,
      error_message: errorMessage,
      updated_at: now,
    })
    .eq('id', id);
  if (error) throw error;
}

export async function cleanupExpiredSession24h() {
  if (!isConfigured) {
    const all = readDemoAll();
    if (all.length === 0) return false;
    const earliest = Math.min(...all.map((i) => new Date(i.created_at).getTime()));
    if (Date.now() - earliest >= 24 * 60 * 60 * 1000) {
      writeDemoAll([]);
      return true;
    }
    return false;
  }

  const { data, error } = await supabase.rpc('cleanup_expired_session_24h');
  if (error) return false;
  return Boolean(data);
}

export async function sendBridgeCommand(command) {
  if (!isConfigured || !command) return;
  const { data } = await supabase
    .from('bridge_status')
    .select('id,pending_command')
    .order('last_seen', { ascending: false })
    .limit(1);
  const row = data?.[0];
  if (!row?.id) return;

  const existing = (row.pending_command || '').trim();
  const nextCmd = existing ? `${existing},${command}` : command;

  await supabase
    .from('bridge_status')
    .update({ pending_command: nextCmd })
    .eq('id', row.id);
}

/**
 * Mark the currently playing song as done, automatically promote the next song
 * in queue to playing (with started_at = now), and optionally trigger the PC
 * bridge to press the skip key in eXtreme Karaoke.
 */
export async function finishAndAdvance(currentId, { triggerBridgeSkip = true } = {}) {
  const now = new Date().toISOString();
  if (!isConfigured) {
    const items = readDemoAll().map((item) =>
      item.id === currentId ? { ...item, status: 'done', updated_at: now } : item
    );
    const next = items
      .filter((i) => i.status === 'sent' || i.status === 'pending')
      .sort((a, b) => a.position - b.position)[0];
    const updated = next
      ? items.map((i) =>
          i.id === next.id
            ? {
                ...i,
                status: 'playing',
                started_at: now,
                duration_sec: i.duration_sec || 240,
                updated_at: now,
              }
            : i
        )
      : items;
    writeDemoAll(updated);
    return;
  }

  const { error: doneErr } = await supabase
    .from('songs_queue')
    .update({ status: 'done', updated_at: now })
    .eq('id', currentId);
  if (doneErr) throw doneErr;

  const { data: nextRows, error: nextErr } = await supabase
    .from('songs_queue')
    .select('id')
    .in('status', ['sent', 'pending'])
    .neq('id', currentId)
    .order('position', { ascending: true })
    .limit(1);
  if (nextErr) throw nextErr;

  if (nextRows && nextRows.length > 0) {
    const { error: promoErr } = await supabase
      .from('songs_queue')
      .update({ status: 'playing', started_at: now, updated_at: now })
      .eq('id', nextRows[0].id);
    if (promoErr) throw promoErr;
  }

  if (triggerBridgeSkip) {
    await sendBridgeCommand('skip');
  }
}

/**
 * Set a specific song as playing (moving any previous playing song to done/history).
 */
export async function playSongNow(id) {
  const now = new Date().toISOString();
  if (!isConfigured) {
    const items = readDemoAll().map((item) => {
      if (item.id === id) {
        return {
          ...item,
          status: 'playing',
          started_at: now,
          duration_sec: item.duration_sec || 240,
          updated_at: now,
        };
      }
      if (item.status === 'playing') return { ...item, status: 'done', updated_at: now };
      return item;
    });
    writeDemoAll(items);
    return;
  }

  const { error: prevErr } = await supabase
    .from('songs_queue')
    .update({ status: 'done', updated_at: now })
    .eq('status', 'playing')
    .neq('id', id);
  if (prevErr) throw prevErr;

  const { error } = await supabase
    .from('songs_queue')
    .update({ status: 'playing', started_at: now, updated_at: now })
    .eq('id', id);
  if (error) throw error;
}

export async function deleteSong(id) {
  if (!isConfigured) {
    const items = readDemoAll().filter((item) => item.id !== id);
    writeDemoAll(items);
    return;
  }

  const { error } = await supabase.from('songs_queue').delete().eq('id', id);
  if (error) throw error;
}

export async function clearQueue() {
  if (!isConfigured) {
    const items = readDemoAll().filter(
      (item) => item.status === 'playing' || item.status === 'done'
    );
    writeDemoAll(items);
    return;
  }

  const { error } = await supabase
    .from('songs_queue')
    .delete()
    .in('status', ['pending', 'sent', 'error']);
  if (error) throw error;
}

export async function clearHistory() {
  if (!isConfigured) {
    const items = readDemoAll().filter((item) => item.status !== 'done');
    writeDemoAll(items);
    return;
  }

  const { error } = await supabase
    .from('songs_queue')
    .delete()
    .eq('status', 'done');
  if (error) throw error;
}

export async function fetchBridgeStatus() {
  if (!isConfigured) {
    return null;
  }
  const { data, error } = await supabase
    .from('bridge_status')
    .select('*')
    .order('last_seen', { ascending: false })
    .limit(1);
  if (error) throw error;
  return data?.[0] ?? null;
}

export function subscribeQueue(onChange) {
  if (!isConfigured) {
    const onMsg = () => onChange();
    const onStorage = (e) => {
      if (e.key === DEMO_STORAGE_KEY) onChange();
    };
    demoChannel?.addEventListener('message', onMsg);
    window.addEventListener('storage', onStorage);
    return () => {
      demoChannel?.removeEventListener('message', onMsg);
      window.removeEventListener('storage', onStorage);
    };
  }

  const channel = supabase
    .channel('songs_queue_changes')
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'songs_queue' },
      () => onChange()
    )
    .subscribe();

  return () => {
    supabase.removeChannel(channel);
  };
}

export function subscribeBridgeStatus(onChange) {
  if (!isConfigured) return () => {};

  const channel = supabase
    .channel('bridge_status_changes')
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'bridge_status' },
      () => onChange()
    )
    .subscribe();

  return () => {
    supabase.removeChannel(channel);
  };
}
