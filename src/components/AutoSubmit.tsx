'use client';
/** Lista wyboru w formularzu GET, która od razu wysyła formularz (filtry rejestru ofert). */
export function AutoSubmit({ name, defaultValue, options, label, className }: {
  name: string; defaultValue: string; options: [string, string][]; label: string; className?: string;
}) {
  return (
    <select name={name} defaultValue={defaultValue} aria-label={label} className={className}
      onChange={(e) => e.currentTarget.form?.requestSubmit()}>
      {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  );
}
