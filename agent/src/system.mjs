import si from 'systeminformation'
import { hostname, userInfo, uptime as osUptime, platform } from 'node:os'

let lastFs = { at: 0, value: null }

/** Live system metrics for the HUD (polled every couple of seconds). */
export async function systemInfo() {
  const now = Date.now()
  const [load, mem, net, battery, os] = await Promise.all([
    si.currentLoad(),
    si.mem(),
    si.networkStats('*').catch(() => []),
    si.battery().catch(() => null),
    si.osInfo(),
  ])
  if (now - lastFs.at > 30000) {
    const fs = await si.fsSize().catch(() => [])
    const main = fs.find((d) => d.mount === '/' || d.mount === '/System/Volumes/Data' || d.mount === 'C:') || fs[0]
    lastFs = { at: now, value: main ? Math.round(main.use * 10) / 10 : null }
  }
  const rx = net.reduce((a, n) => a + (n.rx_sec > 0 ? n.rx_sec : 0), 0)
  const tx = net.reduce((a, n) => a + (n.tx_sec > 0 ? n.tx_sec : 0), 0)
  return {
    source: 'agent',
    os: `${os.distro} ${os.release}`.trim(),
    platform: platform(),
    hostname: hostname(),
    user: userInfo().username,
    uptime_sec: Math.round(osUptime()),
    cpu: Math.round(load.currentLoad * 10) / 10,
    memory: Math.round(((mem.total - mem.available) / mem.total) * 1000) / 10,
    disk: lastFs.value,
    net_rx_bps: Math.round(rx),
    net_tx_bps: Math.round(tx),
    battery: battery && battery.hasBattery ? { percent: battery.percent, charging: battery.isCharging, plugged: battery.acConnected } : null,
  }
}
