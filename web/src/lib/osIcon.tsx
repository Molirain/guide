import type { ReactNode } from 'react';
import { Monitor } from 'lucide-react';

export const OS_PRESETS = [
  'Debian 12',
  'Ubuntu 24.04',
  'Alpine 3.21',
  'Rocky Linux 9',
  'AlmaLinux 9',
  'CentOS Stream 9',
  'Arch Linux',
  'Fedora 41',
  'openSUSE',
  'Red Hat 9',
  'FreeBSD 14',
  'OpenWrt',
  'Windows Server 2022',
  'macOS',
];

export type OSBrand =
  | 'debian'
  | 'ubuntu'
  | 'centos'
  | 'rocky'
  | 'alma'
  | 'alpine'
  | 'arch'
  | 'fedora'
  | 'opensuse'
  | 'redhat'
  | 'kali'
  | 'nixos'
  | 'freebsd'
  | 'openwrt'
  | 'windows'
  | 'macos'
  | 'linux'
  | 'unknown';

export function resolveOSBrand(osLabel: string): OSBrand {
  const s = osLabel.trim().toLowerCase();
  if (!s) return 'unknown';
  if (s.includes('debian')) return 'debian';
  if (s.includes('ubuntu')) return 'ubuntu';
  if (s.includes('alpine')) return 'alpine';
  if (s.includes('rocky')) return 'rocky';
  if (s.includes('alma')) return 'alma';
  if (s.includes('centos')) return 'centos';
  if (s.includes('arch') || s.includes('manjaro')) return 'arch';
  if (s.includes('fedora')) return 'fedora';
  if (s.includes('suse') || s.includes('sles')) return 'opensuse';
  if (s.includes('rhel') || s.includes('red hat') || s.includes('redhat')) return 'redhat';
  if (s.includes('kali')) return 'kali';
  if (s.includes('nix')) return 'nixos';
  if (s.includes('freebsd') || s.includes('bsd')) return 'freebsd';
  if (s.includes('openwrt') || s.includes('immortalwrt')) return 'openwrt';
  if (s.includes('win')) return 'windows';
  if (s.includes('mac') || s.includes('darwin') || s.includes('osx')) return 'macos';
  if (s.includes('linux')) return 'linux';
  return 'unknown';
}

function renderOSGraphic(brand: OSBrand): ReactNode {
  switch (brand) {
    case 'debian':
      // Classic Debian swirl
      return (
        <path
          d="M12.7 3.2c-4.5-.6-8.4 2.5-8.9 7-.5 4.4 2.3 8.5 6.8 9.8-.9-.6-1.6-1.4-2-2.4-1.6-3.2-.6-7.2 2.4-9.1 2.2-1.4 5.2-.9 6.6 1.2 1 1.5.7 3.6-.7 4.7-1.1.9-2.8.8-3.7-.3-.6-.8-.5-2 .3-2.6.6-.4 1.4-.3 1.8.3.2.4.1.9-.3 1.1-.3.2-.7.1-.9-.2.3.8 1.2 1.1 1.9.7.9-.5 1.2-1.7.7-2.6-.7-1.3-2.5-1.7-3.8-1-1.7 1-2.3 3.2-1.4 4.9 1.1 2.1 3.9 2.9 6.1 1.7 2.8-1.5 3.8-5.2 2.2-8-1.3-2.3-3.6-3.9-6.1-4.3z"
          fill="#d70a53"
        />
      );
    case 'ubuntu':
      // Ubuntu Circle of Friends
      return (
        <>
          <circle cx="12" cy="12" r="10.2" fill="#e95420" />
          <circle cx="12" cy="12" r="5" fill="none" stroke="#ffffff" strokeWidth="1.9" />
          <circle cx="15.8" cy="7.5" r="1.75" fill="#ffffff" stroke="#e95420" strokeWidth="0.9" />
          <circle cx="15.8" cy="16.5" r="1.75" fill="#ffffff" stroke="#e95420" strokeWidth="0.9" />
          <circle cx="6.7" cy="12" r="1.75" fill="#ffffff" stroke="#e95420" strokeWidth="0.9" />
        </>
      );
    case 'alpine':
      // Alpine mountain triangle badge
      return (
        <>
          <polygon points="12,2.2 21.6,12 12,21.8 2.4,12" fill="#0d597f" />
          <path d="M5.6 15.2 L10.2 8.2 L13.4 13 L15.2 10.6 L18.6 15.2 H5.6 Z" fill="#ffffff" />
        </>
      );
    case 'arch':
      // Arch Linux stylized A-crest
      return (
        <path
          d="M12 2.2c-.9 2.2-1.5 3.7-2.5 5.9.6.7 1.4 1.4 2.7 2.3-1.4-.6-2.3-1.1-3-1.7-1.4 2.8-3.4 6.8-7 13.1 3-1.7 5.3-2.8 7.4-3.2-.1-.4-.2-.9-.2-1.4 0-1.9 1-3.4 2.6-3.4 1.5 0 2.6 1.5 2.6 3.4 0 .5-.1 1-.2 1.4 2.1.4 4.4 1.5 7.4 3.2-.6-1.1-1.2-2.2-1.8-3.2-.9-.7-1.9-1.6-3.8-2.6 1.3.3 2.3.7 3 1.2C15.1 9.1 14.3 7.6 12 2.2z"
          fill="#1793d1"
        />
      );
    case 'rocky':
      // Rocky Linux circular mountain emblem
      return (
        <>
          <circle cx="12" cy="12" r="9.8" fill="#10b981" />
          <path d="M5.2 16.4 L10.4 8.2 L13.2 12.2 L15 9.8 L19.2 16.4 L16.2 16.4 L14.8 14 L13 16.4 L10.3 12.4 L7.8 16.4 Z" fill="#ffffff" />
        </>
      );
    case 'alma':
      // AlmaLinux 5-color stylized flower
      return (
        <g transform="translate(12,12)">
          <path d="M0,-1.5 C-2,-5 -1.8,-9 0,-9.5 C1.8,-9 2,-5 0,-1.5 Z" fill="#0069da" />
          <path d="M0,-1.5 C-2,-5 -1.8,-9 0,-9.5 C1.8,-9 2,-5 0,-1.5 Z" fill="#ff4649" transform="rotate(72)" />
          <path d="M0,-1.5 C-2,-5 -1.8,-9 0,-9.5 C1.8,-9 2,-5 0,-1.5 Z" fill="#ffcb12" transform="rotate(144)" />
          <path d="M0,-1.5 C-2,-5 -1.8,-9 0,-9.5 C1.8,-9 2,-5 0,-1.5 Z" fill="#86da2f" transform="rotate(216)" />
          <path d="M0,-1.5 C-2,-5 -1.8,-9 0,-9.5 C1.8,-9 2,-5 0,-1.5 Z" fill="#00a5e3" transform="rotate(288)" />
          <circle r="2" fill="#ffffff" />
        </g>
      );
    case 'centos':
      // CentOS four-quadrant geometric mark
      return (
        <>
          <rect x="4" y="4" width="7.2" height="7.2" rx="1" fill="#9ccd2a" />
          <rect x="12.8" y="4" width="7.2" height="7.2" rx="1" fill="#efa724" />
          <rect x="4" y="12.8" width="7.2" height="7.2" rx="1" fill="#262577" />
          <rect x="12.8" y="12.8" width="7.2" height="7.2" rx="1" fill="#932279" />
          <polygon points="12,2.4 15.2,5.6 12,8.8 8.8,5.6" fill="#262577" />
          <polygon points="12,15.2 15.2,18.4 12,21.6 8.8,18.4" fill="#efa724" />
          <polygon points="2.4,12 5.6,8.8 8.8,12 5.6,15.2" fill="#932279" />
          <polygon points="15.2,12 18.4,8.8 21.6,12 18.4,15.2" fill="#9ccd2a" />
        </>
      );
    case 'fedora':
      // Fedora rounded blue speech/badge with stylized f
      return (
        <>
          <path d="M12 2.2A9.8 9.8 0 1 0 21.8 12 9.8 9.8 0 0 0 12 2.2z" fill="#51a2da" />
          <path
            d="M14.8 6.8c-1.7 0-3 1.3-3 3v4.4c0 1.3-1 2.4-2.3 2.4-1.2 0-2.1-.9-2.1-2s.9-2 2.1-2h1.2v-1.7H9.5c-2.2 0-3.9 1.7-3.9 3.7s1.7 3.7 3.9 3.7c2.3 0 4.1-1.8 4.1-4.1v-1.6h2.2v-1.7h-2.2V9.8c0-.7.6-1.3 1.3-1.3.7 0 1.2.5 1.2 1.2h1.7c0-1.6-1.3-2.9-3-2.9z"
            fill="#ffffff"
          />
        </>
      );
    case 'opensuse':
      // openSUSE green badge
      return (
        <>
          <circle cx="12" cy="12" r="9.8" fill="#73ba25" />
          <path d="M6.5 13.5c1-3.6 4.8-5.6 8.6-4.4 1.6.5 2.8 1.6 3.1 3.1-.9 1.2-2.6 1.8-4.4 1.6-1.5-.2-2.9.6-3.7 1.8-.8-1-2.1-1.6-3.6-2.1z" fill="#ffffff" />
          <circle cx="15.4" cy="11.2" r="1.1" fill="#173f4f" />
        </>
      );
    case 'redhat':
      // Red Hat iconic red fedora
      return (
        <>
          <ellipse cx="12" cy="15.2" rx="9.4" ry="3.2" fill="#ee0000" />
          <path d="M6.2 14.3 L8.3 7.6 C8.7 6.5 9.8 6.3 11 6.8 L12.4 7.3 L13.8 6.8 C15 6.3 16 6.7 16.4 7.7 L18.2 14.3 C15.2 15.6 9.2 15.6 6.2 14.3 Z" fill="#ee0000" />
          <path d="M7.1 11.6 C10 12.8 14.4 12.8 17.2 11.6 L17.8 13.4 C14.6 14.7 9.6 14.7 6.5 13.4 Z" fill="#111827" />
        </>
      );
    case 'kali':
      // Kali blue dragon crest
      return (
        <>
          <circle cx="12" cy="12" r="9.8" fill="#268bee" />
          <path d="M6 15.2 C8.5 11.4 12.5 8.5 18 7.5 C15.4 10 14.2 12 15.8 14.8 C13 13.5 10.6 14.2 8.2 17 C7.3 16.5 6.6 15.9 6 15.2 Z" fill="#ffffff" />
        </>
      );
    case 'nixos':
      // NixOS hexagonal snowflake
      return (
        <g stroke="#5277c3" strokeWidth="2.1" strokeLinecap="round" fill="none">
          <path d="M8 5 L12 12 L16 5" />
          <path d="M16 19 L12 12 L8 19" stroke="#7ebae4" />
          <path d="M4.5 12 H19.5" />
        </g>
      );
    case 'freebsd':
      // FreeBSD horned circle
      return (
        <>
          <circle cx="12" cy="13" r="7.8" fill="#ab2b28" />
          <path d="M5.6 8.6 C3.4 5.2 5.4 3.2 8.6 5.6 Z" fill="#ab2b28" />
          <path d="M18.4 8.6 C20.6 5.2 18.6 3.2 15.4 5.6 Z" fill="#ab2b28" />
        </>
      );
    case 'openwrt':
      // OpenWrt stylized emblem
      return (
        <>
          <circle cx="12" cy="12" r="9.6" fill="#00b5e2" />
          <path d="M7.5 14.5 A5.5 5.5 0 1 1 16.5 14.5" fill="none" stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" />
          <circle cx="12" cy="14" r="1.8" fill="#ffffff" />
        </>
      );
    case 'windows':
      // Classic 4-pane Windows logo
      return (
        <g fill="#00a4ef">
          <rect x="3" y="3" width="8.3" height="8.3" rx="0.8" />
          <rect x="12.7" y="3" width="8.3" height="8.3" rx="0.8" />
          <rect x="3" y="12.7" width="8.3" height="8.3" rx="0.8" />
          <rect x="12.7" y="12.7" width="8.3" height="8.3" rx="0.8" />
        </g>
      );
    case 'macos':
      // Clean Apple silhouette
      return (
        <path
          d="M15.4 12.6c0-2 1.6-3 1.7-3.1-.9-1.4-2.4-1.6-2.9-1.6-1.2-.1-2.4.7-3 .7-.6 0-1.6-.7-2.6-.7-1.3 0-2.6.8-3.3 2-1.4 2.4-.4 6 1 8 .7 1 1.5 2 2.5 2 1 0 1.4-.6 2.6-.6 1.2 0 1.5.6 2.6.6 1.1 0 1.8-1 2.4-1.9.8-1.1 1.1-2.2 1.1-2.3 0 0-2.1-.8-2.1-3.1zM13.5 6.4c.5-.7.9-1.6.8-2.5-.8 0-1.8.5-2.3 1.2-.5.6-.9 1.5-.8 2.4.9.1 1.8-.4 2.3-1.1z"
          fill="currentColor"
        />
      );
    case 'linux':
      // Minimalist Tux penguin silhouette
      return (
        <>
          <ellipse cx="12" cy="13.2" rx="6.2" ry="7.4" fill="#1e293b" />
          <ellipse cx="12" cy="14.2" rx="3.9" ry="5" fill="#f8fafc" />
          <circle cx="10.2" cy="8.2" r="1.1" fill="#ffffff" />
          <circle cx="13.8" cy="8.2" r="1.1" fill="#ffffff" />
          <circle cx="10.4" cy="8.3" r="0.55" fill="#0f172a" />
          <circle cx="13.6" cy="8.3" r="0.55" fill="#0f172a" />
          <polygon points="10.5,9.6 13.5,9.6 12,11.3" fill="#f59e0b" />
          <ellipse cx="9.2" cy="19.6" rx="2" ry="1.1" fill="#f59e0b" />
          <ellipse cx="14.8" cy="19.6" rx="2" ry="1.1" fill="#f59e0b" />
        </>
      );
    default:
      return null;
  }
}

export function OSIcon({ os, className = 'w-3.5 h-3.5' }: { os: string; className?: string }) {
  const brand = resolveOSBrand(os);
  const graphic = renderOSGraphic(brand);
  if (!graphic) {
    return <Monitor className={`${className} shrink-0 opacity-75`} style={{ color: 'var(--fg-text-secondary)' }} />;
  }
  return (
    <svg
      viewBox="0 0 24 24"
      className={`${className} shrink-0`}
      style={{ color: 'var(--fg-text-primary)' }}
      aria-label={brand}
      role="img"
    >
      {graphic}
    </svg>
  );
}
