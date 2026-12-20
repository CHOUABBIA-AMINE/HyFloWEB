import { useId, useLayoutEffect, useRef, useState, type ComponentPropsWithoutRef, type ReactNode, type Ref } from 'react';

type PageProps = {
  area: string;
  title: string;
  hint?: string;
  context?: ReactNode;
  className?: string;
  actions?: ReactNode;
  children: ReactNode;
};

export function ManagementPage({ area, title, hint, context, className = '', actions, children }: PageProps) {
  return <section className={`org-management management-page ${className}`}>
    <header className="management-header">
      <div className={context ? 'management-heading-with-context' : undefined}>
        <span>{area}</span>
        {context ? <div className="management-heading-row"><h1>{title}</h1><div className="management-header-context">{context}</div></div> : <h1>{title}</h1>}
        {hint && <p>{hint}</p>}
      </div>
      {actions}
    </header>
    {children}
  </section>;
}

export function ManagementRegister({ className = '', ...props }: ComponentPropsWithoutRef<'ul'>) {
  return <ul className={`org-records ${className}`} {...props} />;
}

export function ManagementDetail({ as: Tag = 'section', children }: {
  as?: 'section' | 'article'; children: ReactNode;
}) {
  return <Tag className="org-detail">{children}</Tag>;
}

export function ManagementCommand(props: Omit<ComponentPropsWithoutRef<'form'>, 'className'>) {
  return <form className="org-command" {...props} />;
}

// Opt-in enterprise workspace. Existing management pages retain their original layout.
export function ManagementWorkspace({ registerLabel, detailLabel, register, detail, registerRef, detailRef }: {
  registerLabel: string; detailLabel: string; register: ReactNode; detail: ReactNode;
  registerRef?: Ref<HTMLElement>; detailRef?: Ref<HTMLElement>;
}) {
  return <div className="management-workspace">
    <section ref={registerRef} className="management-master" aria-label={registerLabel} tabIndex={-1}>{register}</section>
    <section ref={detailRef} className="management-inspector" aria-label={detailLabel} tabIndex={-1}>{detail}</section>
  </div>;
}

export function ManagementBreadcrumb({ parts }: { parts: readonly string[] }) {
  return <p className="management-breadcrumb">
    {parts.map((part, index) => <span key={index}>{index > 0 && <span aria-hidden="true" className="management-separator"> / </span>}{part}</span>)}
  </p>;
}

export function ManagementToolbar({ title, actions, children }: {
  title: string; actions?: ReactNode; children?: ReactNode;
}) {
  return <header className="management-toolbar">
    <div className="management-toolbar-line"><h3>{title}</h3>{actions}</div>
    {children}
  </header>;
}

export function ManagementStatus({ value }: { value: string }) {
  // Display the recorded value; color is only a supplemental presentation hint.
  const tone = value === 'ACTIVE' ? 'active' : ['INACTIVE', 'ENDED', 'TERMINATED', 'DISABLED', 'RETIRED'].includes(value) ? 'inactive' : 'neutral';
  return <span className="management-status" data-tone={tone}>{value}</span>;
}

export function ManagementRecordHeader({ title, status, actions }: {
  title: string; status: string; actions?: ReactNode;
}) {
  return <header className="management-record-header">
    <div className="management-record-title"><h3 tabIndex={-1} data-management-focus>{title}</h3><ManagementStatus value={status} /></div>
    {actions && <div className="management-record-actions">{actions}</div>}
  </header>;
}

export function ManagementTable({ label, children }: { label: string; children: ReactNode }) {
  return <div className="management-table-scroll" role="region" aria-label={label} tabIndex={0}>
    <table aria-label={label} className="management-table">{children}</table>
  </div>;
}


// Explicit semantic rows keep equivalent fields together without changing transport contracts.
export function ManagementSection({ title, children }: { title: string; children: ReactNode }) {
  return <section className="management-field-section" aria-label={title}>
    <h4 className="management-section-title">{title}</h4>
    {children}
  </section>;
}

export function ManagementFieldsRow({ children }: { children: ReactNode }) {
  return <div className="management-fields-row">{children}</div>;
}

export function ManagementReason({ label }: { label: string }) {
  return <label className="management-reason">{label}
    <textarea name="reason" required maxLength={255} rows={3} />
  </label>;
}

type PickerChoice = { id: number; label: string };

// Presentation only: options, eligibility and paging are supplied by the authorized owner.
export function ManagementAutocomplete<T extends PickerChoice>({ label, name, value, selectedId, options, loading,
  chooseLabel, invalidLabel, emptyLabel, onText, onChoose, children, required = true, disabled = false }: {
  label: string; name: string; value: string; selectedId?: number; options: readonly T[]; loading: boolean;
  chooseLabel: string; invalidLabel: string; emptyLabel: string;
  onText: (value: string) => void; onChoose: (value: T) => void; children?: ReactNode; required?: boolean; disabled?: boolean;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const current = open && !disabled ? options[active] : undefined;
  const activeOption = useRef<HTMLLIElement>(null);
  useLayoutEffect(() => {
    if (current) activeOption.current?.scrollIntoView({ block: 'nearest' });
  }, [current?.id]);
  useLayoutEffect(() => {
    input.current?.setCustomValidity(!disabled && selectedId === undefined && value.trim() ? invalidLabel : '');
  }, [selectedId, value, invalidLabel, disabled]);
  const select = (row: T) => {
    if (disabled) return;
    onChoose(row);
    setOpen(false);
    setActive(-1);
  };
  return <div className="management-autocomplete" onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) { setOpen(false); setActive(-1); }
  }}>
    <label htmlFor={id}>{label}</label>
    <input ref={input} id={id} role="combobox" aria-autocomplete="list" aria-expanded={open && !disabled}
      aria-controls={open && !disabled ? id + '-options' : undefined} aria-activedescendant={current ? id + '-' + current.id : undefined}
      autoComplete="off" required={required} disabled={disabled} maxLength={120} placeholder={chooseLabel} value={value}
      onFocus={() => setOpen(true)} onClick={() => setOpen(true)} onChange={event => {
        onText(event.target.value); setOpen(true); setActive(-1);
      }} onKeyDown={event => {
        if (event.key === 'Escape') { event.preventDefault(); setOpen(false); setActive(-1); }
        else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault(); setOpen(true);
          if (options.length) setActive(index => event.key === 'ArrowDown'
            ? (index + 1) % options.length : (index <= 0 ? options.length - 1 : index - 1));
        } else if (event.key === 'Enter' && open) {
          event.preventDefault(); if (current) select(current);
        }
      }} />
    <input type="hidden" name={name} value={selectedId ?? ''} />
    {open && !disabled && <div className="management-autocomplete-results">
      <ul id={id + '-options'} role="listbox" aria-label={label} aria-busy={loading}>
        {options.map((row, index) => <li key={row.id} id={id + '-' + row.id} role="option"
          ref={index === active ? activeOption : undefined}
          aria-selected={row.id === selectedId} data-choice-id={row.id} data-active={index === active}
          onMouseDown={event => event.preventDefault()} onClick={() => select(row)}>{row.label}</li>)}
      </ul>
      {!loading && !options.length && <p>{emptyLabel}</p>}
      {children}
    </div>}
  </div>;
}
