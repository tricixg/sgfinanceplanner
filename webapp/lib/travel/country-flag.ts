/**
 * Best-effort flag emoji for the free-text "country" on a trip. Accepts a country
 * name, a common alias, an ISO 3166 alpha-2 code, a popular city, or text that
 * already holds a flag ("🇯🇵 Japan"). Unknown places get a pin.
 */

const FALLBACK = "📍";

const COUNTRY_CODES: Record<string, string> = {
  afghanistan: "AF", albania: "AL", algeria: "DZ", andorra: "AD", angola: "AO", argentina: "AR",
  armenia: "AM", australia: "AU", austria: "AT", azerbaijan: "AZ", bahamas: "BS", bahrain: "BH",
  bangladesh: "BD", barbados: "BB", belarus: "BY", belgium: "BE", belize: "BZ", benin: "BJ",
  bhutan: "BT", bolivia: "BO", bosnia: "BA", "bosnia and herzegovina": "BA", botswana: "BW",
  brazil: "BR", brunei: "BN", bulgaria: "BG", cambodia: "KH", cameroon: "CM", canada: "CA",
  chile: "CL", china: "CN", colombia: "CO", "costa rica": "CR", croatia: "HR", cuba: "CU",
  cyprus: "CY", czechia: "CZ", "czech republic": "CZ", denmark: "DK", "dominican republic": "DO",
  ecuador: "EC", egypt: "EG", "el salvador": "SV", estonia: "EE", ethiopia: "ET", fiji: "FJ",
  finland: "FI", france: "FR", georgia: "GE", germany: "DE", ghana: "GH", greece: "GR",
  greenland: "GL", guatemala: "GT", honduras: "HN", "hong kong": "HK", hungary: "HU",
  iceland: "IS", india: "IN", indonesia: "ID", iran: "IR", iraq: "IQ", ireland: "IE",
  israel: "IL", italy: "IT", jamaica: "JM", japan: "JP", jordan: "JO", kazakhstan: "KZ",
  kenya: "KE", kuwait: "KW", kyrgyzstan: "KG", laos: "LA", latvia: "LV", lebanon: "LB",
  liechtenstein: "LI", lithuania: "LT", luxembourg: "LU", macau: "MO", macao: "MO",
  madagascar: "MG", malaysia: "MY", maldives: "MV", malta: "MT", mauritius: "MU", mexico: "MX",
  moldova: "MD", monaco: "MC", mongolia: "MN", montenegro: "ME", morocco: "MA", mozambique: "MZ",
  myanmar: "MM", burma: "MM", namibia: "NA", nepal: "NP", netherlands: "NL", holland: "NL",
  "new zealand": "NZ", nicaragua: "NI", nigeria: "NG", "north korea": "KP",
  "north macedonia": "MK", norway: "NO", oman: "OM", pakistan: "PK", panama: "PA",
  "papua new guinea": "PG", paraguay: "PY", peru: "PE", philippines: "PH", poland: "PL",
  portugal: "PT", "puerto rico": "PR", qatar: "QA", romania: "RO", russia: "RU", rwanda: "RW",
  "san marino": "SM", "saudi arabia": "SA", senegal: "SN", serbia: "RS", seychelles: "SC",
  singapore: "SG", slovakia: "SK", slovenia: "SI", "south africa": "ZA", "south korea": "KR",
  korea: "KR", spain: "ES", "sri lanka": "LK", sweden: "SE", switzerland: "CH", syria: "SY",
  taiwan: "TW", tajikistan: "TJ", tanzania: "TZ", thailand: "TH", "timor-leste": "TL",
  "east timor": "TL", tunisia: "TN", turkey: "TR", "türkiye": "TR", turkiye: "TR",
  turkmenistan: "TM", uganda: "UG", ukraine: "UA", "united arab emirates": "AE", uae: "AE",
  "united kingdom": "GB", uk: "GB", "great britain": "GB", britain: "GB", england: "GB",
  scotland: "GB", wales: "GB", "united states": "US", "united states of america": "US",
  usa: "US", us: "US", america: "US", uruguay: "UY", uzbekistan: "UZ", vatican: "VA",
  venezuela: "VE", vietnam: "VN", "viet nam": "VN", yemen: "YE", zambia: "ZM", zimbabwe: "ZW",
};

/** Popular destinations people may type instead of the country. */
const CITY_CODES: Record<string, string> = {
  tokyo: "JP", osaka: "JP", kyoto: "JP", sapporo: "JP", hokkaido: "JP", fukuoka: "JP",
  okinawa: "JP", nagoya: "JP", seoul: "KR", busan: "KR", jeju: "KR", bangkok: "TH",
  phuket: "TH", "chiang mai": "TH", krabi: "TH", bali: "ID", jakarta: "ID", batam: "ID",
  bintan: "ID", "kuala lumpur": "MY", kl: "MY", penang: "MY", langkawi: "MY", "johor bahru": "MY",
  jb: "MY", malacca: "MY", melaka: "MY", sabah: "MY", "kota kinabalu": "MY", manila: "PH",
  cebu: "PH", boracay: "PH", palawan: "PH", hanoi: "VN", "ho chi minh": "VN", "da nang": "VN",
  saigon: "VN", "siem reap": "KH", "phnom penh": "KH", taipei: "TW", beijing: "CN",
  shanghai: "CN", shenzhen: "CN", guangzhou: "CN", chengdu: "CN", sydney: "AU",
  melbourne: "AU", perth: "AU", brisbane: "AU", auckland: "NZ", queenstown: "NZ",
  london: "GB", edinburgh: "GB", paris: "FR", nice: "FR", rome: "IT", milan: "IT",
  venice: "IT", florence: "IT", barcelona: "ES", madrid: "ES", lisbon: "PT", porto: "PT",
  amsterdam: "NL", berlin: "DE", munich: "DE", zurich: "CH", geneva: "CH", vienna: "AT",
  prague: "CZ", budapest: "HU", istanbul: "TR", dubai: "AE", "abu dhabi": "AE", doha: "QA",
  "new york": "US", nyc: "US", "los angeles": "US", "san francisco": "US", hawaii: "US",
  "las vegas": "US", vancouver: "CA", toronto: "CA", delhi: "IN", mumbai: "IN", goa: "IN",
  colombo: "LK", kathmandu: "NP", male: "MV", reykjavik: "IS",
};

const REGIONAL_INDICATOR_A = 0x1f1e6;

export function flagFromIsoCode(code: string): string {
  const cc = code.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(cc)) return FALLBACK;
  return String.fromCodePoint(
    REGIONAL_INDICATOR_A + cc.charCodeAt(0) - 65,
    REGIONAL_INDICATOR_A + cc.charCodeAt(1) - 65
  );
}

const EXISTING_FLAG = /[\u{1F1E6}-\u{1F1FF}]{2}/u;

function normalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/[.()]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function lookup(part: string): string | null {
  const key = normalize(part);
  if (!key) return null;
  const hit = COUNTRY_CODES[key] ?? CITY_CODES[key];
  if (hit) return hit;
  if (/^[a-z]{2}$/.test(key)) return key.toUpperCase();
  return null;
}

/** Flag emoji for free-text place, e.g. "Japan" → 🇯🇵, "Tokyo, Japan" → 🇯🇵. */
export function countryFlag(country: string): string {
  const raw = country ?? "";
  const existing = EXISTING_FLAG.exec(raw);
  if (existing) return existing[0];
  const whole = lookup(raw);
  if (whole) return flagFromIsoCode(whole);
  // "Tokyo, Japan", "Japan / Korea", "Japan - Osaka": first part that resolves wins.
  for (const part of raw.split(/[,/&+|]| - | and /i)) {
    const code = lookup(part);
    if (code) return flagFromIsoCode(code);
  }
  return FALLBACK;
}
