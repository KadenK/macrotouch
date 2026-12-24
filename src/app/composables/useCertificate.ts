import { onMounted, ref } from 'vue'

export const CERTIFICATE_URL = '/api/certificate/macrotouch.crt'

/** The fingerprint of the master's certificate authority. Editors only. */
export const useCertificateFingerprint = () => {
  const fingerprint = ref('')
  onMounted(async () => {
    try {
      fingerprint.value = (await $fetch<{ fingerprint: string }>('/api/connection')).fingerprint
    } catch (error) {
      console.error('Failed to read the certificate fingerprint:', error)
    }
  })
  return fingerprint
}
