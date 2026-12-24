// composables/getIPAddresses.ts
import { ref, computed, reactive, watch, onMounted } from 'vue'
import QRCode from 'qrcode'

type NetworkInterface = {
  name: string
  ip: string
  url: string
}

export const useNetwork = () => {
  const addresses = ref<{ name: string; ip: string }[]>([])
  const qrCodes = reactive<Record<string, string>>({})
  const loading = ref(true)
  const error = ref<string | null>(null)

  const protocol = ref('http:')
  const currentPort = ref('3000') // default Nuxt port

  const networkInterfaces = computed<NetworkInterface[]>(() =>
    addresses.value.map((item) => ({
      name: item.name,
      ip: item.ip,
      url: `${protocol.value}//${item.ip}:${currentPort.value}/`,
    })),
  )

  const generateQRCode = async (url: string): Promise<string> => {
    return await QRCode.toDataURL(url, {
      width: 220,
      margin: 1,
      errorCorrectionLevel: 'M',
    })
  }

  const fetchNetworkIPs = async () => {
    loading.value = !addresses.value.length
    try {
      const data = await $fetch<{ name: string; ip: string }[]>('/api/ip')

      currentPort.value = window.location.port || currentPort.value
      protocol.value = window.location.protocol

      error.value = null
      if (JSON.stringify(data) !== JSON.stringify(addresses.value)) addresses.value = data
    } catch (err) {
      console.error('Failed to fetch host IPs:', err)
      error.value = 'Could not detect local network interfaces.'
    } finally {
      loading.value = false
    }
  }

  const generateQRCodes = async () => {
    for (const iface of networkInterfaces.value) {
      if (!qrCodes[iface.url]) {
        try {
          qrCodes[iface.url] = await generateQRCode(iface.url)
        } catch (err) {
          console.error(`QR failed for ${iface.url}:`, err)
        }
      }
    }
  }

  // Draws a code for each address as it arrives.
  watch(networkInterfaces, generateQRCodes)

  const initialize = async () => {
    await fetchNetworkIPs()
    await generateQRCodes()
  }

  onMounted(() => {
    initialize()
  })

  return {
    networkInterfaces,
    qrCodes,
    loading,
    error,
    refresh: initialize,
  }
}
