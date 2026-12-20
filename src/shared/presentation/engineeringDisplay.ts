import { languages, type Language, type Translate } from '../i18n/i18n';

const formats = new Map(languages.map(language => [language, {
  number: new Intl.NumberFormat(language, { useGrouping: false, minimumFractionDigits: 3, maximumFractionDigits: 3 }),
  fraction: new Intl.NumberFormat(language, { useGrouping: false, minimumIntegerDigits: 3 }),
}]));

// Only numbers from the decoder can use exponent notation. Catalog designations stay verbatim.
export function engineeringDisplay(value: string | number | null, language: Language, t: Translate, unit = ''): string {
  if (value === null || (typeof value === 'number' && !Number.isFinite(value))) return t('assetNotRecorded');
  const raw = String(value);
  const parts = /^([+-]?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(raw);
  if (!parts || (typeof value === 'string' && parts[4])) return raw;
  const [, sign, whole, fraction = '', exponent = '0'] = parts;
  const digits = BigInt(whole + fraction);
  const shift = 3 + Number(exponent) - fraction.length;
  const scale = 10n ** BigInt(Math.abs(shift));
  const scaled = shift >= 0 ? digits * scale : (digits + scale / 2n) / scale;
  const negative = sign === '-' && digits !== 0n;
  const integer = scaled / 1000n;
  const format = formats.get(language)!;
  const tail = format.fraction.format(scaled % 1000n);
  const label = format.number.formatToParts(negative ? (integer === 0n ? -0 : -integer) : integer)
    .map(part => part.type === 'fraction' ? tail : part.value).join('');
  return label + (unit ? ' ' + unit : '') + (digits !== 0n && scaled === 0n ? ' (' + t('roundedNonzero') + ')' : '');
}
