import type { ReactNode } from 'react';
export function InformationFields({ fields, missing }: {
  fields: { key: string; label: string; value: ReactNode }[]; missing: string;
}) {
  return <dl className="record-fields">{fields.map(field => <div key={field.key}>
    <dt>{field.label}</dt><dd data-value={field.key}><bdi>{field.value ?? missing}</bdi></dd>
  </div>)}</dl>;
}
