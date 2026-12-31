import type { ReactNode } from 'react';

type InformationField = {
  key: string;
  label: string;
  value: ReactNode;
  direction?: 'ltr' | 'rtl';
  empty?: boolean;
};

type InformationFieldsProps = {
  fields: InformationField[];
  missing: string;
  /** Controls keyed by the same stable field keys as the displayed values. */
  editors?: Readonly<Partial<Record<string, ReactNode>>>;
};

export function InformationFields({ fields, missing, editors }: InformationFieldsProps) {
  return <dl className="record-fields">{fields.map(field => {
    if (field.empty) return <div key={field.key} className="record-field-empty" aria-hidden="true" />;
    const editor = editors?.[field.key];
    const editing = editor !== undefined && editor !== null;
    return <div key={field.key}>
      <dt>{field.label}</dt>
      <dd data-value={field.key} className={editing ? 'record-field-editing' : undefined}>
        {editing ? editor : <bdi dir={field.direction}>{field.value ?? missing}</bdi>}
      </dd>
    </div>;
  })}</dl>;
}
