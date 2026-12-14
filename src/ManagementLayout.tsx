import type { ComponentPropsWithoutRef, ReactNode, Ref } from 'react';

type PageProps = {
  area: string;
  title: string;
  hint?: string;
  className?: string;
  actions?: ReactNode;
  children: ReactNode;
};

export function ManagementPage({ area, title, hint, className = '', actions, children }: PageProps) {
  return <section className={`org-management management-page ${className}`}>
    <header className="management-header">
      <div>
        <span>{area}</span>
        <h1>{title}</h1>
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
