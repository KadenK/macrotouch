import os from 'node:os'

export type Address = { name: string; ip: string }

const ETHERNET = ['ethernet', 'eth', 'enp', 'ens', 'eno']
const WIFI = ['wlan', 'wifi', 'wi-fi', 'wireless', 'wlp']

/** Non-internal IPv4 addresses, Ethernet first, then Wi-Fi, then the rest. */
export function listAddresses(): Address[] {
  const addresses: Address[] = []
  for (const [name, netInterface] of Object.entries(os.networkInterfaces())) {
    for (const config of netInterface || []) {
      if (config.family === 'IPv4' && !config.internal) addresses.push({ name, ip: config.address })
    }
  }

  const priority = (name: string): number => {
    const lower = name.toLowerCase()
    if (ETHERNET.some((keyword) => lower.includes(keyword))) return 0
    if (WIFI.some((keyword) => lower.includes(keyword))) return 1
    return 2
  }
  return addresses.sort((a, b) => priority(a.name) - priority(b.name))
}
