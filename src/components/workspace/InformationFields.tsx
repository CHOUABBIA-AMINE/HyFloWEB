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
  className?: string;
  /** Controls keyed by the same stable field keys as the displayed values. */
  editors?: Readonly<Partial<Record<string, ReactNode>>>;
};

export function InformationFields({ fields, missing, editors, className }: InformationFieldsProps) {
  return <dl className={"record-fields"+(className?" "+className:"")}>{fields.map(field => {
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

export function InformationSection({heading,className='',children}: {heading:string;className?:string;children:ReactNode}) {
  return <section className={'panel asset-detail '+className} aria-label={heading}><h2>{heading}</h2>{children}</section>;
}

export function InformationLimitsTable({heading,item,design,operating,rows}: {
  heading:string;item:string;design:string;operating:string;
  rows:readonly {key:string;label:string;design:ReactNode;operating:ReactNode}[];
}) {
  return <table aria-label={heading}><thead><tr><th scope="col">{item}</th><th scope="col">{design}</th><th scope="col">{operating}</th></tr></thead>
    <tbody>{rows.map(row=><tr key={row.key}><th scope="row">{row.label}</th><td>{row.design}</td><td>{row.operating}</td></tr>)}</tbody>
  </table>;
}
