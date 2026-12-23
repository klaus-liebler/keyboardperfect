/** Eigene Yamaha-Styles im Browser aufbewahren. Ist der Speicher gesperrt, gelten sie nur bis zum Schließen. */
interface Own { id: string; file: string; data: Uint8Array }

const open = () => new Promise<IDBDatabase>((ok, fail) => {
  const r = indexedDB.open('keyboardperfekt', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('styles', { keyPath: 'id' });
  r.onsuccess = () => ok(r.result);
  r.onerror = () => fail(r.error);
});

export async function loadOwnStyles(): Promise<Own[]> {
  try {
    const db = await open();
    return await new Promise((ok, fail) => {
      const r = db.transaction('styles').objectStore('styles').getAll();
      r.onsuccess = () => ok(r.result);
      r.onerror = () => fail(r.error);
    });
  } catch { return []; }
}

export async function saveOwnStyle(id: string, file: string, data: Uint8Array): Promise<void> {
  try {
    const db = await open();
    db.transaction('styles', 'readwrite').objectStore('styles').put({ id, file, data } satisfies Own);
  } catch { /* siehe oben */ }
}
