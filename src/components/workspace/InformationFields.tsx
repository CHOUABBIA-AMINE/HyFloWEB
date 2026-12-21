import type { ReactNode } from 'react';

type InformationField = {
  key: string;
  label: string;
  value: ReactNode;
};

type InformationFieldsProps = {
  fields: InformationField[];
  missing: string;
  /** Controls keyed by the same stable field keys as the displayed values. */
  editors?: Readonly<Partial<Record<string, ReactNode>>>;
};

export function InformationFields({ fields, missing, editors }: InformationFieldsProps) {
  return <dl className="record-fields">{fields.map(field => {
    const editor = editors?.[field.key];
    const editing = editor !== undefined && editor !== null;
    return <div key={field.key}>
      <dt>{field.label}</dt>
      <dd data-value={field.key} className={editing ? 'record-field-editing' : undefined}>
        {editing ? editor : <bdi>{field.value ?? missing}</bdi>}
      </dd>
    </div>;
  })}</dl>;
}
