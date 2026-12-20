export function rejectedEncryptedHistory(message: string): boolean {
  return /invalid_encrypted_content|encrypted content.{0,160}(?:could not be verified|cannot be decrypted|is invalid)/i.test(message);
}
