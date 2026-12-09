import type { ReactNode } from 'react';
import { Globe } from 'lucide-react';

// Convert a regional indicator emoji pair (e.g. 🇯🇵) to ISO alpha-2 ("JP")
function extractEmojiFlagCode(raw: string): string | null {
  const chars = Array.from(raw);
  for (let i = 0; i < chars.length - 1; i++) {
    const c1 = chars[i].codePointAt(0) ?? 0;
    const c2 = chars[i + 1].codePointAt(0) ?? 0;
    if (c1 >= 0x1f1e6 && c1 <= 0x1f1ff && c2 >= 0x1f1e6 && c2 <= 0x1f1ff) {
      return String.fromCharCode(65 + (c1 - 0x1f1e6), 65 + (c2 - 0x1f1e6));
    }
  }
  return null;
}

const KEYWORD_TO_ISO: [string, string][] = [
  // Greater China & Asia-Pacific
  ['香港', 'HK'],
  ['hong kong', 'HK'],
  ['台湾', 'TW'],
  ['台北', 'TW'],
  ['taiwan', 'TW'],
  ['taipei', 'TW'],
  ['澳门', 'MO'],
  ['macau', 'MO'],
  ['中国', 'CN'],
  ['北京', 'CN'],
  ['上海', 'CN'],
  ['广州', 'CN'],
  ['深圳', 'CN'],
  ['杭州', 'CN'],
  ['成都', 'CN'],
  ['南京', 'CN'],
  ['武汉', 'CN'],
  ['青岛', 'CN'],
  ['张家口', 'CN'],
  ['china', 'CN'],
  ['shanghai', 'CN'],
  ['beijing', 'CN'],
  ['shenzhen', 'CN'],
  ['日本', 'JP'],
  ['东京', 'JP'],
  ['大阪', 'JP'],
  ['japan', 'JP'],
  ['tokyo', 'JP'],
  ['osaka', 'JP'],
  ['新加坡', 'SG'],
  ['singapore', 'SG'],
  ['韩国', 'KR'],
  ['首尔', 'KR'],
  ['korea', 'KR'],
  ['seoul', 'KR'],
  ['印度', 'IN'],
  ['孟买', 'IN'],
  ['india', 'IN'],
  ['mumbai', 'IN'],
  ['马来西亚', 'MY'],
  ['吉隆坡', 'MY'],
  ['malaysia', 'MY'],
  ['越南', 'VN'],
  ['vietnam', 'VN'],
  ['泰国', 'TH'],
  ['曼谷', 'TH'],
  ['thailand', 'TH'],
  ['印尼', 'ID'],
  ['印度尼西亚', 'ID'],
  ['雅加达', 'ID'],
  ['indonesia', 'ID'],
  ['澳大利亚', 'AU'],
  ['悉尼', 'AU'],
  ['墨尔本', 'AU'],
  ['australia', 'AU'],
  ['sydney', 'AU'],
  // North & South America
  ['美国', 'US'],
  ['洛杉矶', 'US'],
  ['圣何塞', 'US'],
  ['硅谷', 'US'],
  ['纽约', 'US'],
  ['西雅图', 'US'],
  ['达拉斯', 'US'],
  ['芝加哥', 'US'],
  ['迈阿密', 'US'],
  ['美西', 'US'],
  ['美东', 'US'],
  ['united states', 'US'],
  ['usa', 'US'],
  ['los angeles', 'US'],
  ['san jose', 'US'],
  ['new york', 'US'],
  ['seattle', 'US'],
  ['dallas', 'US'],
  ['ashburn', 'US'],
  ['加拿大', 'CA'],
  ['多伦多', 'CA'],
  ['温哥华', 'CA'],
  ['蒙特利尔', 'CA'],
  ['canada', 'CA'],
  ['toronto', 'CA'],
  ['巴西', 'BR'],
  ['圣保罗', 'BR'],
  ['brazil', 'BR'],
  // Europe & Middle East
  ['德国', 'DE'],
  ['法兰克福', 'DE'],
  ['纽伦堡', 'DE'],
  ['柏林', 'DE'],
  ['germany', 'DE'],
  ['frankfurt', 'DE'],
  ['nuremberg', 'DE'],
  ['falkenstein', 'DE'],
  ['英国', 'GB'],
  ['伦敦', 'GB'],
  ['uk', 'GB'],
  ['united kingdom', 'GB'],
  ['london', 'GB'],
  ['法国', 'FR'],
  ['巴黎', 'FR'],
  ['france', 'FR'],
  ['paris', 'FR'],
  ['荷兰', 'NL'],
  ['阿姆斯特丹', 'NL'],
  ['netherlands', 'NL'],
  ['amsterdam', 'NL'],
  ['俄罗斯', 'RU'],
  ['莫斯科', 'RU'],
  ['圣彼得堡', 'RU'],
  ['russia', 'RU'],
  ['moscow', 'RU'],
  ['芬兰', 'FI'],
  ['赫尔辛基', 'FI'],
  ['finland', 'FI'],
  ['helsinki', 'FI'],
  ['瑞典', 'SE'],
  ['斯德哥尔摩', 'SE'],
  ['sweden', 'SE'],
  ['挪威', 'NO'],
  ['norway', 'NO'],
  ['瑞士', 'CH'],
  ['苏黎世', 'CH'],
  ['switzerland', 'CH'],
  ['爱尔兰', 'IE'],
  ['都柏林', 'IE'],
  ['ireland', 'IE'],
  ['意大利', 'IT'],
  ['米兰', 'IT'],
  ['italy', 'IT'],
  ['西班牙', 'ES'],
  ['马德里', 'ES'],
  ['spain', 'ES'],
  ['波兰', 'PL'],
  ['华沙', 'PL'],
  ['poland', 'PL'],
  ['卢森堡', 'LU'],
  ['luxembourg', 'LU'],
  ['奥地利', 'AT'],
  ['维也纳', 'AT'],
  ['austria', 'AT'],
  ['比利时', 'BE'],
  ['belgium', 'BE'],
  ['土耳其', 'TR'],
  ['伊斯坦布尔', 'TR'],
  ['turkey', 'TR'],
  ['乌克兰', 'UA'],
  ['ukraine', 'UA'],
  ['阿联酋', 'AE'],
  ['迪拜', 'AE'],
  ['dubai', 'AE'],
  ['南非', 'ZA'],
  ['south africa', 'ZA'],
];

const SUPPORTED_ISO = new Set([
  'CN', 'HK', 'TW', 'MO', 'JP', 'SG', 'KR', 'IN', 'MY', 'VN', 'TH', 'ID', 'AU',
  'US', 'CA', 'BR',
  'DE', 'GB', 'FR', 'NL', 'RU', 'FI', 'SE', 'NO', 'CH', 'IE', 'IT', 'ES', 'PL', 'LU', 'AT', 'BE', 'TR', 'UA', 'AE', 'ZA',
]);

export const REGION_PRESETS = [
  'CN 上海',
  'CN 北京',
  'HK 香港',
  'TW 台北',
  'JP 东京',
  'JP 大阪',
  'SG 新加坡',
  'KR 首尔',
  'US 洛杉矶',
  'US 圣何塞',
  'US 纽约',
  'DE 法兰克福',
  'GB 伦敦',
  'FR 巴黎',
  'NL 阿姆斯特丹',
  'FI 赫尔辛基',
  'CA 多伦多',
  'AU 悉尼',
];

/**
 * Infers an ISO-3166-1 alpha-2 country code from free-form region labels
 * such as "JP 东京", "HK 香港", "US-West", "法兰克福", or "🇯🇵 Tokyo".
 */
export function resolveRegionISO(region: string): string | null {
  const trimmed = region.trim();
  if (!trimmed) return null;

  const emojiCode = extractEmojiFlagCode(trimmed);
  if (emojiCode && SUPPORTED_ISO.has(emojiCode)) return emojiCode;

  // Match leading or standalone 2-letter ISO token (e.g. "JP 东京", "US-LA", "UK London")
  const tokens = trimmed.toUpperCase().split(/[\s\-_/·,|()（）]+/);
  for (const rawTok of tokens) {
    const tok = rawTok === 'UK' ? 'GB' : rawTok;
    if (tok.length === 2 && SUPPORTED_ISO.has(tok)) {
      return tok;
    }
  }

  const lower = trimmed.toLowerCase();
  for (const [kw, iso] of KEYWORD_TO_ISO) {
    if (lower.includes(kw)) {
      return iso;
    }
  }
  return null;
}

function renderFlagGraphic(iso: string): ReactNode {
  switch (iso) {
    case 'JP':
      return (
        <>
          <rect width="24" height="16" fill="#ffffff" />
          <circle cx="12" cy="8" r="4.4" fill="#bc002d" />
        </>
      );
    case 'CN':
      return (
        <>
          <rect width="24" height="16" fill="#de2910" />
          <polygon points="5,2.3 5.7,4.4 7.9,4.4 6.1,5.7 6.8,7.8 5,6.5 3.2,7.8 3.9,5.7 2.1,4.4 4.3,4.4" fill="#ffde00" />
          <circle cx="9.6" cy="2.6" r="0.7" fill="#ffde00" />
          <circle cx="11" cy="4.3" r="0.7" fill="#ffde00" />
          <circle cx="11" cy="6.6" r="0.7" fill="#ffde00" />
          <circle cx="9.6" cy="8.2" r="0.7" fill="#ffde00" />
        </>
      );
    case 'HK':
      return (
        <>
          <rect width="24" height="16" fill="#de2910" />
          <g fill="#ffffff" transform="translate(12,8)">
            <ellipse cx="0" cy="-3.2" rx="1.4" ry="2.4" />
            <ellipse cx="0" cy="-3.2" rx="1.4" ry="2.4" transform="rotate(72)" />
            <ellipse cx="0" cy="-3.2" rx="1.4" ry="2.4" transform="rotate(144)" />
            <ellipse cx="0" cy="-3.2" rx="1.4" ry="2.4" transform="rotate(216)" />
            <ellipse cx="0" cy="-3.2" rx="1.4" ry="2.4" transform="rotate(288)" />
            <circle cx="0" cy="0" r="1.2" fill="#de2910" />
          </g>
        </>
      );
    case 'TW':
      return (
        <>
          <rect width="24" height="16" fill="#fe0000" />
          <rect width="12" height="8.5" fill="#000095" />
          <circle cx="6" cy="4.25" r="2.1" fill="#ffffff" />
          <circle cx="6" cy="4.25" r="1.4" fill="#000095" />
          <circle cx="6" cy="4.25" r="1.0" fill="#ffffff" />
        </>
      );
    case 'MO':
      return (
        <>
          <rect width="24" height="16" fill="#00785e" />
          <path d="M8.5 10.2 C10 6.8, 14 6.8, 15.5 10.2 Z" fill="#ffffff" />
          <rect x="8.5" y="11" width="7" height="1" rx="0.5" fill="#ffffff" />
          <circle cx="12" cy="4.2" r="1" fill="#ffde00" />
        </>
      );
    case 'SG':
      return (
        <>
          <rect width="24" height="8" fill="#ef3340" />
          <rect y="8" width="24" height="8" fill="#ffffff" />
          <circle cx="6.2" cy="4.1" r="2.6" fill="#ffffff" />
          <circle cx="7.3" cy="4.1" r="2.2" fill="#ef3340" />
          <circle cx="9.2" cy="2.9" r="0.55" fill="#ffffff" />
          <circle cx="10.4" cy="3.9" r="0.55" fill="#ffffff" />
          <circle cx="9.9" cy="5.2" r="0.55" fill="#ffffff" />
          <circle cx="8.5" cy="5.2" r="0.55" fill="#ffffff" />
          <circle cx="8.1" cy="3.9" r="0.55" fill="#ffffff" />
        </>
      );
    case 'KR':
      return (
        <>
          <rect width="24" height="16" fill="#ffffff" />
          <path d="M12,4 A4,4 0 0,1 12,12 A2,2 0 0,1 12,8 A2,2 0 0,0 12,4 Z" fill="#cd2e3a" />
          <path d="M12,12 A4,4 0 0,1 12,4 A2,2 0 0,0 12,8 A2,2 0 0,1 12,12 Z" fill="#0047a0" />
          <line x1="4.5" y1="3" x2="6.5" y2="5.2" stroke="#111827" strokeWidth="1.2" />
          <line x1="17.5" y1="5.2" x2="19.5" y2="3" stroke="#111827" strokeWidth="1.2" />
          <line x1="4.5" y1="13" x2="6.5" y2="10.8" stroke="#111827" strokeWidth="1.2" />
          <line x1="17.5" y1="10.8" x2="19.5" y2="13" stroke="#111827" strokeWidth="1.2" />
        </>
      );
    case 'US':
      return (
        <>
          <rect width="24" height="16" fill="#ffffff" />
          <rect y="0" width="24" height="1.5" fill="#b22234" />
          <rect y="2.9" width="24" height="1.5" fill="#b22234" />
          <rect y="5.8" width="24" height="1.5" fill="#b22234" />
          <rect y="8.7" width="24" height="1.5" fill="#b22234" />
          <rect y="11.6" width="24" height="1.5" fill="#b22234" />
          <rect y="14.5" width="24" height="1.5" fill="#b22234" />
          <rect width="10.5" height="8.7" fill="#3c3b6e" />
          <circle cx="2.5" cy="2.3" r="0.65" fill="#ffffff" />
          <circle cx="5.2" cy="2.3" r="0.65" fill="#ffffff" />
          <circle cx="8" cy="2.3" r="0.65" fill="#ffffff" />
          <circle cx="3.8" cy="4.4" r="0.65" fill="#ffffff" />
          <circle cx="6.6" cy="4.4" r="0.65" fill="#ffffff" />
          <circle cx="2.5" cy="6.5" r="0.65" fill="#ffffff" />
          <circle cx="5.2" cy="6.5" r="0.65" fill="#ffffff" />
          <circle cx="8" cy="6.5" r="0.65" fill="#ffffff" />
        </>
      );
    case 'GB':
      return (
        <>
          <rect width="24" height="16" fill="#012169" />
          <path d="M0,0 L24,16 M24,0 L0,16" stroke="#ffffff" strokeWidth="3.2" />
          <path d="M0,0 L24,16 M24,0 L0,16" stroke="#c8102e" strokeWidth="1.6" />
          <path d="M12,0 V16 M0,8 H24" stroke="#ffffff" strokeWidth="4.6" />
          <path d="M12,0 V16 M0,8 H24" stroke="#c8102e" strokeWidth="2.6" />
        </>
      );
    case 'DE':
      return (
        <>
          <rect width="24" height="5.34" fill="#111827" />
          <rect y="5.33" width="24" height="5.34" fill="#dd0000" />
          <rect y="10.66" width="24" height="5.34" fill="#ffce00" />
        </>
      );
    case 'FR':
      return (
        <>
          <rect width="8" height="16" fill="#0055a4" />
          <rect x="8" width="8" height="16" fill="#ffffff" />
          <rect x="16" width="8" height="16" fill="#ef4135" />
        </>
      );
    case 'NL':
      return (
        <>
          <rect width="24" height="5.34" fill="#ae1c28" />
          <rect y="5.33" width="24" height="5.34" fill="#ffffff" />
          <rect y="10.66" width="24" height="5.34" fill="#21468b" />
        </>
      );
    case 'RU':
      return (
        <>
          <rect width="24" height="5.34" fill="#ffffff" />
          <rect y="5.33" width="24" height="5.34" fill="#0039a6" />
          <rect y="10.66" width="24" height="5.34" fill="#d52b1e" />
        </>
      );
    case 'CA':
      return (
        <>
          <rect width="24" height="16" fill="#ffffff" />
          <rect width="6" height="16" fill="#d80621" />
          <rect x="18" width="6" height="16" fill="#d80621" />
          <polygon points="12,3.2 13.1,6.2 15.6,5.8 14,8.2 15.2,9.8 12.6,9.5 12.6,12.8 11.4,12.8 11.4,9.5 8.8,9.8 10,8.2 8.4,5.8 10.9,6.2" fill="#d80621" />
        </>
      );
    case 'AU':
      return (
        <>
          <rect width="24" height="16" fill="#00008b" />
          <rect width="11" height="7.5" fill="#012169" />
          <path d="M5.5,0 V7.5 M0,3.75 H11" stroke="#ffffff" strokeWidth="2.2" />
          <path d="M5.5,0 V7.5 M0,3.75 H11" stroke="#c8102e" strokeWidth="1.2" />
          <circle cx="5.5" cy="11.5" r="1.4" fill="#ffffff" />
          <circle cx="17.5" cy="4.2" r="0.9" fill="#ffffff" />
          <circle cx="20.2" cy="7.2" r="0.9" fill="#ffffff" />
          <circle cx="17.5" cy="11.2" r="0.9" fill="#ffffff" />
          <circle cx="15.2" cy="8.0" r="0.8" fill="#ffffff" />
        </>
      );
    case 'FI':
      return (
        <>
          <rect width="24" height="16" fill="#ffffff" />
          <rect x="6.5" width="3.5" height="16" fill="#003580" />
          <rect y="6.25" width="24" height="3.5" fill="#003580" />
        </>
      );
    case 'SE':
      return (
        <>
          <rect width="24" height="16" fill="#006aa7" />
          <rect x="6.5" width="3.2" height="16" fill="#fecc00" />
          <rect y="6.4" width="24" height="3.2" fill="#fecc00" />
        </>
      );
    case 'NO':
      return (
        <>
          <rect width="24" height="16" fill="#ba0c2f" />
          <rect x="6" width="4.4" height="16" fill="#ffffff" />
          <rect y="5.8" width="24" height="4.4" fill="#ffffff" />
          <rect x="7" width="2.4" height="16" fill="#00205b" />
          <rect y="6.8" width="24" height="2.4" fill="#00205b" />
        </>
      );
    case 'CH':
      return (
        <>
          <rect width="24" height="16" fill="#d52b1e" />
          <rect x="10.2" y="3.2" width="3.6" height="9.6" fill="#ffffff" />
          <rect x="7.2" y="6.2" width="9.6" height="3.6" fill="#ffffff" />
        </>
      );
    case 'IE':
      return (
        <>
          <rect width="8" height="16" fill="#169b62" />
          <rect x="8" width="8" height="16" fill="#ffffff" />
          <rect x="16" width="8" height="16" fill="#ff883e" />
        </>
      );
    case 'IT':
      return (
        <>
          <rect width="8" height="16" fill="#009246" />
          <rect x="8" width="8" height="16" fill="#ffffff" />
          <rect x="16" width="8" height="16" fill="#ce2b37" />
        </>
      );
    case 'ES':
      return (
        <>
          <rect width="24" height="4" fill="#aa151b" />
          <rect y="4" width="24" height="8" fill="#f1bf00" />
          <rect y="12" width="24" height="4" fill="#aa151b" />
        </>
      );
    case 'PL':
      return (
        <>
          <rect width="24" height="8" fill="#ffffff" />
          <rect y="8" width="24" height="8" fill="#dc143c" />
        </>
      );
    case 'LU':
      return (
        <>
          <rect width="24" height="5.34" fill="#ed2939" />
          <rect y="5.33" width="24" height="5.34" fill="#ffffff" />
          <rect y="10.66" width="24" height="5.34" fill="#00a1de" />
        </>
      );
    case 'AT':
      return (
        <>
          <rect width="24" height="5.34" fill="#ed2939" />
          <rect y="5.33" width="24" height="5.34" fill="#ffffff" />
          <rect y="10.66" width="24" height="5.34" fill="#ed2939" />
        </>
      );
    case 'BE':
      return (
        <>
          <rect width="8" height="16" fill="#111827" />
          <rect x="8" width="8" height="16" fill="#fae042" />
          <rect x="16" width="8" height="16" fill="#ed2939" />
        </>
      );
    case 'UA':
      return (
        <>
          <rect width="24" height="8" fill="#0057b7" />
          <rect y="8" width="24" height="8" fill="#ffd700" />
        </>
      );
    case 'TR':
      return (
        <>
          <rect width="24" height="16" fill="#e30a17" />
          <circle cx="10" cy="8" r="3.8" fill="#ffffff" />
          <circle cx="11.3" cy="8" r="3.1" fill="#e30a17" />
          <polygon points="15,6.4 15.5,7.8 17,7.8 15.8,8.6 16.2,10 15,9.1 13.8,10 14.2,8.6 13,7.8 14.5,7.8" fill="#ffffff" />
        </>
      );
    case 'IN':
      return (
        <>
          <rect width="24" height="5.34" fill="#ff9933" />
          <rect y="5.33" width="24" height="5.34" fill="#ffffff" />
          <rect y="10.66" width="24" height="5.34" fill="#138808" />
          <circle cx="12" cy="8" r="1.9" fill="none" stroke="#000080" strokeWidth="0.9" />
        </>
      );
    case 'VN':
      return (
        <>
          <rect width="24" height="16" fill="#da251d" />
          <polygon points="12,3.4 13.1,6.7 16.6,6.7 13.8,8.8 14.8,12.1 12,10.1 9.2,12.1 10.2,8.8 7.4,6.7 10.9,6.7" fill="#ffff00" />
        </>
      );
    case 'TH':
      return (
        <>
          <rect width="24" height="2.6" fill="#a51931" />
          <rect y="2.6" width="24" height="2.6" fill="#ffffff" />
          <rect y="5.2" width="24" height="5.6" fill="#2d2a4a" />
          <rect y="10.8" width="24" height="2.6" fill="#ffffff" />
          <rect y="13.4" width="24" height="2.6" fill="#a51931" />
        </>
      );
    case 'ID':
      return (
        <>
          <rect width="24" height="8" fill="#ce1126" />
          <rect y="8" width="24" height="8" fill="#ffffff" />
        </>
      );
    case 'MY':
      return (
        <>
          <rect width="24" height="16" fill="#ffffff" />
          <rect y="0" width="24" height="2.2" fill="#cc0001" />
          <rect y="4.5" width="24" height="2.2" fill="#cc0001" />
          <rect y="9" width="24" height="2.2" fill="#cc0001" />
          <rect y="13.5" width="24" height="2.5" fill="#cc0001" />
          <rect width="11.5" height="9" fill="#010066" />
          <circle cx="5.2" cy="4.5" r="2.6" fill="#ffcc00" />
          <circle cx="6.2" cy="4.5" r="2.1" fill="#010066" />
          <circle cx="8.3" cy="4.5" r="1.2" fill="#ffcc00" />
        </>
      );
    case 'BR':
      return (
        <>
          <rect width="24" height="16" fill="#009c3b" />
          <polygon points="12,2.2 21.5,8 12,13.8 2.5,8" fill="#ffdf00" />
          <circle cx="12" cy="8" r="3.1" fill="#002776" />
        </>
      );
    case 'AE':
      return (
        <>
          <rect x="6" width="18" height="5.34" fill="#00732f" />
          <rect x="6" y="5.33" width="18" height="5.34" fill="#ffffff" />
          <rect x="6" y="10.66" width="18" height="5.34" fill="#111827" />
          <rect width="6" height="16" fill="#ff0000" />
        </>
      );
    case 'ZA':
      return (
        <>
          <rect width="24" height="8" fill="#e03c31" />
          <rect y="8" width="24" height="8" fill="#001489" />
          <path d="M0,0 L10,8 L0,16" fill="#111827" stroke="#ffb81c" strokeWidth="1.5" />
          <path d="M0,2 L8.5,8 L0,14 M8.5,8 H24" fill="none" stroke="#007749" strokeWidth="3" />
        </>
      );
    default:
      return null;
  }
}

const ISO_DEFAULT_LABEL: Record<string, string> = {
  CN: '中国',
  HK: '香港',
  TW: '台湾',
  MO: '澳门',
  JP: '日本',
  SG: '新加坡',
  KR: '韩国',
  IN: '印度',
  MY: '马来西亚',
  VN: '越南',
  TH: '泰国',
  ID: '印尼',
  AU: '澳大利亚',
  US: '美国',
  CA: '加拿大',
  BR: '巴西',
  DE: '德国',
  GB: '英国',
  FR: '法国',
  NL: '荷兰',
  RU: '俄罗斯',
  FI: '芬兰',
  SE: '瑞典',
  NO: '挪威',
  CH: '瑞士',
  IE: '爱尔兰',
  IT: '意大利',
  ES: '西班牙',
  PL: '波兰',
  LU: '卢森堡',
  AT: '奥地利',
  BE: '比利时',
  TR: '土耳其',
  UA: '乌克兰',
  AE: '阿联酋',
  ZA: '南非',
};

/**
 * Strips redundant leading ISO code / flag emoji (e.g. "CN 北京" -> "北京", "JP-东京" -> "东京")
 * since the crisp SVG flag already represents the country/region.
 */
export function formatRegionDisplay(region: string): string {
  const trimmed = region.trim();
  if (!trimmed) return '';
  const iso = resolveRegionISO(trimmed);
  if (!iso) return trimmed;

  // Strip regional indicator flag emojis first
  let cleaned = trimmed.replace(/[\u{1F1E6}-\u{1F1FF}]{2}/gu, '').trim();

  // Strip leading matching ISO code (including UK -> GB alias) and separators
  const codes = iso === 'GB' ? ['GB', 'UK'] : [iso];
  for (const code of codes) {
    const re = new RegExp(`^${code}(?:[\\s\\-_/·,|]+|$)`, 'i');
    if (re.test(cleaned)) {
      cleaned = cleaned.replace(re, '').trim();
      break;
    }
  }

  return cleaned || ISO_DEFAULT_LABEL[iso] || iso;
}

export function RegionFlag({ region, className = 'w-[18px] h-[12px]' }: { region: string; className?: string }) {
  const iso = resolveRegionISO(region);
  if (!iso) {
    return <Globe className="w-3 h-3 shrink-0 opacity-75" style={{ color: 'var(--fg-text-secondary)' }} />;
  }
  const graphic = renderFlagGraphic(iso);
  if (!graphic) {
    return <Globe className="w-3 h-3 shrink-0 opacity-75" style={{ color: 'var(--fg-text-secondary)' }} />;
  }
  return (
    <svg
      viewBox="0 0 24 16"
      className={`${className} shrink-0 rounded-[2px] shadow-xs`}
      style={{ border: '0.5px solid rgba(255,255,255,0.22)' }}
      aria-label={iso}
      role="img"
    >
      {graphic}
    </svg>
  );
}
