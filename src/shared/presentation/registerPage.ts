export type RegisterQuery = { page: number; size: number; sort: string; search?: string; filters: Record<string, string> };
export type RegisterPage<T> = { content: T[]; page: number; size: number; totalElements: number; totalPages: number; first: boolean; last: boolean };
export function registerObject(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid register object');
  return raw as Record<string, unknown>;
}
export function registerId(raw: unknown): string {
  if (typeof raw !== 'string' || !/^[1-9][0-9]{0,18}$/.test(raw) || BigInt(raw) > 9223372036854775807n) throw new Error('Invalid register ID');
  return raw;
}
export function registerText(raw: unknown): string {
  if (typeof raw !== 'string') throw new Error('Invalid register text');
  return raw;
}
export const nullableText = (raw: unknown) => raw === null ? null : registerText(raw);
export function registerReference(raw: unknown) {
  if (raw === null) return null;
  const row = registerObject(raw);
  if (row.active !== null && typeof row.active !== 'boolean') throw new Error('Invalid reference status');
  return { id: registerId(row.id), code: nullableText(row.code), label: nullableText(row.label), active: row.active };
}
export const registerBase = (row: Record<string, unknown>) => ({ id: registerId(row.id), code: registerText(row.code), name: registerText(row.name) });
export function registerDecimal(raw: unknown) {
  const text = nullableText(raw);
  if (text !== null && !/^-?\d+(\.\d+)?$/.test(text)) throw new Error('Invalid decimal');
  return text;
}
export function registerDate(raw: unknown) {
  const text = registerText(raw);
  const date = new Date(text + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || !Number.isFinite(+date) || date.toISOString().slice(0, 10) !== text) throw new Error('Invalid date');
  return text;
}
function natural(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isSafeInteger(raw) || raw < 0) throw new Error('Invalid page metadata');
  return raw;
}
export function decodeRegisterPage<T extends { id: string }>(raw: unknown, query: Pick<RegisterQuery, 'page' | 'size'>, decode: (raw: unknown) => T): RegisterPage<T> {
  const row = registerObject(raw);
  const page = natural(row.page), size = natural(row.size), totalElements = natural(row.totalElements), totalPages = natural(row.totalPages);
  if (page !== query.page || size !== query.size || size < 1 || size > 100 || totalPages !== Math.ceil(totalElements / size)
    || row.first !== (page === 0) || row.last !== (page >= totalPages - 1) || !Array.isArray(row.content)
    || row.content.length !== Math.min(size, Math.max(0, totalElements - page * size))) throw new Error('Inconsistent register page');
  const content = row.content.map(decode);
  if (new Set(content.map(item => item.id)).size !== content.length) throw new Error('Duplicate register row');
  return { content, page, size, totalElements, totalPages, first: page === 0, last: page >= totalPages - 1 };
}
export function registerPath(root: string, company: string, query: RegisterQuery) {
  const params = new URLSearchParams({ companyId: registerId(company), page: String(query.page), size: String(query.size), sort: query.sort });
  if (query.search) params.set('search', query.search);
  for (const [key, value] of Object.entries(query.filters)) if (value) params.set(key, value);
  return root + '?' + params;
}
export type RegisterFilterValue = 'id' | 'date' | 'installation';
export function validFilter(value: string, kind: RegisterFilterValue) {
  try { return kind === 'id' ? registerId(value) : kind === 'date' ? registerDate(value) : ['INSTALLED', 'UNINSTALLED'].includes(value) ? value : undefined; }
  catch { return undefined; }
}
export function referenceLabel(value: ReturnType<typeof registerReference>) { return value?.label ?? value?.code ?? null; }
