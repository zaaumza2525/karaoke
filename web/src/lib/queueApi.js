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

const DEMO_STORAGE_KEY = 'karaoke_demo_queue_v1';
const demoChannel =
  typeof BroadcastChannel !== 'undefined'
    ? new BroadcastChannel('karaoke_demo_queue')
    : null;

function readDemoQueue() {
  try {
    const raw = localStorage.getItem(DEMO_STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function writeDemoQueue(items) {
  localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(items));
  demoChannel?.postMessage({ type: 'refresh' });
}

export async function fetchQueue() {
  if (!isConfigured) {
    return readDemoQueue();
  }
  const { data, error } = await supabase
    .from('songs_queue')
    .select('*')
    .neq('status', 'done')
    .order('position', { ascending: true });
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
    const items = readDemoQueue();
    const newItem = {
      id: crypto.randomUUID(),
      query: cleanQuery,
      song_code: songCode,
      song_title: songTitle,
      song_artist: songArtist,
      requested_by: cleanName,
      status: 'pending',
      error_message: '',
      position: Date.now(),
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    writeDemoQueue([...items, newItem]);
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
  return data;
}

export async function fetchCatalogCount() {
  if (!isConfigured) return 0;
  const { count, error } = await supabase
    .from('songs_catalog')
    .select('code', { count: 'exact', head: true });
  if (error) return 0;
  return count ?? 0;
}

export async function searchCatalog(term) {
  const clean = (term || '').trim().replaceAll(',', ' ');
  if (!clean || !isConfigured) return [];
  const pattern = `%${clean}%`;
  const { data, error } = await supabase
    .from('songs_catalog')
    .select('code,title,artist,source')
    .or(`title.ilike.${pattern},artist.ilike.${pattern},code.ilike.${pattern}`)
    .order('title', { ascending: true })
    .limit(20);
  if (error) throw error;
  return data ?? [];
}

export async function updateSongStatus(id, status, errorMessage = '') {
  if (!isConfigured) {
    const items = readDemoQueue().map((item) =>
      item.id === id
        ? { ...item, status, error_message: errorMessage, updated_at: new Date().toISOString() }
        : item
    );
    writeDemoQueue(items.filter((i) => i.status !== 'done'));
    return;
  }

  const { error } = await supabase
    .from('songs_queue')
    .update({
      status,
      error_message: errorMessage,
      updated_at: new Date().toISOString(),
    })
    .eq('id', id);
  if (error) throw error;
}

export async function deleteSong(id) {
  if (!isConfigured) {
    const items = readDemoQueue().filter((item) => item.id !== id);
    writeDemoQueue(items);
    return;
  }

  const { error } = await supabase.from('songs_queue').delete().eq('id', id);
  if (error) throw error;
}

export async function clearQueue() {
  if (!isConfigured) {
    writeDemoQueue([]);
    return;
  }

  const { error } = await supabase
    .from('songs_queue')
    .delete()
    .neq('status', 'playing');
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
