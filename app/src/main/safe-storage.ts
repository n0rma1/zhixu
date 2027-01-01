import { safeStorage } from 'electron'

/**
 * Encrypts & decrypts API keys strictly inside Main Process via macOS Keychain / Windows DPAPI.
 * Secrets are never stored in plaintext config files or logged.
 */
export function encryptApiKey(plainText: string): string | null {
  if (!plainText) return ''
  try {
    if (!safeStorage.isEncryptionAvailable() ||
        (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')) return null
    return `safe:${safeStorage.encryptString(plainText).toString('base64')}`
  } catch {
    return null
  }
}

export function decryptApiKey(stored: string): string | null {
  if (!stored) return null
  try {
    if (stored.startsWith('safe:') && safeStorage.isEncryptionAvailable()) {
      const buf = Buffer.from(stored.slice(5), 'base64')
      return safeStorage.decryptString(buf)
    }
    if (stored.startsWith('b64:')) {
      return Buffer.from(stored.slice(4), 'base64').toString('utf8')
    }
    return null
  } catch {
    return null
  }
}
