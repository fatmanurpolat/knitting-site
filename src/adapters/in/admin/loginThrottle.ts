/**
 * Login brute-force throttle, per client IP (needs trustProxy for real IPs).
 * A wrong current password on the password form counts as a failed login too.
 */
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX = 10;
const loginAttempts = new Map<string, { count: number; first: number }>();
export function loginThrottled(ip: string): boolean {
  const rec = loginAttempts.get(ip);
  if (!rec) return false;
  if (Date.now() - rec.first > LOGIN_WINDOW_MS) {
    loginAttempts.delete(ip);
    return false;
  }
  return rec.count >= LOGIN_MAX;
}
export function recordFailedLogin(ip: string): void {
  const now = Date.now();
  const rec = loginAttempts.get(ip);
  if (!rec || now - rec.first > LOGIN_WINDOW_MS) {
    loginAttempts.set(ip, { count: 1, first: now });
  } else {
    rec.count++;
  }
}

export function clearFailedLogins(ip: string): void {
  loginAttempts.delete(ip);
}
