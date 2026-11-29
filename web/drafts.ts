const database = new Promise<IDBDatabase>((resolve, reject) => {
  if (typeof indexedDB === 'undefined') { resolve(undefined as never); return }
  const request = indexedDB.open('plyfinity', 1)
  request.onupgradeneeded = () => request.result.createObjectStore('projects')
  request.onsuccess = () => resolve(request.result)
  request.onerror = () => reject(new Error('Browser draft storage is unavailable.'))
})

export async function readDraft<T>(key: string): Promise<T | undefined> {
  const db = await database
  return new Promise<T | undefined>((resolve, reject) => {
    const request = db.transaction('projects').objectStore('projects').get(key)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

export async function writeDraft<T>(key: string, project: T) {
  const db = await database
  return new Promise<void>((resolve, reject) => {
    const transaction = db.transaction('projects', 'readwrite')
    transaction.objectStore('projects').put(project, key)
    transaction.oncomplete = () => resolve()
    transaction.onabort = () => reject(transaction.error)
  })
}
