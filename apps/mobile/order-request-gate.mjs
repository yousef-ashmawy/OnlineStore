// Orders are private to the currently active session. Stale callbacks from a
// signed-out account must not update state, even if they start after logout.
export function createOrderRequestGate() {
  let token = null
  let epoch = 0
  let sequence = 0
  return {
    activate(value) { token = value; epoch++; sequence++ },
    clear() { token = null; epoch++; sequence++ },
    isActive(value) { return !!token && token === value },
    start(value) { if (!token || value !== token) return null; return { token, epoch, sequence: ++sequence } },
    isCurrent(request) { return !!request && !!token && request.token === token && request.epoch === epoch && request.sequence === sequence }
  }
}
