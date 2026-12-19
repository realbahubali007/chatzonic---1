// IndexedDB layer. Everything lives in the user's own browser — there is no server database.
// One database per username so several people can share a browser.
let db = null;
let dbName = null;

export function openUserDB(username) {
  dbName = 'chatzonic:' + username;
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(dbName, 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore('meta');
      d.createObjectStore('contacts', { keyPath: 'username' });
      d.createObjectStore('messages', { keyPath: 'id' }).createIndex('chat_ts', ['chat', 'ts']);
      d.createObjectStore('files');
    };
    r.onsuccess = () => { db = r.result; resolve(db); };
    r.onerror = () => reject(r.error);
  });
}

export function closeDB() { try { db?.close(); } catch {} db = null; }

export function wipeDB(name = dbName) {
  closeDB();
  return new Promise((resolve) => {
    const r = indexedDB.deleteDatabase(name);
    r.onsuccess = r.onerror = r.onblocked = () => resolve();
  });
}
export const wipeUser = (username) => wipeDB('chatzonic:' + username);

function tx(store, mode, fn) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    let out;
    const req = fn(t.objectStore(store), t);
    if (req) req.onsuccess = () => { out = req.result; };
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export const kvGet = (k) => tx('meta', 'readonly', (s) => s.get(k));
export const kvSet = (k, v) => tx('meta', 'readwrite', (s) => s.put(v, k));

export const getContacts = () => tx('contacts', 'readonly', (s) => s.getAll());
export const putContact = (c) => tx('contacts', 'readwrite', (s) => s.put(c));
export const delContact = (u) => tx('contacts', 'readwrite', (s) => s.delete(u));

const range = (chat) => IDBKeyRange.bound([chat, 0], [chat, Number.MAX_SAFE_INTEGER]);
export const putMessage = (m) => tx('messages', 'readwrite', (s) => s.put(m));
export const getMessage = (id) => tx('messages', 'readonly', (s) => s.get(id));
export const getMessages = (chat) => tx('messages', 'readonly', (s) => s.index('chat_ts').getAll(range(chat)));
export const getAllMessages = () => tx('messages', 'readonly', (s) => s.getAll());
export const delMessage = (id) => tx('messages', 'readwrite', (s) => s.delete(id));
export const clearMessages = () => tx('messages', 'readwrite', (s) => s.clear());

export function getLastMessage(chat) {
  return new Promise((resolve) => {
    const t = db.transaction('messages', 'readonly');
    const req = t.objectStore('messages').index('chat_ts').openCursor(range(chat), 'prev');
    req.onsuccess = () => resolve(req.result ? req.result.value : null);
    req.onerror = () => resolve(null);
  });
}

export const putFile = (id, blob) => tx('files', 'readwrite', (s) => s.put(blob, id));
export const getFile = (id) => tx('files', 'readonly', (s) => s.get(id));
export const delFile = (id) => tx('files', 'readwrite', (s) => s.delete(id));
export const clearFiles = () => tx('files', 'readwrite', (s) => s.clear());

export async function deleteChat(chat) {
  const msgs = await getMessages(chat);
  await tx('messages', 'readwrite', (s) => { msgs.forEach((m) => s.delete(m.id)); });
  await tx('files', 'readwrite', (s) => { msgs.filter((m) => m.kind === 'file').forEach((m) => s.delete(m.id)); });
}
