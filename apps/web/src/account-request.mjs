// Prevent a slow response from an earlier request or signed-out account from
// replacing the current customer's order list.
export function createAccountRequestGuard(currentToken) {
  let sequence = 0
  return {
    begin(token) {
      const request = ++sequence
      return () => request === sequence && !!token && currentToken() === token
    },
    invalidate() { sequence++ },
  }
}
