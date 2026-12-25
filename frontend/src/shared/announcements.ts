export function announceHindi(message: string) {
  if (typeof window === 'undefined' || !('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') return false
  const utterance = new SpeechSynthesisUtterance(message)
  utterance.lang = 'hi-IN'
  const voice = window.speechSynthesis.getVoices().find(candidate => candidate.lang.toLowerCase().startsWith('hi'))
  if (voice) utterance.voice = voice
  window.speechSynthesis.speak(utterance)
  return true
}
