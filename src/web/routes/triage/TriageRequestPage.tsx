/** /triage/:ref: one request on its own page (a link to share, or more room than the drawer). */
import { Link, useParams } from 'react-router';
import { ArrowLeft } from 'lucide-react';
import { useTriageDetail } from '@/hooks/useTriage';
import { cn } from '@/lib/utils';
import { RequestDetail, RequestMeta, detailTitle } from '@/components/triage/RequestDetail';

export function TriageRequestPage() {
  const ref = (useParams().ref ?? '').trim().toUpperCase();
  const { data: detail } = useTriageDetail(ref || null);

  return (
    <div className="flex max-w-4xl flex-col gap-4">
      <Link
        to="/triage"
        className="inline-flex items-center gap-1.5 self-start text-sm text-muted underline-offset-4 hover:text-ink hover:underline"
      >
        <ArrowLeft className="size-4" aria-hidden />
        Back to the workbench
      </Link>

      <header className="flex flex-col gap-2">
        <h1 className={cn('text-2xl font-semibold', detail?.card.untitled && 'text-muted italic')}>
          {detail ? detailTitle(detail) : ref}
        </h1>
        {detail && <RequestMeta detail={detail} />}
      </header>

      <RequestDetail refCode={ref} layout="page" />
    </div>
  );
}
