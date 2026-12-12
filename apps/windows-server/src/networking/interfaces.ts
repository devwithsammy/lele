import os from 'node:os';
import type { InterfaceKind, NetworkAddress } from '@lele/shared';

type RawInterfaces = NodeJS.Dict<os.NetworkInterfaceInfo[]>;

const VIRTUAL = /(vethernet|hyper-v|wsl|virtualbox|vmware|vmnet|docker|vbox|loopback|npcap|bluetooth|default switch|veth|br-|virbr)/i;
const VPN = /(tailscale|zerotier|wireguard|wg\d|tun\d|tap\d|vpn|openvpn|nordlynx|utun|ppp)/i;
const WIFI = /(wi-?fi|wlan|wireless|wlp|^wl)/i;
const ETHERNET = /(ethernet|^eth|^en[opsx]?\d|^enp)/i;

const SCORES: Record<InterfaceKind, number> = {
  wifi: 100,
  ethernet: 90,
  hotspot: 85,
  'phone-hotspot': 85,
  other: 50,
  vpn: 20,
  virtual: 10,
  'link-local': 5,
};

export function classifyInterface(name: string, address: string): InterfaceKind {
  if (address.startsWith('169.254.')) return 'link-local';
  // Windows Mobile Hotspot always hands itself 192.168.137.1 on a "Local Area Connection* N" adapter.
  if (address.startsWith('192.168.137.') || /^local area connection\*/i.test(name)) return 'hotspot';
  // iPhone Personal Hotspot gives clients 172.20.10.x.
  if (address.startsWith('172.20.10.')) return 'phone-hotspot';
  if (VPN.test(name)) return 'vpn';
  if (VIRTUAL.test(name)) return 'virtual';
  if (WIFI.test(name)) return 'wifi';
  if (ETHERNET.test(name)) return 'ethernet';
  return 'other';
}

/** Non-internal IPv4 addresses, best candidate first. */
export function rankAddresses(raw: RawInterfaces, protocol: 'http' | 'https', port: number): NetworkAddress[] {
  const out: NetworkAddress[] = [];
  for (const [name, infos] of Object.entries(raw)) {
    for (const info of infos ?? []) {
      if (info.internal || info.family !== 'IPv4') continue;
      const kind = classifyInterface(name, info.address);
      out.push({
        interfaceName: name,
        address: info.address,
        netmask: info.netmask,
        kind,
        score: SCORES[kind],
        url: `${protocol}://${info.address}:${port}`,
      });
    }
  }
  return out.sort((a, b) => b.score - a.score || a.interfaceName.localeCompare(b.interfaceName));
}

export function pickPrimary(addresses: NetworkAddress[], preferred: string | null): NetworkAddress | null {
  if (preferred) {
    const match = addresses.find((a) => a.address === preferred);
    if (match) return match;
  }
  return addresses[0] ?? null;
}

export function addressSignature(addresses: NetworkAddress[]): string {
  return addresses.map((a) => `${a.interfaceName}=${a.address}`).sort().join('|');
}
