import { PageSizeSelector, usePageSize } from '../../../components/register/PageSizeSelector';
import Autocomplete from '@mui/material/Autocomplete';
import TextField from '@mui/material/TextField';
import { useCallback, useLayoutEffect, useState } from 'react';
import type { Message, Translate } from '../../../shared/i18n/i18n';
import { useScopedRead } from '../../../shared/hooks/useScopedRead';
import * as api from './facilityManagementApi';

export type FacilityReference = { id: string; label: string; active?: boolean | null };
type Props = {
  read: (path: string, signal: AbortSignal) => Promise<unknown>;
  company: string;
  t: Translate;
  stop: (message: Message) => void;
  catalog: 'owners' | 'parties' | 'countries' | 'localities' | 'facilities' | 'facility-types' | 'asset-statuses';
  name: string;
  inputId?: string;
  label: Message;
  value: FacilityReference | null;
  onChange: (value: FacilityReference | null) => void;
  country?: string;
  exclude?: string;
  required?: boolean;
  disabled?: boolean;
};

/** Controlled reference selector: the parent owns the draft and resets it on Cancel. */
export function FacilityReferenceAutocomplete({ read, company, t, stop, catalog, name, label,
  value, onChange, country, exclude, inputId, required = false, disabled = false }: Props) {
  const [search, setSearch] = useState('');
  const [after, setAfter] = useState('0');
  const paging = usePageSize();
  const pageable = catalog === 'facility-types' || catalog === 'asset-statuses';
  const decode = useCallback((raw: unknown) => api.page(raw, (item): FacilityReference => {
    if (catalog === 'facilities') {
      const row = api.summary(item);
      return { id: row.facilityId, label: row.name };
    }
    const row = api.lookup(item);
    if (!row.code || !row.label || (catalog === 'localities' && country && row.countryId !== country)) {
      throw new Error('Invalid facility reference');
    }
    return { id: row.id, label: row.label, active: row.active };
  }, row => row.id, pageable ? after : '0'), [catalog, country, pageable, after]);
  const url = catalog === 'facilities' ? api.root : api.root + '/lookups/' + catalog;
  const result = useScopedRead(read, company, api.scoped(url, company, {
    afterId: pageable ? after : '0', limit: pageable && paging.size !== 100 ? String(paging.size) : undefined, search: ['owners', 'parties', 'facilities'].includes(catalog) ? search.trim() : undefined, countryId: catalog === 'localities' ? country : undefined,
  }), decode);
  useLayoutEffect(() => { if (result.failure) stop(result.failure); }, [result.failure, stop]);
  const items = (result.value?.items ?? []).filter(row => row.id !== exclude);
  const selected = value && value.id !== exclude ? items.find(row => row.id === value.id) ?? value : null;
  const options = selected && !items.some(row => row.id === selected.id) ? [selected, ...items] : items;
  return <div className="facility-reference-autocomplete" aria-busy={result.loading}>
    <input type="hidden" name={name} value={selected?.id ?? ''} />
    <Autocomplete<FacilityReference> fullWidth options={options} value={selected}
      disabled={disabled || Boolean(result.failure)} loading={result.loading}
      filterOptions={rows => ['countries', 'localities', 'facility-types', 'asset-statuses'].includes(catalog) ? rows.filter(row => row.label.toLocaleLowerCase().includes(search.toLocaleLowerCase())) : rows} getOptionLabel={row => row.label}
      isOptionEqualToValue={(a, b) => a.id === b.id}
      renderOption={(props,item)=>{const {key,...rest}=props;return <li key={key} {...rest} data-choice-id={item.id}>{item.label}</li>;}}
      getOptionDisabled={row => row.active === false}
      onInputChange={(_, input, reason) => {
        if (reason === 'input' || reason === 'clear') setSearch(input.slice(0, 160));
      }}
      onChange={(_, reference) => { onChange(reference); setSearch(''); }}
      renderInput={params => <TextField {...params} id={inputId} fullWidth size="small"
        placeholder={t('orgChoose')} required={required && !selected}
        slotProps={{ ...params.slotProps, htmlInput: { ...params.slotProps.htmlInput,
          'aria-label': t(label), maxLength: 160 } }} />}
    />
    {pageable && result.value && <div className="org-actions"><PageSizeSelector size={paging.size} resize={size=>{setAfter("0");paging.resize(size);}} t={t} disabled={result.loading}/>
      {after !== '0' && <button type="button" disabled={result.loading} onClick={()=>setAfter('0')}>{t('orgFirst')}</button>}
      {result.value?.nextAfterId && <button type="button" disabled={result.loading} onClick={()=>setAfter(result.value!.nextAfterId!)}>{t('orgNext')}</button>}
    </div>}
  </div>;
}
