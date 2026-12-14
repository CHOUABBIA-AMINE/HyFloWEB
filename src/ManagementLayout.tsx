import type { ComponentPropsWithoutRef, ReactNode } from 'react';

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
