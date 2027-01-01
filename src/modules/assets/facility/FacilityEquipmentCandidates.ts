import { decodeRegisterPage, registerDate, registerPath } from '../../../shared/presentation/registerPage';
import * as eq from '../equipment/equipmentManagementApi';

export type Candidate = ReturnType<typeof eq.equipmentRegisterRow>;
const size = 25;
export const candidatePath = (company: string, facility: string, date: string, search: string, page = 0) =>
  registerPath(eq.root, company, { page, size, sort: 'code,asc', search: search.trim(),
    filters: { candidateFacilityId: eq.id(facility), availableFrom: registerDate(date) } });
export function candidatePage(raw: unknown, date: string, expectedPage?: number) {
  const page = expectedPage ?? (raw as { page: number }).page;
  return decodeRegisterPage(raw, { page, size }, value => {
    const row = eq.equipmentRegisterRow(value);
    if (row.asOf !== date || row.installationFacility !== null) throw new Error('Invalid candidate admission');
    return row;
  });
}
export type CandidatePage = ReturnType<typeof candidatePage>;
export function appendCandidates(previous: CandidatePage, next: CandidatePage): CandidatePage {
  if (next.page !== previous.page + 1 || next.totalElements !== previous.totalElements ||
      next.content.some(row => previous.content.some(old => old.id === row.id))) throw new Error('Candidate page changed');
  return { ...next, content: [...previous.content, ...next.content] };
}
export async function admitCandidate(read: (path: string, signal: AbortSignal) => Promise<unknown>,
  company: string, facility: string, date: string, detail: eq.Detail, signal: AbortSignal) {
  for (let page = 0; ; page++) {
    const result = candidatePage(await read(candidatePath(company, facility, date, detail.code, page), signal), date, page);
    const row = result.content.find(option => option.id === detail.equipmentId);
    if (row) return row;
    if (result.last) return null;
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
  }
}
