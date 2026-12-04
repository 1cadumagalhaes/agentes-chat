import { type Executor, eq, schema } from "@agenteschat/db";

/**
 * A workspace's money, for a money field that names no currency (ADR 0275 §6): the currency of the country its time
 * zone is in (America/Sao_Paulo → BRL). It is the workspace's, not a person's, so every member reads the same amount
 * the same way whatever their language. A zone of no country (UTC) or one no region claims is USD, the format's own
 * default. The zones of each country come from the runtime's own data (`Intl.Locale#getTimeZones`), so only the table
 * of everyday money per country, and the few zones whose names changed, are ours.
 */

/** ISO 4217 → the ISO 3166 regions that use it as their everyday money (2026). */
const REGIONS_BY_CURRENCY: Readonly<Record<string, string>> = {
  EUR: "AD AT AX BE BG BL CY DE EE ES FI FR GF GP GR HR IE IT LT LU LV MC ME MF MQ MT NL PM PT RE SI SK SM TF VA YT",
  USD: "AS BQ EC FM GU IO MH MP PA PR PW SV TC TL UM US VG VI ZW",
  XCD: "AG AI DM GD KN LC MS VC",
  XOF: "BF BJ CI GW ML NE SN TG",
  XAF: "CF CG CM GA GQ TD",
  XPF: "NC PF WF",
  AUD: "AU CC CX HM KI NF NR TV",
  NZD: "CK NU NZ PN TK",
  GBP: "GB GG GS IM JE",
  CHF: "CH LI",
  DKK: "DK FO GL",
  NOK: "BV NO SJ",
  ILS: "IL PS",
  MAD: "EH MA",
  XCG: "CW SX",
  AED: "AE",
  AFN: "AF",
  ALL: "AL",
  AMD: "AM",
  AOA: "AO",
  ARS: "AR",
  AWG: "AW",
  AZN: "AZ",
  BAM: "BA",
  BBD: "BB",
  BDT: "BD",
  BHD: "BH",
  BIF: "BI",
  BMD: "BM",
  BND: "BN",
  BOB: "BO",
  BRL: "BR",
  BSD: "BS",
  BTN: "BT",
  BWP: "BW",
  BYN: "BY",
  BZD: "BZ",
  CAD: "CA",
  CDF: "CD",
  CLP: "CL",
  CNY: "CN",
  COP: "CO",
  CRC: "CR",
  CUP: "CU",
  CVE: "CV",
  CZK: "CZ",
  DJF: "DJ",
  DOP: "DO",
  DZD: "DZ",
  EGP: "EG",
  ERN: "ER",
  ETB: "ET",
  FJD: "FJ",
  FKP: "FK",
  GEL: "GE",
  GHS: "GH",
  GIP: "GI",
  GMD: "GM",
  GNF: "GN",
  GTQ: "GT",
  GYD: "GY",
  HKD: "HK",
  HNL: "HN",
  HTG: "HT",
  HUF: "HU",
  IDR: "ID",
  INR: "IN",
  IQD: "IQ",
  IRR: "IR",
  ISK: "IS",
  JMD: "JM",
  JOD: "JO",
  JPY: "JP",
  KES: "KE",
  KGS: "KG",
  KHR: "KH",
  KMF: "KM",
  KPW: "KP",
  KRW: "KR",
  KWD: "KW",
  KYD: "KY",
  KZT: "KZ",
  LAK: "LA",
  LBP: "LB",
  LKR: "LK",
  LRD: "LR",
  LSL: "LS",
  LYD: "LY",
  MDL: "MD",
  MGA: "MG",
  MKD: "MK",
  MMK: "MM",
  MNT: "MN",
  MOP: "MO",
  MRU: "MR",
  MUR: "MU",
  MVR: "MV",
  MWK: "MW",
  MXN: "MX",
  MYR: "MY",
  MZN: "MZ",
  NAD: "NA",
  NGN: "NG",
  NIO: "NI",
  NPR: "NP",
  OMR: "OM",
  PEN: "PE",
  PGK: "PG",
  PHP: "PH",
  PKR: "PK",
  PLN: "PL",
  PYG: "PY",
  QAR: "QA",
  RON: "RO",
  RSD: "RS",
  RUB: "RU",
  RWF: "RW",
  SAR: "SA",
  SBD: "SB",
  SCR: "SC",
  SDG: "SD",
  SEK: "SE",
  SGD: "SG",
  SHP: "SH",
  SLE: "SL",
  SOS: "SO",
  SRD: "SR",
  SSP: "SS",
  STN: "ST",
  SYP: "SY",
  SZL: "SZ",
  THB: "TH",
  TJS: "TJ",
  TMT: "TM",
  TND: "TN",
  TOP: "TO",
  TRY: "TR",
  TTD: "TT",
  TWD: "TW",
  TZS: "TZ",
  UAH: "UA",
  UGX: "UG",
  UYU: "UY",
  UZS: "UZ",
  VES: "VE",
  VND: "VN",
  VUV: "VU",
  WST: "WS",
  YER: "YE",
  ZAR: "ZA",
  ZMW: "ZM",
};

/**
 * Zones IANA renamed that the runtime's region data still lists by their older names (a browser may send either): the
 * new name → the old one.
 */
const OLDER_NAMES: Readonly<Record<string, string>> = {
  "Africa/Asmara": "Africa/Asmera",
  "America/Argentina/Buenos_Aires": "America/Buenos_Aires",
  "America/Argentina/Catamarca": "America/Catamarca",
  "America/Argentina/Cordoba": "America/Cordoba",
  "America/Argentina/Jujuy": "America/Jujuy",
  "America/Argentina/Mendoza": "America/Mendoza",
  "America/Atikokan": "America/Coral_Harbour",
  "America/Indiana/Indianapolis": "America/Indianapolis",
  "America/Kentucky/Louisville": "America/Louisville",
  "America/Nuuk": "America/Godthab",
  "Asia/Ho_Chi_Minh": "Asia/Saigon",
  "Asia/Kathmandu": "Asia/Katmandu",
  "Asia/Kolkata": "Asia/Calcutta",
  "Asia/Yangon": "Asia/Rangoon",
  "Atlantic/Faroe": "Atlantic/Faeroe",
  "Europe/Kyiv": "Europe/Kiev",
  "Pacific/Chuuk": "Pacific/Truk",
  "Pacific/Kanton": "Pacific/Enderbury",
  "Pacific/Pohnpei": "Pacific/Ponape",
};
const NEWER_NAMES = new Map(Object.entries(OLDER_NAMES).map(([newer, older]) => [older, newer]));

export const DEFAULT_CURRENCY = "USD";

type LocaleZones = Intl.Locale & { getTimeZones?: () => string[]; timeZones?: string[] };

/** A region's zones as the runtime knows them (`getTimeZones`, or the older `timeZones`); none where it can't say. */
function zonesOf(region: string): readonly string[] {
  try {
    const locale = new Intl.Locale(`und-${region}`) as LocaleZones;
    return locale.getTimeZones?.() ?? locale.timeZones ?? [];
  } catch {
    return [];
  }
}

const CURRENCY_OF_REGION = new Map(
  Object.entries(REGIONS_BY_CURRENCY).flatMap(([currency, regions]) => regions.split(" ").map((r) => [r, currency])),
);

let index: Map<string, string> | null = null;

/** Every zone the runtime places in one of the table's countries, to that country; built once. */
function zoneIndex(): Map<string, string> {
  if (index) return index;
  const built = new Map<string, string>();
  for (const region of CURRENCY_OF_REGION.keys())
    for (const zone of zonesOf(region)) if (!built.has(zone)) built.set(zone, region);
  index = built;
  return built;
}

/** The country (ISO 3166) a time zone is in, by either of its names; null for a zone of no country (UTC). */
export function regionOfZone(zone: string | null | undefined): string | null {
  if (!zone) return null;
  const zones = zoneIndex();
  const older = Object.hasOwn(OLDER_NAMES, zone) ? OLDER_NAMES[zone] : undefined;
  const newer = NEWER_NAMES.get(zone);
  return zones.get(zone) ?? (older && zones.get(older)) ?? (newer && zones.get(newer)) ?? null;
}

/** The everyday money of the country a time zone is in (ISO 4217), or USD. */
export function currencyOfZone(zone: string | null | undefined): string {
  const region = regionOfZone(zone);
  return (region && CURRENCY_OF_REGION.get(region)) || DEFAULT_CURRENCY;
}

/** The workspace's money: its time zone's country's. */
export async function workspaceCurrency(db: Executor, orgId: string): Promise<string> {
  const [row] = await db
    .select({ timezone: schema.organizationSettings.timezone })
    .from(schema.organizationSettings)
    .where(eq(schema.organizationSettings.orgId, orgId));
  return currencyOfZone(row?.timezone);
}
