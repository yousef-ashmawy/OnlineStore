// Serialize writes and conditional deletes so a late 401/logout cannot erase a newer login.
export function createSecureSessionStore(storage, key = 'noor_session') {
  let pending = Promise.resolve()
  const run = operation => {
    const result = pending.then(operation, operation)
    pending = result.catch(() => {})
    return result
  }
  return {
    read: () => run(() => storage.getItemAsync(key)),
    save: token => run(() => storage.setItemAsync(key, token)),
    clearIfMatches: token => run(async () => {
      if (token && await storage.getItemAsync(key) === token) await storage.deleteItemAsync(key)
    })
  }
}
