import { Link } from 'react-router';
import { Bot, CalendarRange, History, ListChecks, Upload, Users, type LucideIcon } from 'lucide-react';

type AdminPageLink = { to: string; title: string; text: string; icon: LucideIcon };

/** The admin console pages that exist. Each is added here when it is built. */
const PAGES: AdminPageLink[] = [
  {
    to: '/admin/users',
    title: 'Users and PM access',
    text: 'Grant or remove PM and Admin access, deactivate people, give someone a role before they sign in.',
    icon: Users,
  },
  {
    to: '/admin/picklists',
    title: 'Picklists',
    text: 'Business units, regions, systems, TMO initiatives, teams, reject reasons, and what each Function means.',
    icon: ListChecks,
  },
  {
    to: '/admin/cycles',
    title: 'Planning cycles',
    text: 'Quarters and their planning cutoff dates. They feed the Timing dropdown and the cutoff banner.',
    icon: CalendarRange,
  },
  {
    to: '/admin/ai',
    title: 'AI settings',
    text: 'Switch AI on or off, choose which AI calls run, and watch the monthly call budget.',
    icon: Bot,
  },
  {
    to: '/admin/audit',
    title: 'Audit log',
    text: 'Role changes, admin actions, status changes and vote removals. Filter them and export a CSV.',
    icon: History,
  },
  {
    to: '/admin/import',
    title: 'Data import',
    text: 'Load the cleaned legacy spreadsheet file. Check it with a dry run, then import.',
    icon: Upload,
  },
];

export function AdminHomePage() {
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <h1 className="text-2xl font-semibold">Admin</h1>
      <ul className="flex flex-col gap-3">
        {PAGES.map(({ to, title, text, icon: Icon }) => (
          <li key={to}>
            <Link
              to={to}
              className="flex items-start gap-4 rounded-lg border border-line bg-surface px-5 py-4 transition-colors hover:border-ink/40"
            >
              <Icon className="mt-0.5 size-5 shrink-0" aria-hidden />
              <div>
                <h2 className="font-semibold">{title}</h2>
                <p className="mt-0.5 text-sm text-muted">{text}</p>
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
